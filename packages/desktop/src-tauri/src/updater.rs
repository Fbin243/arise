use crate::flow::Shared;
use crate::process;
use crate::update_manifest::{self, Package};
use crate::update_network;
use serde::Serialize;
use std::sync::Mutex;
use tauri::async_runtime::JoinHandle;
use tauri::utils::{config::BundleType, platform::bundle_type};
use tauri::{AppHandle, Manager};

pub const INSTALL_BLOCKER: &str =
    "Installation is disabled until durable backup, draining and independent recovery are available.";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Review {
    pub id: String,
    pub version: String,
    pub notes: String,
    pub published_at: String,
    pub package: Package,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub protocol: u8,
    pub shell_version: String,
    pub target: Option<String>,
    pub can_review: bool,
    pub can_download: bool,
    pub can_install: bool,
    pub blocker: String,
    pub phase: String,
    pub review: Option<Review>,
    pub downloaded: u64,
    pub error: Option<String>,
}

pub struct Work {
    pub snapshot: Snapshot,
    generation: u64,
    task: Option<JoinHandle<()>>,
    bytes: Option<Vec<u8>>,
}

pub struct Store(pub Mutex<Work>);

impl Work {
    fn apply(&mut self, generation: u64, change: impl FnOnce(&mut Work)) {
        if self.generation == generation {
            change(self);
        }
    }

    fn cancel(&mut self) -> Snapshot {
        self.generation += 1;
        if let Some(task) = self.task.take() {
            task.abort();
        }
        self.bytes = None;
        self.snapshot.phase = "cancelled".into();
        self.snapshot.downloaded = 0;
        self.snapshot.review = None;
        self.snapshot.error = None;
        self.snapshot.clone()
    }
}

fn target() -> Option<String> {
    if tauri::is_dev() {
        return None;
    }
    match (std::env::consts::OS, std::env::consts::ARCH, bundle_type()) {
        ("macos", "aarch64", Some(BundleType::App)) => Some("darwin-aarch64".into()),
        ("linux", arch @ ("x86_64" | "aarch64"), Some(BundleType::AppImage)) => {
            Some(format!("linux-{arch}-appimage"))
        }
        ("linux", arch @ ("x86_64" | "aarch64"), Some(BundleType::Deb)) => {
            Some(format!("linux-{arch}-deb"))
        }
        _ => None,
    }
}

impl Store {
    pub fn new(version: String) -> Self {
        let target = target();
        Self(Mutex::new(Work {
            snapshot: Snapshot {
                protocol: 1,
                shell_version: version,
                can_review: target.is_some(),
                can_download: target.is_some(),
                target,
                can_install: false,
                blocker: INSTALL_BLOCKER.into(),
                phase: "idle".into(),
                review: None,
                downloaded: 0,
                error: None,
            },
            generation: 0,
            task: None,
            bytes: None,
        }))
    }
}

pub fn owned(app: &AppHandle) -> bool {
    let shared = app.state::<Shared>();
    shared
        .config
        .as_ref()
        .ok()
        .and_then(process::read_pidfile)
        .is_some_and(|info| {
            process::owned_by(&info, std::process::id()) && process::is_alive(info.pid)
        })
}

pub fn snapshot(app: &AppHandle) -> Result<Snapshot, String> {
    let store = app.state::<Store>();
    let mut snapshot = store
        .0
        .lock()
        .map_err(|_| "updater state unavailable")?
        .snapshot
        .clone();
    if !owned(app) {
        snapshot.can_review = false;
        snapshot.can_download = false;
        snapshot.blocker =
            "This shell does not own the attached daemon. Use its original owner.".into();
    }
    Ok(snapshot)
}

fn mutate(app: &AppHandle, generation: u64, change: impl FnOnce(&mut Work)) {
    let store = app.state::<Store>();
    if let Ok(mut work) = store.0.lock() {
        work.apply(generation, change);
    };
}

