#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod config;
mod credential;
mod daemon;
mod flow;
mod health;
mod login;
mod process;
mod status;
mod tray;
mod update_access;
mod update_archive;
mod update_commands;
#[cfg(feature = "desktop-update-e2e")]
mod update_e2e;
mod update_helper;
mod update_home;
mod update_install;
mod update_launch;
mod update_manifest;
mod update_network;
mod update_recovery;
mod update_release;
mod update_rpc;
mod update_transaction;
mod update_transport;
mod updater;
mod window;

use config::Config;
use flow::{Shared, Target};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::webview::NewWindowResponse;
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_opener::OpenerExt;
use url::Url;

fn open_external(app: &tauri::AppHandle, url: &Url) {
    if window::opens_externally(url) {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

fn create_window(app: &tauri::App) -> tauri::Result<()> {
    let shared = app.state::<Shared>();
    let origin = shared
        .config
        .as_ref()
        .ok()
        .and_then(|config| Url::parse(&config.origin()).ok());
    let navigation_handle = app.handle().clone();
    let new_window_handle = app.handle().clone();
    let dev_origin = app
        .config()
        .build
        .dev_url
        .clone()
        .filter(|_| tauri::is_dev());
    let main = WebviewWindowBuilder::new(
        app,
        window::MAIN_LABEL,
        WebviewUrl::App(window::startup_path(tauri::is_dev()).into()),
    )
    .title(config::product_name(app.config().product_name.as_deref()))
    .initialization_script("Object.defineProperty(window, '__ARISE_DESKTOP__', { value: true });")
    .initialization_script(include_str!("updater-bridge.js"))
    .inner_size(1280.0, 800.0)
    .min_inner_size(640.0, 480.0)
    .on_navigation(move |url| {
        let allowed = window::allows_navigation(url, origin.as_ref(), dev_origin.as_ref());
        if !allowed {
            open_external(&navigation_handle, url);
        }
        allowed
    })
    .on_new_window(move |url, _features| {
        open_external(&new_window_handle, &url);
        NewWindowResponse::Deny
    })
    .build()?;
    if let Ok(mut local) = shared.local_url.lock() {
        *local = main.url().ok();
    }
    Ok(())
}

fn main() -> Result<(), tauri::Error> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args
        .first()
        .is_some_and(|arg| arg == "--desktop-update-candidate")
        && (args.len() != 3
            || update_launch::enter(std::path::Path::new(&args[1]), &args[2]).is_err())
    {
        std::process::exit(1);
    }
    if let Some(path) = std::env::args()
        .skip(1)
        .collect::<Vec<_>>()
        .as_slice()
        .strip_prefix(&["--desktop-update-helper".to_string()])
    {
        if path.len() == 1 {
            if update_helper::run(std::path::Path::new(&path[0])).is_err() {
                std::process::exit(1);
            }
            return Ok(());
        }
    }
    if let Ok(config) = Config::from_env() {
        match update_recovery::startup(&config) {
            Ok(true) => return Ok(()),
            Ok(false) => {}
            Err(_) => std::process::exit(1),
        }
    }
    let started = AtomicBool::new(false);
    let builder = tauri::Builder::default();
    #[cfg(feature = "desktop-automation")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());
    let app = builder
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            window::reveal(app)
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Shared::new(Config::from_env()))
        .manage(updater::Store::new(env!("CARGO_PKG_VERSION").to_string()))
        .invoke_handler(tauri::generate_handler![
            commands::status,
            commands::retry,
            commands::reconnect,
            commands::open_logs,
            update_commands::updater_status,
            update_commands::updater_review,
            update_commands::updater_download,
            update_commands::updater_cancel,
            update_commands::updater_install
        ])
        .on_page_load(move |webview, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Finished
                && !started.swap(true, Ordering::SeqCst)
            {
                flow::spawn(webview.app_handle(), |app| flow::open(app, Target::Window));
            }
        })
        .setup(|app| {
            update_access::install(app)?;
            create_window(app)?;
            tray::install(app)?;
            #[cfg(feature = "desktop-update-e2e")]
            update_e2e::start(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())?;
    app.run(|app, event| match event {
        RunEvent::Exit => flow::shutdown(app),
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => window::reveal(app),
        _ => {}
    });
    Ok(())
}
