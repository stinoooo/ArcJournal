//! What ArcJournal 2.x (Electron) left on this computer. On Windows its
//! sign-in and remembered journal key move to the credential store, so nobody
//! has to sign in again after updating. macOS and Linux guard Electron's key
//! against other apps; there people sign in once more.
use crate::secrets;
use std::path::{Path, PathBuf};

/// <config>/ArcJournal, the Electron builds' userData folder.
fn dir() -> Option<PathBuf> {
    // A development build must not take the sign-in of the installed 2.x app.
    if cfg!(debug_assertions) {
        return None;
    }
    dirs::config_dir().map(|d| d.join("ArcJournal"))
}

/// Removes the 2.x sign-in, once it has been moved or replaced by a new one.
pub fn forget_secrets() {
    if let Some(dir) = dir() {
        let _ = std::fs::remove_dir_all(dir.join("secrets"));
    }
}

/// Moves the 2.x secrets to the credential store. They are only deleted when
/// every one of them arrived; otherwise the next sign-in removes them.
pub fn import_secrets() {
    let Some(dir) = dir().filter(|d| d.join("secrets").is_dir()) else {
        return;
    };
    match read_secrets(&dir) {
        Ok(found) => {
            // A secret this app already has is newer than the one 2.x left.
            let all = found
                .iter()
                .all(|(name, value)| secrets::read(name).is_some() || secrets::write(name, value));
            if all {
                forget_secrets();
            }
        }
        Err(e) => eprintln!("[2.x] the sign-in could not be moved: {e}"),
    }
}

/// The inner size and maximized state the 2.x window was closed with.
pub fn window_state() -> Option<(f64, f64, bool)> {
    parse_window_state(&std::fs::read(dir()?.join("window-state.json")).ok()?)
}

fn parse_window_state(json: &[u8]) -> Option<(f64, f64, bool)> {
    let v: serde_json::Value = serde_json::from_slice(json).ok()?;
    Some((
        v["width"].as_f64()?,
        v["height"].as_f64()?,
        v["maximized"].as_bool().unwrap_or(false),
    ))
}

/// Electron's safeStorage on Windows: each file is "v10", a 12-byte nonce and
/// AES-256-GCM output. The key is in `Local State`, protected by DPAPI for
/// this Windows user.
#[cfg(windows)]
fn read_secrets(dir: &Path) -> Result<Vec<(String, String)>, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};

    let read = |p: PathBuf| std::fs::read(&p).map_err(|e| format!("{}: {e}", p.display()));
    let state: serde_json::Value =
        serde_json::from_slice(&read(dir.join("Local State"))?).map_err(|e| e.to_string())?;
    let wrapped = STANDARD
        .decode(
            state["os_crypt"]["encrypted_key"]
                .as_str()
                .ok_or("no key in Local State")?,
        )
        .map_err(|e| e.to_string())?;
    let key = unprotect(wrapped.strip_prefix(b"DPAPI").ok_or("unknown key format")?)?;

    let mut found = Vec::new();
    for file in std::fs::read_dir(dir.join("secrets")).map_err(|e| e.to_string())? {
        let path = file.map_err(|e| e.to_string())?.path();
        let (Some(name), Some("bin")) = (
            path.file_stem().and_then(|s| s.to_str()),
            path.extension().and_then(|s| s.to_str()),
        ) else {
            continue;
        };
        found.push((name.to_string(), decrypt(&key, &read(path.clone())?)?));
    }
    Ok(found)
}

#[cfg(not(windows))]
fn read_secrets(_: &Path) -> Result<Vec<(String, String)>, String> {
    Err("not supported on this system".into())
}

#[cfg(windows)]
fn decrypt(key: &[u8], data: &[u8]) -> Result<String, String> {
    use aes_gcm::{aead::Aead, Aes256Gcm, KeyInit, Nonce};

    let body = data.strip_prefix(b"v10").ok_or("unknown secret format")?;
    if body.len() < 12 {
        return Err("secret is too short".into());
    }
    let (nonce, sealed) = body.split_at(12);
    let plain = Aes256Gcm::new_from_slice(key)
        .map_err(|e| e.to_string())?
        .decrypt(Nonce::from_slice(nonce), sealed)
        .map_err(|_| "secret did not decrypt")?;
    String::from_utf8(plain).map_err(|e| e.to_string())
}

#[cfg(windows)]
fn unprotect(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };
    let mut out = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    // SAFETY: `input` outlives the call and is only read. On success Windows
    // allocates `out`, which is copied once and then freed with LocalFree.
    unsafe {
        if CryptUnprotectData(
            &input,
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out,
        ) == 0
        {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let plain = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(out.pbData.cast());
        Ok(plain)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_2x_window_state() {
        let json = br#"{"x":10,"y":20,"width":1000,"height":700,"maximized":true}"#;
        assert_eq!(parse_window_state(json), Some((1000.0, 700.0, true)));
        assert_eq!(parse_window_state(b"{}"), None);
        assert_eq!(parse_window_state(b"not json"), None);
    }

    /// Writes the files the way Electron's safeStorage does, then reads them.
    #[cfg(windows)]
    #[test]
    fn reads_secrets_written_by_electron() {
        use aes_gcm::{aead::Aead, Aes256Gcm, KeyInit, Nonce};
        use base64::{engine::general_purpose::STANDARD, Engine};
        use windows_sys::Win32::Foundation::LocalFree;
        use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CRYPT_INTEGER_BLOB};

        let key = [7u8; 32];
        let wrapped = unsafe {
            let input = CRYPT_INTEGER_BLOB {
                cbData: 32,
                pbData: key.as_ptr() as *mut u8,
            };
            let mut out = CRYPT_INTEGER_BLOB {
                cbData: 0,
                pbData: std::ptr::null_mut(),
            };
            assert_ne!(
                CryptProtectData(
                    &input,
                    std::ptr::null(),
                    std::ptr::null(),
                    std::ptr::null(),
                    std::ptr::null(),
                    0,
                    &mut out
                ),
                0
            );
            let v = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
            LocalFree(out.pbData.cast());
            v
        };
        let tmp = tempfile::tempdir().unwrap();
        let state = serde_json::json!({ "os_crypt": { "encrypted_key": STANDARD.encode([b"DPAPI".as_slice(), &wrapped].concat()) } });
        std::fs::write(tmp.path().join("Local State"), state.to_string()).unwrap();
        std::fs::create_dir(tmp.path().join("secrets")).unwrap();
        let file = tmp.path().join("secrets").join("arcnode-session.bin");
        let sealed = Aes256Gcm::new_from_slice(&key)
            .unwrap()
            .encrypt(Nonce::from_slice(&[1; 12]), b"refresh-token".as_slice())
            .unwrap();
        let mut data = [b"v10".as_slice(), &[1; 12], &sealed].concat();
        std::fs::write(&file, &data).unwrap();
        assert_eq!(
            read_secrets(tmp.path()).unwrap(),
            [("arcnode-session".to_string(), "refresh-token".to_string())]
        );

        // A damaged file is an error, so the originals are kept.
        *data.last_mut().unwrap() ^= 1;
        std::fs::write(&file, &data).unwrap();
        assert!(read_secrets(tmp.path()).is_err());
    }
}
