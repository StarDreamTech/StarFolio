//! One local queue. External agents consume pending links, the desktop runs browser jobs.
use crate::*;
use std::io::Read;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum State {
    Pending,
    ProfileQueued,
    WechatQueued,
    DouyinQueued,
    Blocked,
    Done,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Profile {
    pub handle: String,
    pub limit: usize,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Job {
    pub id: String,
    pub url: String,
    pub queued_at: String,
    pub state: State,
    pub reason: Option<String>,
    pub snapshot_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<Profile>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub report: Option<String>,
}

fn valid_handle(name: &str) -> bool {
    (1..=20).contains(&name.len())
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
        && !matches!(
            name.to_ascii_lowercase().as_str(),
            "i" | "home"
                | "explore"
                | "search"
                | "notifications"
                | "messages"
                | "settings"
                | "login"
                | "logout"
                | "signup"
                | "compose"
                | "intent"
                | "share"
                | "hashtag"
                | "bookmarks"
                | "lists"
                | "communities"
                | "premium"
                | "jobs"
                | "tos"
                | "privacy"
                | "help"
                | "about"
                | "account"
                | "download"
                | "grok"
        )
}

fn profile_handle(url: &str) -> Option<String> {
    let u = Url::parse(url).ok()?;
    if !matches!(
        u.host_str(),
        Some(
            "x.com"
                | "www.x.com"
                | "mobile.x.com"
                | "twitter.com"
                | "www.twitter.com"
                | "mobile.twitter.com"
                | "m.twitter.com"
        )
    ) {
        return None;
    }
    let name = u.path().strip_prefix('/')?.trim_end_matches('/');
    if !valid_handle(name) {
        return None;
    }
    Some(name.to_owned())
}

fn profile_identity(handle: &str) -> String {
    format!("x-profile:{}", handle.to_ascii_lowercase())
}

/// Extract one link from a copied URL or a platform share message. Never persist the caption.
#[cfg(any(test, feature = "app"))]
pub(crate) fn shared_link(text: &str) -> Result<&str> {
    ensure!(text.len() <= 64 * 1024, "剪贴板文字太长，请单独复制链接。");
    if text.trim().strip_prefix('@').is_some_and(valid_handle) {
        return Ok(text.trim());
    }
    let lower = text.to_ascii_lowercase();
    let mut found = None;
    for (i, _) in lower.match_indices("http") {
        if !lower[i..].starts_with("https://") && !lower[i..].starts_with("http://") {
            continue;
        }
        if i > 0
            && text[..i].ends_with(|c: char| {
                c.is_ascii_alphanumeric() || matches!(c, '=' | '/' | '?' | '&' | '_' | '-')
            })
        {
            continue;
        }
        ensure!(found.is_none(), "剪贴板里有多个链接，请单独复制一个链接。");
        let candidate = text[i..]
            .split(|c: char| c.is_whitespace() || "，。！？、；【】《》“”「」（）<>\"".contains(c))
            .next()
            .unwrap_or_default()
            .trim_end_matches(['.', ',', '\'', '!', ';']);
        let candidate = if candidate.ends_with(')') && !candidate.contains('(') {
            &candidate[..candidate.len() - 1]
        } else {
            candidate
        };
        found = Some(candidate);
    }
    found.context("请先复制一条链接或 X 博主的 @账号。")
}

fn source(raw: &str) -> Result<(String, String)> {
    ensure!(
        raw.len() <= 4096 && !raw.chars().any(char::is_control),
        "链接过长或包含无效字符"
    );
    let mut u = Url::parse(raw.trim()).context("请输入完整的 HTTP(S) 链接")?;
    public(&u)?;
    u.set_fragment(None);
    if let Some(article) = wechat::canonical(&u) {
        let url = article.to_string();
        return Ok((url.clone(), url));
    }
    if let Some(note) = douyin::canonical(&u) {
        let url = note.to_string();
        return Ok((url.clone(), url));
    }
    if matches!(
        u.host_str(),
        Some("x.com" | "twitter.com" | "www.x.com" | "www.twitter.com" | "mobile.twitter.com")
    ) {
        let parts: Vec<_> = u.path().trim_matches('/').split('/').collect();
        if let [handle, "status", id] = parts.as_slice() {
            if !handle.is_empty()
                && handle
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'_')
                && !id.is_empty()
                && id.bytes().all(|c| c.is_ascii_digit())
            {
                return Ok((
                    format!("https://x.com/{handle}/status/{id}"),
                    format!("x:{id}"),
                ));
            }
        }
    }
    let url: String = u.into();
    Ok((url.clone(), url))
}

fn directory(root: &Path) -> PathBuf {
    root.join("archive-queue")
}

fn path(root: &Path, id: &str) -> Result<PathBuf> {
    ensure!(key(id), "无效的排队编号");
    Ok(directory(root).join(format!("{id}.json")))
}

fn read(path: &Path) -> Result<Job> {
    let mut data = Vec::new();
    fs::File::open(path)?
        .take(16 * 1024 + 1)
        .read_to_end(&mut data)?;
    ensure!(data.len() <= 16 * 1024, "排队记录过大");
    let job: Job = serde_json::from_slice(&data)?;
    let (url, mut identity) = source(&job.url)?;
    // Before 0.8, WeChat share parameters were part of the queue key.
    // Keep old jobs readable and never turn a legacy pending job into an automatic fetch.
    let wx = wechat::canonical(&Url::parse(&job.url)?);
    if wx.is_some() && job.state != State::WechatQueued && digest(job.url.as_bytes()) == job.id {
        identity = job.url.clone();
    }
    if job.state == State::WechatQueued {
        ensure!(wx.is_some() && job.url == url && job.profile.is_none(), "无效的公众号任务");
    }
    let dy = douyin::canonical(&Url::parse(&job.url)?);
    if job.state == State::DouyinQueued {
        ensure!(dy.is_some() && job.url == url && job.profile.is_none(), "无效的抖音图文任务");
    }
    if let Some(p) = &job.profile {
        ensure!(
            profile_handle(&url).as_deref() == Some(p.handle.as_str())
                && matches!(p.limit, 5 | 10 | 20 | 40)
                && job.state != State::Pending
                && job.snapshot_id.is_none(),
            "博主任务无效"
        );
        identity = profile_identity(&p.handle);
    } else {
        ensure!(job.state != State::ProfileQueued, "缺少博主资料");
    }
    ensure!(
        path.file_stem().and_then(|s| s.to_str()) == Some(job.id.as_str())
            && digest(identity.as_bytes()) == job.id,
        "排队记录与链接不匹配"
    );
    Ok(job)
}

pub fn enqueue(root: &Path, raw: &str) -> Result<Job> {
    enqueue_with_limit(root, raw, 40)
}

pub(crate) fn enqueue_with_limit(root: &Path, raw: &str, limit: usize) -> Result<Job> {
    let (mut url, mut identity) = if let Some(name) = raw.trim().strip_prefix('@') {
        ensure!(valid_handle(name), "请输入有效的 X 博主账号");
        source(&format!("https://x.com/{name}"))?
    } else {
        source(raw)?
    };
    let parsed = Url::parse(&url)?;
    let article = wechat::is_host(&parsed);
    if article {
        ensure!(wechat::canonical(&parsed).is_some(), "请复制微信公众号文章的完整链接");
    }
    let dy_note = douyin::canonical(&parsed).is_some();
    let profile = if let Some(handle) = profile_handle(&url) {
        ensure!(
            matches!(limit, 5 | 10 | 20 | 40),
            "请选择 5、10、20 或 40 篇"
        );
        identity = profile_identity(&handle);
        url = format!("https://x.com/{handle}");
        Some(Profile { handle, limit })
    } else {
        None
    };
    let job = Job {
        id: digest(identity.as_bytes()),
        url,
        queued_at: Utc::now().to_rfc3339(),
        state: if profile.is_some() {
            State::ProfileQueued
        } else if article {
            State::WechatQueued
        } else if dy_note {
            State::DouyinQueued
        } else {
            State::Pending
        },
        profile,
        report: None,
        reason: None,
        snapshot_id: None,
    };
    let path = path(root, &job.id)?;
    create_dir(&directory(root))?;
    let mut tmp = tempfile::NamedTempFile::new_in(directory(root))?;
    serde_json::to_writer(&mut tmp, &job)?;
    tmp.as_file().sync_all()?;
    match tmp.persist_noclobber(&path) {
        Ok(_) => Ok(job),
        Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists => read(&path),
        Err(e) => Err(e.error.into()),
    }
}

pub fn list_jobs(root: &Path) -> Result<Vec<Job>> {
    let entries = match fs::read_dir(directory(root)) {
        Ok(v) => v,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.into()),
    };
    let mut jobs = Vec::new();
    for e in entries {
        let e = e?;
        let p = e.path();
        if p.extension().and_then(|s| s.to_str()) == Some("json")
            && p.file_stem().and_then(|s| s.to_str()).is_some_and(key)
            && e.file_type()?.is_file()
        {
            jobs.push(read(&p)?);
        }
    }
    jobs.sort_by(|a, b| a.queued_at.cmp(&b.queued_at).then_with(|| a.id.cmp(&b.id)));
    Ok(jobs)
}

