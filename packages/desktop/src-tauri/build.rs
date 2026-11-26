use tauri_build::{AppManifest, Attributes};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let commands = AppManifest::new().commands(&["status", "retry", "open_logs"]);
    tauri_build::try_build(Attributes::new().app_manifest(commands))?;
    Ok(())
}
