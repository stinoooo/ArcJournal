fn main() {
    // Generates an allow-<command> permission per command, so the capability
    // in capabilities/main.json lists exactly what the window may call.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "bridge_info",
            "auth_sign_in",
            "auth_cancel",
            "auth_sign_out",
            "auth_signed_in",
            "auth_access_token",
            "vault_remember",
            "vault_recall",
            "vault_forget",
            "backup_write",
            "backup_reveal",
            "update_check",
            "update_current",
            "update_install",
        ]),
    ))
    .expect("failed to run tauri-build");
}
