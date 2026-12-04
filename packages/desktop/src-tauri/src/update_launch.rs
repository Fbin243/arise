use crate::update_helper::stamp;
use crate::update_transaction::{write_private, Plan};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::process::{Child, Command, ExitStatus};
use std::time::{Duration, Instant};

pub fn exited(pid: u32) -> bool {
    !crate::process::is_alive(pid)
        || Command::new("/bin/ps")
            .args(["-p", &pid.to_string(), "-o", "stat="])
            .output()
            .is_ok_and(|output| {
                output.status.success()
                    && String::from_utf8_lossy(&output.stdout)
                        .trim()
                        .starts_with('Z')
            })
}

pub fn stop_required(
    expected: Option<&str>,
    mut has_exited: impl FnMut() -> bool,
    actual: impl FnOnce() -> Option<String>,
) -> Result<bool, String> {
    if has_exited() {
        return Ok(false);
    }
    if expected.is_none() || actual().as_deref() != expected {
        if has_exited() {
            return Ok(false);
        }
        return Err("candidate process ownership changed; refusing to stop it".into());
    }
    Ok(true)
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Launch {
    pub id: String,
    pub operation: String,
    pub nonce: String,
    pub cancelled: bool,
    pub issued: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Receipt {
    pub id: String,
    pub pid: u32,
    pub stamp: String,
}

fn save(plan: &Plan, launch: &Launch) -> Result<(), String> {
    write_private(
        &plan.work.join("launch.json"),
        &serde_json::to_vec(launch).map_err(|error| error.to_string())?,
    )
}

fn load(plan: &Plan) -> Result<Launch, String> {
    let path = plan.work.join("launch.json");
    let metadata = fs::symlink_metadata(&path).map_err(|error| error.to_string())?;
    if !metadata.is_file() || metadata.len() > 4096 {
        return Err("invalid launch intent".into());
    }
    let launch: Launch =
        serde_json::from_slice(&fs::read(path).map_err(|error| error.to_string())?)
            .map_err(|_| "invalid launch intent")?;
    if launch.operation != plan.operation
        || launch.nonce != plan.nonce
        || launch.id.len() != 64
        || !launch.id.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err("launch intent is not bound to this transaction".into());
    }
    Ok(launch)
}

pub fn prepare(plan: &mut Plan) -> Result<Launch, String> {
    let launch = Launch {
        id: crate::update_install::nonce()?,
        operation: plan.operation.clone(),
        nonce: plan.nonce.clone(),
        cancelled: false,
        issued: true,
    };
    plan.candidate_pid = None;
    plan.candidate_stamp = None;
    plan.persist(&plan.phase.clone())?;
    save(plan, &launch)?;
    Ok(launch)
}

pub fn initialize(plan: &Plan) -> Result<(), String> {
    save(
        plan,
        &Launch {
            id: crate::update_install::nonce()?,
            operation: plan.operation.clone(),
            nonce: plan.nonce.clone(),
            cancelled: true,
            issued: false,
        },
    )
}

pub fn spawn(
    plan: &mut Plan,
    stdout: fs::File,
    stderr: fs::File,
) -> Result<(Launch, Child), String> {
    let mut command = Command::new(plan.app.join("Contents/MacOS/arise-desktop"));
    command
        .arg("--desktop-update-candidate")
        .arg(plan.work.join("plan.json"))
        .env("ARISE_HOME", &plan.home)
        .env("ARISE_PORT", plan.port.to_string())
        .env_remove("ARISE_PARENT_PID")
        .stdin(std::process::Stdio::null())
        .stdout(stdout)
        .stderr(stderr);
    let mut launch = prepare(plan)?;
    match command.arg(&launch.id).spawn() {
        Ok(child) => Ok((launch, child)),
        Err(error) => {
            launch.cancelled = true;
            launch.issued = false;
            save(plan, &launch)?;
            Err(format!("candidate spawn failed without a child: {error}"))
        }
    }
}

fn unacknowledged(plan: &Plan, launch: &Launch) -> Result<Launch, String> {
    let current = load(plan)?;
    if current.id != launch.id
        || !current.issued
        || plan.candidate_pid.is_some()
        || plan.candidate_stamp.is_some()
    {
        return Err("candidate does not match the unacknowledged launch".into());
    }
    Ok(current)
}

fn disarm_exited(
    plan: &Plan,
    launch: &Launch,
    child: &mut Child,
) -> Result<Option<ExitStatus>, String> {
    let Some(status) = child
        .try_wait()
        .map_err(|error| format!("cannot confirm candidate process status: {error}"))?
    else {
        return Ok(None);
    };
    let mut current = unacknowledged(plan, launch)?;
    current.cancelled = true;
    current.issued = false;
    save(plan, &current)?;
    Ok(Some(status))
}

fn stop_unregistered(plan: &Plan, launch: &Launch, child: &mut Child) -> Result<(), String> {
    if !unacknowledged(plan, launch)?.cancelled {
        return Err("candidate cancellation was not persisted; restoration refused".into());
    }
    let stopped = child.kill();
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        if disarm_exited(plan, launch, child)?.is_some() {
            return Ok(());
        }
        if let Err(error) = stopped {
            return Err(format!("cannot stop unregistered candidate: {error}"));
        }
        if Instant::now() >= deadline {
            return Err(
                "cannot confirm unregistered candidate shutdown; restoration refused".into(),
            );
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

fn check_child(plan: &Plan, launch: &Launch, child: &mut Child) -> Result<(), String> {
    if let Some(status) = disarm_exited(plan, launch, child)? {
        return Err(format!("candidate exited before registering ({status})"));
    }
    Ok(())
}

pub fn wait_for_receipt(
    plan: &Plan,
    launch: &Launch,
    child: &mut Child,
    timeout: Duration,
) -> Result<Receipt, String> {
    let deadline = Instant::now() + timeout;
    loop {
        check_child(plan, launch, child)?;
        if let Some(receipt) = receipt(plan, launch)? {
            if receipt.pid != child.id() || stamp(receipt.pid).as_deref() != Some(&receipt.stamp) {
                check_child(plan, launch, child)?;
                return Err("candidate launch process identity changed".into());
            }
            return Ok(receipt);
        }
        if Instant::now() >= deadline {
            return Err("candidate launch handshake did not complete".into());
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

pub fn receipt(plan: &Plan, launch: &Launch) -> Result<Option<Receipt>, String> {
    let path = plan.work.join(format!("launch-{}.json", launch.id));
    match fs::symlink_metadata(&path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Ok(metadata) if metadata.is_file() && metadata.len() <= 4096 => {}
        _ => return Err("uncertain candidate launch receipt".into()),
    }
    let receipt: Receipt =
        serde_json::from_slice(&fs::read(path).map_err(|error| error.to_string())?)
            .map_err(|_| "invalid candidate launch receipt")?;
    if receipt.id != launch.id || receipt.pid < 2 || receipt.stamp.is_empty() {
        return Err("invalid candidate process identity".into());
    }
    Ok(Some(receipt))
}

pub fn cancel(plan: &mut Plan, child: Option<&mut (Launch, Child)>) -> Result<(), String> {
    cancel_with_wait(plan, child, Duration::from_secs(30))
}

fn cancel_with_wait(
    plan: &mut Plan,
    tracked: Option<&mut (Launch, Child)>,
    timeout: Duration,
) -> Result<(), String> {
    if !plan.work.join("launch.json").exists() {
        return if plan.candidate_pid.is_some() {
            Ok(())
        } else {
            Err("candidate launch ownership is uncertain; restoration refused".into())
        };
    }
    let mut launch = load(plan)?;
    launch.cancelled = true;
    save(plan, &launch)?;
    if plan.candidate_pid.is_none() && launch.issued {
        let child = tracked
            .filter(|(issued, _)| issued.id == launch.id)
            .map(|(_, child)| child);
        if let Some(receipt) = cancellation_receipt(plan, &launch, child, timeout)? {
            plan.candidate_pid = Some(receipt.pid);
            plan.candidate_stamp = Some(receipt.stamp);
            plan.persist(&plan.phase.clone())?;
        }
    }
    Ok(())
}

fn cancellation_receipt(
    plan: &Plan,
    launch: &Launch,
    mut child: Option<&mut Child>,
    timeout: Duration,
) -> Result<Option<Receipt>, String> {
    let deadline = Instant::now() + timeout;
    loop {
        let status = match child.as_deref_mut() {
            Some(process) => disarm_exited(plan, launch, process)?,
            None => None,
        };
        if status.is_some() {
            return Ok(None);
        }
        if let Some(receipt) = receipt(plan, launch)? {
            if child
                .as_ref()
                .is_some_and(|process| process.id() != receipt.pid)
            {
                return Err("candidate receipt does not match the retained child".into());
            }
            return Ok(Some(receipt));
        }
        if Instant::now() >= deadline {
            if let Some(process) = child {
                stop_unregistered(plan, launch, process)?;
                return Ok(None);
            }
            return Err("issued candidate has not registered; restoration refused".into());
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

pub fn enter(path: &Path, id: &str) -> Result<(), String> {
    let plan = Plan::load(path)?;
    let launch = load(&plan)?;
    if !launch.issued || launch.id != id {
        return Err("candidate launch is not bound to an issued intent".into());
    }
    if std::env::current_exe().map_err(|error| error.to_string())?
        != plan.app.join("Contents/MacOS/arise-desktop")
    {
        return Err("candidate executable is not bound to this transaction".into());
    }
    let pid = std::process::id();
    let receipt = Receipt {
        id: id.into(),
        pid,
        stamp: stamp(pid).ok_or("candidate process identity is uncertain")?,
    };
    write_private(
        &plan.work.join(format!("launch-{id}.json")),
        &serde_json::to_vec(&receipt).map_err(|error| error.to_string())?,
    )?;
    await_acknowledgement(path, &receipt)
}

fn await_acknowledgement(path: &Path, receipt: &Receipt) -> Result<(), String> {
    let deadline = Instant::now() + Duration::from_secs(60);
    while Instant::now() < deadline {
        let plan = Plan::load(path)?;
        let launch = load(&plan)?;
        if launch.cancelled || launch.id != receipt.id {
            return Err("candidate launch was cancelled before acknowledgement".into());
        }
        if plan.candidate_pid == Some(receipt.pid)
            && plan.candidate_stamp.as_deref() == Some(&receipt.stamp)
        {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    Err("helper did not durably acknowledge candidate ownership".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helper_death_before_pid_persistence_never_acknowledges_a_candidate() {
        let mut native = crate::update_helper::tests::isolated();
        let root = native
            .plan
            .work
            .parent()
            .unwrap_or(Path::new(""))
            .to_path_buf();
        let launch = prepare(&mut native.plan);
        assert!(launch.is_ok());
        let Ok(launch) = launch else { return };
        let receipt = Receipt {
            id: launch.id,
            pid: std::process::id(),
            stamp: stamp(std::process::id()).unwrap_or_default(),
        };
        assert!(native.plan.candidate_pid.is_none());
        std::thread::scope(|scope| {
            let plan = native.plan.clone();
            let receipt = &receipt;
            scope.spawn(move || {
                while !load(&plan).is_ok_and(|launch| launch.cancelled) {
                    std::thread::sleep(Duration::from_millis(5));
                }
                assert!(write_private(
                    &plan.work.join(format!("launch-{}.json", receipt.id)),
                    &serde_json::to_vec(receipt).unwrap_or_default(),
                )
                .is_ok());
            });
            assert!(cancel(&mut native.plan, None).is_ok());
        });
        assert!(await_acknowledgement(&native.plan.work.join("plan.json"), &receipt).is_err());
        assert_eq!(native.plan.candidate_pid, Some(std::process::id()));
        assert!(fs::remove_dir_all(root).is_ok());
    }

    #[test]
    fn missing_or_substituted_launch_intent_fails_closed_before_restore() {
        let mut native = crate::update_helper::tests::isolated();
        let root = native
            .plan
            .work
            .parent()
            .unwrap_or(Path::new(""))
            .to_path_buf();
        assert!(cancel(&mut native.plan, None).is_err());
        assert!(initialize(&native.plan).is_ok());
        assert!(cancel(&mut native.plan, None).is_ok());
        let intent = load(&native.plan);
        assert!(intent.is_ok());
        let Ok(mut intent) = intent else { return };
        intent.nonce = "b".repeat(64);
        assert!(save(&native.plan, &intent).is_ok());
        assert!(cancel(&mut native.plan, None).is_err());
        assert!(fs::remove_dir_all(root).is_ok());
    }

    #[test]
    fn issued_but_unregistered_candidate_refuses_restoration() {
        let mut native = crate::update_helper::tests::isolated();
        let root = native
            .plan
            .work
            .parent()
            .unwrap_or(Path::new(""))
            .to_path_buf();
        assert!(prepare(&mut native.plan).is_ok());
        assert!(cancel_with_wait(&mut native.plan, None, Duration::ZERO).is_err());
        assert!(load(&native.plan).is_ok_and(|launch| launch.cancelled && launch.issued));
        assert!(native.plan.candidate_pid.is_none());
        assert!(fs::remove_dir_all(root).is_ok());
    }

    #[test]
    fn a_live_child_from_a_different_launch_is_not_stopped() {
        let mut native = crate::update_helper::tests::isolated();
        let launch = prepare(&mut native.plan);
        assert!(launch.is_ok());
        let Ok(launch) = launch else { return };
        let child = Command::new("/bin/sleep").arg("30").spawn();
        assert!(child.is_ok());
        let Ok(mut child) = child else { return };
        let outcome = wait_for_receipt(&native.plan, &launch, &mut child, Duration::ZERO);
        let replacement = prepare(&mut native.plan);
        assert!(replacement.is_ok());
        let Ok(replacement) = replacement else { return };
        let mut tracked = (launch, child);
        let cancellation = cancel_with_wait(&mut native.plan, Some(&mut tracked), Duration::ZERO);
        let status = tracked.1.try_wait();
        assert!(tracked.1.kill().is_ok());
        assert!(tracked.1.wait().is_ok());
        assert!(matches!(status, Ok(None)));
        assert!(outcome.is_err_and(|error| error.contains("handshake did not complete")));
        assert!(cancellation.is_err_and(|error| error.contains("restoration refused")));
        assert!(load(&native.plan).is_ok_and(|intent| intent.id == replacement.id && intent.issued));
        assert!(native
            .plan
            .work
            .parent()
            .is_some_and(|root| fs::remove_dir_all(root).is_ok()));
    }

    #[test]
    fn an_exited_child_cannot_disarm_a_different_intent() {
        let mut native = crate::update_helper::tests::isolated();
        let launch = prepare(&mut native.plan);
        assert!(launch.is_ok());
        let Ok(launch) = launch else { return };
        let child = Command::new("/usr/bin/false").spawn();
        assert!(child.is_ok());
        let Ok(mut child) = child else { return };
        assert!(child.wait().is_ok());
        let replacement = prepare(&mut native.plan);
        assert!(replacement.is_ok());
        let Ok(replacement) = replacement else { return };
        assert!(check_child(&native.plan, &launch, &mut child)
            .is_err_and(|error| error.contains("does not match")));
        let mut tracked = (launch, child);
        assert!(
            cancel_with_wait(&mut native.plan, Some(&mut tracked), Duration::ZERO)
                .is_err_and(|error| error.contains("restoration refused"))
        );
        assert!(load(&native.plan).is_ok_and(|intent| intent.id == replacement.id && intent.issued));
        assert!(native
            .plan
            .work
            .parent()
            .is_some_and(|root| fs::remove_dir_all(root).is_ok()));
    }

    #[test]
    fn terminated_unreaped_child_cannot_be_mistaken_for_a_live_writer() {
        let child = Command::new("/bin/sleep").arg("30").spawn();
        assert!(child.is_ok());
        let Ok(mut child) = child else { return };
        assert!(!exited(child.id()));
        assert!(child.kill().is_ok());
        let deadline = Instant::now() + Duration::from_secs(5);
        while !exited(child.id()) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(exited(child.id()));
        assert!(child.wait().is_ok());
    }
}
