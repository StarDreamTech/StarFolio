//! Browser-rendered web article capture via EgoLite (for JS-rendered or proxied docs/articles).
use crate::*;

const UNAVAILABLE: &str = "未能通过 EgoLite 读取网页正文，请在浏览器检查页面是否可见。";

pub fn fetch(url: &Url) -> Result<(Url, String)> {
    let options = serde_json::json!({
        "url": url.as_str(),
        "run": format!("{}-{}", std::process::id(), Utc::now().timestamp_millis())
    });
    let script = include_str!("../../tools/web-article.mjs")
        .replace("__STARFOLIO_OPTIONS__", &options.to_string());
    #[derive(Deserialize)]
    struct Export {
        url: String,
        html: String,
    }
    let export: Export = serde_json::from_str(&browser::run(&script, UNAVAILABLE)?)?;
    let resolved = Url::parse(&export.url)?;
    public(&resolved)?;
    Ok((resolved, export.html))
}
