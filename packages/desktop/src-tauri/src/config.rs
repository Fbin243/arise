use std::env;
use std::path::{Path, PathBuf};

pub const DEFAULT_PORT: u16 = 7777;

pub fn product_name(configured: Option<&str>) -> &str {
    configured.unwrap_or("Arise")
}

const EXTRA_PATH_DIRS: [&str; 6] = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    ".opencode/bin",
    ".local/bin",
    ".bun/bin",
    ".cargo/bin",
];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    pub home: PathBuf,
    pub port: u16,
}

pub fn resolve_home(
    arise_home: Option<&str>,
    user_home: Option<PathBuf>,
) -> Result<PathBuf, String> {
    match arise_home.map(str::trim).filter(|value| !value.is_empty()) {
        Some(value) => Ok(PathBuf::from(value)),
        None => user_home
            .map(|home| home.join(".arise"))
            .ok_or_else(|| "cannot find the home directory; set ARISE_HOME".to_string()),
    }
}

pub fn resolve_port(raw: Option<&str>) -> Result<u16, String> {
    match raw.map(str::trim).filter(|value| !value.is_empty()) {
        None => Ok(DEFAULT_PORT),
        Some(value) => value
            .parse::<u16>()
            .ok()
            .filter(|port| *port > 0)
            .ok_or_else(|| format!("invalid ARISE_PORT \"{value}\"; use a number from 1 to 65535")),
    }
}

pub fn user_home() -> Option<PathBuf> {
    env::var_os("HOME")
        .or_else(|| env::var_os("USERPROFILE"))
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

pub fn upgrade_token() -> Result<Option<String>, String> {
    #[cfg(feature = "desktop-update-e2e")]
    if test_release().is_some() {
        return Ok(None);
    }
    resolve_upgrade_token(env::var("ARISE_UPGRADE_GITHUB_TOKEN"))
}

#[cfg(feature = "desktop-update-e2e")]
pub fn test_release() -> Option<(String, String)> {
    let base = env::var("ARISE_DESKTOP_TEST_RELEASES").ok()?;
    let pin = env::var("ARISE_DESKTOP_TEST_PIN").ok()?;
    let url = url::Url::parse(&base).ok()?;
    if url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || url.port().is_none_or(|port| port == 7777 || port == 0)
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/releases"
    {
        return None;
    }
    Some((base, pin))
}

pub fn api_token() -> Option<String> {
    env::var("ARISE_API_TOKEN").ok()
}

#[cfg(feature = "desktop-update-e2e")]
pub fn test_crash_after_spawn() -> bool {
    test_release().is_some()
        && std::env::var("ARISE_DESKTOP_TEST_CRASH_AFTER_SPAWN").as_deref() == Ok("1")
}

fn resolve_upgrade_token(value: Result<String, env::VarError>) -> Result<Option<String>, String> {
    match value {
        Ok(value) => Ok(Some(value).filter(|value| !value.is_empty())),
        Err(env::VarError::NotPresent) => Ok(None),
        Err(env::VarError::NotUnicode(_)) => {
            Err("invalid native release token configuration".into())
        }
    }
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        let home = resolve_home(env::var("ARISE_HOME").ok().as_deref(), user_home())?;
        let port = resolve_port(env::var("ARISE_PORT").ok().as_deref())?;
        Ok(Self { home, port })
    }

    pub fn origin(&self) -> String {
        origin_of(self.port)
    }

    pub fn logs_dir(&self) -> PathBuf {
        self.home.join("logs")
    }

    pub fn sidecar_log(&self) -> PathBuf {
        self.logs_dir().join("desktop-sidecar.log")
    }

    pub fn token_file(&self) -> PathBuf {
        self.home.join("state").join("api-token")
    }

    pub fn pid_file(&self) -> PathBuf {
        self.home.join("state").join("daemon.pid")
    }
}

pub fn origin_of(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}