pub fn complete(root: &Path, id: &str, snapshot_id: &str) -> Result<()> {
    let path = path(root, id)?;
    let mut job = read(&path)?;
    ensure!(job.profile.is_none(), "博主任务由星藏桌面版处理");
    let summary: Summary =
        serde_json::from_slice(&fs::read(folder(root, snapshot_id)?.join("summary.json"))?)?;
    let same_source = source(&job.url)?.1 == source(&summary.url)?.1
        || (job.state == State::DouyinQueued
            && summary.kind == douyin::KIND
            && douyin::canonical(&Url::parse(&job.url)?).is_some()
            && douyin::canonical(&Url::parse(&summary.url)?).is_some());
    ensure!(same_source, "归档不是这条待办的来源");
    verify(root, snapshot_id)?;
    if job.state == State::Done {
        ensure!(
            job.snapshot_id.as_deref() == Some(snapshot_id),
            "待办已关联另一份归档"
        );
        return Ok(());
    }
    if job.state == State::WechatQueued {
        ensure!(summary.kind == wechat::KIND && summary.missing_images == 0, "公众号归档未完成");
    } else if job.state == State::DouyinQueued {
        ensure!(summary.kind == douyin::KIND, "抖音图文归档未完成");
    } else {
        ensure!(job.state == State::Pending, "请先让这条待办重新排队");
    }
    job.state = State::Done;
    job.snapshot_id = Some(snapshot_id.into());
    atomic(&path, &serde_json::to_vec(&job)?)
}

