use crate::config::Config;
use crate::flow::Shared;
use crate::health::{port_in_use, wait_for};
use crate::process;
use crate::update_archive::{checked, unpack};
use crate::update_network;
use crate::update_rpc::{call, control};
use crate::update_transaction::{write_private, Identity, Plan};
use crate::updater::Review;
use serde_json::json;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;
use tauri::{AppHandle, Manager};

pub fn application(executable: &Path) -> Result<PathBuf, String> {
    let executable = fs::canonicalize(executable).map_err(|error| error.to_string())?;
    let app = executable
        .parent()
        .and_then(Path::parent)
        .and_then(Path::parent)
        .ok_or("not an installed application")?;
    if !app.to_string_lossy().ends_with(".app")
        || app.join("Contents/MacOS/arise-desktop") != executable
    {
        return Err("not an installed application".into());
    }
    Ok(app.to_path_buf())
}

pub fn capable(config: &Config) -> Result<PathBuf, String> {
    if std::env::consts::OS != "macos" || tauri::is_dev() {
        return Err("installation is supported only in an installed macOS application".into());
    }
    let app = application(&std::env::current_exe().map_err(|error| error.to_string())?)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let uid = Command::new("/usr/bin/id")
            .arg("-u")
            .output()
            .map_err(|error| error.to_string())?;
        let uid = String::from_utf8_lossy(&uid.stdout)
            .trim()
            .parse::<u32>()
            .map_err(|_| "invalid application owner")?;
        if uid == 0 || fs::metadata(&app).map_err(|error| error.to_string())?.uid() != uid {
            return Err("application is not owned by the current non-root user".into());
        }
    }
    let parent = app.parent().ok_or("application has no parent")?;
    if config.home.starts_with(&app) || app.starts_with(&config.home) {
        return Err("application and data home must be separate".into());
    }
    writable(parent)?;
    Ok(app)
}

fn writable(parent: &Path) -> Result<(), String> {
    let probe = parent.join(format!(".arise-write-probe-{}", nonce()?));
    File::options()
        .create_new(true)
        .write(true)
        .open(&probe)
        .map_err(|_| "application directory is not writable")?;
    fs::remove_file(probe).map_err(|error| error.to_string())?;
    Ok(())
}

pub fn publish(config: &Config) -> Result<(), String> {
    let app = match capable(config) {
        Ok(app) => app,
        Err(_) => return Ok(()),
    };
    write_private(
        &config.home.join("state/desktop-updater.json"),
        &serde_json::to_vec(&json!({
            "protocol": 1, "shellPid": std::process::id(), "app": app, "install": true,
            "shellVersion": env!("CARGO_PKG_VERSION")
        }))
        .map_err(|error| error.to_string())?,
    )
}

pub fn nonce() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    File::open("/dev/urandom")
        .and_then(|mut file| file.read_exact(&mut bytes))
        .map_err(|error| error.to_string())?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

fn plan(config: &Config, app: PathBuf, review: &Review) -> Result<Plan, String> {
    let value = call(config, "version", None)?;
    if value["installation"]["kind"] != "desktop-sidecar"
        || value["installation"]["applyMechanism"] != "desktop"
        || value["installation"]["canApply"] != true
    {
        return Err("daemon did not validate the shell apply capability".into());
    }
    let nonce = nonce()?;
    let operation = format!("desktop-{nonce}");
    let work = app
        .parent()
        .ok_or("missing application parent")?
        .join(format!(".arise-update-{nonce}"));
    fs::create_dir(&work).map_err(|error| error.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&work, fs::Permissions::from_mode(0o700))
            .map_err(|error| error.to_string())?;
    }
    Ok(Plan {
        operation,
        nonce,
        phase: "prepared".into(),
        current: Identity {
            version: value["productVersion"]
                .as_str()
                .ok_or("missing daemon version")?
                .into(),
            build_id: value["buildId"]
                .as_str()
                .ok_or("missing daemon build identity")?
                .into(),
        },
        target: Identity {
            version: review.version.clone(),
            build_id: review.package.build_id.clone(),
        },
        home: fs::canonicalize(&config.home).map_err(|error| error.to_string())?,
        port: config.port,
        app,
        work,
        shell_pid: std::process::id(),
        candidate_pid: None,
        candidate_stamp: None,
        error: None,
    })
}

