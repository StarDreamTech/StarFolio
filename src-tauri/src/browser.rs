//! Local EgoLite bridge shared by desktop queue jobs and explicit CLI captures.
use crate::*;
use std::process::{Command, Stdio};
use std::sync::Mutex;

static BUSY: Mutex<()> = Mutex::new(());

pub fn executable() -> Option<PathBuf> {
    let executable = dirs::home_dir()?.join(".local/bin/ego-browser");
    executable.is_file().then_some(executable)
}

pub fn run(source: &str, unavailable: &'static str) -> Result<String> {
    let _guard = BUSY.try_lock().map_err(|_| anyhow::anyhow!("已有备份任务在运行"))?;
    let exe = executable().context("请安装 EgoLite 后重新排队，或导入本地文件")?;
    let mut child = Command::new(exe)
        .arg("nodejs")
        .stdin(Stdio::piped())
        .stderr(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    child.stdin.take().unwrap().write_all(source.as_bytes())?;
    let output = child.wait_with_output()?;
    ensure!(output.status.success(), "EgoLite 未能完成读取，请确认浏览器正在运行");
    // EgoLite 2.3.1 forwards console.log to stderr. Do not expose diagnostics,
    // page content or other output to the queue, whichever stream the CLI uses.
    let data = [output.stdout, output.stderr];
    let data = data.iter()
        .filter_map(|stream| std::str::from_utf8(stream).ok())
        .flat_map(str::lines)
        .find_map(|line| line.strip_prefix("STARFOLIO_RESULT "))
        .context(unavailable)?;
    ensure!(data.len() <= 16 << 20, "本次备份超过 16 MiB");
    Ok(data.to_owned())
}