pub fn block(root: &Path, id: &str, reason: &str) -> Result<()> {
    let reason = reason.trim();
    ensure!(
        !reason.is_empty()
            && reason.chars().count() <= 160
            && !reason.chars().any(char::is_control),
        "原因须为 1–160 个单行字符"
    );
    let path = path(root, id)?;
    let mut job = read(&path)?;
    ensure!(job.state == State::Pending, "只能标记待处理的链接");
    job.state = State::Blocked;
    job.reason = Some(reason.into());
    atomic(&path, &serde_json::to_vec(&job)?)
}

pub fn retry(root: &Path, id: &str) -> Result<()> {
    retry_with_limit(root, id, None)
}

pub(crate) fn retry_with_limit(root: &Path, id: &str, limit: Option<usize>) -> Result<()> {
    let path = path(root, id)?;
    let mut job = read(&path)?;
    if matches!(
        job.state,
        State::Pending | State::ProfileQueued | State::WechatQueued | State::DouyinQueued
    ) {
        return Ok(());
    }
    ensure!(
        job.state == State::Blocked || job.profile.is_some(),
        "只能重试未完成的链接"
    );
    job.state = if let Some(profile) = job.profile.as_mut() {
        if let Some(limit) = limit {
            ensure!(
                matches!(limit, 5 | 10 | 20 | 40),
                "请选择 5、10、20 或 40 篇"
            );
            profile.limit = limit;
        }
        job.queued_at = Utc::now().to_rfc3339();
        job.report = None;
        State::ProfileQueued
    } else if wechat::canonical(&Url::parse(&job.url)?).is_some_and(|u| u.as_str() == job.url) {
        State::WechatQueued
    } else if douyin::canonical(&Url::parse(&job.url)?).is_some_and(|u| u.as_str() == job.url) {
        State::DouyinQueued
    } else {
        State::Pending
    };
    job.reason = None;
    atomic(&path, &serde_json::to_vec(&job)?)
}

