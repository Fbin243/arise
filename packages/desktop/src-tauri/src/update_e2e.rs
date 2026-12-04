use crate::{update_transaction, updater};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

fn wait(app: &AppHandle, phase: &str) -> Result<updater::Snapshot, String> {
    let start = Instant::now();
    loop {
        let snapshot = updater::snapshot(app)?;
        if snapshot.phase == phase {
            return Ok(snapshot);
        }
        if snapshot.phase == "error" || start.elapsed() > Duration::from_secs(120) {
            return Err(snapshot
                .error
                .unwrap_or_else(|| "native E2E phase timed out".into()));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn drive(app: &AppHandle) -> Result<(), String> {
    crate::flow::open(app, crate::flow::Target::Window);
    let shared = app.state::<crate::flow::Shared>();
    let config = shared.config.as_ref().map_err(Clone::clone)?;
    if let crate::status::Status::Failed { detail, .. } = shared.status.get() {
        return Err(format!("isolated shell startup failed: {detail}"));
    }
    if config.home.join("state/desktop-upgrade.json").exists() {
        return Ok(());
    }
    if !crate::health::wait_for(Duration::from_secs(60), || updater::owned(app)) {
        return Err("isolated shell never owned its sidecar".into());
    }
    if !crate::health::wait_for(Duration::from_secs(120), || {
        config.home.join("e2e-start").exists()
    }) {
        return Err("isolated test did not authorize its update".into());
    }
    updater::start(app, None, None)?;
    let review = wait(app, "available")?.review.ok_or("missing E2E review")?;
    updater::start(app, None, Some(review.id.clone()))?;
    wait(app, "downloaded")?;
    updater::install(app, review.id, true)?;
    if !crate::health::wait_for(Duration::from_secs(120), || {
        config.home.join("state/desktop-upgrade.json").exists()
            || updater::snapshot(app)
                .map(|snapshot| snapshot.phase == "error")
                .unwrap_or(true)
    }) {
        return Err("isolated installation never prepared a handoff".into());
    }
    let snapshot = updater::snapshot(app)?;
    if snapshot.phase == "error" {
        return Err(snapshot
            .error
            .unwrap_or_else(|| "installation failed".into()));
    }
    Ok(())
}

pub fn start(app: &AppHandle) {
    if crate::config::test_release().is_none() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(error) = drive(&app) {
            let shared = app.state::<crate::flow::Shared>();
            if let Ok(config) = &shared.config {
                if update_transaction::write_private(
                    &config.home.join("e2e-error.txt"),
                    error.as_bytes(),
                )
                .is_err()
                {
                    app.exit(2);
                    return;
                }
            }
            app.exit(1);
        }
    });
}
