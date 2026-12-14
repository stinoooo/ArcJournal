//! Small values kept by the operating system's credential store: the Arcnode
//! refresh token, and the journal key when the user chose to keep it unlocked.
//! Windows Credential Manager, the macOS keychain, or the Secret Service on Linux.
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex, OnceLock};

const SERVICE: &str = "dev.arcnode.arcjournal";

// Without a working credential store, secrets live only in memory: signing in
// lasts until the app closes instead of being written to disk in plaintext.
static MEMORY: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Default::default);

fn memory() -> std::sync::MutexGuard<'static, HashMap<String, String>> {
    MEMORY.lock().unwrap_or_else(|e| e.into_inner())
}

fn entry(name: &str) -> keyring::Result<keyring::Entry> {
    keyring::Entry::new(SERVICE, name)
}

/// True when secrets are protected by a real credential store. Windows and
/// macOS always have one; a Linux desktop may have no Secret Service running.
pub fn is_strong() -> bool {
    static STRONG: OnceLock<bool> = OnceLock::new();
    *STRONG.get_or_init(|| {
        if !cfg!(target_os = "linux") {
            return true;
        }
        entry("probe")
            .and_then(|e| e.set_password("ok").and_then(|_| e.delete_credential()))
            .is_ok()
    })
}

/// True when the value reached the credential store and survives a restart.
pub fn write(name: &str, value: &str) -> bool {
    let stored = is_strong() && entry(name).and_then(|e| e.set_password(value)).is_ok();
    if stored {
        memory().remove(name);
    } else {
        memory().insert(name.into(), value.into());
    }
    stored
}

pub fn read(name: &str) -> Option<String> {
    if let Some(v) = memory().get(name) {
        return Some(v.clone());
    }
    if !is_strong() {
        return None;
    }
    entry(name).and_then(|e| e.get_password()).ok()
}

pub fn remove(name: &str) {
    memory().remove(name);
    if let Ok(e) = entry(name) {
        let _ = e.delete_credential();
    }
}

/// The name a user's remembered journal key is stored under.
pub fn vault_name(user_id: &str) -> String {
    let id: String = user_id.chars().filter(|c| c.is_ascii_hexdigit()).collect();
    format!("journal-key-{id}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vault_names_keep_only_the_hex_user_id() {
        assert_eq!(vault_name("65f0c0ffee"), "journal-key-65f0c0ffee");
        assert_eq!(vault_name("../x\\65f0"), "journal-key-65f0");
    }
}
