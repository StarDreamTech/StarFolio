use crate::*;
#[path = "updates.rs"]
mod updates;
use base64::{engine::general_purpose::STANDARD, Engine};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;
fn root(h: &AppHandle) -> Result<PathBuf> {
    Ok(h.path().app_local_data_dir()?.join("library"))
}
fn msg(e: anyhow::Error) -> String {
    format!("{e:#}")
}
#[tauri::command]
async fn catalog(h: AppHandle) -> Result<(String, Vec<Summary>), String> {
    let r = root(&h).map_err(msg)?;
    tauri::async_runtime::spawn_blocking(move || Ok((r.display().to_string(), list(&r)?)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(msg)
}
#[tauri::command]
fn folders(h: AppHandle) -> Result<folders::Folders, String> {
    folders::load(&root(&h).map_err(msg)?).map_err(msg)
}
#[tauri::command]
async fn edit_folders(h: AppHandle, change: folders::Edit) -> Result<folders::Folders, String> {
    let r = root(&h).map_err(msg)?;
    tauri::async_runtime::spawn_blocking(move || folders::edit(&r, change))
        .await
        .map_err(|e| e.to_string())?
        .map_err(msg)
}
#[tauri::command]
fn enqueue_url(h: AppHandle, url: String, limit: Option<usize>) -> Result<queue::Job, String> {
    queue::enqueue_with_limit(&root(&h).map_err(msg)?, &url, limit.unwrap_or(40)).map_err(msg)
}
#[tauri::command]
async fn enqueue_clipboard(h: AppHandle, limit: Option<usize>) -> Result<queue::Job, String> {
    #[cfg(desktop)]
    {
        let r = root(&h).map_err(msg)?;
        tauri::async_runtime::spawn_blocking(move || clipboard::enqueue(&r, limit.unwrap_or(40)))
            .await
            .map_err(|e| e.to_string())?
            .map_err(msg)
    }
    #[cfg(not(desktop))]
    {
        let _ = (h, limit);
        Err("请在「新建归档」中粘贴链接。".into())
    }
}
#[tauri::command]
async fn archive_queue(h: AppHandle) -> Result<Vec<queue::Job>, String> {
    let r = root(&h).map_err(msg)?;
    tauri::async_runtime::spawn_blocking(move || queue::list_jobs(&r))
        .await
        .map_err(|e| e.to_string())?
        .map_err(msg)
}
#[tauri::command]
fn retry_archive(h: AppHandle, id: String, limit: Option<usize>) -> Result<(), String> {
    queue::retry_with_limit(&root(&h).map_err(msg)?, &id, limit).map_err(msg)
}
#[tauri::command]
fn categorize(h: AppHandle, id: String, name: String) -> Result<(), String> {
    set_category(&root(&h).map_err(msg)?, &id, &name).map_err(msg)
}
#[tauri::command]
async fn import_file(h: AppHandle, url: String, content: String) -> Result<Summary, String> {
    let r = root(&h).map_err(msg)?;
    tauri::async_runtime::spawn_blocking(move || import(&r, &url, &content))
        .await
        .map_err(|e| e.to_string())?
        .map_err(msg)
}
#[tauri::command]
async fn review_again(h: AppHandle, id: String) -> Result<ai::Audit, String> {
    let r = root(&h).map_err(msg)?;
    tauri::async_runtime::spawn_blocking(move || recheck(&r, &id))
        .await
        .map_err(|e| e.to_string())?
        .map_err(msg)
}
#[derive(Serialize)]
struct View {
    html: String,
    css: String,
    site_css: String,
    source_url: String,
    translated: bool,
    audit: ai::Audit,
}
#[tauri::command]
async fn read(h: AppHandle, id: String, prefer_chinese: bool) -> Result<View, String> {
    let r = root(&h).map_err(msg)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut c = snapshot(&r, &id)?;
        let translated = prefer_chinese && translation::localize(&folder(&r, &id)?, &mut c);
        let css = fs::read_to_string(r.join("styles-private").join(site_css(&c.summary.site)))?;
        Ok(View {
            html: article(&c, true, translated)
                .replace(" src=\"images/", " data-local=\"")
                .replace(" src=\"../../avatars/objects/", " data-avatar=\""),
            css: BASE_CSS.into(),
            site_css: css,
            source_url: c.summary.url,
            translated,
            audit: c.audit,
        })
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(msg)
}
#[tauri::command]
fn style(h: AppHandle, id: String, css: String) -> Result<(), String> {
    (|| {
        ensure!(css.len() <= 64 * 1024, "样式超过 64 KiB");
        let r = root(&h)?;
        let path = folder(&r, &id)?.join("summary.json");
        let s: Summary = serde_json::from_slice(&fs::read(path)?)?;
        atomic(
            &r.join("styles-private").join(site_css(&s.site)),
            css.as_bytes(),
        )
    })()
    .map_err(msg)
}
#[tauri::command]
async fn image(h: AppHandle, id: String, name: String) -> Result<String, String> {
    let r = root(&h).map_err(msg)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (mime, b) = copy::image_bytes(&folder(&r, &id)?, &name)?;
        Ok(format!("data:image/{mime};base64,{}", STANDARD.encode(b)))
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(msg)
}
#[tauri::command]
async fn thumbnail(h: AppHandle, id: String) -> Result<Option<String>, String> {
    let r = root(&h).map_err(msg)?;
    tauri::async_runtime::spawn_blocking(move || preview::thumbnail(&r, &id))
        .await
        .map_err(|e| e.to_string())?
        .map_err(msg)
}
#[tauri::command]
async fn avatar_image(h: AppHandle, name: String) -> Result<String, String> {
    let r = root(&h).map_err(msg)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (m, b) = avatars::bytes(&r.join("avatars"), &name)?;
        Ok(format!("data:image/{m};base64,{}", STANDARD.encode(b)))
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(msg)
}
#[tauri::command]
async fn copy_article(
    h: AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    replies: bool,
    prefer_chinese: bool,
) -> Result<(usize, usize), String> {
    if window.label() != "main" {
        return Err("只能从阅读页复制".into());
    }
    let root = root(&h).map_err(msg)?;
    tauri::async_runtime::spawn_blocking(move || {
        let clip = copy::prepare(&root, &id, replies, prefer_chinese)?;
        let counts = (clip.images, clip.missing);
        clipboard::write(&window, clip)?;
        Ok(counts)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(msg)
}
#[tauri::command]
fn open_link(h: AppHandle, url: String) -> Result<(), String> {
    (|| {
        let u = Url::parse(&url)?;
        public(&u)?;
        h.opener().open_url(u.as_str(), None::<&str>)?;
        Ok(())
    })()
    .map_err(msg)
}
#[tauri::command]
async fn save_link(h: AppHandle, url: String, title: String) -> Result<Summary, String> {
    let r = root(&h).map_err(msg)?;
    tauri::async_runtime::spawn_blocking(move || media::save_link(&r, url, title))
        .await
        .map_err(|e| e.to_string())?
        .map_err(msg)
}
#[tauri::command]
async fn import_directory(h: AppHandle) -> Result<Option<String>, String> {
    #[cfg(desktop)]
    {
        use tauri_plugin_dialog::DialogExt;
        let r = root(&h).map_err(msg)?;
        tauri::async_runtime::spawn_blocking(move || {
            let Some(dir) = h
                .dialog()
                .file()
                .set_title("选择媒体收藏、X 博主目录或星藏资料集")
                .blocking_pick_folder()
            else {
                return Ok(None);
            };
            let src = dir.into_path()?;
            if src.join("media.json").is_file() {
                return Ok(Some(import_media(&r, &src)?));
            }
            if src.join("catalog.json").is_file() {
                let before = list(&r)?.len();
                let count = import_collection(&r, &src)?;
                let added = list(&r)?.len().saturating_sub(before);
                return Ok(Some(format!("已核对 {count} 条资料，新增 {added} 篇")));
            }
            let report = x_backup::import_blog(&r, &src)?;
            Ok(Some(format!(
                "@{} · 新增 {} 篇，已存在 {} 篇，{} 条回复，缺图 {} 处",
                report.handle, report.added, report.skipped, report.replies, report.missing_images
            )))
        })
        .await
        .map_err(|e| e.to_string())?
        .map_err(msg)
    }
    #[cfg(not(desktop))]
    {
        let _ = h;
        Err("目录导入仅适用于桌面版".into())
    }
}

#[tauri::command]
async fn import_profile(h: AppHandle, content: String) -> Result<x_backup::Report, String> {
    let r = root(&h).map_err(msg)?;
    tauri::async_runtime::spawn_blocking(move || x_backup::import_profile(&r, &content))
        .await
        .map_err(|e| e.to_string())?
        .map_err(msg)
}

#[tauri::command]
async fn run_wechat_job(h: AppHandle, id: String) -> Result<queue::Job, String> {
    let r = root(&h).map_err(msg)?;
    tauri::async_runtime::spawn_blocking(move || queue::run_wechat(&r, &id))
        .await
        .map_err(|e| e.to_string())?
        .map_err(msg)
}

#[tauri::command]
async fn run_douyin_job(h: AppHandle, id: String) -> Result<queue::Job, String> {
    let r = root(&h).map_err(msg)?;
    tauri::async_runtime::spawn_blocking(move || queue::run_douyin(&r, &id))
        .await
        .map_err(|e| e.to_string())?
        .map_err(msg)
}

#[tauri::command]
async fn run_profile_job(h: AppHandle, id: String) -> Result<queue::Job, String> {
    let r = root(&h).map_err(msg)?;
    tauri::async_runtime::spawn_blocking(move || queue::run_profile(&r, &id, profile::backup))
        .await
        .map_err(|e| e.to_string())?
        .map_err(msg)
}

#[tauri::command]
fn lock_status(h: AppHandle) -> Result<bool, String> {
    lock::is_enabled(&root(&h).map_err(msg)?).map_err(msg)
}

#[tauri::command]
async fn unlock_app(h: AppHandle, password: String) -> Result<bool, String> {
    let r = root(&h).map_err(msg)?;
    tauri::async_runtime::spawn_blocking(move || lock::verify(&r, &password))
        .await
        .map_err(|e| e.to_string())?
        .map_err(msg)
}

#[tauri::command]
async fn set_lock_password(
    h: AppHandle,
    current: Option<String>,
    password: String,
) -> Result<(), String> {
    let r = root(&h).map_err(msg)?;
    tauri::async_runtime::spawn_blocking(move || lock::set(&r, current.as_deref(), &password))
        .await
        .map_err(|e| e.to_string())?
        .map_err(msg)
}

#[tauri::command]
async fn disable_lock_password(h: AppHandle, current: String) -> Result<(), String> {
    let r = root(&h).map_err(msg)?;
    tauri::async_runtime::spawn_blocking(move || lock::disable(&r, &current))
        .await
        .map_err(|e| e.to_string())?
        .map_err(msg)
}

#[tauri::command]
fn open_bookmark(h: AppHandle) -> Result<(), String> {
    (|| {
        let dir = h.path().app_local_data_dir()?;
        create_dir(&dir)?;
        let path = dir.join("StarFolio-X.html");
        atomic(&path, include_bytes!("../../tools/x-bookmark.html"))?;
        h.opener()
            .open_path(path.to_string_lossy().into_owned(), None::<&str>)?;
        Ok(())
    })()
    .map_err(msg)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().plugin(tauri_plugin_opener::init());
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build());
    builder
        .invoke_handler(tauri::generate_handler![
            updates::app_info,
            updates::check_update,
            updates::install_update,
            catalog,
            categorize,
            folders,
            edit_folders,
            copy_article,
            review_again,
            enqueue_url,
            enqueue_clipboard,
            archive_queue,
            retry_archive,
            read,
            style,
            image,
            thumbnail,
            avatar_image,
            open_link,
            save_link,
            import_directory,
            import_profile,
            open_bookmark,
            run_profile_job,
            run_wechat_job,
            run_douyin_job,
            lock_status,
            unlock_app,
            set_lock_password,
            disable_lock_password,
            import_file
        ])
        .run(tauri::generate_context!())
        .expect("StarFolio startup failed")
}
