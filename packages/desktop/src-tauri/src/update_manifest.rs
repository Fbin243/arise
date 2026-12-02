use base64::{engine::general_purpose::STANDARD, Engine};
use ed25519_dalek::{Signature, VerifyingKey};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use url::Url;

pub const RELEASES: &str = "https://github.com/Fbin243/arise/releases";
pub const MAX_PACKAGE: u64 = 256 * 1024 * 1024;

fn releases() -> String {
    #[cfg(feature = "desktop-update-e2e")]
    if let Some((base, _)) = crate::config::test_release() {
        return base;
    }
    RELEASES.into()
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Package {
    pub url: String,
    pub signature: String,
    pub build_id: String,
    pub assets_hash: String,
    pub sha256: String,
    pub size: u64,
}

#[derive(Deserialize)]
pub struct Manifest {
    pub version: String,
    pub notes: String,
    pub pub_date: String,
    pub channel: String,
    pub platforms: BTreeMap<String, Package>,
}

#[derive(Deserialize)]
struct Envelope {
    algorithm: String,
    signature: String,
}

pub fn public_key() -> Result<String, String> {
    #[cfg(feature = "desktop-update-e2e")]
    if let Some((_, pin)) = crate::config::test_release() {
        return Ok(pin);
    }
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).map_err(|e| e.to_string())?;
    config["plugins"]["updater"]["pubkey"]
        .as_str()
        .map(str::to_string)
        .ok_or_else(|| "compiled updater pin unavailable".to_string())
}

pub fn decode(value: &str) -> Result<Vec<u8>, String> {
    STANDARD
        .decode(value)
        .map_err(|_| "invalid base64".to_string())
}

pub fn raw_key(pin: &str) -> Result<[u8; 32], String> {
    let text = String::from_utf8(decode(pin)?).map_err(|_| "invalid pin encoding".to_string())?;
    let lines: Vec<_> = text.lines().collect();
    if lines.len() != 2 || !lines[0].starts_with("untrusted comment: ") {
        return Err("invalid pin envelope".into());
    }
    let packet = decode(lines[1])?;
    if packet.len() != 42 || &packet[..2] != b"Ed" {
        return Err("invalid pin packet".into());
    }
    packet[10..].try_into().map_err(|_| "invalid pin".into())
}

pub fn authenticate(bytes: &[u8], envelope: &[u8], key: &[u8; 32]) -> Result<(), String> {
    let envelope: Envelope =
        serde_json::from_slice(envelope).map_err(|_| "invalid metadata signature".to_string())?;
    if envelope.algorithm != "ed25519" {
        return Err("unsupported metadata signature".into());
    }
    let signature = Signature::from_slice(&decode(&envelope.signature)?)
        .map_err(|_| "invalid metadata signature".to_string())?;
    VerifyingKey::from_bytes(key)
        .map_err(|_| "invalid metadata pin".to_string())?
        .verify_strict(bytes, &signature)
        .map_err(|_| "metadata signature verification failed".into())
}

pub fn endpoint(tag: Option<&str>) -> Result<String, String> {
    match tag {
        None => Ok(format!("{}/latest/download/latest.json", releases())),
        Some(tag) => {
            let version = tag
                .strip_prefix('v')
                .and_then(|value| Version::parse(value).ok())
                .filter(|version| !version.pre.is_empty() && version.build.is_empty())
                .ok_or_else(|| "an explicit prerelease version tag is required".to_string())?;
            if tag != format!("v{version}") {
                return Err("invalid prerelease tag".into());
            }
            Ok(format!("{}/download/{tag}/latest.json", releases()))
        }
    }
}

pub fn trusted_url(url: &Url) -> bool {
    #[cfg(feature = "desktop-update-e2e")]
    if let Some((base, _)) = crate::config::test_release() {
        if let Ok(origin) = Url::parse(&base) {
            return url.origin() == origin.origin()
                && url.username().is_empty()
                && url.password().is_none()
                && url.path().starts_with("/releases/");
        }
    }
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port_or_known_default() == Some(443)
        && (url.host_str() == Some("release-assets.githubusercontent.com")
            || (url.host_str() == Some("github.com")
                && url.path().starts_with("/Fbin243/arise/releases/")))
}

