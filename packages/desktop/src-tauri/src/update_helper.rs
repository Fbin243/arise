use crate::config::Config;
use crate::health::{port_in_use, wait_for};
use crate::process;
use crate::update_archive::checked;
use crate::update_rpc::call;
use crate::update_transaction::{self, Identity, Plan, Transaction};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Duration;

pub struct Native {
    pub plan: Plan,
    child: Option<std::process::Child>,
}

pub fn stamp(pid: u32) -> Option<String> {
    let output = Command::new("/bin/ps")
        .args(["-p", &pid.to_string(), "-o", "lstart=", "-o", "command="])
        .output()
        .ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).trim().to_string())
        .filter(|value| !value.is_empty())
}

impl Native {
    fn config(&self) -> Config {
        Config {
            home: self.plan.home.clone(),
            port: self.plan.port,
        }
    }

    fn log(&self) -> Result<File, String> {
        File::options()
            .create(true)
            .append(true)
            .open(self.plan.work.join("helper.log"))
            .map_err(|error| error.to_string())
    }

    fn stop_candidate(&mut self) -> Result<(), String> {
        crate::update_launch::cancel(&mut self.plan)?;
        let Some(pid) = self.plan.candidate_pid else {
            return crate::update_home::run(&self.plan, "check");
        };
        if !crate::update_launch::exited(pid) {
            if self.plan.candidate_stamp.is_none() || stamp(pid) != self.plan.candidate_stamp {
                return Err("candidate process ownership changed; refusing to stop it".into());
            }
            checked(Command::new("/bin/kill").arg("-TERM").arg(pid.to_string()))?;
        }
        if !wait_for(Duration::from_secs(30), || {
            let reaped = self
                .child
                .as_mut()
                .is_some_and(|child| child.try_wait().is_ok_and(|status| status.is_some()));
            (reaped || crate::update_launch::exited(pid))
                && !port_in_use(self.plan.port)
                && process::read_pidfile(&self.config())
                    .is_none_or(|info| !process::is_alive(info.pid))
        }) {
            return Err("candidate did not shut down; home restoration refused".into());
        }
        crate::update_home::run(&self.plan, "check")
    }

    fn expected(&self, restore: bool) -> &Identity {
        if restore {
            &self.plan.current
        } else {
            &self.plan.target
        }
    }
}

pub fn readiness(plan: &Plan, value: &Value, expected: &Identity) -> bool {
    let Some(boot) = value["bootId"].as_str() else {
        return false;
    };
    let proof = format!(
        "{:x}",
        Sha256::digest(format!("arise-upgrade-proof:{}:{boot}", plan.nonce))
    );
    value["phase"] == "maintenance"
        && value["operation"] == plan.operation
        && value["proof"] == proof
        && value["productVersion"] == expected.version
        && value["buildId"] == expected.build_id
        && value["assetsOk"] == true
        && value["integrity"] == "ok"
        && value["problems"].as_array().is_some_and(Vec::is_empty)
}

fn shell_matches(plan: &Plan, expected: &Identity) -> bool {
    let path = plan.home.join("state/desktop-updater.json");
    fs::symlink_metadata(&path)
        .ok()
        .filter(|metadata| metadata.is_file() && metadata.len() <= 4096)
        .and_then(|_| fs::read(path).ok())
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .is_some_and(|value| {
            value["shellPid"].as_u64() == plan.candidate_pid.map(u64::from)
                && value["shellVersion"] == expected.version
        })
}

impl Transaction for Native {
    fn checkpoint(&mut self, phase: &str) -> Result<(), String> {
        self.plan.persist(phase)
    }

    fn offline(&mut self) -> Result<(), String> {
        if !wait_for(Duration::from_secs(30), || {
            !process::is_alive(self.plan.shell_pid)
        }) {
            return Err("original shell is still running".into());
        }
        if port_in_use(self.plan.port)
            || process::read_pidfile(&self.config()).is_some_and(|info| process::is_alive(info.pid))
        {
            return Err("daemon is not offline; replacement refused".into());
        }
        crate::update_home::run(&self.plan, "check")
    }

    fn backup(&mut self) -> Result<(), String> {
        crate::update_home::run(&self.plan, "backup")
    }

