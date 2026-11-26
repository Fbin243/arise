use crate::flow::{self, Target};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{App, AppHandle};

#[cfg(target_os = "macos")]
const MENU_BAR_ICON: tauri::image::Image<'static> =
    tauri::include_image!("icons/tray-template.png");

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TrayAction {
    OpenDashboard,
    OpenInBrowser,
    RestartDaemon,
    OpenLogs,
    Quit,
}

const ITEMS: [(&str, &str, TrayAction); 5] = [
    (
        "open-dashboard",
        "Open Dashboard",
        TrayAction::OpenDashboard,
    ),
    ("open-browser", "Open in Browser", TrayAction::OpenInBrowser),
    (
        "restart-daemon",
        "Restart daemon",
        TrayAction::RestartDaemon,
    ),
    ("open-logs", "Open logs", TrayAction::OpenLogs),
    ("quit", "Quit", TrayAction::Quit),
];

pub fn action_for(id: &str) -> Option<TrayAction> {
    ITEMS
        .iter()
        .find(|(item, _, _)| *item == id)
        .map(|(_, _, action)| *action)
}

fn dispatch(app: &AppHandle, action: TrayAction) {
    match action {
        TrayAction::OpenDashboard => flow::spawn(app, |app| flow::open(app, Target::Window)),
        TrayAction::OpenInBrowser => flow::spawn(app, |app| flow::open(app, Target::Browser)),
        TrayAction::RestartDaemon => flow::spawn(app, flow::restart_daemon),
        TrayAction::OpenLogs => flow::open_logs(app),
        TrayAction::Quit => app.exit(0),
    }
}

pub fn install(app: &App) -> tauri::Result<()> {
    let handle = app.handle();
    let menu = Menu::new(handle)?;
    for (id, label, action) in ITEMS {
        if action == TrayAction::Quit {
            menu.append(&PredefinedMenuItem::separator(handle)?)?;
        }
        menu.append(&MenuItem::with_id(handle, id, label, true, None::<&str>)?)?;
    }
    let mut builder = TrayIconBuilder::with_id("main")
        .tooltip(crate::config::product_name(
            app.config().product_name.as_deref(),
        ))
        .menu(&menu)
        .on_menu_event(|app, event| {
            if let Some(action) = action_for(event.id().as_ref()) {
                dispatch(app, action);
            }
        });
    #[cfg(target_os = "macos")]
    {
        builder = builder.icon(MENU_BAR_ICON.clone()).icon_as_template(true);
    }
    #[cfg(not(target_os = "macos"))]
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(handle)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn menu_ids_map_to_actions() {
        assert_eq!(
            action_for("open-dashboard"),
            Some(TrayAction::OpenDashboard)
        );
        assert_eq!(action_for("open-browser"), Some(TrayAction::OpenInBrowser));
        assert_eq!(
            action_for("restart-daemon"),
            Some(TrayAction::RestartDaemon)
        );
        assert_eq!(action_for("open-logs"), Some(TrayAction::OpenLogs));
        assert_eq!(action_for("quit"), Some(TrayAction::Quit));
        assert_eq!(action_for("other"), None);
    }

    #[test]
    fn menu_ids_are_unique() {
        let mut ids: Vec<&str> = ITEMS.iter().map(|(id, _, _)| *id).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), ITEMS.len());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn menu_bar_icon_is_a_transparent_monochrome_outline() {
        let icon = &MENU_BAR_ICON;
        assert_eq!((icon.width(), icon.height()), (36, 36));
        let (pixels, remainder) = icon.rgba().as_chunks::<4>();
        assert!(remainder.is_empty());
        assert_eq!(pixels.len(), 36 * 36);
        assert!(pixels.iter().all(|pixel| pixel[..3] == [0, 0, 0]));
        assert!(pixels.iter().any(|pixel| pixel[3] == 255));
        assert!(pixels.iter().any(|pixel| pixel[3] > 0 && pixel[3] < 255));
        assert!(pixels.iter().filter(|pixel| pixel[3] == 0).count() > pixels.len() / 2);
        for index in 0..36 {
            assert_eq!(pixels[index][3], 0);
            assert_eq!(pixels[35 * 36 + index][3], 0);
            assert_eq!(pixels[index * 36][3], 0);
            assert_eq!(pixels[index * 36 + 35][3], 0);
        }
        assert_eq!(pixels[9 * 36 + 9][3], 0);
    }
}
