use crate::config::Config;
use crate::update_transaction::Plan;
use std::fs::File;
use std::path::Path;
use std::process::{Command, Stdio};

fn pending(config: &Config, app: &Path) -> Result<Option<Plan>, String> {
    let marker = config.home.join("state/desktop-upgrade.json");
    if marker.exists() {
        let value: serde_json::Value =
            serde_json::from_slice(&std::fs::read(marker).map_err(|error| error.to_string())?)
                .map_err(|_| "invalid desktop recovery marker")?;
        let work = value["work"]
            .as_str()
            .ok_or("missing desktop recovery directory")?;
        return Plan::load(&Path::new(work).join("plan.json")).map(Some);
    }
    let mut found = None;
    for entry in std::fs::read_dir(app.parent().ok_or("missing application parent")?)
        .map_err(|error| error.to_string())?
    {
        let entry = entry.map_err(|error| error.to_string())?;
        if !entry
            .file_name()
            .to_string_lossy()
            .starts_with(".arise-update-")
        {
            continue;
        }
        let Ok(plan) = Plan::load(&entry.path().join("plan.json")) else {
            continue;
        };
        if plan.home == config.home
            && plan.port == config.port
            && plan.app == app
            && !matches!(
                plan.phase.as_str(),
                "committed" | "rolled-back" | "cancelled"
            )
        {
            if found.is_some() {
                return Err(
                    "multiple unfinished desktop transactions require reconciliation".into(),
                );
            }
            found = Some(plan);
        }
    }
    Ok(found)
}

pub fn startup(config: &Config) -> Result<bool, String> {
    let config = Config {
        home: if config.home.exists() {
            std::fs::canonicalize(&config.home).map_err(|error| error.to_string())?
        } else {
            config.home.clone()
        },
        port: config.port,
    };
    let executable = std::env::current_exe().map_err(|error| error.to_string())?;
    let Ok(app) = crate::update_install::application(&executable) else {
        return Ok(false);
    };
    let Some(plan) = pending(&config, &app)? else {
        return Ok(false);
    };
    if plan.home != config.home || plan.port != config.port || plan.app != app {
        return Err("recovery marker belongs to a different data home or port".into());
    }
    if matches!(
        plan.phase.as_str(),
        "committed" | "rolled-back" | "cancelled"
    ) {
        return Ok(false);
    }
    if crate::process::is_alive(plan.shell_pid) {
        return Ok(false);
    }
    let lock = File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(plan.work.join("helper.lock"))
        .map_err(|error| error.to_string())?;
    if lock.try_lock().is_err() {
        return Ok(false);
    }
    drop(lock);
    let log = File::options()
        .create(true)
        .append(true)
        .open(plan.work.join("helper.log"))
        .map_err(|error| error.to_string())?;
    Command::new(plan.work.join("helper"))
        .arg("--desktop-update-helper")
        .arg(plan.work.join("plan.json"))
        .stdin(Stdio::null())
        .stdout(log.try_clone().map_err(|error| error.to_string())?)
        .stderr(log)
        .spawn()
        .map_err(|error| error.to_string())?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn absent_marker_does_not_intercept_normal_startup() {
        let config = Config {
            home: std::env::temp_dir().join(format!("arise-no-recovery-{}", std::process::id())),
            port: 1,
        };
        assert_eq!(startup(&config), Ok(false));
    }

    #[test]
    fn interrupted_home_rename_is_found_without_a_marker() {
        use crate::update_transaction::Identity;
        use std::fs;
        let root = std::env::temp_dir().join(format!("arise-discovery-{}", std::process::id()));
        assert!(fs::create_dir_all(&root).is_ok());
        let root = fs::canonicalize(root).unwrap_or_default();
        let nonce = "f".repeat(64);
        let work = root.join(format!(".arise-update-{nonce}"));
        assert!(fs::create_dir(&work).is_ok());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert!(fs::set_permissions(&work, fs::Permissions::from_mode(0o700)).is_ok());
        }
        let mut plan = Plan {
            operation: format!("desktop-{nonce}"),
            nonce,
            phase: "restoring".into(),
            current: Identity {
                version: "1.0.0".into(),
                build_id: "old".into(),
            },
            target: Identity {
                version: "2.0.0".into(),
                build_id: "new".into(),
            },
            home: root.join("data"),
            port: 1,
            app: root.join("Arise.app"),
            work,
            shell_pid: 0,
            candidate_pid: None,
            candidate_stamp: None,
            error: None,
        };
        assert!(plan.persist("restoring").is_ok());
        assert!(fs::rename(&plan.home, root.join("failed-home")).is_ok());
        let config = Config {
            home: plan.home.clone(),
            port: 1,
        };
        assert!(!plan.marker().exists());
        assert!(pending(&config, &plan.app)
            .is_ok_and(|found| found.is_some_and(|value| value.phase == "restoring")));
        assert!(fs::remove_dir_all(root).is_ok());
    }
}