pub fn augment_path(existing: Option<&str>, user_home: Option<&Path>) -> String {
    let mut entries: Vec<String> = existing
        .unwrap_or_default()
        .split(':')
        .filter(|entry| !entry.is_empty())
        .map(str::to_string)
        .collect();
    for dir in EXTRA_PATH_DIRS {
        let resolved = if dir.starts_with('/') {
            Some(dir.to_string())
        } else {
            user_home.map(|home| home.join(dir).to_string_lossy().into_owned())
        };
        if let Some(entry) = resolved {
            if !entries.contains(&entry) {
                entries.push(entry);
            }
        }
    }
    entries.join(":")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_upgrade_credentials_are_optional_and_configuration_errors_are_redacted() {
        assert_eq!(
            resolve_upgrade_token(Ok("native-secret".into())),
            Ok(Some("native-secret".into()))
        );
        assert_eq!(resolve_upgrade_token(Ok(String::new())), Ok(None));
        assert_eq!(
            resolve_upgrade_token(Err(env::VarError::NotPresent)),
            Ok(None)
        );
        let invalid = resolve_upgrade_token(Err(env::VarError::NotUnicode("secret-value".into())));
        assert_eq!(
            invalid,
            Err("invalid native release token configuration".into())
        );
    }

    #[test]
    fn product_names_distinguish_sandbox_from_operational_windows() {
        assert_eq!(product_name(Some("Arise Sandbox")), "Arise Sandbox");
        assert_eq!(product_name(Some("Arise")), "Arise");
        assert_eq!(product_name(None), "Arise");
    }

    #[test]
    fn home_prefers_the_environment_value() {
        let home = resolve_home(Some("/data/arise"), Some(PathBuf::from("/Users/a")));
        assert_eq!(home, Ok(PathBuf::from("/data/arise")));
    }

    #[test]
    fn home_defaults_to_dot_arise_and_ignores_blank_values() {
        let expected = Ok(PathBuf::from("/Users/a/.arise"));
        assert_eq!(
            resolve_home(None, Some(PathBuf::from("/Users/a"))),
            expected
        );
        assert_eq!(
            resolve_home(Some("  "), Some(PathBuf::from("/Users/a"))),
            expected
        );
    }

    #[test]
    fn home_fails_without_any_source() {
        assert!(resolve_home(None, None).is_err());
    }

    #[test]
    fn port_defaults_and_parses() {
        assert_eq!(resolve_port(None), Ok(7777));
        assert_eq!(resolve_port(Some("")), Ok(7777));
        assert_eq!(resolve_port(Some(" 8123 ")), Ok(8123));
    }

    #[test]
    fn port_rejects_invalid_values() {
        assert!(resolve_port(Some("0")).is_err());
        assert!(resolve_port(Some("70000")).is_err());
        assert!(resolve_port(Some("abc")).is_err());
    }

    #[test]
    fn paths_live_under_the_home() {
        let config = Config {
            home: PathBuf::from("/h"),
            port: 9000,
        };
        assert_eq!(config.origin(), "http://127.0.0.1:9000");
        assert_eq!(
            config.sidecar_log(),
            PathBuf::from("/h/logs/desktop-sidecar.log")
        );
        assert_eq!(config.token_file(), PathBuf::from("/h/state/api-token"));
        assert_eq!(config.pid_file(), PathBuf::from("/h/state/daemon.pid"));
        assert_eq!(config.logs_dir(), PathBuf::from("/h/logs"));
    }

    #[test]
    fn path_keeps_existing_entries_first_and_adds_missing_ones_once() {
        let path = augment_path(Some("/usr/bin:/usr/local/bin"), Some(Path::new("/Users/a")));
        let entries: Vec<&str> = path.split(':').collect();
        assert_eq!(&entries[..2], ["/usr/bin", "/usr/local/bin"]);
        assert!(entries.contains(&"/opt/homebrew/bin"));
        assert!(entries.contains(&"/Users/a/.opencode/bin"));
        assert_eq!(
            entries
                .iter()
                .filter(|entry| **entry == "/usr/local/bin")
                .count(),
            1
        );
    }

    #[test]
    fn path_without_home_only_adds_absolute_dirs() {
        let path = augment_path(None, None);
        assert_eq!(path, "/opt/homebrew/bin:/usr/local/bin");
    }
}
