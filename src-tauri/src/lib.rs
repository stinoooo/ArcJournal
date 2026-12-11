//! ArcJournal's desktop shell. The journal itself (and all of its encryption)
//! runs in the web view; this side only does what a page cannot: sign in with
//! Arcnode through the system browser, keep secrets in the OS credential store,
//! write backups to Documents, and update the app.
mod auth;
mod backups;
mod secrets;
mod updates;

use serde::Serialize;
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Manager, State, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;

type Res<T> = Result<T, String>;

/// The page is served from tauri://localhost (macOS, Linux) or
/// http://tauri.localhost (Windows). Exact host comparison, so
/// tauri.localhost.evil.example does not pass.
fn is_app_url(url: &Url) -> bool {
    match (url.scheme(), url.host_str()) {
        ("tauri", Some("localhost")) => true,
        ("http" | "https", Some("tauri.localhost")) => true,
        ("http", Some("localhost")) => cfg!(debug_assertions) && url.port() == Some(5173),
        _ => false,
    }
}

fn open_external(app: &AppHandle, url: &Url) {
    if url.scheme() == "https" {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

fn focus(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// The Electron builds kept their sign-in in <config>/ArcJournal/secrets,
/// encrypted with a key this app cannot read. After the first sign-in here it
/// is of no use, so it goes.
fn forget_electron_secrets() {
    if let Some(dir) = dirs::config_dir().map(|d| d.join("ArcJournal").join("secrets")) {
        let _ = std::fs::remove_dir_all(dir);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BridgeInfo {
    platform: &'static str,
    can_remember: bool,
}

#[tauri::command]
fn bridge_info() -> BridgeInfo {
    // The names Node uses, which the page already knows.
    let platform = match std::env::consts::OS {
        "windows" => "win32",
        "macos" => "darwin",
        other => other,
    };
    BridgeInfo {
        platform,
        can_remember: secrets::is_strong(),
    }
}

#[tauri::command]
async fn auth_sign_in(app: AppHandle, auth: State<'_, auth::Auth>) -> Res<bool> {
    auth.sign_in(|url| {
        app.opener()
            .open_url(url, None::<&str>)
            .map_err(|e| e.to_string())
    })
    .await?;
    forget_electron_secrets();
    Ok(true)
}

#[tauri::command]
fn auth_cancel(auth: State<'_, auth::Auth>) {
    auth.cancel();
}

#[tauri::command]
async fn auth_sign_out(auth: State<'_, auth::Auth>) -> Res<()> {
    auth.sign_out().await;
    Ok(())
}

#[tauri::command]
fn auth_signed_in(auth: State<'_, auth::Auth>) -> bool {
    auth.is_signed_in()
}

#[tauri::command]
async fn auth_access_token(auth: State<'_, auth::Auth>) -> Res<Option<String>> {
    auth.access_token().await
}

#[tauri::command]
fn vault_remember(user_id: String, payload: String) {
    if secrets::is_strong() {
        secrets::write(&secrets::vault_name(&user_id), &payload);
    }
}

#[tauri::command]
fn vault_recall(user_id: String) -> Option<String> {
    secrets::read(&secrets::vault_name(&user_id))
}

#[tauri::command]
fn vault_forget(user_id: String) {
    secrets::remove(&secrets::vault_name(&user_id));
}

#[tauri::command]
fn backup_write(name: String, json: String) -> Res<String> {
    Ok(backups::write(&backups::dir()?, &name, &json)?
        .to_string_lossy()
        .into_owned())
}

#[tauri::command]
fn backup_reveal(app: AppHandle, file: String) -> Res<()> {
    if let Some(file) = backups::within(&backups::dir()?, &file) {
        app.opener()
            .reveal_item_in_dir(file)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn update_check(app: AppHandle) {
    updates::check(&app);
}

#[tauri::command]
fn update_current(app: AppHandle) -> Option<updates::State> {
    updates::current(&app)
}

#[tauri::command]
fn update_install(app: AppHandle) {
    updates::install(&app);
}

pub fn run() {
    tauri::Builder::default()
        // First, so a second start only brings the running window forward.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            focus(app)
        }))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() & !StateFlags::VISIBLE)
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(auth::Auth::default())
        .manage(updates::Updates::default())
        .setup(|app| {
            let nav = app.handle().clone();
            let popup = app.handle().clone();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("ArcJournal")
                .inner_size(1200.0, 800.0)
                .min_inner_size(550.0, 600.0)
                .background_color(tauri::window::Color(11, 16, 32, 255))
                .theme(Some(tauri::Theme::Dark))
                // Shown once the page has loaded, so there is no blank frame.
                .visible(false)
                // Links open in the browser; the window never navigates away.
                .on_navigation(move |url| {
                    let ok = is_app_url(url);
                    if !ok {
                        open_external(&nav, url);
                    }
                    ok
                })
                .on_new_window(move |url, _| {
                    open_external(&popup, &url);
                    NewWindowResponse::Deny
                })
                .on_page_load(|window, payload| {
                    if payload.event() == PageLoadEvent::Finished {
                        let _ = window.show();
                    }
                })
                .build()?;
            updates::start(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            bridge_info,
            auth_sign_in,
            auth_cancel,
            auth_sign_out,
            auth_signed_in,
            auth_access_token,
            vault_remember,
            vault_recall,
            vault_forget,
            backup_write,
            backup_reveal,
            update_check,
            update_current,
            update_install,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ArcJournal");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_app_origin_is_navigable() {
        let ok = |s: &str| is_app_url(&Url::parse(s).unwrap());
        assert!(ok("tauri://localhost/index.html"));
        assert!(ok("http://tauri.localhost/index.html#/journal"));
        assert!(!ok("http://tauri.localhost.evil.example/"));
        assert!(!ok("https://backboard.arcnode.dev/account"));
        assert!(!ok("file:///C:/Windows/win.ini"));
        assert_eq!(ok("http://localhost:5173/"), cfg!(debug_assertions));
        assert!(!ok("http://localhost:8080/"));
    }
}
