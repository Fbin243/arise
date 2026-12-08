use crate::flow::{self, Shared, Target};
use crate::status::Status;
use tauri::{AppHandle, State, WebviewWindow};

#[tauri::command]
pub async fn reconnect(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    crate::update_access::authorize(&app, &window)?;
    tauri::async_runtime::spawn_blocking(move || flow::reconnect(&app))
        .await
        .map_err(|_| "desktop sign-in did not complete".to_string())?
}

#[tauri::command]
pub fn status(shared: State<Shared>) -> Status {
    shared.status.get()
}

#[tauri::command]
pub fn retry(app: AppHandle) {
    flow::spawn(&app, |app| flow::open(app, Target::Window));
}

#[tauri::command]
pub fn open_logs(app: AppHandle) {
    flow::open_logs(&app);
}
