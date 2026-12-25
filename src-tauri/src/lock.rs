//! Local app-lock password stored as salted iterated SHA-256 in the private library directory.
use crate::*;
use sha2::{Digest, Sha256};

const FILE: &str = "lock.json";
const ITERATIONS: u32 = 120_000;

#[derive(Deserialize, Serialize)]
struct LockRecord {
    version: u8,
    salt: String,
    iterations: u32,
    hash: String,
}

fn path(root: &Path) -> PathBuf {
    root.join(FILE)
}

fn read_record(root: &Path) -> Result<Option<LockRecord>> {
    let p = path(root);
    if !p.exists() {
        return Ok(None);
    }
    let bytes = fs::read(&p)?;
    let rec: LockRecord = serde_json::from_slice(&bytes).context("锁屏配置损坏")?;
    ensure!(
        rec.version == 1 && !rec.salt.is_empty() && rec.iterations >= 10_000 && rec.hash.len() == 64,
        "锁屏配置无效"
    );
    Ok(Some(rec))
}

fn random_salt() -> String {
    let mut buf = [0u8; 32];
    #[cfg(unix)]
    let ok = fs::File::open("/dev/urandom")
        .and_then(|mut f| std::io::Read::read_exact(&mut f, &mut buf))
        .is_ok();
    #[cfg(not(unix))]
    let ok = false;
    if !ok {
        let mut h = Sha256::new();
        h.update(Utc::now().timestamp_nanos_opt().unwrap_or_default().to_le_bytes());
        h.update(std::process::id().to_le_bytes());
        h.update(format!("{:p}", &buf).as_bytes());
        buf.copy_from_slice(&h.finalize());
    }
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

fn stretch(salt: &str, password: &str, iterations: u32) -> String {
    let mut h = Sha256::new();
    h.update(b"starfolio-lock-v1|");
    h.update(salt.as_bytes());
    h.update(b"|");
    h.update(password.as_bytes());
    let mut out = h.finalize();
    for _ in 1..iterations {
        let mut next = Sha256::new();
        next.update(out);
        next.update(salt.as_bytes());
        out = next.finalize();
    }
    out.iter().map(|b| format!("{b:02x}")).collect()
}

fn constant_eq(a: &str, b: &str) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.bytes().zip(b.bytes()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn is_enabled(root: &Path) -> Result<bool> {
    Ok(read_record(root)?.is_some())
}

pub fn verify(root: &Path, password: &str) -> Result<bool> {
    let Some(rec) = read_record(root)? else {
        return Ok(true);
    };
    let candidate = stretch(&rec.salt, password, rec.iterations);
    Ok(constant_eq(&candidate, &rec.hash))
}

pub fn set(root: &Path, current: Option<&str>, next: &str) -> Result<()> {
    let len = next.chars().count();
    ensure!((4..=64).contains(&len), "锁屏密码长度须为 4–64 位");
    if read_record(root)?.is_some() {
        let cur = current.unwrap_or_default();
        ensure!(verify(root, cur)?, "当前密码不正确");
    }
    let salt = random_salt();
    let hash = stretch(&salt, next, ITERATIONS);
    let rec = LockRecord {
        version: 1,
        salt,
        iterations: ITERATIONS,
        hash,
    };
    create_dir(root)?;
    atomic(&path(root), &serde_json::to_vec(&rec)?)
}

pub fn disable(root: &Path, current: &str) -> Result<()> {
    ensure!(read_record(root)?.is_some(), "未开启锁屏密码");
    ensure!(verify(root, current)?, "当前密码不正确");
    let p = path(root);
    if p.exists() {
        fs::remove_file(p)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lock_set_verify_change_and_disable() -> Result<()> {
        let t = tempfile::tempdir()?;
        let root = t.path();
        assert!(!is_enabled(root)?);
        assert!(verify(root, "anything")?);

        assert!(set(root, None, "123").is_err());
        set(root, None, "2026pass")?;
        assert!(is_enabled(root)?);
        assert!(verify(root, "2026pass")?);
        assert!(!verify(root, "wrong")?);

        // Changing requires current password
        assert!(set(root, Some("wrong"), "newpass99").is_err());
        set(root, Some("2026pass"), "newpass99")?;
        assert!(!verify(root, "2026pass")?);
        assert!(verify(root, "newpass99")?);

        // Disabling requires current password
        assert!(disable(root, "wrong").is_err());
        disable(root, "newpass99")?;
        assert!(!is_enabled(root)?);
        Ok(())
    }
}
