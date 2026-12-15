//! Import one author's public blog export, or a batch of visible posts from the bookmark.
use crate::*;
use collection::{bounded, post_url, Cache};
use serde_json::Value;
use std::collections::HashSet;

#[derive(Default, Serialize, Debug)]
pub struct Report {
    pub handle: String,
    pub added: usize,
    pub skipped: usize,
    pub replies: usize,
    pub missing_images: usize,
}

struct Batch<'a> {
    root: &'a Path,
    report: Report,
    existing: HashMap<i64, Vec<String>>,
    seen: HashSet<i64>,
}

fn number(raw: &str) -> Result<i64> {
    ensure!(
        !raw.is_empty() && raw.bytes().all(|b| b.is_ascii_digit()),
        "帖子编号无效"
    );
    let n = raw.parse()?;
    ensure!(n > 0, "帖子编号无效");
    Ok(n)
}

impl<'a> Batch<'a> {
    fn new(root: &'a Path, handle: &str, count: usize) -> Result<Self> {
        ensure!((1..=10000).contains(&count), "备份为空或超过 10000 篇");
        ensure!(
            (1..=20).contains(&handle.len())
                && handle
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_'),
            "无效的博主账号"
        );
        let mut existing = HashMap::<i64, Vec<String>>::new();
        for s in list(root)?
            .into_iter()
            .filter(|s| s.kind.starts_with("X ·"))
        {
            if let Some(id) = Url::parse(&s.url)
                .ok()
                .and_then(|u| number(u.path_segments()?.next_back()?).ok())
            {
                existing.entry(id).or_default().push(s.id);
            }
        }
        Ok(Self {
            root,
            existing,
            seen: HashSet::new(),
            report: Report {
                handle: handle.to_owned(),
                ..Default::default()
            },
        })
    }

    fn add(&mut self, data: &str, src: Option<&Path>) -> Result<()> {
        ensure!(data.len() <= 16 << 20, "单条备份过大");
        let v: Value = serde_json::from_str(data)?;
        let url = post_url(&v)?;
        let handle = &self.report.handle;
        ensure!(
            v["schemaVersion"] == 3
                && v["source"] == "x"
                && v["translated"] != true
                && url
                    .path_segments()
                    .unwrap()
                    .next()
                    .unwrap()
                    .eq_ignore_ascii_case(handle)
                && v["author"]["handle"]
                    .as_str()
                    .is_some_and(|s| s.eq_ignore_ascii_case(handle)),
            "博主、版本或原文不匹配"
        );
        let id = number(v["id"].as_str().unwrap_or_default())?;
        ensure!(self.seen.insert(id), "索引中存在重复帖子");
        let replies = v["comments"].as_array().context("缺少回复列表")?;
        ensure!(replies.len() < 3000, "回复数量超过上限");
        let mut ids = HashSet::new();
        for r in replies {
            post_url(r)?;
            ids.insert(number(r["id"].as_str().unwrap_or_default())?);
        }
        // A richer local discussion wins over a timeline-only export. A new reply
        // produces a separate snapshot, preserving the original discussion.
        if let Some(candidates) = self.existing.get(&id) {
            for key in candidates {
                let c = snapshot(self.root, key)?;
                let local: HashSet<_> =
                    c.entries.iter().skip(1).filter_map(|e| e.post_id).collect();
                if c.entries.first().and_then(|e| e.post_id) == Some(id) && ids.is_subset(&local) {
                    verify(self.root, key)?;
                    self.report.skipped += 1;
                    self.report.replies += ids.len();
                    self.report.missing_images += c.summary.missing_images;
                    return Ok(());
                }
            }
        }
        let s = if let Some(dir) = src {
            // Legacy media paths are never URLs to fetch or arbitrary file paths.
            let tmp = tempfile::tempdir()?;
            let mut media = HashMap::new();
            let mut total = 0;
            for item in std::iter::once(&v).chain(replies) {
                for image in item["images"].as_array().into_iter().flatten() {
                    if let (Some(path), Some(url)) =
                        (image["localPath"].as_str(), image["url"].as_str())
                    {
                        let path = path.strip_prefix("./").unwrap_or(path);
                        ensure!(path.starts_with("media/"), "媒体路径不在 media 目录");
                        let bytes = bounded(dir, path, 12 << 20)?;
                        total += bytes.len();
                        ensure!(total <= 200 << 20, "单帖图片超过上限");
                        let name = format!(
                            "{}.{}",
                            digest(&bytes),
                            raster(&bytes).context("配图格式无效")?
                        );
                        create_dir(&tmp.path().join("media"))?;
                        fs::write(tmp.path().join("media").join(&name), bytes)?;
                        media.insert(Url::parse(url)?.to_string(), name);
                    }
                }
            }
            let cache = Cache {
                root: &tmp.path().canonicalize()?,
                media: &media,
            };
            make(self.root, url.as_str(), Some(data), Some(&cache))?
        } else {
            import(self.root, url.as_str(), data)?
        };
        verify(self.root, &s.id)?;
        self.report.added += 1;
        self.report.replies += s.posts.saturating_sub(1);
        self.report.missing_images += s.missing_images;
        Ok(())
    }
}

