use crate::config::Config;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

#[derive(Default)]
struct Credentials {
    values: Mutex<HashMap<PathBuf, Result<String, String>>>,
}

impl Credentials {
    fn load(
        &self,
        config: &Config,
        read: impl FnOnce(&Config) -> Result<String, String>,
    ) -> Result<String, String> {
        let home = fs::canonicalize(&config.home).map_err(|_| "credential home unavailable")?;
        let mut values = self
            .values
            .lock()
            .map_err(|_| "credential cache unavailable")?;
        values.entry(home).or_insert_with(|| read(config)).clone()
    }
}

pub fn load(config: &Config) -> Result<String, String> {
    if let Some(token) = crate::login::pick_token(crate::config::api_token().as_deref(), None) {
        return Ok(token);
    }
    static CREDENTIALS: OnceLock<Credentials> = OnceLock::new();
    CREDENTIALS
        .get_or_init(Credentials::default)
        .load(config, stored)
}

#[cfg(target_os = "macos")]
fn stored(config: &Config) -> Result<String, String> {
    use security_framework::passwords::{get_generic_password, set_generic_password};
    stored_with(
        config,
        |account| match get_generic_password("arise.local", account) {
            Ok(value) => Ok(Some(value)),
            Err(error) if error.code() == -25300 => Ok(None),
            Err(_) => Err("Keychain credential access denied or unavailable".into()),
        },
        |account, value| {
            set_generic_password("arise.local", account, value)
                .map_err(|_| "Keychain credential storage denied".into())
        },
    )
}

#[cfg(target_os = "macos")]
fn stored_with(
    config: &Config,
    get: impl Fn(&str) -> Result<Option<Vec<u8>>, String>,
    set: impl Fn(&str, &[u8]) -> Result<(), String>,
) -> Result<String, String> {
    let home = fs::canonicalize(&config.home).map_err(|_| "credential home unavailable")?;
    let account = format!("{}:api-token", home.display());
    let legacy = legacy_token(config)?;
    let value = match get(&account)? {
        Some(value) => String::from_utf8(value).map_err(|_| "invalid stored credential")?,
        None => {
            let value = legacy.as_ref().ok_or("API credential missing")?;
            if value.is_empty() {
                return Err("API credential empty".into());
            }
            set(&account, value.as_bytes())?;
            if get(&account)?.as_deref() != Some(value.as_bytes()) {
                return Err("Keychain credential verification failed".into());
            }
            value.clone()
        }
    };
    if value.trim().is_empty() {
        return Err("API credential empty".into());
    }
    if let Some(legacy) = legacy {
        if legacy != value || legacy_token(config)?.is_some_and(|current| current != value) {
            return Err("Keychain credential conflicts with legacy file".into());
        }
        match fs::remove_file(config.token_file()) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err("legacy credential cleanup failed".into()),
        }
    }
    Ok(value)
}

#[cfg(target_os = "macos")]
fn legacy_token(config: &Config) -> Result<Option<String>, String> {
    match fs::read_to_string(config.token_file()) {
        Ok(value) => Ok(Some(value.trim().to_string())),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err("legacy credential unavailable".into()),
    }
}

