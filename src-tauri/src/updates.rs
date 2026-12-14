//! Automatic updates through the Tauri updater: latest.json on the GitHub
//! release, every download checked against the updater signing key.
//!
//! Updates download by themselves; the window shows progress and a button to
//! restart once one is ready. The state sent to the window keeps the shape the
//! Electron builds used: { version, status, percent?, ready?, action? }.
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_updater::{Update, UpdaterExt};

const CHECK_EVERY: Duration = Duration::from_secs(6 * 60 * 60);

#[derive(Clone, Serialize, PartialEq, Debug)]
pub struct State {
    pub version: String,
    pub status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub percent: Option<u8>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub ready: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action: Option<&'static str>,
}

#[derive(Default)]
pub struct Updates {
    state: Mutex<Option<State>>,
    staged: Mutex<Option<(Update, Vec<u8>)>>,
    busy: AtomicBool,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Whole percent, or None while the size is unknown.
pub fn percent(received: u64, total: Option<u64>) -> Option<u8> {
    total
        .filter(|t| *t > 0)
        .map(|t| ((received.min(t) * 100) / t) as u8)
}

fn set(app: &AppHandle, next: Option<State>) {
    *lock(&app.state::<Updates>().state) = next.clone();
    if let Some(s) = next {
        let _ = app.emit("update-available", s);
    }
}

pub fn current(app: &AppHandle) -> Option<State> {
    lock(&app.state::<Updates>().state).clone()
}

/// Looks for an update and downloads it. Does nothing in development builds,
/// or while a check is already running.
pub fn check(app: &AppHandle) {
    if cfg!(debug_assertions) {
        return;
    }
    if app.state::<Updates>().busy.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = download(&app).await {
            eprintln!("[updates] {e}");
            if current(&app).is_some_and(|s| s.status == "downloading") {
                *lock(&app.state::<Updates>().state) = None;
            }
        }
        app.state::<Updates>().busy.store(false, Ordering::SeqCst);
    });
}

async fn download(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let Some(update) = app.updater()?.check().await? else {
        return Ok(());
    };
    let version = update.version.clone();
    if current(app).is_some_and(|s| s.version == version && s.ready) {
        return Ok(());
    }
    set(
        app,
        Some(State {
            version: version.clone(),
            status: "downloading",
            percent: Some(0),
            ready: false,
            action: None,
        }),
    );
    let mut received = 0u64;
    let mut shown = Some(0u8);
    let bytes = update
        .download(
            |chunk, total| {
                received += chunk as u64;
                let p = percent(received, total);
                if p != shown {
                    shown = p;
                    set(
                        app,
                        Some(State {
                            version: version.clone(),
                            status: "downloading",
                            percent: p,
                            ready: false,
                            action: None,
                        }),
                    );
                }
            },
            || {},
        )
        .await?;
    *lock(&app.state::<Updates>().staged) = Some((update, bytes));
    set(
        app,
        Some(State {
            version,
            status: "ready",
            percent: None,
            ready: true,
            action: Some("restart"),
        }),
    );
    Ok(())
}

/// Installs the downloaded update and restarts into it. On Windows the
/// installer takes over and the app exits.
pub fn install(app: &AppHandle) {
    let Some((update, bytes)) = lock(&app.state::<Updates>().staged).take() else {
        return;
    };
    match update.install(bytes) {
        Ok(()) => app.restart(),
        Err(e) => {
            set(app, None);
            app.dialog()
                .message(format!(
                    "The update could not be installed ({e}). ArcJournal tries again later."
                ))
                .title("ArcJournal")
                .kind(MessageDialogKind::Error)
                .show(|_| {});
        }
    }
}

/// Checks ten seconds after start, then every six hours.
pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(10)).await;
        loop {
            check(&app);
            tokio::time::sleep(CHECK_EVERY).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn progress_is_whole_percent_and_capped() {
        assert_eq!(percent(0, Some(200)), Some(0));
        assert_eq!(percent(101, Some(200)), Some(50));
        assert_eq!(percent(300, Some(200)), Some(100));
        assert_eq!(percent(10, None), None);
        assert_eq!(percent(10, Some(0)), None);
    }

    #[test]
    fn state_keeps_the_shape_the_banner_reads() {
        let ready = State {
            version: "3.0.0".into(),
            status: "ready",
            percent: None,
            ready: true,
            action: Some("restart"),
        };
        assert_eq!(
            serde_json::to_value(ready).unwrap(),
            serde_json::json!({ "version": "3.0.0", "status": "ready", "ready": true, "action": "restart" })
        );
        let busy = State {
            version: "3.0.0".into(),
            status: "downloading",
            percent: Some(5),
            ready: false,
            action: None,
        };
        assert_eq!(
            serde_json::to_value(busy).unwrap(),
            serde_json::json!({ "version": "3.0.0", "status": "downloading", "percent": 5 })
        );
    }
}