pub fn import_blog(root: &Path, src: &Path) -> Result<Report> {
    let src = src.canonicalize()?;
    let index: Value = serde_json::from_slice(
        &bounded(&src, "index.json", 16 << 20)
            .context("请选择含 index.json 和 posts 的博主目录")?,
    )?;
    ensure!(index["source"]["type"] == "x", "不是 X 博主索引");
    let posts = index["posts"].as_array().context("缺少帖子列表")?;
    ensure!(
        index["count"].as_u64() == Some(posts.len() as u64),
        "索引数量不符"
    );
    let mut batch = Batch::new(
        root,
        index["source"]["handle"].as_str().unwrap_or_default(),
        posts.len(),
    )?;
    for row in posts {
        let id = number(row["id"].as_str().unwrap_or_default())?;
        let path = format!("posts/{id}.json");
        let b = bounded(&src, &path, 16 << 20).with_context(|| format!("无法读取 {path}"))?;
        let post: Value = serde_json::from_slice(&b)?;
        ensure!(
            row["id"] == post["id"]
                && row["url"] == post["url"]
                && row["commentCount"].as_u64()
                    == post["comments"].as_array().map(|v| v.len() as u64),
            "索引与 {path} 不一致"
        );
        batch
            .add(std::str::from_utf8(&b)?, Some(&src))
            .with_context(|| format!("导入 {path} 失败，已完成的归档可保留，修正后重试"))?;
    }
    Ok(batch.report)
}

pub fn import_profile(root: &Path, data: &str) -> Result<Report> {
    ensure!(data.len() <= 16 << 20, "文件超过 16 MiB");
    let v: Value = serde_json::from_str(data)?;
    ensure!(
        v["format"] == "starfolio.x-profile.v1",
        "不支持的时间线格式"
    );
    let posts = v["posts"].as_array().context("缺少帖子列表")?;
    ensure!(posts.len() <= 200, "每批最多 200 篇");
    let mut batch = Batch::new(root, v["handle"].as_str().unwrap_or_default(), posts.len())?;
    for post in posts {
        batch.add(&serde_json::to_string(post)?, None)?;
    }
    Ok(batch.report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample() -> Value {
        json!({"id":"10","url":"https://x.com/test/status/10","author":{"handle":"test","name":"Sample"},
               "source":"x","schemaVersion":3,"text":"original","comments":[
               {"id":"12","url":"https://x.com/read/status/12","author":{"handle":"read"},"text":"reply"}]})
    }

    #[test]
    fn legacy_offline_and_repeat_import() {
        let input = tempfile::tempdir().unwrap();
        let out = tempfile::tempdir().unwrap();
        let r = input.path();
        let dest = out.path();
        create_dir(&r.join("posts")).unwrap();
        create_dir(&r.join("media")).unwrap();
        let mut v = sample();
        v["images"] = json!([{"url":"https://example.org/p.png","localPath":"./media/p.png"}]);
        fs::write(r.join("media/p.png"), include_bytes!("../icons/32x32.png")).unwrap();
        let index = json!({"source":{"type":"x","handle":"test"},"posts":[{"id":"10","url":v["url"],"commentCount":1}],"count":1});
        fs::write(r.join("index.json"), index.to_string()).unwrap();
        fs::write(r.join("posts/10.json"), v.to_string()).unwrap();
        let first = import_blog(dest, r).unwrap();
        assert_eq!(
            (first.added, first.replies, first.missing_images),
            (1, 1, 0)
        );
        assert_eq!(import_blog(dest, r).unwrap().skipped, 1);
        let saved = list(dest).unwrap();
        assert_eq!(saved[0].images, 1);
        assert_eq!(verify(dest, &saved[0].id).unwrap(), 2);
        let timeline =
            json!({"format":"starfolio.x-profile.v1","handle":"test","posts":[sample()]});
        assert_eq!(
            import_profile(dest, &timeline.to_string()).unwrap().skipped,
            1
        );
        assert_eq!(list(dest).unwrap().len(), 1);
        v["id"] = json!("11");
        fs::write(r.join("posts/10.json"), v.to_string()).unwrap();
        assert!(import_blog(dest, r).is_err());
    }

    #[test]
    fn reject_wrong_author_and_external_media() {
        let out = tempfile::tempdir().unwrap();
        let mut v = sample();
        let wrong = json!({"format":"starfolio.x-profile.v1","handle":"other","posts":[v]});
        assert!(import_profile(out.path(), &wrong.to_string()).is_err());
        v["images"] = json!([{"url":"https://example.org/p.png","localPath":"media/../../p.png"}]);
        let mut b = Batch::new(out.path(), "test", 1).unwrap();
        assert!(b.add(&v.to_string(), Some(out.path())).is_err());
        assert!(list(out.path()).unwrap().is_empty());
    }
}