#[cfg(not(target_os = "macos"))]
fn stored(config: &Config) -> Result<String, String> {
    let value = fs::read_to_string(config.token_file()).map_err(|_| "API credential missing")?;
    let value = value.trim().to_string();
    if value.is_empty() {
        return Err("API credential empty".into());
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn concurrent_reads_share_one_credential() -> Result<(), String> {
        let root = tempfile::tempdir().map_err(|error| error.to_string())?;
        let config = Config {
            home: root.path().to_path_buf(),
            port: 7777,
        };
        let cache = Credentials::default();
        let reads = AtomicUsize::new(0);
        std::thread::scope(|scope| {
            let handles: Vec<_> = (0..8)
                .map(|_| {
                    scope.spawn(|| {
                        cache.load(&config, |_| {
                            reads.fetch_add(1, Ordering::SeqCst);
                            Ok("stored".into())
                        })
                    })
                })
                .collect();
            for handle in handles {
                assert_eq!(handle.join().map_err(|_| "reader failed")??, "stored");
            }
            Ok::<(), String>(())
        })?;
        assert_eq!(reads.load(Ordering::SeqCst), 1);
        let alias = Config {
            home: root.path().join("."),
            port: 7777,
        };
        assert_eq!(
            cache.load(&alias, |_| Err("must not read again".into()))?,
            "stored"
        );
        Ok(())
    }

    #[test]
    fn denied_reads_are_not_retried_and_homes_remain_isolated() -> Result<(), String> {
        let root = tempfile::tempdir().map_err(|error| error.to_string())?;
        let config = Config {
            home: root.path().to_path_buf(),
            port: 7777,
        };
        let cache = Credentials::default();
        let reads = AtomicUsize::new(0);
        for _ in 0..2 {
            assert_eq!(
                cache.load(&config, |_| {
                    reads.fetch_add(1, Ordering::SeqCst);
                    Err("denied".into())
                }),
                Err("denied".into())
            );
        }
        assert_eq!(reads.load(Ordering::SeqCst), 1);
        let other = tempfile::tempdir().map_err(|error| error.to_string())?;
        let other_config = Config {
            home: other.path().to_path_buf(),
            port: 7777,
        };
        assert_eq!(cache.load(&other_config, |_| Ok("other".into()))?, "other");
        Ok(())
    }

    #[test]
    fn missing_home_never_creates_a_credential() {
        let config = Config {
            home: std::env::temp_dir().join("arise-absent-credential-home"),
            port: 7777,
        };
        assert!(stored(&config).is_err());
        assert!(!config.token_file().exists());
    }

    #[cfg(target_os = "macos")]
    mod mac {
        use super::*;
        use std::cell::RefCell;

        fn fixture() -> Result<(tempfile::TempDir, Config), String> {
            let root = tempfile::tempdir().map_err(|error| error.to_string())?;
            let config = Config {
                home: root.path().to_path_buf(),
                port: 7777,
            };
            fs::create_dir(config.home.join("state")).map_err(|error| error.to_string())?;
            Ok((root, config))
        }

        #[test]
        fn migration_preserves_the_token_and_uses_the_canonical_home() -> Result<(), String> {
            let (_root, config) = fixture()?;
            fs::write(config.token_file(), "legacy\n").map_err(|error| error.to_string())?;
            let value = RefCell::new(None::<Vec<u8>>);
            let expected = format!(
                "{}:api-token",
                fs::canonicalize(&config.home)
                    .map_err(|error| error.to_string())?
                    .display()
            );
            let get = |account: &str| {
                assert_eq!(account, expected);
                Ok(value.borrow().clone())
            };
            let set = |account: &str, token: &[u8]| {
                assert_eq!(account, expected);
                value.replace(Some(token.to_vec()));
                Ok(())
            };
            assert_eq!(stored_with(&config, get, set)?, "legacy");
            assert!(!config.token_file().exists());
            assert_eq!(stored_with(&config, get, set)?, "legacy");
            Ok(())
        }

        #[test]
        fn denial_or_failed_verification_preserves_the_legacy_file() -> Result<(), String> {
            let (_root, config) = fixture()?;
            fs::write(config.token_file(), "legacy").map_err(|error| error.to_string())?;
            assert!(stored_with(&config, |_| Err("denied".into()), |_, _| Ok(())).is_err());
            assert!(stored_with(&config, |_| Ok(None), |_, _| Err("denied".into())).is_err());
            assert!(stored_with(&config, |_| Ok(None), |_, _| Ok(())).is_err());
            assert_eq!(
                fs::read_to_string(config.token_file()).map_err(|error| error.to_string())?,
                "legacy"
            );
            Ok(())
        }

        #[test]
        fn conflicting_empty_or_invalid_values_never_replace_a_credential() -> Result<(), String> {
            let (_root, config) = fixture()?;
            fs::write(config.token_file(), "legacy").map_err(|error| error.to_string())?;
            for value in [b"different".to_vec(), b" ".to_vec(), vec![255]] {
                assert!(stored_with(
                    &config,
                    |_| Ok(Some(value.clone())),
                    |_, _| Err("must not write".into())
                )
                .is_err());
                assert!(config.token_file().exists());
            }
            fs::remove_file(config.token_file()).map_err(|error| error.to_string())?;
            assert!(
                stored_with(&config, |_| Ok(None), |_, _| Err("must not write".into())).is_err()
            );
            assert!(!config.token_file().exists());
            Ok(())
        }
    }
}