// The OS releases this lock on exit. A killed worker leaves the queued task resumable.
fn browser_lock(root: &Path) -> Result<fs::File> {
    let lock = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(directory(root).join("profiles.lock"))?;
    lock.try_lock().context("另一项备份正在运行")?;
    Ok(lock)
}

pub fn run_wechat(root: &Path, id: &str) -> Result<Job> {
    let path = path(root, id)?;
    let _lock = browser_lock(root)?;
    let mut job = read(&path)?;
    ensure!(job.state == State::WechatQueued, "没有待备份的公众号文章");
    match capture(root, &job.url) {
        Ok(s) => {
            complete(root, id, &s.id)?;
            read(&path)
        }
        Err(e) => {
            job.state = State::Blocked;
            job.reason = Some(e.to_string().chars().take(300).collect());
            atomic(&path, &serde_json::to_vec(&job)?)?;
            Ok(job)
        }
    }
}

pub fn run_douyin(root: &Path, id: &str) -> Result<Job> {
    let path = path(root, id)?;
    let _lock = browser_lock(root)?;
    let mut job = read(&path)?;
    ensure!(job.state == State::DouyinQueued, "没有待备份的抖音图文");
    match capture(root, &job.url) {
        Ok(s) => {
            complete(root, id, &s.id)?;
            read(&path)
        }
        Err(e) => {
            job.state = State::Blocked;
            job.reason = Some(e.to_string().chars().take(300).collect());
            atomic(&path, &serde_json::to_vec(&job)?)?;
            Ok(job)
        }
    }
}

