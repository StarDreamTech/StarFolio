//! Douyin image-text notes (/note/<id> and v.douyin.com short share links).
use crate::*;
use chrono::{FixedOffset, NaiveDateTime};
use scraper::{Html, Selector};

pub const KIND: &str = "抖音 · 图文";
const UNAVAILABLE: &str = "未读到抖音图文正文或配图，请在 EgoLite 检查原文是否可见。遇到验证或已删除作品时请停止。";

pub fn is_note_host(u: &Url) -> bool {
    matches!(
        u.host_str(),
        Some("www.douyin.com" | "douyin.com" | "m.douyin.com" | "v.douyin.com")
    )
}

pub fn is_supported(u: &Url) -> bool {
    canonical(u).is_some()
}

pub fn canonical(u: &Url) -> Option<Url> {
    if !is_note_host(u) || public(u).is_err() {
        return None;
    }
    let host = u.host_str()?;
    let trimmed = u.path().trim_matches('/');
    if host == "v.douyin.com" {
        if trimmed.is_empty()
            || trimmed.len() > 64
            || trimmed.contains('/')
            || !trimmed
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
        {
            return None;
        }
        return Url::parse(&format!("https://v.douyin.com/{trimmed}/")).ok();
    }
    let id = trimmed.strip_prefix("note/")?;
    if id.is_empty() || id.len() > 32 || !id.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    Url::parse(&format!("https://www.douyin.com/note/{id}")).ok()
}

pub fn fetch(url: &Url) -> Result<(Url, String)> {
    let options = serde_json::json!({
        "url": url.as_str(),
        "run": format!("{}-{}", std::process::id(), Utc::now().timestamp_millis())
    });
    let script = include_str!("../../tools/douyin-note.mjs")
        .replace("__STARFOLIO_OPTIONS__", &options.to_string());
    #[derive(Deserialize)]
    struct Export {
        url: Option<String>,
        html: Option<String>,
        error: Option<String>,
    }
    let export: Export = serde_json::from_str(&browser::run(&script, UNAVAILABLE)?)?;
    if let Some(err) = export.error {
        bail!("{err}");
    }
    let resolved = Url::parse(export.url.as_deref().context(UNAVAILABLE)?)?;
    let canon = canonical(&resolved)
        .filter(|u| u.host_str() == Some("www.douyin.com"))
        .context("抖音跳转后的链接不是图文作品")?;
    let html = export.html.context(UNAVAILABLE)?;
    Ok((canon, html))
}

fn published(raw: &str) -> Option<String> {
    if let Ok(time) = chrono::DateTime::parse_from_rfc3339(raw) {
        return Some(time.to_rfc3339());
    }
    let zone = FixedOffset::east_opt(8 * 3600)?;
    for format in ["%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y年%m月%d日 %H:%M"] {
        if let Ok(time) = NaiveDateTime::parse_from_str(raw.trim(), format) {
            return Some(time.and_local_timezone(zone).single()?.to_rfc3339());
        }
    }
    None
}

pub fn article(data: &str, url: &Url, image: &mut extract::ImageFn) -> Result<(String, Vec<Entry>)> {
    let doc = Html::parse_document(data);
    let first = |s: &str| doc.select(&Selector::parse(s).expect("static selector")).next();
    let field = |s: &str| {
        first(s)
            .map(|e| {
                e.text()
                    .collect::<String>()
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .filter(|s| !s.is_empty())
    };
    let body = first("#dy_content").context(UNAVAILABLE)?;
    let title = field("#dy_title").unwrap_or_else(|| "抖音图文".into());
    let author = field("#dy_author");
    let profile = first("#dy_profile")
        .and_then(|e| e.value().attr("href"))
        .and_then(|href| network::link(url, href))
        .map(Into::into);
    let mut entry = Entry {
        number: 1,
        user: author.clone(),
        display: author.clone(),
        profile,
        url: url.to_string(),
        ..Default::default()
    };
    if let Some(raw_pub) = field("#dy_published") {
        entry.date = published(&raw_pub);
        entry.source_fields.insert("published".into(), raw_pub.into());
    }
    if let Some(author) = author {
        entry.source_fields.insert("author".into(), author.into());
    }
    entry.html = extract::fragment(&body.inner_html(), url, image);
    let clean = Html::parse_fragment(&entry.html);
    ensure!(
        clean
            .root_element()
            .text()
            .any(|s| !s.trim().is_empty())
            || clean.select(&Selector::parse("img").unwrap()).next().is_some(),
        "{UNAVAILABLE}"
    );
    Ok((title, vec![entry]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn douyin_note_and_short_links_canonicalize() {
        let short = Url::parse("https://v.douyin.com/UdG4Qdf8BdA/").unwrap();
        assert_eq!(
            canonical(&short).unwrap().as_str(),
            "https://v.douyin.com/UdG4Qdf8BdA/"
        );
        let note = Url::parse(
            "https://www.douyin.com/note/7722797637762612938?previous_page=app_code_link",
        )
        .unwrap();
        assert_eq!(
            canonical(&note).unwrap().as_str(),
            "https://www.douyin.com/note/7722797637762612938"
        );
        assert!(canonical(&Url::parse("https://www.douyin.com/video/12345").unwrap()).is_none());
        assert!(canonical(&Url::parse("https://evil.example/note/12345").unwrap()).is_none());
    }

    #[test]
    fn douyin_note_preserves_text_metadata_and_images() -> Result<()> {
        let url = Url::parse("https://www.douyin.com/note/7722797637762612938")?;
        let input = r#"<header><span id="dy_title">变形记读后感</span><span id="dy_author">Byron</span><a id="dy_profile" href="https://www.douyin.com/user/MS4wLjAB">Byron</a><span id="dy_published">2026-12-24 17:19:13</span></header><div id="dy_content"><p><img src="data:image/png;base64,iVBORw0KGgo=" alt="图 1"></p><p>我曾一直以为变形记是一部荒诞小说。</p><p>#变形记 #卡夫卡</p></div>"#;
        let (title, entries) = article(input, &url, &mut |img| {
            assert_eq!(img.scheme(), "data");
            Some("images/dy1.png".into())
        })?;
        assert_eq!(title, "变形记读后感");
        let entry = &entries[0];
        assert_eq!(entry.user.as_deref(), Some("Byron"));
        assert_eq!(
            entry.profile.as_deref(),
            Some("https://www.douyin.com/user/MS4wLjAB")
        );
        assert_eq!(entry.date.as_deref(), Some("2026-12-24T17:19:13+08:00"));
        assert!(entry.html.contains("images/dy1.png"));
        assert!(entry.html.contains("我曾一直以为变形记是一部荒诞小说。"));
        assert!(article("<div id=\"dy_content\"></div>", &url, &mut |_| None).is_err());
        Ok(())
    }
}
