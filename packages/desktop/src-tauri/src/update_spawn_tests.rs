use super::*;

#[test]
fn exit_during_identity_inspection_is_not_a_live_ownership_mismatch() {
    let mut checks = [false, true].into_iter();
    assert_eq!(
        crate::update_launch::stop_required(
            Some("candidate"),
            || checks.next().unwrap_or(false),
            || Some("defunct".into()),
        ),
        Ok(false)
    );
    assert!(crate::update_launch::stop_required(
        Some("candidate"),
        || false,
        || Some("another live process".into()),
    )
    .is_err());
}

fn failed_launch(permission_denied: bool) -> Native {
    let mut native = tests::isolated();
    assert!(fs::create_dir_all(native.plan.app.join("Contents/MacOS")).is_ok());
    if permission_denied {
        let executable = native.plan.app.join("Contents/MacOS/arise-desktop");
        assert!(fs::write(&executable, "not executable").is_ok());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert!(fs::set_permissions(executable, fs::Permissions::from_mode(0o600)).is_ok());
        }
    }
    assert!(native.plan.persist("checking").is_ok());
    let result = native.launch(false);
    assert!(result.is_err_and(|error| error.contains("spawn failed without a child")));
    assert!(native.child.is_none());
    let recovered = Plan::load(&native.plan.work.join("plan.json"));
    assert!(recovered.is_ok());
    let Ok(plan) = recovered else { return native };
    Native { plan, child: None }
}

#[test]
fn definitive_spawn_errors_disarm_the_intent_across_recovery() {
    for permission_denied in [false, true] {
        let mut native = failed_launch(permission_denied);
        let root = native
            .plan
            .work
            .parent()
            .unwrap_or(Path::new(""))
            .to_path_buf();
        assert!(native.plan.candidate_pid.is_none());
        let started = std::time::Instant::now();
        assert!(crate::update_launch::cancel(&mut native.plan).is_ok());
        assert!(started.elapsed() < Duration::from_secs(2));
        assert_eq!(native.plan.phase, "checking");
        assert!(fs::remove_dir_all(root).is_ok());
    }
}

#[test]
fn spawn_failure_allows_previous_application_restoration_and_relaunch() {
    assert_restoration_and_relaunch(failed_launch(false));
}

#[test]
fn early_candidate_exit_allows_previous_application_restoration_and_relaunch() {
    let mut native = tests::isolated();
    let macos = native.plan.app.join("Contents/MacOS");
    assert!(fs::create_dir_all(&macos).is_ok());
    assert!(fs::copy("/usr/bin/false", macos.join("arise-desktop")).is_ok());
    assert!(native.plan.persist("checking").is_ok());
    let started = std::time::Instant::now();
    let launched = native.launch(false);
    assert!(launched.is_err_and(|error| error.contains("exited before registering")));
    assert!(started.elapsed() < Duration::from_secs(5));
    assert!(native.plan.candidate_pid.is_none());
    let loaded = Plan::load(&native.plan.work.join("plan.json"));
    assert!(loaded.is_ok());
    let Ok(plan) = loaded else { return };
    assert_restoration_and_relaunch(Native { plan, child: None });
}

fn assert_restoration_and_relaunch(mut native: Native) {
    let root = native
        .plan
        .work
        .parent()
        .unwrap_or(Path::new(""))
        .to_path_buf();
    let previous = native.plan.work.join("previous.app/Contents/MacOS");
    assert!(fs::create_dir_all(&previous).is_ok());
    assert!(fs::copy("/usr/bin/true", previous.join("arise-desktop")).is_ok());
    assert!(fs::copy("/usr/bin/true", native.plan.work.join("home-worker")).is_ok());
    assert!(fs::write(native.plan.app.join("failed-candidate"), "retained").is_ok());
    assert!(native.restore().is_ok());
    assert!(native
        .plan
        .app
        .join("Contents/MacOS/arise-desktop")
        .is_file());
    assert!(native
        .plan
        .work
        .join("failed.app/failed-candidate")
        .is_file());
    let stdout = native.log();
    let stderr = native.log();
    assert!(stdout.is_ok() && stderr.is_ok());
    let (Ok(stdout), Ok(stderr)) = (stdout, stderr) else {
        return;
    };
    let launched = crate::update_launch::spawn(&mut native.plan, stdout, stderr);
    assert!(launched.is_ok());
    if let Ok((_, mut child)) = launched {
        assert!(child.wait().is_ok_and(|status| status.success()));
    }
    assert!(fs::remove_dir_all(root).is_ok());
}
