//! Local link bookmarks and offline bundles. No remote resource is fetched.
use super::*;
use collection::bounded;

#[derive(Serialize, Deserialize)]
pub struct Media {
    pub cover: Option<String>,
    pub likes: Option<u64>,
    pub position: Option<usize>,
}

#[derive(Deserialize)]
struct Bundle {
    format: String,
    folder: Option<String>,
    items: Vec<Item>,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(default)]
struct Item {
    url: String,
    title: String,
    author: Option<String>,
    author_id: Option<String>,
    profile: Option<String>,
    published: Option<String>,
    category: String,
    cover: Option<String>,
    cover_sha256: Option<String>,
    likes: Option<u64>,
    comments: Option<u64>,
    favorites: Option<u64>,
    shares: Option<u64>,
    text: String,
    tags: Vec<String>,
    #[serde(flatten)]
    details: serde_json::Map<String, serde_json::Value>,
}

fn checked_url(raw: &str) -> Result<Url> {
    let url = Url::parse(raw.trim())?;
    public(&url)?;
    ensure!(raw.len() <= 8192, "链接太长");
    Ok(url)
}

fn id_for(url: &Url, bookmark: bool) -> String {
    let kind = if bookmark { "link" } else { "media" };
    digest(format!("{kind}|{url}").as_bytes())
}

fn stage(
    root: &Path,
    src: Option<&Path>,
    item: Item,
    position: Option<usize>,
    saved: &str,
) -> Result<Summary> {
    let url = checked_url(&item.url)?;
    let site = url.host_str().context("链接缺少站点")?.to_owned();
    let id = id_for(&url, src.is_none());
    let dir = folder(root, &id)?;
    ensure!(!dir.exists(), "清单内存在重复链接");
    ensure!(
        item.title.len() <= 8192 && item.text.len() <= 128 * 1024,
        "标题或文案过长"
    );
    if let Some(date) = &item.published {
        chrono::DateTime::parse_from_rfc3339(date).context("无效的发布时间")?;
    }
    if let Some(profile) = &item.profile {
        checked_url(profile)?;
    }
    let source_fields = serde_json::to_value(&item)?.as_object().unwrap().clone();
    let title = if item.title.trim().is_empty() {
        url.to_string()
    } else {
        item.title.trim().to_string()
    };
    let mut html = String::new();
    let mut assets = Vec::new();
    let mut cover = None;
    create_dir(&dir.join("images"))?;
    if let Some(file) = &item.cover {
        let bytes = bounded(src.context("缺少媒体目录")?, file, 12 << 20)?;
        let ext = raster(&bytes).context("不支持的封面格式")?;
        let hash = digest(&bytes);
        ensure!(item.cover_sha256.as_ref() == Some(&hash), "封面哈希不匹配");
        let name = format!("{hash}.{ext}");
        let local = format!("images/{name}");
        fs::write(dir.join(&local), bytes)?;
        html += &local_media::illustration(&local, "作品封面");
        assets.push(Asset {
            url: format!("local:{hash}"),
            local: Some(local),
            error: None,
        });
        cover = Some(name);
    }
    let stats = [
        (item.likes, "赞"),
        (item.comments, "评论"),
        (item.favorites, "收藏"),
        (item.shares, "分享"),
    ]
    .into_iter()
    .filter_map(|(v, k)| v.map(|n| format!("{n} {k}")))
    .collect::<Vec<_>>();
    if !stats.is_empty() {
        html += &format!("<p><strong>{}</strong></p>", stats.join(" · "));
    }
    if !item.text.trim().is_empty() && item.text.trim() != title {
        html += &format!("<p>{}</p>", esc(&item.text).replace('\n', "<br>"));
    }
    if !item.tags.is_empty() {
        html += &format!("<p>#{}</p>", esc(&item.tags.join("  #")));
    }
    html += &format!(
        "<p><a href=\"{}\">{}</a></p>",
        esc(url.as_str()),
        esc(url.as_str())
    );
    let entry = Entry {
        number: 1,
        user: item.author,
        uid: item.author_id,
        profile: item.profile,
        date: item.published.clone(),
        url: url.to_string(),
        body_sha256: digest(html.as_bytes()),
        html,
        source_fields,
        ..Default::default()
    };
    let kind = if src.is_none() {
        "链接收藏"
    } else {
        "媒体收藏"
    };
    let summary = Summary {
        id,
        author: shelf_author(&site, kind, std::slice::from_ref(&entry)),
        site,
        url: url.to_string(),
        title,
        published: item.published,
        avatar_file: None,
        chinese_title: None,
        saved: saved.into(),
        kind: kind.into(),
        posts: 1,
        images: assets.len(),
        missing_images: 0,
        missing_posts: 0,
        missing_hint: String::new(),
        ai_state: "pending".into(),
        category: if item.category.trim().is_empty() {
            kind.into()
        } else {
            item.category
        },
        tags: item.tags,
        image_text: item.text,
        media: Some(Media {
            cover,
            likes: item.likes,
            position,
        }),
    };
    let capture = Capture {
        version: 2,
        summary,
        entries: vec![entry],
        assets,
        missing_post_ids: vec![],
        pagination_error: None,
        audit: ai::Audit::pending("本地收藏，未自动抓取原文或下载视频。"),
        extractor_version: env!("CARGO_PKG_VERSION").into(),
        input_url: url.into(),
        topic_id: None,
    };
    local_media::write_snapshot(&dir, &capture)?;
    verify(root, &capture.summary.id)?;
    Ok(capture.summary)
}

