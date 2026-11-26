use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

pub const STATUS_EVENT: &str = "arise:status";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Step {
    Checking,
    Attaching,
    Spawning,
    Waiting,
    LoggingIn,
    Restarting,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    PortBusy,
    SpawnError,
    Timeout,
    LoginError,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Status {
    Starting {
        step: Step,
    },
    Ready,
    Failed {
        reason: Reason,
        detail: String,
        port: Option<u16>,
    },
}

pub struct StatusStore(Mutex<Status>);

impl StatusStore {
    pub fn new() -> Self {
        Self(Mutex::new(Status::Starting {
            step: Step::Checking,
        }))
    }

    pub fn get(&self) -> Status {
        self.0
            .lock()
            .map(|status| status.clone())
            .unwrap_or(Status::Starting {
                step: Step::Checking,
            })
    }

    pub fn set(&self, status: Status) {
        if let Ok(mut current) = self.0.lock() {
            *current = status;
        }
    }
}

pub fn failed(reason: Reason, detail: impl Into<String>, port: Option<u16>) -> Status {
    Status::Failed {
        reason,
        detail: detail.into(),
        port,
    }
}

pub fn publish(app: &AppHandle, store: &StatusStore, status: Status) {
    store.set(status.clone());
    let _ = app.emit(STATUS_EVENT, status);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn statuses_serialize_with_a_kind_tag() {
        let starting = serde_json::to_string(&Status::Starting {
            step: Step::LoggingIn,
        });
        assert_eq!(
            starting.ok().as_deref(),
            Some("{\"kind\":\"starting\",\"step\":\"logging_in\"}")
        );
        let ready = serde_json::to_string(&Status::Ready);
        assert_eq!(ready.ok().as_deref(), Some("{\"kind\":\"ready\"}"));
        let failure = serde_json::to_string(&failed(Reason::PortBusy, "busy", Some(7777)));
        assert_eq!(
            failure.ok().as_deref(),
            Some(
                "{\"kind\":\"failed\",\"reason\":\"port_busy\",\"detail\":\"busy\",\"port\":7777}"
            )
        );
    }

    #[test]
    fn the_store_keeps_the_latest_status() {
        let store = StatusStore::new();
        assert_eq!(
            store.get(),
            Status::Starting {
                step: Step::Checking
            }
        );
        store.set(Status::Ready);
        assert_eq!(store.get(), Status::Ready);
    }
}
