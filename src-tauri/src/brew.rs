//! Upgrade only a Homebrew-managed bundle, using the same Cask as the initial install.
use anyhow::{ensure, Context, Result};
use std::{path::Path, process::Command};

const BREW: &str = "/opt/homebrew/bin/brew";
const CASK: &str = "stardreamtech/tap/starfolio";
const CHANNEL: &str =
    "https://raw.githubusercontent.com/StarDreamTech/homebrew-tap/main/Casks/starfolio.rb";

fn receipt(version: &str) -> String {
    format!("/opt/homebrew/Caskroom/starfolio/{version}/StarFolio.app")
}

fn bundle() -> Option<std::path::PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let app = exe.ancestors().nth(3)?;
    let expected = Path::new("/Applications/StarFolio.app");
    let home = dirs::home_dir()?.join("Applications/StarFolio.app");
    (app == expected || app == home).then(|| app.to_owned())
}

pub fn managed() -> bool {
    Path::new(BREW).is_file()
        && bundle().is_some_and(|app| {
            std::fs::canonicalize(receipt(env!("CARGO_PKG_VERSION")))
                .ok()
                .as_ref()
                == Some(&app)
        })
}

fn release(text: &str) -> Result<[u32; 3]> {
    let parts = text
        .split('.')
        .map(str::parse)
        .collect::<Result<Vec<_>, _>>()?;
    parts
        .try_into()
        .map_err(|_| anyhow::anyhow!("无效的稳定版版本号"))
}

fn available(cask: &str, current: &str) -> Result<Option<String>> {
    ensure!(
        cask.trim_start().starts_with("cask \"starfolio\" do"),
        "无法识别星藏 Cask"
    );
    let version = cask
        .lines()
        .find_map(|l| l.trim().strip_prefix("version \"")?.strip_suffix('"'))
        .context("安装源缺少版本号")?;
    Ok((release(version)? > release(current)?).then(|| version.to_owned()))
}

pub fn check() -> Result<Option<String>> {
    let output = Command::new("/usr/bin/curl")
        .args([
            "-q",
            "--fail",
            "--silent",
            "--show-error",
            "--max-time",
            "20",
            "--max-filesize",
            "65536",
            CHANNEL,
        ])
        .output()?;
    ensure!(
        output.status.success(),
        "暂时无法连接星空 Homebrew 安装源，请检查网络后重试"
    );
    available(
        std::str::from_utf8(&output.stdout)?,
        env!("CARGO_PKG_VERSION"),
    )
}

fn brew(args: &[&str]) -> Result<Vec<u8>> {
    let result = Command::new(BREW)
        .args(args)
        .env("PATH", "/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin")
        .env("HOMEBREW_NO_AUTO_UPDATE", "1")
        .env("HOMEBREW_NO_INSTALL_CLEANUP", "1")
        .env("HOMEBREW_NO_ANALYTICS", "1")
        .env("NONINTERACTIVE", "1")
        .output()?;
    ensure!(
        result.status.success(),
        "brew {} 失败，请在终端检查 Homebrew 网络及权限",
        args.join(" ")
    );
    Ok(result.stdout)
}

pub fn install(version: &str) -> Result<()> {
    ensure!(
        managed() && check()?.as_deref() == Some(version),
        "安装源或版本已变化，请重新检查"
    );
    let app = bundle().context("找不到星藏应用")?;
    brew(&["update"])?;
    let info: serde_json::Value =
        serde_json::from_slice(&brew(&["info", "--json=v2", "--cask", CASK])?)?;
    let c = &info["casks"][0];
    ensure!(
        c["full_token"] == CASK
            && c["installed"] == env!("CARGO_PKG_VERSION")
            && c["version"] == version,
        "本机 Homebrew 版本与提示不一致，请重新检查"
    );
    brew(&["upgrade", "--cask", CASK])?;
    ensure!(
        std::fs::canonicalize(receipt(version))? == app,
        "未找到新版本的安装记录"
    );
    for (key, expected) in [
        ("CFBundleIdentifier", crate::APP_ID),
        ("CFBundleShortVersionString", version),
    ] {
        let value = Command::new("/usr/bin/plutil")
            .args(["-extract", key, "raw", "-o", "-"])
            .arg(app.join("Contents/Info.plist"))
            .output()?;
        ensure!(
            value.status.success() && std::str::from_utf8(&value.stdout)?.trim() == expected,
            "升级后应用标识或版本不符，已取消重启"
        );
    }
    ensure!(
        Command::new("/usr/bin/codesign")
            .args(["--verify", "--deep", "--strict"])
            .arg(app)
            .status()?
            .success(),
        "应用签名完整性检查失败"
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tap_version_is_numeric_and_stable() {
        let c = "cask \"starfolio\" do\n  version \"0.10.1\"\nend";
        assert_eq!(available(c, "0.9.9").unwrap().as_deref(), Some("0.10.1"));
        assert!(available(c, "0.10.1").unwrap().is_none());
        assert!(available(c, "1.0.0").unwrap().is_none());
        assert!(available(&c.replace("0.10.1", "1.0.0-beta"), "0.3.0").is_err());
        assert!(available(&c.replace("starfolio", "other"), "0.3.0").is_err());
    }
}
