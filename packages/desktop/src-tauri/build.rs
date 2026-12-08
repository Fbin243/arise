use tauri_build::{AppManifest, Attributes};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let commands = AppManifest::new().commands(&[
        "status",
        "retry",
        "reconnect",
        "open_logs",
        "updater_status",
        "updater_review",
        "updater_download",
        "updater_cancel",
        "updater_install",
    ]);
    tauri_build::try_build(Attributes::new().app_manifest(commands))?;
    Ok(())
}