async fn perform_review(
    app: AppHandle,
    generation: u64,
    tag: Option<String>,
) -> Result<(), String> {
    let before = snapshot(&app)?;
    let target = before
        .target
        .ok_or("unsupported installed application format")?;
    let manifest = update_network::discover(tag.as_deref()).await?;
    let package =
        update_manifest::validate(&manifest, &target, &before.shell_version, tag.as_deref())?;
    mutate(&app, generation, |work| {
        work.snapshot.phase = "current".into();
        if let Some(package) = package {
            work.snapshot.phase = "available".into();
            work.snapshot.review = Some(Review {
                id: format!("{}-{generation}", std::process::id()),
                version: manifest.version,
                notes: manifest.notes,
                published_at: manifest.pub_date,
                package,
            });
        }
    });
    Ok(())
}

async fn perform_download(app: AppHandle, generation: u64, review: Review) -> Result<(), String> {
    let bytes = update_network::download(&review.package, |downloaded| {
        mutate(&app, generation, |work| {
            work.snapshot.downloaded = downloaded
        });
    })
    .await?;
    mutate(&app, generation, |work| {
        work.bytes = Some(bytes);
        work.snapshot.phase = "downloaded".into();
    });
    Ok(())
}

pub fn start(
    app: &AppHandle,
    tag: Option<String>,
    review_id: Option<String>,
) -> Result<Snapshot, String> {
    if !snapshot(app)?.can_review {
        return Err("this shell cannot review updates for the attached installation".into());
    }
    if review_id.is_none() {
        update_manifest::endpoint(tag.as_deref())?;
    }
    let store = app.state::<Store>();
    let mut work = store.0.lock().map_err(|_| "updater state unavailable")?;
    if matches!(work.snapshot.phase.as_str(), "reviewing" | "downloading") {
        return Err("an updater request is already running".into());
    }
    let review = match review_id {
        Some(id) => Some(
            work.snapshot
                .review
                .clone()
                .filter(|review| review.id == id)
                .ok_or("review no longer belongs to this shell operation")?,
        ),
        None => None,
    };
    work.generation += 1;
    let generation = work.generation;
    work.bytes = None;
    work.snapshot.error = None;
    work.snapshot.downloaded = 0;
    work.snapshot.phase = if review.is_some() {
        "downloading"
    } else {
        "reviewing"
    }
    .into();
    if review.is_none() {
        work.snapshot.review = None;
    }
    let handle = app.clone();
    work.task = Some(tauri::async_runtime::spawn(async move {
        let result = match review {
            Some(review) => perform_download(handle.clone(), generation, review).await,
            None => perform_review(handle.clone(), generation, tag).await,
        };
        if let Err(error) = result {
            mutate(&handle, generation, |work| {
                work.snapshot.phase = "error".into();
                work.snapshot.error = Some(error);
            });
        }
    }));
    Ok(work.snapshot.clone())
}

pub fn cancel(app: &AppHandle) -> Result<Snapshot, String> {
    let store = app.state::<Store>();
    let mut work = store.0.lock().map_err(|_| "updater state unavailable")?;
    Ok(work.cancel())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn publication_support_never_implies_recoverable_installation_support() {
        let store = Store::new("1.2.0".into());
        let work = store.0.lock();
        assert!(work.is_ok());
        if let Ok(work) = work {
            assert!(!work.snapshot.can_install);
            assert!(work.snapshot.blocker.contains("independent recovery"));
            assert!(work.snapshot.review.is_none());
            assert!(work.bytes.is_none());
        }
    }

    #[test]
    fn cancellation_drops_cached_bytes_and_rejects_late_progress_or_completion() {
        let store = Store::new("1.2.0".into());
        let work = store.0.lock();
        assert!(work.is_ok());
        if let Ok(mut work) = work {
            work.generation = 9;
            work.bytes = Some(vec![1, 2, 3]);
            work.snapshot.phase = "downloading".into();
            work.snapshot.downloaded = 3;
            work.task = Some(tauri::async_runtime::spawn(std::future::pending()));
            let cancelled = work.cancel();
            assert_eq!(cancelled.phase, "cancelled");
            assert_eq!(cancelled.downloaded, 0);
            assert!(work.bytes.is_none());
            assert!(work.task.is_none());
            work.apply(9, |work| {
                work.bytes = Some(vec![4]);
                work.snapshot.phase = "downloaded".into();
            });
            assert_eq!(work.snapshot.phase, "cancelled");
            assert!(work.bytes.is_none());
            work.apply(10, |work| work.snapshot.phase = "reviewing".into());
            assert_eq!(work.snapshot.phase, "reviewing");
            assert!(!work.snapshot.can_install);
        }
    }
}
