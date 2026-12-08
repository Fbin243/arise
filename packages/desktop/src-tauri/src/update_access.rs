use crate::flow::Shared;
use crate::window;
use tauri::ipc::CapabilityBuilder;
use tauri::{AppHandle, Manager, WebviewWindow};
use url::Url;

pub fn allows(label: &str, url: &Url, origin: &Url) -> bool {
    label == window::MAIN_LABEL
        && url.username().is_empty()
        && url.password().is_none()
        && window::is_daemon_origin(url, Some(origin))
}

pub fn authorize(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
    let shared = app.state::<Shared>();
    let origin = shared
        .config
        .as_ref()
        .map_err(|_| "daemon configuration unavailable")?
        .origin();
    let origin = Url::parse(&origin).map_err(|_| "invalid daemon origin")?;
    let url = window.url().map_err(|_| "window URL unavailable")?;
    if !allows(window.label(), &url, &origin) {
        return Err("desktop updater is restricted to the configured dashboard window".into());
    }
    Ok(())
}

pub fn install(app: &tauri::App) -> tauri::Result<()> {
    let shared = app.state::<Shared>();
    if let Ok(config) = &shared.config {
        app.add_capability(
            CapabilityBuilder::new("desktop-updater")
                .window(window::MAIN_LABEL)
                .local(false)
                .remote(format!("{}/*", config.origin()))
                .permission("allow-reconnect")
                .permission("allow-updater-status")
                .permission("allow-updater-review")
                .permission("allow-updater-download")
                .permission("allow-updater-cancel")
                .permission("allow-updater-install"),
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_main_dashboard_on_the_configured_origin_can_invoke() {
        let origin = Url::parse("http://127.0.0.1:7777");
        assert!(origin.is_ok());
        if let Ok(origin) = origin {
            for value in [
                "https://127.0.0.1:7777/",
                "http://127.0.0.1:7778/",
                "http://localhost:7777/",
                "http://127.0.0.1.evil.test:7777/",
                "tauri://localhost/",
                "http://token@127.0.0.1:7777/",
            ] {
                assert!(!Url::parse(value)
                    .map(|url| allows("main", &url, &origin))
                    .unwrap_or(false));
            }
            assert!(allows("main", &origin, &origin));
            assert!(!allows("other", &origin, &origin));
        }
    }
}
