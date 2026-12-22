//! WeChat Official Account articles. Only the public article body enters the reader.
use crate::*;
use chrono::{FixedOffset, NaiveDateTime};
use scraper::{Html, Selector};

pub const KIND: &str = "微信公众号 · 文章";
const UNAVAILABLE: &str = "未读到公众号正文，请在 EgoLite 检查原文是否可见。遇到验证、付费或已删除的文章时请停止。";

pub fn is_host(u: &Url) -> bool {
    u.host_str() == Some("mp.weixin.qq.com")
}

// Short links identify a single article by path. For long links keep the
// publishing account, message and article index, plus the public signature.
pub fn canonical(u: &Url) -> Option<Url> {
    if !is_host(u) || public(u).is_err() {
        return None;
    }
    let mut result = Url::parse("https://mp.weixin.qq.com/s").ok()?;
    if u.path().trim_end_matches('/') == "/s" {
        for key in ["__biz", "mid", "idx", "sn"] {
            let mut values = u.query_pairs().filter(|(k, _)| k == key);
            let Some((_, value)) = values.next() else {
                if key == "sn" { continue; }
                return None;
            };
            if values.next().is_some() || value.is_empty() || value.len() > 256 ||
                !value.bytes().all(|b| match key {
                    "mid" | "idx" => b.is_ascii_digit(),
                    _ => b.is_ascii_alphanumeric() || b"=/+_-".contains(&b),
                }) {
                return None;
            }
            result.query_pairs_mut().append_pair(key, &value);
        }
    } else {
        let slug = u.path().trim_end_matches('/').strip_prefix("/s/")?;
        if slug.is_empty() || slug.len() > 128 ||
            !slug.bytes().all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b)) {
            return None;
        }
        result.set_path(&format!("/s/{slug}"));
    }
    Some(result)
}

pub fn fetch(url: &Url) -> Result<String> {
    let options = serde_json::json!({
        "url": url.as_str(),
        "run": format!("{}-{}",std::process::id(),Utc::now().timestamp_millis())
    });
    let script = include_str!("../../tools/wechat-article.mjs")
        .replace("__STARFOLIO_OPTIONS__", &options.to_string());
    #[derive(Deserialize)]
    struct Export { url: String, html: String }
    let export: Export = serde_json::from_str(&browser::run(&script, UNAVAILABLE)?)?;
    ensure!(canonical(&Url::parse(&export.url)?).as_ref() == Some(url), "公众号跳转后的链接与原文不符");
    Ok(export.html)
}

fn published(raw: &str) -> Option<String> {
    if let Ok(time) = chrono::DateTime::parse_from_rfc3339(raw) {
        return Some(time.to_rfc3339());
    }
    let zone = FixedOffset::east_opt(8 * 3600)?;
    for format in ["%Y年%m月%d日 %H:%M", "%Y-%m-%d %H:%M", "%Y-%m-%d %H:%M:%S"] {
        if let Ok(time) = NaiveDateTime::parse_from_str(raw, format) {
            return Some(time.and_local_timezone(zone).single()?.to_rfc3339());
        }
    }
    None
}

pub fn article(data: &str, url: &Url, image: &mut extract::ImageFn) -> Result<(String, Vec<Entry>)> {
    let doc = Html::parse_document(data);
    let first = |s: &str| doc.select(&Selector::parse(s).expect("static selector")).next();
    let field = |s: &str| first(s).map(|e| e.text().collect::<String>()
        .split_whitespace().collect::<Vec<_>>().join(" ")).filter(|s| !s.is_empty());
    let title = field("#activity-name, .rich_media_title").context("未读取到公众号文章标题")?;
    let account = field("#js_name").or_else(|| field(".rich_media_meta_nickname, #profileBt")).context("未读取到公众号名称")?;
    let body = first("#js_content").context(UNAVAILABLE)?;
    ensure!(body.value().attr("hidden").is_none() && body.value().attr("aria-hidden")!=Some("true"), "{UNAVAILABLE}");
    let mut entry = Entry {
        number: 1, user: Some(account.clone()), display: Some(account.clone()),
        url: url.to_string(), ..Default::default()
    };
    for (key, selector) in [("author", "#js_author_name_text, #js_author_name, #author"),
        ("published", "#publish_time"), ("copyright", "#copyright_logo")] {
        if let Some(value) = field(selector) {
            if key == "published" { entry.date = published(&value); }
            entry.source_fields.insert(key.into(),value.into());
        }
    }
    entry.source_fields.insert("account".into(), account.into());
    entry.html = extract::fragment(&body.inner_html(),url,image);
    let clean = Html::parse_fragment(&entry.html);
    ensure!(clean.root_element().text().any(|s| !s.trim_matches(|c:char| c.is_whitespace() || c=='\u{200b}').is_empty()) ||
        clean.select(&Selector::parse("img").unwrap()).next().is_some(), "{UNAVAILABLE}");
    Ok((title, vec![entry]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn article_identity_and_share_links_are_canonical() {
        let shared = Url::parse(
            "https://mp.weixin.qq.com/s/demo_01?scene=23&subscene=4&from=singlemessage",
        ).unwrap();
        let article = canonical(&shared).unwrap();
        assert_eq!(article.as_str(), "https://mp.weixin.qq.com/s/demo_01");
        assert_eq!(canonical(&article), Some(article.clone()));
        assert!(canonical(&Url::parse("https://mp.weixin.qq.com/s").unwrap()).is_none());
        assert!(canonical(&Url::parse("https://evil.example/s/demo_01").unwrap()).is_none());
        assert!(canonical(&Url::parse("https://mp.weixin.qq.com/s/../").unwrap()).is_none());

        let long = Url::parse(
            "https://mp.weixin.qq.com/s?__biz=Mzg1Nw==&mid=123&idx=2&sn=ab01&scene=23",
        ).unwrap();
        assert_eq!(
            canonical(&long).unwrap().as_str(),
            "https://mp.weixin.qq.com/s?__biz=Mzg1Nw%3D%3D&mid=123&idx=2&sn=ab01",
        );
    }

    #[test]
    fn metadata_html_tables_code_and_local_images_are_preserved() -> Result<()> {
        let url=Url::parse("https://mp.weixin.qq.com/s/example")?;
        let input=r#"<header><span id="activity-name">Article</span><span id="js_name">Account</span><span id="js_author_name">Writer</span><span id="publish_time">2026年12月22日 14:13</span><span id="copyright_logo">原创</span></header><div id="js_content"><h2>Section</h2><p>Visible copy</p><table><tr><th>Key</th><td>Value</td></tr></table><pre><code>literal &lt;copy&gt;</code></pre><img src="data:image/png;base64,iVBORw0KGgo=" alt="Diagram"></div>"#;
        let (title, entries)=article(input,&url,&mut |image| {
            assert_eq!(image.scheme(),"data");
            Some("images/test.png".into())
        })?;
        assert_eq!(title,"Article");
        let entry=&entries[0];
        assert_eq!(entry.user.as_deref(),Some("Account"));
        assert_eq!(entry.source_fields["author"],"Writer");
        assert_eq!(entry.source_fields["copyright"],"原创");
        assert_eq!(entry.date.as_deref(),Some("2026-12-22T14:13:00+08:00"));
        for value in ["<h2>Section</h2>","<table>","<pre><code>literal &lt;copy&gt;</code></pre>","images/test.png"] {
            assert!(entry.html.contains(value), "{value}");
        }
        assert!(article("<div id=\"js_content\"></div>",&url,&mut |_| None).is_err());
        Ok(())
    }
}