fn hex_hash(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

pub fn validate(
    manifest: &Manifest,
    target: &str,
    current: &str,
    tag: Option<&str>,
) -> Result<Option<Package>, String> {
    let version = Version::parse(&manifest.version).map_err(|_| "invalid release version")?;
    let current = Version::parse(current).map_err(|_| "invalid shell version")?;
    let expected_channel = if tag.is_some() {
        "prerelease"
    } else {
        "stable"
    };
    if manifest.channel != expected_channel
        || tag.is_some_and(|tag| tag != format!("v{version}"))
        || (tag.is_none() && !version.pre.is_empty())
        || manifest.notes.trim().is_empty()
        || manifest.pub_date.is_empty()
    {
        return Err("release channel or publication metadata mismatch".into());
    }
    if version <= current {
        return Ok(None);
    }
    let package = manifest
        .platforms
        .get(target)
        .ok_or("installed format is not published")?;
    let url = Url::parse(&package.url).map_err(|_| "invalid package URL")?;
    let base = format!("{}/download/v{version}/", releases());
    if !trusted_url(&url)
        || !package.url.starts_with(&base)
        || url.query().is_some()
        || url.fragment().is_some()
        || package.size == 0
        || package.size > MAX_PACKAGE
        || !hex_hash(&package.sha256)
        || !(hex_hash(&package.assets_hash)
            || (package.assets_hash.len() == 16
                && package
                    .assets_hash
                    .bytes()
                    .all(|byte| byte.is_ascii_hexdigit())))
        || package.build_id
            != format!(
                "{:x}",
                Sha256::digest(format!("arise-build:{version}:{}", package.assets_hash))
            )[..16]
        || package.signature.is_empty()
    {
        return Err("invalid authenticated package identity".into());
    }
    let extension = if target.ends_with("-deb") {
        ".deb"
    } else if target.ends_with("-appimage") {
        ".AppImage"
    } else {
        ".app.tar.gz"
    };
    let name = package
        .url
        .strip_prefix(&base)
        .ok_or("invalid package location")?;
    if name.contains('/') || name.contains('%') || !name.ends_with(extension) {
        return Err("package format does not match the installed application".into());
    }
    Ok(Some(package.clone()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    #[test]
    fn signed_metadata_rejects_tampering_and_other_keys() {
        let key = SigningKey::from_bytes(&[7; 32]);
        let bytes = b"authenticated publication";
        let signature = STANDARD.encode(key.sign(bytes).to_bytes());
        let envelope = serde_json::to_vec(
            &serde_json::json!({"algorithm": "ed25519", "signature": signature}),
        );
        assert!(envelope.is_ok());
        if let Ok(envelope) = envelope {
            assert!(authenticate(bytes, &envelope, &key.verifying_key().to_bytes()).is_ok());
            assert!(authenticate(b"changed", &envelope, &key.verifying_key().to_bytes()).is_err());
            let other = SigningKey::from_bytes(&[8; 32]);
            assert!(authenticate(bytes, &envelope, &other.verifying_key().to_bytes()).is_err());
        }
        assert!(public_key().and_then(|pin| raw_key(&pin)).is_ok());
    }

    #[test]
    fn redirects_and_channels_do_not_accept_arbitrary_hosts_or_tags() {
        for url in [
            "http://github.com/Fbin243/arise/releases/latest",
            "https://github.com/other/repository/releases/latest",
            "https://github.com.evil.test/Fbin243/arise/releases/latest",
            "https://secret@github.com/Fbin243/arise/releases/latest",
            "https://github.com:444/Fbin243/arise/releases/latest",
        ] {
            assert!(!Url::parse(url)
                .map(|url| trusted_url(&url))
                .unwrap_or(false));
        }
        assert!(endpoint(None).is_ok());
        assert!(endpoint(Some("v1.3.0-rc.1")).is_ok());
        assert!(endpoint(Some("v1.3.0")).is_err());
        assert!(endpoint(Some("../latest")).is_err());
        assert!(endpoint(Some("v1.3.0-rc.1+extra")).is_err());
    }

    fn manifest(target: &str, suffix: &str) -> Manifest {
        let assets_hash = "a".repeat(64);
        let build_id = format!(
            "{:x}",
            Sha256::digest(format!("arise-build:2.0.0:{assets_hash}"))
        )[..16]
            .to_string();
        Manifest {
            version: "2.0.0".into(),
            notes: "Signed release notes".into(),
            pub_date: "2026-12-02T00:00:00.000Z".into(),
            channel: "stable".into(),
            platforms: BTreeMap::from([(
                target.into(),
                Package {
                    url: format!("{RELEASES}/download/v2.0.0/package{suffix}"),
                    signature: "signature".into(),
                    build_id,
                    assets_hash,
                    sha256: "b".repeat(64),
                    size: 7,
                },
            )]),
        }
    }

    #[test]
    fn formats_and_authenticated_build_identity_cannot_be_substituted() {
        for (target, suffix) in [
            ("darwin-aarch64", ".app.tar.gz"),
            ("linux-x86_64-appimage", ".AppImage"),
            ("linux-aarch64-deb", ".deb"),
        ] {
            let mut manifest = manifest(target, suffix);
            assert!(matches!(
                validate(&manifest, target, "1.2.0", None),
                Ok(Some(_))
            ));
            assert!(validate(&manifest, "other", "1.2.0", None).is_err());
            assert!(matches!(
                validate(&manifest, target, "2.0.0", None),
                Ok(None)
            ));
            if let Some(package) = manifest.platforms.get_mut(target) {
                package.assets_hash = "c".repeat(64);
            }
            assert!(validate(&manifest, target, "1.2.0", None).is_err());
        }
        let deb = manifest("linux-x86_64-deb", ".AppImage");
        assert!(validate(&deb, "linux-x86_64-deb", "1.2.0", None).is_err());
        assert!(validate(&deb, "linux-x86_64-deb", "1.2.0", Some("v2.0.0-rc.1")).is_err());
    }

    #[test]
    fn packaged_dashboard_short_hash_derives_the_authenticated_build_identity() {
        let target = "darwin-aarch64";
        let mut publication = manifest(target, ".app.tar.gz");
        if let Some(package) = publication.platforms.get_mut(target) {
            package.assets_hash = "0123456789abcdef".into();
            package.build_id =
                format!("{:x}", Sha256::digest("arise-build:2.0.0:0123456789abcdef"))[..16].into();
        }
        assert!(matches!(
            validate(&publication, target, "1.2.0", None),
            Ok(Some(_))
        ));
        if let Some(package) = publication.platforms.get_mut(target) {
            package.assets_hash = "0123456789abcde".into();
        }
        assert!(validate(&publication, target, "1.2.0", None).is_err());
    }
}
