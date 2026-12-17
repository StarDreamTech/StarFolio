//! User organization lives outside the immutable snapshots. Folder names are
//! labels only and never become filesystem paths.
use crate::*;
use std::collections::BTreeMap;

#[derive(Default, Serialize, Deserialize, Debug, PartialEq)]
pub(crate) struct Folders {
    names: BTreeMap<String, String>,
    articles: BTreeMap<String, String>,
}

#[derive(Deserialize)]
#[cfg(any(feature = "app", test))]
#[serde(tag = "type", rename_all = "snake_case")]
pub(crate) enum Edit {
    Create {
        name: String,
        article: Option<String>,
    },
    Rename {
        id: String,
        name: String,
    },
    Remove {
        id: String,
    },
    Assign {
        article: String,
        id: Option<String>,
    },
}

pub(crate) fn load(root: &Path) -> Result<Folders> {
    match fs::read(root.join("folders.json")) {
        Ok(data) => serde_json::from_slice(&data).context("文件夹记录无法读取"),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Folders::default()),
        Err(e) => Err(e.into()),
    }
}

impl Folders {
    fn name(&self, raw: &str, except: Option<&str>) -> Result<String> {
        let name = raw.trim();
        ensure!(
            (1..=48).contains(&name.chars().count()) && !name.chars().any(char::is_control),
            "文件夹名需要 1 至 48 个字符，不能含控制字符"
        );
        ensure!(
            !matches!(name, "未分文件夹" | "全部文件夹"),
            "请换一个文件夹名"
        );
        ensure!(
            !self
                .names
                .iter()
                .any(|(id, n)| Some(id.as_str()) != except
                    && n.to_lowercase() == name.to_lowercase()),
            "已有同名文件夹"
        );
        Ok(name.to_owned())
    }
    fn assign(&mut self, root: &Path, article: String, target: Option<String>) -> Result<()> {
        ensure!(
            folder(root, &article)?.join("summary.json").is_file(),
            "归档不存在"
        );
        if let Some(id) = target {
            ensure!(self.names.contains_key(&id), "文件夹不存在");
            self.articles.insert(article, id);
        } else {
            self.articles.remove(&article);
        }
        Ok(())
    }
}

fn update(root: &Path, apply: impl FnOnce(&mut Folders) -> Result<()>) -> Result<Folders> {
    create_dir(root)?;
    let guard = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(root.join("folders.lock"))?;
    guard.lock()?;
    let mut data = load(root)?;
    apply(&mut data)?;
    atomic(
        &root.join("folders.json"),
        &serde_json::to_vec_pretty(&data)?,
    )?;
    Ok(data)
}

pub(crate) fn file_import(root: &Path, name: &str, ids: &[String]) -> Result<()> {
    update(root, |data| {
        let target = match data
            .names
            .iter()
            .find(|(_, v)| v.to_lowercase() == name.trim().to_lowercase())
        {
            Some((id, _)) => id.clone(),
            None => {
                let name = data.name(name, None)?;
                let id = digest(format!("{}|{}", Utc::now().to_rfc3339(), name).as_bytes());
                data.names.insert(id.clone(), name);
                id
            }
        };
        for article in ids {
            if !data.articles.contains_key(article) {
                data.assign(root, article.clone(), Some(target.clone()))?;
            }
        }
        Ok(())
    })?;
    Ok(())
}

#[cfg(any(feature = "app", test))]
pub(crate) fn edit(root: &Path, change: Edit) -> Result<Folders> {
    update(root, |data| {
        match change {
            Edit::Create { name, article } => {
                let name = data.name(&name, None)?;
                let id = digest(format!("{}|{}", Utc::now().to_rfc3339(), name).as_bytes());
                ensure!(!data.names.contains_key(&id), "请稍后再试");
                data.names.insert(id.clone(), name);
                if let Some(article) = article {
                    data.assign(root, article, Some(id))?
                }
            }
            Edit::Rename { id, name } => {
                ensure!(data.names.contains_key(&id), "文件夹不存在");
                let name = data.name(&name, Some(&id))?;
                data.names.insert(id, name);
            }
            Edit::Remove { id } => {
                ensure!(data.names.remove(&id).is_some(), "文件夹不存在");
                data.articles.retain(|_, current| *current != id);
            }
            Edit::Assign { article, id } => data.assign(root, article, id)?,
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use Edit::*;
    #[test]
    fn folders_are_persistent_and_do_not_change_snapshots() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let root = tmp.path();
        let a = "a".repeat(64);
        let dir = folder(root, &a)?;
        create_dir(&dir)?;
        fs::write(dir.join("summary.json"), b"original")?;
        assert_eq!(load(root)?, Folders::default());
        let state = edit(
            root,
            Create {
                name: "  Ideas ".into(),
                article: Some(a.clone()),
            },
        )?;
        let id = state.articles[&a].clone();
        assert_eq!(state.names[&id], "Ideas");
        assert_eq!(state, load(root)?);
        for bad in ["IDEAS", " ", "bad\nname", "未分文件夹", &"文".repeat(49)] {
            assert!(edit(
                root,
                Create {
                    name: bad.into(),
                    article: None
                }
            )
            .is_err());
        }
        assert!(edit(
            root,
            Assign {
                article: a.clone(),
                id: Some("invalid".into())
            }
        )
        .is_err());
        assert!(edit(
            root,
            Create {
                name: "new".into(),
                article: Some("../".into())
            }
        )
        .is_err());
        assert_eq!(state, load(root)?);
        edit(
            root,
            Rename {
                id: id.clone(),
                name: "灵感".into(),
            },
        )?;
        let second = edit(
            root,
            Create {
                name: "收藏".into(),
                article: None,
            },
        )?;
        assert_eq!(second.names[&second.articles[&a]], "灵感");
        let b = second.names.keys().find(|k| **k != id).unwrap().clone();
        edit(
            root,
            Assign {
                article: a.clone(),
                id: Some(b.clone()),
            },
        )?;
        assert_eq!(load(root)?.articles[&a], b);
        edit(
            root,
            Assign {
                article: a.clone(),
                id: None,
            },
        )?;
        assert!(load(root)?.articles.is_empty());
        edit(
            root,
            Assign {
                article: a.clone(),
                id: Some(id.clone()),
            },
        )?;
        edit(root, Remove { id })?;
        assert!(load(root)?.articles.is_empty());
        assert_eq!(load(root)?.names.len(), 1);
        assert_eq!(fs::read(dir.join("summary.json"))?, b"original");
        fs::write(root.join("folders.json"), b"corrupt")?;
        assert!(edit(root, Remove { id: b }).is_err());
        assert_eq!(fs::read(root.join("folders.json"))?, b"corrupt");
        Ok(())
    }
}
