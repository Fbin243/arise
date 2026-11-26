use crate::flow::{self, Shared, Target};
use crate::status::Status;
use tauri::{AppHandle, State};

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