#[cfg(any(test, feature = "app"))]
pub(crate) fn run_profile(
    root: &Path,
    id: &str,
    backup: impl FnOnce(&Path, &str, usize) -> Result<String>,
) -> Result<Job> {
    let path = path(root, id)?;
    let _lock = browser_lock(root)?;
    let mut job = read(&path)?;
    let p = job.profile.as_ref().context("非博主任务")?;
    ensure!(job.state == State::ProfileQueued, "任务已处理");
    match backup(root, &p.handle, p.limit) {
        Ok(message) => {
            job.state = State::Done;
            job.report = Some(message);
        }
        Err(err) => {
            job.state = State::Blocked;
            job.reason = Some(err.to_string().chars().take(300).collect());
        }
    }
    atomic(&path, &serde_json::to_vec(&job)?)?;
    Ok(job)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_links_are_distinct_and_old_queue_records_still_load() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let root = tmp.path();
        let legacy_url = "https://x.com/Example";
        let old = enqueue(root, "https://example.org/post")?;
        let old_id = digest(legacy_url.as_bytes());
        let old_data = serde_json::json!({"id":old_id,"url":legacy_url,"queued_at":old.queued_at,"state":"pending"});
        fs::write(path(root, &old_id)?, serde_json::to_vec(&old_data)?)?;
        let first = enqueue_with_limit(
            root,
            shared_link("分享 https://x.com/Example/?s=21 主页")?,
            10,
        )?;
        assert_eq!(first.state, State::ProfileQueued);
        assert_eq!(first.profile.unwrap().limit, 10);
        assert_eq!(first.url, legacy_url);
        for raw in [
            "@EXAMPLE",
            "https://www.twitter.com/example",
            "https://mobile.x.com/EXAMPLE/",
        ] {
            assert_eq!(enqueue(root, shared_link(raw)?)?.id, first.id);
        }
        for raw in [
            "https://x.com/Example/status/123",
            "https://x.com/search?q=hello",
            "https://x.com/home",
            "https://x.com/i/bookmarks",
            "https://x.com/Example/media",
            "https://notx.com/Example",
            "https://x.com.evil.org/Example",
        ] {
            assert_eq!(enqueue(root, raw)?.state, State::Pending);
        }
        assert!(enqueue(root, "@bad!").is_err());
        assert!(enqueue_with_limit(root, "@one", 100).is_err());
        assert!(list_jobs(root)?
            .iter()
            .any(|j| j.id == old_id && j.profile.is_none()));
        assert!(run_profile(root, &old.id, |_, _, _| panic!()).is_err());
        Ok(())
    }

    #[test]
    fn profile_worker_serializes_and_preserves_retry_and_result() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let root = temp.path();
        let j = enqueue(root, "@one")?;
        let other = enqueue(root, "@two")?;
        let stopped = run_profile(root, &j.id, |root, handle, limit| {
            assert_eq!((handle, limit), ("one", 40));
            assert!(run_profile(root, &other.id, |_, _, _| panic!()).is_err());
            bail!("需要检查主页")
        })?;
        assert_eq!(stopped.state, State::Blocked);
        assert_eq!(stopped.reason.as_deref(), Some("需要检查主页"));
        assert!(run_profile(root, &j.id, |_, _, _| panic!()).is_err());
        retry(root, &j.id)?;
        let done = run_profile(root, &j.id, |_, _, _| Ok("新增 3 篇".into()))?;
        assert_eq!(done.state, State::Done);
        assert!(done.reason.is_none() && done.snapshot_id.is_none());
        assert_eq!(enqueue(root, "@One")?.report.as_deref(), Some("新增 3 篇"));
        retry(root, &j.id)?;
        assert_eq!(list_jobs(root)?[1].state, State::ProfileQueued);
        Ok(())
    }

    #[test]
    fn paste_keeps_only_one_public_link() {
        let tmp = tempfile::tempdir().unwrap();
        for text in [
            "",
            "分享文字",
            "file:///tmp/photo",
            "https://one.org https://two.org",
            "http://127.0.0.1/",
        ] {
            assert!(shared_link(text)
                .and_then(|s| enqueue(tmp.path(), s))
                .is_err());
        }
        assert!(list_jobs(tmp.path()).unwrap().is_empty());
        assert_eq!(
            shared_link("3.21 复制打开抖音，看看作品 https://v.douyin.com/abc/ 12/01").unwrap(),
            "https://v.douyin.com/abc/"
        );
        assert_eq!(
            shared_link("链接：https://b23.tv/abc。").unwrap(),
            "https://b23.tv/abc"
        );
        assert_eq!(
            shared_link("https://example.org/a_(b)?url=https://example.net").unwrap(),
            "https://example.org/a_(b)?url=https://example.net"
        );
        let text = " \nHTTPS://x.com/example/status/123?a=abc&s=20 \n";
        let job = enqueue(tmp.path(), shared_link(text).unwrap()).unwrap();
        assert_eq!(job.url, "https://x.com/example/status/123");
        assert_eq!(
            enqueue(tmp.path(), shared_link(text).unwrap()).unwrap().id,
            job.id
        );
        assert_eq!(list_jobs(tmp.path()).unwrap().len(), 1);
    }

    #[test]
    fn queue_is_local_deduplicated_and_validates_the_result() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().join("library");
        assert!(list_jobs(&root).unwrap().is_empty());
        for url in [
            "file:///tmp/post",
            "http://127.0.0.1/a",
            "https://name:pwd@example.org/",
            "https://example.org:8443/a",
        ] {
            assert!(enqueue(&root, url).is_err());
        }
        assert!(!root.exists());
        let job = enqueue(&root, "https://x.com/example/status/123?s=46#part").unwrap();
        let other = enqueue(&root, "https://twitter.com/renamed/status/123?a=demo").unwrap();
        assert_eq!(job.id, other.id);
        assert_eq!(job.url, "https://x.com/example/status/123");
        assert_eq!(job.queued_at, other.queued_at);
        assert!(!root.join("snapshots").exists());
        assert!(
            enqueue(&root, "https://example.org/post?part=1")
                .unwrap()
                .id
                != enqueue(&root, "https://example.org/post?part=2")
                    .unwrap()
                    .id
        );
        block(&root, &job.id, "需要正常登录").unwrap();
        assert_eq!(enqueue(&root, &job.url).unwrap().state, State::Blocked);
        retry(&root, &job.id).unwrap();
        let record = |url: &str, id: &str| {
            serde_json::json!({"source":"x","schemaVersion":3,"id":id,"url":url,"text":"Example original","author":{"handle":"example"},"comments":[]}).to_string()
        };
        let url = "https://x.com/example/status/777";
        let wrong = import(&root, url, &record(url, "777")).unwrap();
        assert!(complete(&root, &job.id, &wrong.id).is_err());
        assert!(complete(&root, &job.id, &"a".repeat(64)).is_err());
        let right = import(&root, &job.url, &record(&job.url, "123")).unwrap();
        complete(&root, &job.id, &right.id).unwrap();
        complete(&root, &job.id, &right.id).unwrap();
        let done = enqueue(&root, &job.url).unwrap();
        assert_eq!(done.state, State::Done);
        assert_eq!(done.snapshot_id.as_deref(), Some(right.id.as_str()));
        assert!(retry(&root, &job.id).is_err());
        assert_eq!(list_jobs(&root).unwrap().len(), 3);
    }

    #[test]
    fn wechat_links_canonicalize_retry_and_complete_only_with_matching_capture() -> Result<()> {
        let t=tempfile::tempdir()?;
        let root=t.path();
        let url="https://mp.weixin.qq.com/s/article_123?scene=23&subscene=4";
        let job=enqueue(root,url)?;
        assert_eq!(job.state,State::WechatQueued);
        assert_eq!(job.url,"https://mp.weixin.qq.com/s/article_123");
        assert_eq!(enqueue(root,"https://mp.weixin.qq.com/s/article_123?from=timeline")?.id,job.id);
        let legacy="https://mp.weixin.qq.com/s/article_123?scene=old";
        let legacy_id=digest(legacy.as_bytes());
        let old=serde_json::json!({"id":legacy_id,"url":legacy,"queued_at":job.queued_at,"state":"pending"});
        create_dir(&root.join("archive-queue"))?;
        fs::write(path(root,&legacy_id)?,serde_json::to_vec(&old)?)?;
        assert!(list_jobs(root)?.iter().any(|j|j.id==legacy_id&&j.state==State::Pending));
        let mut failed=serde_json::to_value(&job)?;
        failed["state"]="blocked".into();
        failed["reason"]="等待网页加载".into();
        fs::write(path(root,&job.id)?,serde_json::to_vec(&failed)?)?;
        retry(root,&job.id)?;
        assert_eq!(list_jobs(root)?.iter().find(|j|j.id==job.id).unwrap().state,State::WechatQueued);
        let raw=r#"<header><span id="activity-name">Article</span><span id="js_name">Writer</span><span id="publish_time">2026年12月22日 14:13</span></header><div id="js_content"><h2>Section</h2><p>Visible copy</p><table><tr><th>Key</th><td>Value</td></tr></table></div>"#;
        let wrong=import(root,"https://mp.weixin.qq.com/s/other",raw)?;
        assert!(complete(root,&job.id,&wrong.id).is_err());
        let good=import(root,&job.url,raw)?;
        assert_eq!(good.kind,wechat::KIND);
        complete(root,&job.id,&good.id)?;
        assert_eq!(enqueue(root,&job.url)?.snapshot_id,Some(good.id));
        Ok(())
    }

    #[test]
    fn douyin_share_and_note_links_queue_retry_and_complete() -> Result<()> {
        let t = tempfile::tempdir()?;
        let root = t.path();
        let share = "5.30 复制打开抖音，看看【Byron的图文作品】我曾一直以为变形记是一部荒诞小说。 https://v.douyin.com/UdG4Qdf8BdA/ :8pm kpq:/";
        let extracted = shared_link(share)?;
        assert_eq!(extracted, "https://v.douyin.com/UdG4Qdf8BdA/");
        let job = enqueue(root, extracted)?;
        assert_eq!(job.state, State::DouyinQueued);
        assert_eq!(job.url, "https://v.douyin.com/UdG4Qdf8BdA/");
        let mut failed = serde_json::to_value(&job)?;
        failed["state"] = "blocked".into();
        failed["reason"] = "等待网页加载".into();
        fs::write(path(root, &job.id)?, serde_json::to_vec(&failed)?)?;
        retry(root, &job.id)?;
        assert_eq!(
            list_jobs(root)?.iter().find(|j| j.id == job.id).unwrap().state,
            State::DouyinQueued
        );
        let raw = r#"<header><span id="dy_title">变形记读后感</span><span id="dy_author">Byron</span><span id="dy_published">2026-12-24 17:19:13</span></header><div id="dy_content"><p>我曾一直以为变形记是一部荒诞小说。</p></div>"#;
        let good = import(root, "https://www.douyin.com/note/7722797637762612938", raw)?;
        assert_eq!(good.kind, douyin::KIND);
        assert_eq!(good.category, "抖音图文");
        complete(root, &job.id, &good.id)?;
        assert_eq!(enqueue(root, extracted)?.snapshot_id, Some(good.id));
        Ok(())
    }
}