fn pending(root: &Path) -> Result<tempfile::TempDir> {
    let parent = root.join("snapshots");
    create_dir(&parent)?;
    Ok(tempfile::Builder::new()
        .prefix(".media-")
        .tempdir_in(parent)?)
}

#[cfg(any(feature = "app", test))]
pub(crate) fn save_link(root: &Path, url: String, title: String) -> Result<Summary> {
    let u = checked_url(&url)?;
    for bookmark in [false, true] {
        let id = id_for(&u, bookmark);
        if folder(root, &id)?.exists() {
            verify(root, &id)?;
            return Ok(snapshot(root, &id)?.summary);
        }
    }
    let temp = pending(root)?;
    let s = stage(
        temp.path(),
        None,
        Item {
            url,
            title,
            ..Default::default()
        },
        None,
        &Utc::now().to_rfc3339(),
    )?;
    init(root, &s.site)?;
    fs::rename(folder(temp.path(), &s.id)?, folder(root, &s.id)?)?;
    Ok(s)
}

pub fn import_media(root: &Path, dir: &Path) -> Result<String> {
    let dir = dir.canonicalize()?;
    let data: Bundle = serde_json::from_slice(&bounded(&dir, "media.json", 32 << 20)?)?;
    let count = data.items.len();
    ensure!(
        data.format == "starfolio.media.v1" && (1..=10000).contains(&count),
        "无效的媒体收藏清单"
    );
    let temp = pending(root)?;
    let mut sites = std::collections::BTreeSet::new();
    let mut ids = Vec::new();
    let saved = Utc::now().to_rfc3339();
    for (i, item) in data.items.into_iter().enumerate() {
        let s = stage(temp.path(), Some(&dir), item, Some(i + 1), &saved)
            .with_context(|| format!("第 {} 个收藏", i + 1))?;
        if folder(root, &s.id)?.exists() {
            verify(root, &s.id)?;
        } else {
            sites.insert(s.site);
            ids.push(s.id);
        }
    }
    for site in sites {
        init(root, &site)?;
    }
    // Publish only verified snapshots. Do not refile existing items on subsequent imports.
    let mut added = Vec::new();
    let publish = (|| -> Result<()> {
        for id in ids {
            fs::rename(folder(temp.path(), &id)?, folder(root, &id)?)?;
            added.push(id);
        }
        if let Some(name) = data.folder.filter(|_| !added.is_empty()) {
            folders::file_import(root, &name, &added)?;
        }
        Ok(())
    })();
    if let Err(e) = publish {
        for id in &added {
            fs::rename(folder(root, id)?, folder(temp.path(), id)?)?;
        }
        return Err(e);
    }
    Ok(format!(
        "已核对 {count} 个媒体收藏，新增 {} 个",
        added.len()
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bookmarks_are_local_and_preserve_original_title() -> Result<()> {
        let t = tempfile::tempdir()?;
        let root = t.path();
        assert!(save_link(root, "file:///tmp/x".into(), "".into()).is_err());
        let url = "https://b23.tv/abc";
        let s = save_link(root, url.into(), "Test <b>".into())?;
        let again = save_link(root, url.into(), "other".into())?;
        assert_eq!(s.id, again.id);
        assert_eq!(again.title, "Test <b>");
        assert_eq!(verify(root, &s.id)?, 1);
        Ok(())
    }
    #[test]
    fn validate_entire_batch_and_preserve_user_filing() -> Result<()> {
        let t = tempfile::tempdir()?;
        let root = t.path().join("dest");
        let bytes = b"\xff\xd8\xffcover";
        fs::write(t.path().join("image.jpg"), bytes)?;
        let import = |path: &str, sha: &str, name: &str| -> Result<String> {
            let json = serde_json::json!({"format":"starfolio.media.v1","folder":name,
                "items":[{"url":"https://www.zhihu.com/question/1"},
                    {"url":"https://www.douyin.com/video/123","title":"Test","text":"<script>alert()","likes":555,
                    "cover":path,"cover_sha256":sha,"source":{"aweme_id":"123"}}]});
            fs::write(t.path().join("media.json"), json.to_string())?;
            import_media(&root, t.path())
        };
        let hash = digest(bytes);
        assert!(import("image.jpg", "wrong", "收藏").is_err());
        assert!(import("../image.jpg", &hash, "收藏").is_err());
        assert!(import("image.jpg", &hash, "未分文件夹").is_err());
        assert!(list(&root)?.is_empty());
        import("image.jpg", &hash, "收藏")?;
        let rows = list(&root)?;
        assert_eq!(rows.len(), 2);
        let s = rows.iter().find(|s| s.images == 1).unwrap();
        assert_eq!(s.media.as_ref().unwrap().likes, Some(555));
        let c = snapshot(&root, &s.id)?;
        assert!(!c.entries[0].html.contains("<script>"));
        assert_eq!(c.entries[0].source_fields["source"]["aweme_id"], "123");
        let filed = folders::edit(
            &root,
            folders::Edit::Assign {
                article: s.id.clone(),
                id: None,
            },
        )?;
        assert!(import("image.jpg", &hash, "收藏")?.contains("新增 0"));
        assert_eq!(filed, folders::load(&root)?);
        Ok(())
    }
}
