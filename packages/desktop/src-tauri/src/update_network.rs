use crate::config;
use crate::update_manifest::{self, Manifest, Package};
use crate::update_release;
use crate::update_transport::{Fetch, Transport};
use minisign_verify::{PublicKey, Signature};
use sha2::{Digest, Sha256};

fn transport() -> Result<Transport, String> {
    Transport::new(config::upgrade_token()?.as_deref())
}

fn fetch(url: String, limit: u64) -> Fetch {
    Fetch {
        url,
        limit,
        accept: "application/octet-stream",
    }
}

pub async fn discover(tag: Option<&str>) -> Result<Manifest, String> {
    let endpoint = update_manifest::endpoint(tag)?;
    let transport = transport()?;
    let release = if transport.authenticated() {
        Some(update_release::lookup(&transport, tag).await?)
    } else {
        None
    };
    let (bytes, signature) = match &release {
        Some(release) => (
            release
                .download(&transport, ("latest.json", 1024 * 1024), |_| {})
                .await?,
            release
                .download(&transport, ("latest.json.sig.json", 4096), |_| {})
                .await?,
        ),
        None => (
            transport
                .fetch(fetch(endpoint.clone(), 1024 * 1024), |_| {})
                .await?,
            transport
                .fetch(fetch(format!("{endpoint}.sig.json"), 4096), |_| {})
                .await?,
        ),
    };
    let key = update_manifest::raw_key(&update_manifest::public_key()?)?;
    update_manifest::authenticate(&bytes, &signature, &key)?;
    let manifest: Manifest =
        serde_json::from_slice(&bytes).map_err(|_| "invalid authenticated updater manifest")?;
    if let Some(release) = release {
        release.validate_version(&manifest.version)?;
    }
    Ok(manifest)
}

pub fn verify(bytes: &[u8], package: &Package) -> Result<(), String> {
    if bytes.len() as u64 != package.size || hex::encode(Sha256::digest(bytes)) != package.sha256 {
        return Err("download does not match its authenticated size and hash".into());
    }
    verify_signature(bytes, &package.signature, &update_manifest::public_key()?)
}

fn verify_signature(bytes: &[u8], signature: &str, pin: &str) -> Result<(), String> {
    let pin =
        String::from_utf8(update_manifest::decode(pin)?).map_err(|_| "invalid updater pin")?;
    let signature = String::from_utf8(update_manifest::decode(signature)?)
        .map_err(|_| "invalid updater signature")?;
    PublicKey::decode(&pin)
        .map_err(|_| "invalid updater pin")?
        .verify(
            bytes,
            &Signature::decode(&signature).map_err(|_| "invalid updater signature")?,
            false,
        )
        .map_err(|_| "updater package signature verification failed".into())
}

pub async fn download<F>(package: &Package, progress: F) -> Result<Vec<u8>, String>
where
    F: FnMut(u64),
{
    let transport = transport()?;
    let bytes = if transport.authenticated() {
        let (tag, name) = update_release::package_location(&package.url)?;
        let release = update_release::lookup(&transport, Some(tag)).await?;
        release
            .download(&transport, (name, package.size), progress)
            .await?
    } else {
        transport
            .fetch(fetch(package.url.clone(), package.size), progress)
            .await?
    };
    verify(&bytes, package)?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};

    #[test]
    fn native_verifier_accepts_the_upstream_prehashed_vector_and_rejects_substitutions() {
        let pin = STANDARD.encode(concat!(
            "untrusted comment: minisign public key E7620F1842B4E81F\n",
            "RWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3\n"
        ));
        let signature = STANDARD.encode(concat!(
            "untrusted comment: signature from minisign secret key\n",
            "RUQf6LRCGA9i559r3g7V1qNyJDApGip8MfqcadIgT9CuhV3EMhHoN1mGTkUidF/z7SrlQgXdy8ofjb7bNJJylDOocrCo8KLzZwo=\n",
            "trusted comment: timestamp:1556193335\tfile:test\n",
            "y/rUw2y8/hOUYjZU71eHp/Wo1KZ40fGy2VJEDl34XMJM+TX48Ss/17u3IvIfbVR1FkZZSNCisQbuQY+bHwhEBg==\n"
        ));
        assert!(verify_signature(b"test", &signature, &pin).is_ok());
        assert!(verify_signature(b"Test", &signature, &pin).is_err());
        let release_pin = update_manifest::public_key();
        assert!(release_pin.is_ok());
        if let Ok(release_pin) = release_pin {
            assert!(verify_signature(b"test", &signature, &release_pin).is_err());
        }
    }

    #[test]
    fn wrong_hash_or_size_is_rejected_before_signature_processing() {
        let package = Package {
            url: String::new(),
            signature: String::new(),
            build_id: String::new(),
            assets_hash: String::new(),
            sha256: "bc4a71180870f7945155fbb02f4b0a2e3faa2a62d6d31b7039013055ed19869a".into(),
            size: 7,
        };
        let mismatch = Err("download does not match its authenticated size and hash".into());
        assert_eq!(verify(b"changed", &package), mismatch);
        assert_eq!(verify(b"short", &package), mismatch);
        assert_eq!(
            verify(b"package", &package),
            Err("invalid updater signature".into())
        );
    }
}