    fn replace(&mut self) -> Result<(), String> {
        fs::rename(&self.plan.app, self.plan.work.join("previous.app"))
            .map_err(|error| error.to_string())?;
        fs::rename(self.plan.work.join("stage/Arise.app"), &self.plan.app)
            .map_err(|error| error.to_string())?;
        File::open(
            self.plan
                .app
                .parent()
                .ok_or("missing application directory")?,
        )
        .and_then(|file| file.sync_all())
        .map_err(|error| error.to_string())
    }

    fn launch(&mut self, _restore: bool) -> Result<(), String> {
        let launch = crate::update_launch::prepare(&mut self.plan)?;
        let child = Command::new(self.plan.app.join("Contents/MacOS/arise-desktop"))
            .arg("--desktop-update-candidate")
            .arg(self.plan.work.join("plan.json"))
            .arg(&launch.id)
            .env("ARISE_HOME", &self.plan.home)
            .env("ARISE_PORT", self.plan.port.to_string())
            .env_remove("ARISE_PARENT_PID")
            .stdin(Stdio::null())
            .stdout(self.log()?)
            .stderr(self.log()?)
            .spawn()
            .map_err(|error| error.to_string())?;
        let pid = child.id();
        self.child = Some(child);
        #[cfg(feature = "desktop-update-e2e")]
        if crate::config::test_crash_after_spawn()
            && !self.plan.work.join("spawn-crash-injected").exists()
        {
            crate::update_transaction::write_private(
                &self.plan.work.join("spawn-crash-injected"),
                b"before PID persistence",
            )?;
            std::process::exit(86);
        }
        let mut received = None;
        if !wait_for(Duration::from_secs(30), || {
            received = crate::update_launch::receipt(&self.plan, &launch)
                .ok()
                .flatten();
            received.is_some()
        }) {
            return Err("candidate launch handshake did not complete".into());
        }
        let receipt = received.ok_or("candidate did not register")?;
        if receipt.pid != pid || stamp(pid).as_deref() != Some(&receipt.stamp) {
            return Err("candidate launch process identity changed".into());
        }
        self.plan.candidate_pid = Some(pid);
        self.plan.candidate_stamp = Some(receipt.stamp);
        self.plan.persist(&self.plan.phase.clone())
    }

    fn ready(&mut self, restore: bool) -> Result<(), String> {
        if wait_for(Duration::from_secs(60), || {
            let owned = process::read_pidfile(&self.config()).is_some_and(|info| {
                info.parent == self.plan.candidate_pid && process::is_alive(info.pid)
            });
            owned
                && shell_matches(&self.plan, self.expected(restore))
                && call(&self.config(), "upgrade/readiness", None)
                    .is_ok_and(|value| readiness(&self.plan, &value, self.expected(restore)))
        }) {
            Ok(())
        } else {
            Err("candidate version/build or readiness verification failed".into())
        }
    }

    fn commit(&mut self) -> Result<(), String> {
        call(
            &self.config(),
            "upgrade/commit",
            Some(json!({
                "operation": self.plan.operation, "nonce": self.plan.nonce
            })),
        )
        .map(|_| ())
    }

    fn restore(&mut self) -> Result<(), String> {
        self.stop_candidate()?;
        crate::update_home::run(&self.plan, "restore")?;
        let previous = self.plan.work.join("previous.app");
        if previous.exists() {
            if self.plan.app.exists() {
                fs::rename(&self.plan.app, self.plan.work.join("failed.app"))
                    .map_err(|error| error.to_string())?;
            }
            fs::rename(previous, &self.plan.app).map_err(|error| error.to_string())?;
        }
        self.plan.candidate_pid = None;
        self.plan.candidate_stamp = None;
        for parent in [self.plan.app.parent(), self.plan.home.parent()] {
            File::open(parent.ok_or("missing recovery parent directory")?)
                .and_then(|file| file.sync_all())
                .map_err(|error| error.to_string())?;
        }
        self.plan.persist("restoring")
    }
}

