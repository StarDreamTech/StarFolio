//! An explicit offline import. A collection cannot read files outside itself or trigger network requests.
use crate::*;
use serde_json::Value;
use std::borrow::Cow;
use unicode_segmentation::UnicodeSegmentation;

pub(crate) const X_DISCUSSION: &str = "X · 可见讨论";

pub(crate) fn x_post_title(text: &str) -> Cow<'_, str> {
    const LIMIT: usize = 30;
    let line = text
        .lines()
        .map(str::trim)
        .find(|s| !s.is_empty())
        .unwrap_or("X 帖子");
    if line.graphemes(true).nth(LIMIT).is_some() {
        let (end, _) = line.grapheme_indices(true).nth(LIMIT - 1).unwrap();
        format!("{}…", line[..end].trim_end()).into()
    } else {
        line.into()
    }
}

#[derive(Deserialize)]
struct Catalog {
    format: String,
    records: Vec<Record>,
    #[serde(default)]
    media: HashMap<String, String>,
}
#[derive(Deserialize)]
struct Record {
    path: String,
    url: String,
    sha256: String,
}
pub(crate) struct Cache<'a> {
    pub(crate) root: &'a Path,
    pub(crate) media: &'a HashMap<String, String>,
}
pub(crate) fn bounded(root: &Path, path: &str, limit: u64) -> Result<Vec<u8>> {
    ensure!(
        !path.contains(['\\', ':'])
            && Path::new(path)
                .components()
                .all(|x| matches!(x, std::path::Component::Normal(_))),
        "无效的归档相对路径"
    );
    let f = root.join(path).canonicalize()?;
    ensure!(
        f.starts_with(root) && f.is_file() && fs::metadata(&f)?.len() <= limit,
        "不是归档内的普通文件或超过大小限制"
    );
    use std::io::Read;
    let mut b = Vec::new();
    fs::File::open(f)?.take(limit + 1).read_to_end(&mut b)?;
    ensure!(b.len() as u64 <= limit, "文件过大");
    Ok(b)
}
impl Cache<'_> {
    pub(crate) fn signature(&self, v: &Value, base: &Url) -> String {
        let mut images = std::collections::BTreeSet::<String>::new();
        if v["source"] == "x" {
            for row in std::iter::once(v).chain(v["comments"].as_array().into_iter().flatten()) {
                if let Some(url) = row["coverUrl"].as_str() {
                    images.insert(url.into());
                }
                for i in row["images"].as_array().into_iter().flatten() {
                    images.insert(text(i, "url").into());
                }
            }
        } else {
            let sel = scraper::Selector::parse("img").unwrap();
            for row in v["posts"]
                .as_array()
                .into_iter()
                .flatten()
                .chain(std::iter::once(v))
            {
                let h = scraper::Html::parse_fragment(text(row, "html"));
                for e in h.select(&sel) {
                    for k in ["src", "data-original", "data-src", "data-lazy-src"] {
                        if let Some(x) = e.value().attr(k) {
                            images.insert(x.into());
                        }
                    }
                }
            }
        }
        let mut b = Sha256::new();
        for u in images {
            if let Some(name) = base.join(&u).ok().and_then(|x| self.media.get(x.as_str())) {
                b.update(name.as_bytes());
                b.update([0]);
            }
        }
        format!("{:x}", b.finalize())
    }
    pub(crate) fn image(&self, url: &Url, limit: usize) -> Result<Vec<u8>> {
        let name = self.media.get(url.as_str()).context("原归档未附图片")?;
        let (h, ext) = name.split_once('.').context("图片名无效")?;
        ensure!(
            key(h) && matches!(ext, "png" | "jpg" | "gif" | "webp" | "avif"),
            "图片名无效"
        );
        let b = bounded(self.root, &format!("media/{name}"), limit as u64)?;
        ensure!(digest(&b) == h && raster(&b) == Some(ext), "图片校验不通过");
        Ok(b)
    }
}
pub fn import_collection(root: &Path, src: &Path) -> Result<usize> {
    let src = src.canonicalize()?;
    let c: Catalog = serde_json::from_slice(&bounded(&src, "catalog.json", 8 << 20)?)?;
    ensure!(
        c.format == "starfolio.collection.v1" && c.records.len() <= 10000,
        "不支持的资料集"
    );
    let cache = Cache {
        root: &src,
        media: &c.media,
    };
    ensure!(c.media.len() <= 50000, "媒体索引过大");
    let mut checked = std::collections::HashSet::new();
    for (url, name) in &c.media {
        if checked.insert(name) {
            cache
                .image(&Url::parse(url)?, 12 << 20)
                .context("资料集媒体完整性检查失败")?;
        }
    }
    let mut ids = std::collections::HashSet::new();
    let mut n = 0;
    for r in c.records {
        let b = bounded(&src, &r.path, 16 << 20)?;
        ensure!(
            key(&r.sha256) && digest(&b) == r.sha256,
            "记录校验失败：{}",
            r.path
        );
        let meta: Value = serde_json::from_slice(&b)?;
        ensure!(
            meta.get("source") == Some(&Value::from("x"))
                || matches!(
                    meta["format"].as_str(),
                    Some("starfolio.article.v1" | "starfolio.v2ex.v1")
                ),
            "不支持的归档记录"
        );
        let summary = make(root, &r.url, Some(std::str::from_utf8(&b)?), Some(&cache))
            .with_context(|| format!("导入失败：{}", r.path))?;
        ids.insert(summary.id);
        n += 1
    }
    if src.join("avatars/index.json").is_file() {
        ensure!(
            src.join("avatars").canonicalize()? == src.join("avatars"),
            "不接受资料集头像根目录符号链接"
        );
        crate::avatars::import_scoped(root, &src.join("avatars"), Some(&ids))?;
    }
    Ok(n)
}
fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or("")
}
pub(crate) fn post_url(v: &Value) -> Result<Url> {
    let u = Url::parse(text(v, "url"))?;
    let id = text(v, "id");
    let h = u.path_segments().and_then(|mut p| p.next()).unwrap_or("");
    ensure!(
        u.scheme() == "https"
            && matches!(u.host_str(), Some("x.com" | "twitter.com"))
            && u.username().is_empty()
            && u.password().is_none()
            && u.port().is_none()
            && !h.is_empty()
            && h.len() <= 20
            && h.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
            && id.parse::<i64>().is_ok_and(|n| n > 0)
            && u.path().eq_ignore_ascii_case(&format!("/{h}/status/{id}")),
        "X 身份或帖子链接不一致"
    );
    Ok(u)
}
pub(crate) fn x_post(
    v: &Value,
    base: &Url,
    image: &mut extract::ImageFn,
) -> Result<(String, Vec<Entry>)> {
    ensure!(
        v["source"] == "x" && v["schemaVersion"] == 3 && post_url(v)?.as_str() == base.as_str(),
        "X 备份版本或原文链接不匹配"
    );
    let replies = v["comments"].as_array().context("缺少可见回复清单")?;
    ensure!(replies.len() < 3000, "回复数量超过预算");
    let mut seen = std::collections::HashSet::new();
    let mut entries = vec![];
    for p in std::iter::once(v).chain(replies) {
        ensure!(
            !entries.is_empty() || p["translated"] != true,
            "主帖是翻译版，需要原文"
        );
        let u = post_url(p)?;
        let id = text(p, "id").parse::<i64>()?;
        if !seen.insert(id) {
            continue;
        }
        let author = &p["author"];
        let handle = text(author, "handle");
        let long = entries.is_empty()
            && p["format"] == "article"
            && !text(p, "articleHtml").trim().is_empty();
        let mut html = if long {
            text(p, "articleHtml").to_owned()
        } else {
            format!("<p>{}</p>", esc(text(p, "text")).replace('\n', "<br>"))
        };
        if p["translated"] == true {
            html = "<p><em>原备份标记：这条回复为平台译文，不是原文。</em></p>".to_string() + &html;
        }
        let account = u.path_segments().and_then(|mut p| p.next()).unwrap_or("");
        let identity_matches = account.eq_ignore_ascii_case(handle);
        if !identity_matches {
            html =
                "<p><em>原备份署名与帖子链接不一致，未关联个人主页。</em></p>".to_string() + &html;
        }
        let mut fields = serde_json::Map::new();
        for k in [
            "relation",
            "visibleTime",
            "translated",
            "capturedAt",
            "blockedCommentCount",
        ] {
            if let Some(x) = p
                .get(k)
                .filter(|x| x.is_string() || x.is_boolean() || x.is_number())
            {
                fields.insert(k.into(), x.clone());
            }
        }
        if let Some(m) = p["metrics"].as_object() {
            fields.insert(
                "metrics".into(),
                Value::Object(
                    m.iter()
                        .filter(|(k, x)| k.len() < 24 && (x.is_string() || x.is_number()))
                        .take(12)
                        .map(|(k, x)| (k.clone(), x.clone()))
                        .collect(),
                ),
            );
        }
        if long {
            fields.insert("format".into(), Value::String("article".into()));
            if let Ok(url) = crate::local_media::x_media_url(text(p, "coverUrl")) {
                fields.insert("coverUrl".into(), Value::String(url.to_string()));
                html = format!(
                    "<img src=\"{}\" alt=\"{}\">",
                    esc(url.as_str()),
                    crate::local_media::COVER_ALT
                ) + &html;
            }
        }
        if let Some(quote) = Url::parse(text(p, "quoteUrl")).ok().filter(|q| {
            q.scheme() == "https"
                && matches!(q.host_str(), Some("x.com" | "twitter.com"))
                && q.query().is_none()
                && q.fragment().is_none()
                && q.username().is_empty()
                && q.password().is_none()
                && q.port().is_none()
                && q.path_segments().is_some_and(|mut seg| {
                    seg.next().is_some_and(|h| {
                        !h.is_empty() && h.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
                    }) && seg.next() == Some("status")
                        && seg
                            .next()
                            .is_some_and(|part| part.parse::<i64>().is_ok_and(|n| n > 0 && n != id))
                        && seg.next().is_none()
                })
        }) {
            fields.insert("quoteUrl".into(), Value::String(quote.to_string()));
            html += &format!("<p><a href=\"{}\">引用原帖</a></p>", esc(quote.as_str()));
        }
        for link in p["links"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|_| !long)
        {
            if let Some(l) = network::link(&u, text(link, "url")) {
                html += &format!(
                    "<p><a href=\"{}\">{}</a></p>",
                    esc(l.as_str()),
                    esc(text(link, "text"))
                )
            }
        }
        for im in p["images"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|_| !long)
        {
            if let Some(l) = network::link(&u, text(im, "url")) {
                html += &format!(
                    "<img src=\"{}\" alt=\"{}\">",
                    esc(l.as_str()),
                    esc(text(im, "alt"))
                )
            }
        }
        entries.push(Entry {
            number: entries.len() as i64 + 1,
            post_id: Some(id),
            user: Some(handle.into()),
            display: Some(text(author, "name").into()),
            uid: author["id"].as_str().map(Into::into),
            profile: identity_matches.then(|| format!("https://x.com/{handle}")),
            avatar_url: (identity_matches
                && author["profileUrl"].as_str().is_some_and(|p| {
                    p.trim_end_matches('/')
                        .eq_ignore_ascii_case(&format!("https://x.com/{handle}"))
                }))
            .then(|| author["avatarUrl"].as_str().map(str::to_owned))
            .flatten(),
            source_fields: fields,
            date: p["createdAt"].as_str().map(Into::into),
            url: u.to_string(),
            html: extract::fragment(&html, &u, image),
            ..Default::default()
        });
    }
    let heading = text(v, "title").trim();
    let title = if v["format"] == "article" && !heading.is_empty() {
        heading.to_owned()
    } else {
        x_post_title(text(v, "text")).into_owned()
    };
    Ok((title, entries))
}
pub(crate) fn v2ex(
    v: &Value,
    u: &Url,
    image: &mut extract::ImageFn,
) -> Result<(String, Vec<Entry>, usize)> {
    let topic = discussion::topic_id(u).context("不是 V2EX 主题链接")?;
    let title = text(v, "title").trim();
    let rows = v["posts"].as_array().context("缺少楼层")?;
    ensure!(
        matches!(u.host_str(), Some("www.v2ex.com" | "v2ex.com"))
            && u.scheme() == "https"
            && u.path() == format!("/t/{topic}")
            && u.query().is_none()
            && Url::parse(text(v, "url"))? == *u
            && !title.is_empty()
            && (1..=3000).contains(&rows.len()),
        "V2EX 备份来源、标题或楼层无效"
    );
    let mut seen = std::collections::HashSet::new();
    let mut floors = std::collections::HashSet::new();
    let mut entries = Vec::with_capacity(rows.len());
    for (i, row) in rows.iter().enumerate() {
        let id = row["id"]
            .as_i64()
            .filter(|n| *n > 0)
            .context("缺少有效的楼层 ID")?;
        ensure!(
            seen.insert(id) && (i > 0 || id == topic),
            "V2EX 帖子 ID 冲突"
        );
        let floor = if i == 0 {
            0
        } else {
            row["floor"]
                .as_i64()
                .filter(|n| (1..=100_000).contains(n) && floors.insert(*n))
                .context("回复楼号无效或重复")?
        };
        let author = text(row, "author");
        let mut url = u.clone();
        if i > 0 {
            url.set_fragment(Some(&format!("r_{id}")));
        }
        let profile = if !author.is_empty()
            && author
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'_')
        {
            u.join(&format!("/member/{author}")).ok().map(Into::into)
        } else {
            None
        };
        let html = extract::fragment(text(row, "html"), &url, image);
        ensure!(!html.trim().is_empty(), "V2EX 楼层正文为空");
        entries.push(Entry {
            number: floor + 1,
            post_id: Some(id),
            user: (!author.is_empty()).then(|| author.into()),
            profile,
            date: row["createdAt"]
                .as_str()
                .filter(|t| chrono::DateTime::parse_from_rfc3339(t).is_ok())
                .map(Into::into),
            url: url.into(),
            html,
            ..Default::default()
        });
    }
    let expected = v["expectedReplies"]
        .as_u64()
        .filter(|n| *n <= 100_000)
        .unwrap_or((rows.len() - 1) as u64) as usize;
    entries.sort_by_key(|e| e.number);
    Ok((
        title.into(),
        entries,
        expected.saturating_sub(rows.len() - 1),
    ))
}

