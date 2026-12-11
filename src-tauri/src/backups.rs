//! Before encrypting a 1.x journal, the app saves a full plaintext export to
//! Documents/ArcJournal backups. The migration only starts once the file is
//! really on disk, so it is read back and compared.
use std::path::{Path, PathBuf};

pub fn dir() -> Result<PathBuf, String> {
    dirs::document_dir()
        .map(|d| d.join("ArcJournal backups"))
        .ok_or_else(|| "No Documents folder to save the backup in".into())
}

/// The file name the page asked for, reduced to safe characters.
pub fn safe_name(name: &str) -> Result<String, String> {
    let safe: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || " ._-".contains(c) {
                c
            } else {
                '_'
            }
        })
        .take(120)
        .collect();
    if !safe.ends_with(".json") || safe.starts_with('.') {
        return Err("Backups are JSON files".into());
    }
    Ok(safe)
}

pub fn write(dir: &Path, name: &str, json: &str) -> Result<PathBuf, String> {
    let file = dir.join(safe_name(name)?);
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    std::io::Write::write_all(
        &mut options.open(&file).map_err(|e| e.to_string())?,
        json.as_bytes(),
    )
    .map_err(|e| e.to_string())?;
    if std::fs::read_to_string(&file).ok().as_deref() != Some(json) {
        return Err("The backup could not be verified".into());
    }
    Ok(file)
}

/// The backup at `file`, only if it really lies inside the backups folder.
pub fn within(dir: &Path, file: &str) -> Option<PathBuf> {
    let file = std::fs::canonicalize(file).ok()?;
    let dir = std::fs::canonicalize(dir).ok()?;
    (file.starts_with(&dir) && file != dir).then_some(file)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_reduced_to_safe_json_files() {
        assert_eq!(
            safe_name("ArcJournal 1.x backup 2026-12-11.json").unwrap(),
            "ArcJournal 1.x backup 2026-12-11.json"
        );
        assert_eq!(safe_name("a/../b.json").unwrap(), "a_.._b.json");
        assert!(safe_name("..\\..\\evil.json").is_err());
        assert!(safe_name("notes.txt").is_err());
        assert!(safe_name(".json").is_err());
    }

    #[test]
    fn writes_verifies_and_only_reveals_files_inside_the_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("ArcJournal backups");
        let file = write(&dir, "b.json", "{\"a\":1}").unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "{\"a\":1}");
        assert!(within(&dir, file.to_str().unwrap()).is_some());
        let outside = tmp.path().join("other.json");
        std::fs::write(&outside, "{}").unwrap();
        assert!(within(&dir, outside.to_str().unwrap()).is_none());
        assert!(within(&dir, dir.join("..").join("other.json").to_str().unwrap()).is_none());
    }
}
