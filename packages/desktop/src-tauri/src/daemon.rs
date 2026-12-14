use crate::config::{augment_path, user_home, Config};
use crate::health::{is_healthy, port_in_use, post_bearer, wait_for, START_BUDGET};
use crate::status::{failed, Reason, Status, Step};
use std::env;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::time::Duration;
use tauri::AppHandle;
use tauri_plugin_shell::process::CommandEvent;
use tauri_plugin_shell::ShellExt;

const SIDECAR: &str = "arise";
const RESTART_DOWN_WAIT: Duration = Duration::from_secs(8);

#[derive(Debug, PartialEq, Eq)]
pub enum Failure {
    PortBusy,
    Spawn(String),
    Timeout,
    Login(String),
}

impl Failure {
    pub fn into_status(self, port: u16) -> Status {
        match self {
            Failure::PortBusy => failed(
                Reason::PortBusy,
                format!("Port {port} is used by another program. Set ARISE_PORT to a free port and start Arise again."),
                Some(port),
            ),
            Failure::Spawn(detail) => failed(Reason::SpawnError, detail, Some(port)),
            Failure::Timeout => failed(
                Reason::Timeout,
                "The daemon did not answer within 30 seconds. Open the logs for details.",
                Some(port),
            ),
            Failure::Login(detail) => failed(Reason::LoginError, detail, Some(port)),
        }
    }
}

pub fn sidecar_env(config: &Config, app_pid: u32, path: Option<&str>) -> Vec<(String, String)> {
    let mut vars = vec![
        (
            "ARISE_HOME".to_string(),
            config.home.to_string_lossy().into_owned(),
        ),
        ("ARISE_PORT".to_string(), config.port.to_string()),
        ("ARISE_PARENT_PID".to_string(), app_pid.to_string()),
        ("ARISE_PARENT_START_ID".to_string(), String::new()),
    ];
    let augmented = augment_path(path, user_home().as_deref());
    vars.push(("PATH".to_string(), augmented));
    vars
}

fn append_log(config: &Config, text: &[u8]) {
    if let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(config.sidecar_log())
    {
        let _ = file.write_all(text);
    }
}

pub fn spawn_sidecar(app: &AppHandle, config: &Config) -> Result<(), String> {
    crate::update_install::publish(config)?;
    fs::create_dir_all(config.logs_dir())
        .map_err(|error| format!("cannot create {}: {error}", config.logs_dir().display()))?;
    let mut command = app
        .shell()
        .sidecar(SIDECAR)
        .map_err(|error| format!("the arise sidecar is missing: {error}"))?
        .args(["daemon"]);
    for (name, value) in sidecar_env(config, std::process::id(), env::var("PATH").ok().as_deref()) {
        command = command.env(name, value);
    }
    let (mut events, _child) = command
        .spawn()
        .map_err(|error| format!("cannot start the arise sidecar: {error}"))?;
    let log = config.clone();
    tauri::async_runtime::spawn(async move {
        while let Some(event) = events.recv().await {
            match event {
                CommandEvent::Stdout(bytes) | CommandEvent::Stderr(bytes) => {
                    append_log(&log, &bytes)
                }
                CommandEvent::Error(message) => {
                    append_log(&log, format!("sidecar error: {message}\n").as_bytes())
                }
                CommandEvent::Terminated(payload) => append_log(
                    &log,
                    format!("sidecar exited with {:?}\n", payload.code).as_bytes(),
                ),
                _ => {}
            }
        }
    });
    Ok(())
}

pub fn ensure_running(
    app: &AppHandle,
    config: &Config,
    report: &dyn Fn(Step),
) -> Result<(), Failure> {
    let origin = config.origin();
    report(Step::Checking);
    if is_healthy(&origin) {
        report(Step::Attaching);
        return Ok(());
    }
    if port_in_use(config.port) {
        return Err(Failure::PortBusy);
    }
    report(Step::Spawning);
    spawn_sidecar(app, config).map_err(Failure::Spawn)?;
    report(Step::Waiting);
    if wait_for(START_BUDGET, || is_healthy(&origin)) {
        Ok(())
    } else {
        Err(Failure::Timeout)
    }
}

pub fn restart(config: &Config) -> Result<(), Failure> {
    let token = crate::credential::load(config).map_err(Failure::Login)?;
    let origin = config.origin();
    post_bearer(&format!("{origin}/api/restart"), &token).map_err(Failure::Login)?;
    wait_for(RESTART_DOWN_WAIT, || !is_healthy(&origin));
    if wait_for(START_BUDGET, || is_healthy(&origin)) {
        Ok(())
    } else {
        Err(Failure::Timeout)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn sidecar_env_carries_home_port_parent_and_an_extended_path() {
        let config = Config {
            home: PathBuf::from("/h"),
            port: 9100,
        };
        let vars = sidecar_env(&config, 4321, Some("/usr/bin"));
        let get = |name: &str| {
            vars.iter()
                .find(|(key, _)| key == name)
                .map(|(_, value)| value.clone())
        };
        assert_eq!(get("ARISE_HOME").as_deref(), Some("/h"));
        assert_eq!(get("ARISE_PORT").as_deref(), Some("9100"));
        assert_eq!(get("ARISE_PARENT_PID").as_deref(), Some("4321"));
        assert!(get("PATH").is_some_and(
            |path| path.starts_with("/usr/bin:") && path.contains("/opt/homebrew/bin")
        ));
    }

    #[test]
    fn sidecar_env_replaces_an_inherited_parent_identity() -> Result<(), Box<dyn std::error::Error>>
    {
        let config = Config {
            home: PathBuf::from("/h"),
            port: 9100,
        };
        let output = std::process::Command::new("/bin/sh")
            .args([
                "-c",
                "printf '%s\\n%s' \"$ARISE_PARENT_PID\" \"$ARISE_PARENT_START_ID\"",
            ])
            .env("ARISE_PARENT_PID", "1234")
            .env("ARISE_PARENT_START_ID", "utc:Mon Dec 14 00:39:47 2026")
            .envs(sidecar_env(&config, 4321, Some("/usr/bin")))
            .output()?;
        assert!(output.status.success());
        assert_eq!(String::from_utf8(output.stdout)?, "4321\n");
        Ok(())
    }

    #[test]
    fn port_busy_failure_names_the_port_and_the_fix() {
        match Failure::PortBusy.into_status(7777) {
            Status::Failed {
                reason,
                detail,
                port,
            } => {
                assert_eq!(reason, Reason::PortBusy);
                assert!(detail.contains("7777") && detail.contains("ARISE_PORT"));
                assert_eq!(port, Some(7777));
            }
            other => assert_eq!(other, Status::Ready),
        }
    }

    #[test]
    fn other_failures_map_to_their_reasons() {
        let reason = |failure: Failure| match failure.into_status(1) {
            Status::Failed { reason, .. } => Some(reason),
            _ => None,
        };
        assert_eq!(reason(Failure::Spawn("x".into())), Some(Reason::SpawnError));
        assert_eq!(reason(Failure::Timeout), Some(Reason::Timeout));
        assert_eq!(reason(Failure::Login("x".into())), Some(Reason::LoginError));
    }
}
