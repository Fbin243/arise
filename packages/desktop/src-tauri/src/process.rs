use crate::config::Config;
use std::fs;
use std::process::{Command, Stdio};
use std::time::Duration;

pub const STOP_GRACE: Duration = Duration::from_secs(6);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PidInfo {
    pub pid: u32,
    pub parent: Option<u32>,
}

pub fn parse_pidfile(text: &str) -> Option<PidInfo> {
    let mut lines = text.lines().map(str::trim);
    let pid = lines.next()?.parse::<u32>().ok().filter(|pid| *pid > 1)?;
    let parent = lines.next().and_then(|line| line.parse::<u32>().ok());
    Some(PidInfo { pid, parent })
}

pub fn owned_by(info: &PidInfo, app_pid: u32) -> bool {
    info.parent == Some(app_pid)
}

pub fn read_pidfile(config: &Config) -> Option<PidInfo> {
    fs::read_to_string(config.pid_file())
        .ok()
        .and_then(|text| parse_pidfile(&text))
}

fn signal(pid: u32, name: &str) -> bool {
    Command::new("kill")
        .arg(name)
        .arg(pid.to_string())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
}

pub fn is_alive(pid: u32) -> bool {
    signal(pid, "-0")
}

pub fn terminate(pid: u32, grace: Duration) -> bool {
    if !is_alive(pid) {
        return true;
    }
    signal(pid, "-TERM");
    let stopped = crate::health::wait_for(grace, || !is_alive(pid));
    if !stopped {
        signal(pid, "-KILL");
    }
    stopped
}

pub fn stop_owned_daemon(config: &Config, app_pid: u32) -> bool {
    match read_pidfile(config) {
        Some(info) if owned_by(&info, app_pid) => {
            terminate(info.pid, STOP_GRACE);
            true
        }
        _ => false,
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_home(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("arise-desktop-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::create_dir_all(dir.join("state"));
        dir
    }

    #[test]
    fn pidfile_has_the_daemon_pid_and_an_optional_parent() {
        assert_eq!(
            parse_pidfile("4242\n"),
            Some(PidInfo {
                pid: 4242,
                parent: None
            })
        );
        assert_eq!(
            parse_pidfile("4242\n99\n"),
            Some(PidInfo {
                pid: 4242,
                parent: Some(99)
            })
        );
    }

    #[test]
    fn pidfile_rejects_garbage() {
        assert_eq!(parse_pidfile(""), None);
        assert_eq!(parse_pidfile("abc\n12\n"), None);
        assert_eq!(parse_pidfile("1\n"), None);
    }

    #[test]
    fn ownership_needs_the_parent_line_to_match() {
        let info = PidInfo {
            pid: 10,
            parent: Some(77),
        };
        assert!(owned_by(&info, 77));
        assert!(!owned_by(&info, 78));
        assert!(!owned_by(
            &PidInfo {
                pid: 10,
                parent: None
            },
            77
        ));
    }

    #[test]
    fn terminate_stops_a_polite_process() {
        let child = Command::new("sleep").arg("60").spawn();
        assert!(child.is_ok());
        if let Ok(mut child) = child {
            let pid = child.id();
            let reaper = std::thread::spawn(move || child.wait());
            assert!(terminate(pid, Duration::from_secs(5)));
            let _ = reaper.join();
            assert!(!is_alive(pid));
        }
    }

    #[test]
    fn terminate_kills_a_process_that_ignores_sigterm() {
        let child = Command::new("sh")
            .arg("-c")
            .arg("trap '' TERM; while true; do sleep 1; done")
            .spawn();
        assert!(child.is_ok());
        if let Ok(mut child) = child {
            let pid = child.id();
            let reaper = std::thread::spawn(move || child.wait());
            std::thread::sleep(Duration::from_millis(300));
            assert!(!terminate(pid, Duration::from_millis(800)));
            let _ = reaper.join();
            assert!(!is_alive(pid));
        }
    }

    #[test]
    fn stop_only_touches_a_daemon_owned_by_the_app() {
        let home = temp_home("owned");
        let config = Config {
            home: home.clone(),
            port: 1,
        };
        let child = Command::new("sleep").arg("60").spawn();
        assert!(child.is_ok());
        if let Ok(mut child) = child {
            let pid = child.id();
            let _ = fs::write(config.pid_file(), format!("{pid}\n500\n"));
            assert!(!stop_owned_daemon(&config, 501));
            assert!(is_alive(pid));
            let reaper = std::thread::spawn(move || child.wait());
            assert!(stop_owned_daemon(&config, 500));
            let _ = reaper.join();
            assert!(!is_alive(pid));
        }
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn stop_without_a_pidfile_does_nothing() {
        let home = temp_home("none");
        let config = Config {
            home: home.clone(),
            port: 1,
        };
        assert!(!stop_owned_daemon(&config, 500));
        let _ = fs::remove_dir_all(home);
    }
}