pub fn run(path: &Path) -> Result<(), String> {
    let plan = Plan::load(path)?;
    let lock = File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(plan.work.join("helper.lock"))
        .map_err(|error| error.to_string())?;
    lock.try_lock()
        .map_err(|_| "another recovery helper is running")?;
    let mut native = Native { plan, child: None };
    let result = resume(&mut native);
    if let Err(error) = &result {
        native.plan.error = Some(error.clone());
        if native.plan.phase == "stopped" && !port_in_use(native.plan.port) {
            native.checkpoint("cancelled")?;
            native.launch(true)?;
        }
        let phase = native.plan.phase.clone();
        native.plan.persist(&phase)?;
    }
    result
}

fn resume(native: &mut Native) -> Result<(), String> {
    match native.plan.phase.as_str() {
        "committed" | "rolled-back" | "cancelled" => Ok(()),
        "prepared" => {
            native.offline()?;
            native.checkpoint("cancelled")?;
            native.launch(true)
        }
        "stopping" | "drained" | "stopped" | "backed-up" => update_transaction::run(native),
        "swapping" | "checking" | "restoring" => update_transaction::rollback(native),
        "committing" | "rollback-committing" | "recovery-required" => {
            let restore = native.plan.phase == "rollback-committing";
            let phase = if restore {
                "rollback-committing"
            } else {
                "committing"
            };
            let terminal = if restore { "rolled-back" } else { "committed" };
            if !port_in_use(native.plan.port) {
                native.checkpoint(phase)?;
                native.launch(restore)?;
                native.ready(restore)?;
            }
            let ready = call(&native.config(), "upgrade/readiness", None)?;
            let expected = native.expected(restore);
            let identity = ready["productVersion"] == expected.version
                && ready["buildId"] == expected.build_id;
            if identity && ready["phase"] == "running" {
                return native.checkpoint(terminal);
            }
            if !readiness(&native.plan, &ready, expected) {
                return Err(
                    "commit outcome cannot be reconciled; retained data will not be restored"
                        .into(),
                );
            }
            native.checkpoint(phase)?;
            native.commit()?;
            native.checkpoint(terminal)
        }
        _ => Err("unsupported recovery phase".into()),
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn isolated() -> Native {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let root = std::env::temp_dir().join(format!(
            "arise-helper-{}-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |value| value.as_nanos())
        ));
        assert!(fs::create_dir_all(&root).is_ok());
        let root = fs::canonicalize(root).unwrap_or_default();
        let nonce = "a".repeat(64);
        let work = root.join(format!(".arise-update-{nonce}"));
        let home = root.join("home");
        assert!(fs::create_dir(&work).is_ok());
        assert!(fs::create_dir(&home).is_ok());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert!(fs::set_permissions(&work, fs::Permissions::from_mode(0o700)).is_ok());
        }
        Native {
            plan: Plan {
                operation: format!("desktop-{nonce}"),
                nonce,
                phase: "stopped".into(),
                current: Identity {
                    version: "1.0.0".into(),
                    build_id: "old".into(),
                },
                target: Identity {
                    version: "2.0.0".into(),
                    build_id: "new".into(),
                },
                app: root.join("Arise.app"),
                home,
                work,
                port: 1,
                shell_pid: 2,
                candidate_pid: None,
                candidate_stamp: None,
                error: None,
            },
            child: None,
        }
    }

    #[test]
    fn interruption_after_spawn_adopts_and_stops_the_unrecorded_candidate() {
        let mut native = isolated();
        let root = native
            .plan
            .work
            .parent()
            .unwrap_or(Path::new(""))
            .to_path_buf();
        let launch = crate::update_launch::prepare(&mut native.plan);
        assert!(launch.is_ok());
        let Ok(launch) = launch else { return };
        let child = Command::new("/bin/sleep").arg("60").spawn();
        assert!(child.is_ok());
        let Ok(child) = child else { return };
        let pid = child.id();
        native.child = Some(child);
        let receipt = json!({"id":launch.id,"pid":pid,"stamp":stamp(pid)});
        assert!(crate::update_transaction::write_private(
            &native.plan.work.join(format!("launch-{}.json", launch.id)),
            &serde_json::to_vec(&receipt).unwrap_or_default(),
        )
        .is_ok());
        let recovered = Plan::load(&native.plan.work.join("plan.json"));
        assert!(recovered.is_ok_and(|plan| plan.candidate_pid.is_none()));
        assert!(native.stop_candidate().is_err());
        assert_eq!(native.plan.candidate_pid, Some(pid));
        assert!(native
            .child
            .as_mut()
            .is_some_and(|child| child.try_wait().is_ok_and(|status| status.is_some())));
        assert!(native.plan.home.is_dir());
        assert!(fs::remove_dir_all(root).is_ok());
    }

    #[test]
    fn missing_home_worker_refuses_backup_and_restoration_without_home_mutation() {
        let mut native = isolated();
        let root = native
            .plan
            .work
            .parent()
            .unwrap_or(Path::new(""))
            .to_path_buf();
        assert!(fs::write(native.plan.home.join("quest"), "pending prompt").is_ok());
        assert!(crate::update_launch::initialize(&native.plan).is_ok());
        assert!(native.backup().is_err());
        assert!(native.restore().is_err());
        assert_eq!(
            fs::read_to_string(native.plan.home.join("quest"))
                .ok()
                .as_deref(),
            Some("pending prompt")
        );
        assert!(!native.plan.work.join("home.tar.gz").exists());
        assert!(fs::remove_dir_all(root).is_ok());
    }

    #[test]
    fn private_plan_rejects_symlinks_public_modes_and_path_substitution() {
        let mut native = isolated();
        let root = native
            .plan
            .work
            .parent()
            .unwrap_or(Path::new(""))
            .to_path_buf();
        assert!(native.plan.persist("stopped").is_ok());
        let path = native.plan.work.join("plan.json");
        assert!(Plan::load(&path).is_ok());
        native.plan.candidate_pid = Some(2);
        assert!(fs::write(
            native.plan.home.join("state/desktop-updater.json"),
            r#"{"shellPid":2,"shellVersion":"1.0.0"}"#
        )
        .is_ok());
        assert!(shell_matches(&native.plan, &native.plan.current));
        assert!(!shell_matches(&native.plan, &native.plan.target));
        #[cfg(unix)]
        {
            use std::os::unix::fs::{symlink, PermissionsExt};
            let alias = native.plan.work.join("alias.json");
            assert!(symlink(&path, &alias).is_ok());
            assert!(Plan::load(&alias).is_err());
            assert!(fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).is_ok());
            assert!(Plan::load(&path).is_err());
            assert!(fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).is_ok());
        }
        native.plan.home = native.plan.work.clone();
        assert!(native.plan.persist("stopped").is_ok());
        assert!(Plan::load(&path).is_err());
        assert!(fs::remove_dir_all(root).is_ok());
    }
    #[test]
    fn candidate_readiness_requires_exact_identity_integrity_and_boot_proof() {
        let plan = Plan {
            operation: "desktop-test".into(),
            nonce: "n".repeat(64),
            phase: "checking".into(),
            current: Identity {
                version: "1.0.0".into(),
                build_id: "old".into(),
            },
            target: Identity {
                version: "2.0.0".into(),
                build_id: "new".into(),
            },
            home: "/isolated/home".into(),
            app: "/isolated/Arise.app".into(),
            work: "/isolated/work".into(),
            port: 1,
            shell_pid: 2,
            candidate_pid: None,
            candidate_stamp: None,
            error: None,
        };
        let proof = format!(
            "{:x}",
            Sha256::digest(format!("arise-upgrade-proof:{}:boot", plan.nonce))
        );
        let mut value = json!({ "bootId":"boot", "proof":proof, "phase":"maintenance",
            "operation":"desktop-test", "productVersion":"2.0.0", "buildId":"new",
            "integrity":"ok", "assetsOk":true, "problems":[] });
        assert!(readiness(&plan, &value, &plan.target));
        for (key, bad) in [
            ("buildId", json!("wrong")),
            ("proof", json!("wrong")),
            ("assetsOk", json!(false)),
            ("phase", json!("running")),
            ("problems", json!(["broken"])),
        ] {
            let original = value[key].clone();
            value[key] = bad;
            assert!(!readiness(&plan, &value, &plan.target));
            value[key] = original;
        }
    }
}
