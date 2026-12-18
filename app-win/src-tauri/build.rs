fn main() {
    let manifest = tauri_build::AppManifest::new().commands(&[
        "aitt_settings_bridge",
        "dialog_quick_capture_init",
        "dialog_quick_capture_submit",
        "dialog_quick_capture_open",
        "dialog_quick_capture_close",
        "dialog_sync_init",
        "dialog_sync_action",
        "dialog_first_run_init",
        "dialog_first_run_copy",
        "dialog_first_run_open_terminal",
        "dialog_first_run_skip",
        "dialog_fallback_init",
        "dialog_fallback_retry",
        "dialog_fallback_set_login",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("failed to run tauri-build");
}