pub(crate) fn blog(
    v: &Value,
    u: &Url,
    image: &mut extract::ImageFn,
) -> Result<(String, Vec<Entry>)> {
    ensure!(
        Url::parse(text(v, "url"))? == *u && !text(v, "title").trim().is_empty(),
        "文章来源或标题无效"
    );
    let html = extract::fragment(text(v, "html"), u, image);
    ensure!(!html.trim().is_empty(), "正文为空");
    Ok((
        text(v, "title").to_string(),
        vec![Entry {
            number: 1,
            source_fields: ["modified", "sourceCommit", "sourcePath"]
                .into_iter()
                .filter_map(|k| v[k].as_str().map(|s| (k.into(), Value::String(s.into()))))
                .collect(),
            user: v["author"].as_str().map(Into::into),
            date: v["published"].as_str().map(Into::into),
            url: u.to_string(),
            html,
            ..Default::default()
        }],
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn regular_x_titles_shorten_without_changing_the_body_or_legacy_files() {
        let lib = tempfile::tempdir().unwrap();
        let root = lib.path();
        let url = "https://x.com/test/status/123";
        let emoji = "👩🏽‍💻";
        let line = format!("{}{}不能丢失的正文", "长".repeat(28), emoji);
        let short = format!("{}{}…", "长".repeat(28), emoji);
        assert_eq!(x_post_title("\n   简短首行  \n下一段"), "简短首行");
        assert_eq!(x_post_title(" \n"), "X 帖子");
        assert_eq!(x_post_title(&"界".repeat(30)), "界".repeat(30));

        let mut record = json!({"source":"x","schemaVersion":3,"id":"123","url":url,
            "author":{"handle":"test"},"text":format!("{line}\n另一段正文"),"comments":[]});
        let summary = import(root, url, &record.to_string()).unwrap();
        assert_eq!(summary.title, short);
        let dir = folder(root, &summary.id).unwrap();
        let mut saved = snapshot(root, &summary.id).unwrap();
        assert!(saved.entries[0].html.contains(&line));
        assert!(saved.entries[0].html.contains("另一段正文"));
        assert!(standalone(&saved).contains(&format!("<h1>{short}</h1>")));

        // Simulate a snapshot saved before title shortening.
        saved.summary.title = line.clone();
        fs::write(dir.join("summary.json"), serde_json::to_vec(&saved.summary).unwrap()).unwrap();
        fs::write(dir.join("manifest.json"), serde_json::to_vec(&saved).unwrap()).unwrap();
        let offline = standalone(&saved);
        fs::write(dir.join("index.html"), &offline).unwrap();
        let zh_title = "译".repeat(40);
        let mut zh = serde_json::to_value(translation::source(root, &summary.id).unwrap()).unwrap();
        zh["title"] = json!(zh_title);
        let zh_file = root.join("test-translation.json");
        fs::write(&zh_file, zh.to_string()).unwrap();
        translation::add_chinese(root, &summary.id, &zh_file).unwrap();
        let shelf = list(root).unwrap().pop().unwrap();
        assert_eq!(shelf.title, short);
        assert_eq!(
            shelf.chinese_title.as_deref(),
            Some(x_post_title(&zh_title).as_ref())
        );
        let copied = copy::prepare(root, &summary.id, false, false).unwrap();
        assert!(copied.text.starts_with(&short));
        assert!(copied.text.contains(&line));
        assert!(article(&saved, true, false).contains(&format!("<h1>{short}</h1>")));
        assert!(translation::localize(&dir, &mut saved));
        assert!(article(&saved, true, true)
            .contains(&format!("<h1>{}</h1>", x_post_title(&zh_title))));
        assert_eq!(verify(root, &summary.id).unwrap(), 1);
        assert_eq!(fs::read_to_string(dir.join("index.html")).unwrap(), offline);

        record["format"] = json!("article");
        record["title"] = json!("完整长文标题".repeat(20));
        record["articleHtml"] = json!("<p>文章正文</p>");
        let (title, _) = x_post(&record, &Url::parse(url).unwrap(), &mut |_| None).unwrap();
        assert_eq!(title, text(&record, "title"));
    }

    #[test]
    fn offline_collection_roundtrip() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = tempfile::tempdir().unwrap();
        let src = tmp.path();
        let url = "https://x.com/test/status/123";
        let reply = json!({"url":"https://x.com/reply/status/125","id":"125","author":{"handle":"reply"},"text":"reply"});
        let record = json!({"source":"x","schemaVersion":3,"id":"123","url":url,"author":{"handle":"test"},"text":"<b>original</b>","images":[{"url":"https://example.org/missing.jpg"}],"comments":[reply,reply]});
        let bytes = record.to_string();
        fs::write(src.join("x.json"), &bytes).unwrap();
        let mut c = json!({"format":"starfolio.collection.v1","records":[{"url":url,"path":"x.json","sha256":digest(bytes.as_bytes())}]});
        let write = |c: &Value| fs::write(src.join("catalog.json"), c.to_string()).unwrap();
        write(&c);
        for _ in 0..2 {
            assert_eq!(import_collection(lib.path(), src).unwrap(), 1)
        }
        let s = list(lib.path()).unwrap();
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].missing_images, 1);
        assert_eq!(s[0].category, "社交帖子");
        assert_eq!(verify(lib.path(), &s[0].id).unwrap(), 2);
        let m: Capture = serde_json::from_slice(
            &fs::read(folder(lib.path(), &s[0].id).unwrap().join("manifest.json")).unwrap(),
        )
        .unwrap();
        assert!(m.entries[0].html.contains("&lt;b&gt;original&lt;/b&gt;"));
        assert_eq!(m.entries[1].post_id, Some(125));
        let hash = "a".repeat(64);
        c["media"] = json!({"https://example.org/missing.jpg":format!("{hash}.png")});
        write(&c);
        assert!(import_collection(lib.path(), src).is_err());
        c["media"] = json!({});
        c["records"][0]["path"] = json!("../x.json");
        write(&c);
        assert!(import_collection(lib.path(), src).is_err());
    }
    #[test]
    fn v2ex_browser_import_keeps_reply_source_and_missing_count() {
        let u = Url::parse("https://www.v2ex.com/t/123").unwrap();
        let v = json!({"url":u.as_str(),"title":"Topic","expectedReplies":2,"posts":[
            {"id":123,"author":"alice","html":"<p>Main</p>"},
            {"id":876,"floor":2,"author":"bob","html":"<p>Reply</p>","createdAt":"2026-11-20T16:10:14+08:00"}
        ]});
        let (_, posts, gap) = v2ex(&v, &u, &mut |_| None).unwrap();
        assert_eq!(gap, 1);
        assert_eq!(posts[1].post_id, Some(876));
        assert_eq!(posts[1].url, "https://www.v2ex.com/t/123#r_876");
        assert_eq!(posts[1].date.as_deref(), Some("2026-11-20T16:10:14+08:00"));
        assert!(v2ex(
            &v,
            &Url::parse("https://www.v2ex.com/t/124").unwrap(),
            &mut |_| None
        )
        .is_err());
    }
    #[test]
    fn legacy_category_and_blog_category() {
        let root = tempfile::tempdir().unwrap();
        let url = "https://example.org/story";
        let r = json!({"format":"starfolio.article.v1","url":url,"title":"Sample","category":"随笔","html":"<p>hello</p><script>bad()</script>"});
        let a = import(root.path(), url, &r.to_string()).unwrap();
        assert_eq!(a.category, "随笔");
        let path = folder(root.path(), &a.id).unwrap().join("summary.json");
        let mut s = serde_json::to_value(a).unwrap();
        s.as_object_mut().unwrap().remove("category");
        s.as_object_mut().unwrap().remove("tags");
        fs::write(path, s.to_string()).unwrap();
        let old = list(root.path()).unwrap();
        assert_eq!(old[0].category, "博客文章");
        assert!(old[0].tags.is_empty());
        set_category(root.path(), &old[0].id, "读书笔记").unwrap();
        assert_eq!(list(root.path()).unwrap()[0].category, "读书笔记");
        assert!(set_category(root.path(), &old[0].id, "bad\ncategory").is_err());
        verify(root.path(), &old[0].id).unwrap();
        set_category(root.path(), &old[0].id, "").unwrap();
        assert_eq!(list(root.path()).unwrap()[0].category, "博客文章");
    }
}
