use crate::{update_access, updater};
use tauri::{AppHandle, WebviewWindow};

#[tauri::command]
pub fn updater_status(app: AppHandle, window: WebviewWindow) -> Result<updater::Snapshot, String> {
    update_access::authorize(&app, &window)?;
    updater::snapshot(&app)
}

#[tauri::command]
pub fn updater_review(
    app: AppHandle,
    window: WebviewWindow,
    tag: Option<String>,
) -> Result<updater::Snapshot, String> {
    update_access::authorize(&app, &window)?;
    updater::start(&app, tag, None)
}

#[tauri::command]
pub fn updater_download(
    app: AppHandle,
    window: WebviewWindow,
    review_id: String,
) -> Result<updater::Snapshot, String> {
    update_access::authorize(&app, &window)?;
    updater::start(&app, None, Some(review_id))
}

#[tauri::command]
pub fn updater_cancel(app: AppHandle, window: WebviewWindow) -> Result<updater::Snapshot, String> {
    update_access::authorize(&app, &window)?;
    updater::cancel(&app)
}

#[tauri::command]
pub fn updater_install(
    app: AppHandle,
    window: WebviewWindow,
    review_id: String,
    confirmed: bool,
) -> Result<updater::Snapshot, String> {
    update_access::authorize(&app, &window)?;
    updater::install(&app, review_id, confirmed)
}
