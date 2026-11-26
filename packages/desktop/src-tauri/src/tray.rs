use crate::flow::{self, Target};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{App, AppHandle};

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
        .tooltip("Arise")
        .menu(&menu)
        .on_menu_event(|app, event| {
            if let Some(action) = action_for(event.id().as_ref()) {
                dispatch(app, action);
            }
        });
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
}
