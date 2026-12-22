//! An explicit, bounded desktop export of public posts through the installed Ego Lite CLI.
use crate::*;
fn script(handle: &str, limit: usize, known: Vec<String>) -> Result<String> {
    ensure!(
        (1..=20).contains(&handle.len())
            && handle
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_'),
        "请输入 X 账号"
    );
    ensure!((1..=40).contains(&limit), "每批最多 40 篇");
    let options = serde_json::json!({"handle":handle, "limit":limit, "known":known, "run":format!("{}-{}",std::process::id(),Utc::now().timestamp_millis())});
    let exporter = include_str!("../../tools/x-export.js")
        .trim()
        .trim_end_matches(';')
        .replace("((captureOnly=false)=>{", "((captureOnly=true)=>{");
    Ok(include_str!("../../tools/x-profile.mjs")
        .replace("__STARFOLIO_OPTIONS__", &options.to_string())
        .replace(
            "__STARFOLIO_EXTRACT__",
            &format!("()=>{{return (\n{exporter}\n)}}"),
        ))
}

pub fn backup(root: &Path, handle: &str, limit: usize) -> Result<String> {
    let known = list(root)?
        .into_iter()
        .filter(|s| s.kind.starts_with("X ·"))
        .filter_map(|s| {
            let u = Url::parse(&s.url).ok()?;
            let mut parts = u.path_segments()?;
            let author = parts.next()?;
            let status = parts.next()?;
            let id = parts.next()?;
            (author.eq_ignore_ascii_case(handle) && status == "status" && id.parse::<i64>().is_ok())
                .then(|| id.to_owned())
        })
        .collect();
    let source = script(handle, limit, known)?;
    let data = browser::run(&source, "未能读取公开主页，请检查 EgoLite 或改用备份书签")?;
    let result: serde_json::Value = serde_json::from_str(&data)?;
    ensure!(result["handle"] == handle, "返回的账号与请求不符");
    let stopped = result["stopped"] == true;
    if result["posts"].as_array().is_some_and(|p| p.is_empty()) {
        ensure!(
            !stopped,
            "没有读到公开原帖，请在浏览器检查主页是否可见，遇到访问限制请停止"
        );
        return Ok("当前可见范围内没有新帖。".into());
    }
    let report = x_backup::import_profile(root, &data)?;
    let message = format!(
        "新增 {} 篇，{} 条回复，缺图 {} 处。",
        report.added, report.replies, report.missing_images
    );
    ensure!(!stopped, "备份提前停止。{message}请检查主页是否可见。");
    Ok(message)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fixed_inputs_and_capture_only() {
        assert!(script("bad/path", 1, vec![]).is_err());
        assert!(script("a", 41, vec![]).is_err());
        let s = script("Ada_1", 2, vec!["1".into()]).unwrap();
        assert!(s.contains("captureOnly=true"));
        assert!(!s.contains("__STARFOLIO_"));
    }
}
