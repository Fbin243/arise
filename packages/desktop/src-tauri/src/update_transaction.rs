use serde::{Deserialize, Serialize};
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Identity {
    pub version: String,
    pub build_id: String,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Plan {
    pub operation: String,
    pub nonce: String,
    pub phase: String,
    pub current: Identity,
    pub target: Identity,
    pub home: PathBuf,
    pub port: u16,
    pub app: PathBuf,
    pub work: PathBuf,
    pub shell_pid: u32,
    pub candidate_pid: Option<u32>,
    #[serde(default)]
    pub candidate_stamp: Option<String>,
    pub error: Option<String>,
}

pub fn write_private(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("missing transaction directory")?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let temporary = path.with_extension(format!("tmp-{}", std::process::id()));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .open(&temporary)
        .map_err(|error| error.to_string())?;
    file.write_all(bytes).map_err(|error| error.to_string())?;
    file.sync_all().map_err(|error| error.to_string())?;
    fs::rename(temporary, path).map_err(|error| error.to_string())?;
    File::open(parent)
        .and_then(|file| file.sync_all())
        .map_err(|error| error.to_string())
}

impl Plan {
    pub fn marker(&self) -> PathBuf {
        self.home.join("state/desktop-upgrade.json")
    }

    pub fn persist(&mut self, phase: &str) -> Result<(), String> {
        self.phase = phase.into();
        let bytes = serde_json::to_vec(self).map_err(|error| error.to_string())?;
        write_private(&self.work.join("plan.json"), &bytes)?;
        write_private(&self.marker(), &bytes)
    }

    pub fn load(path: &Path) -> Result<Self, String> {
        let metadata = fs::symlink_metadata(path).map_err(|error| error.to_string())?;
        if !metadata.is_file() || metadata.len() > 65_536 {
            return Err("invalid transaction file".into());
        }
        let plan: Self =
            serde_json::from_slice(&fs::read(path).map_err(|error| error.to_string())?)
                .map_err(|_| "invalid transaction plan")?;
        if path != plan.work.join("plan.json")
            || plan.operation != format!("desktop-{}", plan.nonce)
            || plan.nonce.len() != 64
            || !plan.nonce.bytes().all(|byte| byte.is_ascii_hexdigit())
            || plan.port == 0
            || plan.home == plan.work
            || plan.work.starts_with(&plan.home)
            || plan.home.starts_with(&plan.work)
            || plan.app.starts_with(&plan.home)
            || plan.home.starts_with(&plan.app)
        {
            return Err("invalid transaction paths or identity".into());
        }
        if !plan.app.is_absolute()
            || !plan.home.is_absolute()
            || !plan.work.is_absolute()
            || plan.app.parent() != plan.work.parent()
            || plan.work.file_name().and_then(|name| name.to_str())
                != Some(&format!(".arise-update-{}", plan.nonce))
        {
            return Err("invalid transaction application directory".into());
        }
        if fs::canonicalize(&plan.work).map_err(|error| error.to_string())? != plan.work
            || plan.home.exists()
                && fs::canonicalize(&plan.home).map_err(|error| error.to_string())? != plan.home
            || plan.app.extension().and_then(|value| value.to_str()) != Some("app")
        {
            return Err("transaction paths must be canonical".into());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let work = fs::symlink_metadata(&plan.work).map_err(|error| error.to_string())?;
            let owner = std::process::Command::new("/usr/bin/id")
                .arg("-u")
                .output()
                .map_err(|error| error.to_string())?;
            let uid = String::from_utf8_lossy(&owner.stdout)
                .trim()
                .parse::<u32>()
                .map_err(|_| "invalid process owner")?;
            if !work.is_dir()
                || work.mode() & 0o077 != 0
                || metadata.mode() & 0o077 != 0
                || work.uid() != metadata.uid()
                || work.uid() != uid
            {
                return Err("transaction directory must be private and owned".into());
            }
        }
        Ok(plan)
    }
}

pub trait Transaction {
    fn checkpoint(&mut self, phase: &str) -> Result<(), String>;
    fn offline(&mut self) -> Result<(), String>;
    fn backup(&mut self) -> Result<(), String>;
    fn replace(&mut self) -> Result<(), String>;
    fn launch(&mut self, restore: bool) -> Result<(), String>;
    fn ready(&mut self, restore: bool) -> Result<(), String>;
    fn commit(&mut self) -> Result<(), String>;
    fn restore(&mut self) -> Result<(), String>;
}

fn candidate(t: &mut impl Transaction) -> Result<(), String> {
    t.checkpoint("swapping")?;
    t.replace()?;
    t.checkpoint("checking")?;
    t.launch(false)?;
    t.ready(false)
}

pub fn rollback(t: &mut impl Transaction) -> Result<(), String> {
    t.checkpoint("restoring")?;
    t.restore()?;
    t.launch(true)?;
    t.ready(true)?;
    t.checkpoint("rollback-committing")?;
    t.commit()?;
    t.checkpoint("rolled-back")
}

pub fn run(t: &mut impl Transaction) -> Result<(), String> {
    t.offline()?;
    t.checkpoint("stopped")?;
    t.backup()?;
    t.checkpoint("backed-up")?;
    if let Err(failure) = candidate(t) {
        rollback(t).map_err(|error| format!("{failure}; restoration failed: {error}"))?;
        return Err(format!("{failure}; previous application restored"));
    }
    t.checkpoint("committing")?;
    if let Err(error) = t.commit() {
        t.checkpoint("recovery-required")?;
        return Err(format!(
            "commit outcome unknown; no data restoration attempted: {error}"
        ));
    }
    t.checkpoint("committed")
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fake {
        steps: Vec<String>,
        fail: &'static str,
    }

    impl Fake {
        fn step(&mut self, name: &str) -> Result<(), String> {
            self.steps.push(name.into());
            if self.fail == name {
                Err(name.into())
            } else {
                Ok(())
            }
        }
    }

    impl Transaction for Fake {
        fn checkpoint(&mut self, phase: &str) -> Result<(), String> {
            self.step(phase)
        }
        fn offline(&mut self) -> Result<(), String> {
            self.step("offline")
        }
        fn backup(&mut self) -> Result<(), String> {
            self.step("backup")
        }
        fn replace(&mut self) -> Result<(), String> {
            self.step("replace")
        }
        fn launch(&mut self, restore: bool) -> Result<(), String> {
            self.step(if restore { "launch-old" } else { "launch-new" })
        }
        fn ready(&mut self, restore: bool) -> Result<(), String> {
            self.step(if restore { "ready-old" } else { "ready-new" })
        }
        fn commit(&mut self) -> Result<(), String> {
            self.step("commit")
        }
        fn restore(&mut self) -> Result<(), String> {
            self.step("restore")
        }
    }

    #[test]
    fn success_backs_up_offline_and_verifies_before_work_resumes() {
        let mut fake = Fake {
            steps: vec![],
            fail: "",
        };
        assert!(run(&mut fake).is_ok());
        assert_eq!(
            fake.steps,
            [
                "offline",
                "stopped",
                "backup",
                "backed-up",
                "swapping",
                "replace",
                "checking",
                "launch-new",
                "ready-new",
                "committing",
                "commit",
                "committed"
            ]
        );
    }

    #[test]
    fn precommit_failure_restores_old_app_and_home_before_resuming_old_work() {
        for failure in ["replace", "launch-new", "ready-new"] {
            let mut fake = Fake {
                steps: vec![],
                fail: failure,
            };
            assert!(run(&mut fake).is_err());
            assert!(fake.steps.ends_with(&[
                "restoring".into(),
                "restore".into(),
                "launch-old".into(),
                "ready-old".into(),
                "rollback-committing".into(),
                "commit".into(),
                "rolled-back".into()
            ]));
            assert!(!fake.steps.contains(&"committing".into()));
        }
    }

    #[test]
    fn failed_backup_never_replaces_and_ambiguous_commit_never_restores_data() {
        for failure in ["offline", "backup", "commit"] {
            let mut fake = Fake {
                steps: vec![],
                fail: failure,
            };
            assert!(run(&mut fake).is_err());
            assert!(!fake.steps.contains(&"restore".into()));
            if failure == "commit" {
                assert_eq!(
                    fake.steps.last().map(String::as_str),
                    Some("recovery-required")
                );
            } else {
                assert!(!fake.steps.contains(&"replace".into()));
            }
        }
    }
}