fn stop(config: &Config) -> Result<(), String> {
    let info = process::read_pidfile(config)
        .filter(|info| process::owned_by(info, std::process::id()))
        .ok_or("attached daemon is not owned by this shell")?;
    checked(
        Command::new("/bin/kill")
            .arg("-TERM")
            .arg(info.pid.to_string()),
    )?;
    if !wait_for(Duration::from_secs(30), || {
        !process::is_alive(info.pid) && !port_in_use(config.port)
    }) {
        return Err("owned daemon did not shut down cleanly; replacement refused".into());
    }
    Ok(())
}

fn dispatch(app: &AppHandle, config: &Config, plan: &mut Plan) -> Result<(), String> {
    control(config, "prepare", &plan.nonce)?;
    let marker = fs::read(plan.marker()).map_err(|error| error.to_string())?;
    let decision: serde_json::Value =
        serde_json::from_slice(&marker).map_err(|error| error.to_string())?;
    if decision["phase"] != "drained" || decision["nonce"] != plan.nonce {
        return Err("desktop preparation was cancelled".into());
    }
    control(config, "seal", &plan.nonce)?;
    plan.persist("stopping")?;
    stop(config)?;
    plan.persist("drained")?;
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
    app.exit(0);
    Ok(())
}

pub fn begin(app: &AppHandle, review: Review, bytes: Vec<u8>) -> Result<(), String> {
    let shared = app.state::<Shared>();
    let _busy = shared
        .begin()
        .ok_or("another shell lifecycle action is running")?;
    let config = shared.config.as_ref().map_err(Clone::clone)?;
    if !crate::updater::owned(app) {
        return Err("attached daemon is not owned by this shell".into());
    }
    let application = capable(config)?;
    update_network::verify(&bytes, &review.package)?;
    let mut plan = plan(config, application, &review)?;
    unpack(&bytes, &plan.work.join("stage"))?;
    fs::copy(
        std::env::current_exe().map_err(|error| error.to_string())?,
        plan.work.join("helper"),
    )
    .map_err(|error| error.to_string())?;
    fs::copy(
        plan.app.join("Contents/MacOS/arise"),
        plan.work.join("home-worker"),
    )
    .map_err(|error| error.to_string())?;
    crate::update_launch::initialize(&plan)?;
    plan.persist("prepared")?;
    if let Err(error) = dispatch(app, config, &mut plan) {
        if crate::health::port_in_use(config.port) {
            control(config, "abort", &plan.nonce)?;
        }
        plan.persist("cancelled")?;
        if !crate::health::port_in_use(config.port) {
            crate::daemon::spawn_sidecar(app, config)?;
        }
        return Err(error);
    }
    Ok(())
}

pub fn cancel(config: &Config) -> Result<(), String> {
    let value: serde_json::Value = serde_json::from_slice(
        &fs::read(config.home.join("state/desktop-upgrade.json"))
            .map_err(|error| error.to_string())?,
    )
    .map_err(|_| "invalid desktop handoff")?;
    control(
        config,
        "cancel",
        value["nonce"].as_str().ok_or("missing handoff nonce")?,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn arbitrary_executable_paths_never_advertise_installation_support() {
        assert!(application(Path::new("/usr/bin/true")).is_err());
        assert!(application(Path::new("/missing/Arise.app/Contents/MacOS/arise-desktop")).is_err());
    }

    #[test]
    fn concurrent_status_checks_do_not_invalidate_a_writable_application_directory() {
        let root =
            std::env::temp_dir().join(format!("arise-write-{}", nonce().unwrap_or_default()));
        assert!(fs::create_dir(&root).is_ok());
        std::thread::scope(|scope| {
            let mut jobs = Vec::new();
            for _ in 0..16 {
                let root = &root;
                jobs.push(scope.spawn(move || writable(root)));
            }
            for job in jobs {
                assert!(job.join().is_ok_and(|result| result.is_ok()));
            }
        });
        assert!(fs::read_dir(&root).is_ok_and(|mut entries| entries.next().is_none()));
        assert!(fs::remove_dir(&root).is_ok());
    }
}
