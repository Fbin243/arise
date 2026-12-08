use crate::config::Config;
use crate::daemon::{ensure_running, restart, Failure};
use crate::login::{frontend_login_target, request_login_url};
use crate::process::stop_owned_daemon;
use crate::status::{failed, publish, Reason, Status, StatusStore, Step};
use crate::window;
use std::fs;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;
use url::Url;

pub struct Shared {
    pub config: Result<Config, String>,
    pub status: StatusStore,
    pub local_url: Mutex<Option<Url>>,
    busy: AtomicBool,
}

pub struct Busy<'a>(&'a AtomicBool);

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

impl Shared {
    pub fn new(config: Result<Config, String>) -> Self {
        Self {
            config,
            status: StatusStore::new(),
            local_url: Mutex::new(None),
            busy: AtomicBool::new(false),
        }
    }

    pub fn begin(&self) -> Option<Busy<'_>> {
        self.busy
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .ok()
            .map(|_| Busy(&self.busy))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Target {
    Window,
    Browser,
}

fn show_local_page(app: &AppHandle, shared: &Shared) {
    let local = shared.local_url.lock().ok().and_then(|url| url.clone());
    if let Some(url) = local {
        window::navigate(app, url);
    }
}

fn config_of(shared: &Shared) -> Result<Config, Status> {
    shared
        .config
        .clone()
        .map_err(|detail| failed(Reason::SpawnError, detail, None))
}

fn login(app: &AppHandle, shared: &Shared, config: &Config) -> Result<Url, Status> {
    publish(
        app,
        &shared.status,
        Status::Starting {
            step: Step::LoggingIn,
        },
    );
    request_login_url(config)
        .map_err(|detail| failed(Reason::LoginError, detail, Some(config.port)))
}

fn prepare(app: &AppHandle, shared: &Shared, config: &Config) -> Result<Url, Status> {
    let report = |step: Step| publish(app, &shared.status, Status::Starting { step });
    ensure_running(app, config, &report).map_err(|failure| failure.into_status(config.port))?;
    login(app, shared, config)
}

fn deliver(app: &AppHandle, shared: &Shared, url: Url, target: Target) {
    match target {
        Target::Window => {
            let frontend = app
                .config()
                .build
                .dev_url
                .as_ref()
                .filter(|_| tauri::is_dev());
            let url = match frontend_login_target(url, frontend) {
                Ok(url) => url,
                Err(detail) => {
                    fail(app, shared, failed(Reason::LoginError, detail, None));
                    return;
                }
            };
            publish(app, &shared.status, Status::Ready);
            window::navigate(app, url);
            window::reveal(app);
        }
        Target::Browser => {
            publish(app, &shared.status, Status::Ready);
            let _ = app.opener().open_url(url.as_str(), None::<&str>);
        }
    }
}

fn fail(app: &AppHandle, shared: &Shared, status: Status) {
    publish(app, &shared.status, status);
    show_local_page(app, shared);
    window::reveal(app);
}

pub fn open(app: &AppHandle, target: Target) {
    let shared = app.state::<Shared>();
    let Some(_busy) = shared.begin() else { return };
    publish(
        app,
        &shared.status,
        Status::Starting {
            step: Step::Checking,
        },
    );
    let outcome = config_of(&shared).and_then(|config| prepare(app, &shared, &config));
    match outcome {
        Ok(url) => deliver(app, &shared, url, target),
        Err(status) => fail(app, &shared, status),
    }
}

pub fn restart_daemon(app: &AppHandle) {
    let shared = app.state::<Shared>();
    let Some(_busy) = shared.begin() else { return };
    publish(
        app,
        &shared.status,
        Status::Starting {
            step: Step::Restarting,
        },
    );
    show_local_page(app, &shared);
    window::reveal(app);
    let outcome = config_of(&shared).and_then(|config| {
        restart(&config).map_err(|failure: Failure| failure.into_status(config.port))?;
        login(app, &shared, &config)
    });
    match outcome {
        Ok(url) => deliver(app, &shared, url, Target::Window),
        Err(status) => fail(app, &shared, status),
    }
}

pub fn reconnect(app: &AppHandle) -> Result<(), String> {
    let shared = app.state::<Shared>();
    let _busy = shared
        .begin()
        .ok_or("desktop connection already in progress")?;
    let config = shared
        .config
        .as_ref()
        .map_err(|_| "daemon configuration unavailable")?;
    let url = request_login_url(config)?;
    deliver(app, &shared, url, Target::Window);
    Ok(())
}

pub fn open_logs(app: &AppHandle) {
    let shared = app.state::<Shared>();
    if let Ok(config) = &shared.config {
        let dir = config.logs_dir();
        let _ = fs::create_dir_all(&dir);
        let _ = app
            .opener()
            .open_path(dir.to_string_lossy().into_owned(), None::<&str>);
    }
}

pub fn shutdown(app: &AppHandle) {
    let shared = app.state::<Shared>();
    if let Ok(config) = &shared.config {
        stop_owned_daemon(config, std::process::id());
    }
}

pub fn spawn(app: &AppHandle, job: fn(&AppHandle)) {
    let handle = app.clone();
    std::thread::spawn(move || job(&handle));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_one_flow_runs_at_a_time() {
        let shared = Shared::new(Err("none".to_string()));
        let first = shared.begin();
        assert!(first.is_some());
        assert!(shared.begin().is_none());
        drop(first);
        assert!(shared.begin().is_some());
    }
}
