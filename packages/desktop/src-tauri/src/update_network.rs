use crate::update_manifest::{self, Manifest, Package};
use minisign_verify::{PublicKey, Signature};
use reqwest::{redirect::Policy, Client};
use sha2::{Digest, Sha256};
use std::time::Duration;
use url::Url;

fn client() -> Result<Client, String> {
    Client::builder()
        .user_agent("arise-desktop-updater")
        .no_proxy()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(900))
        .redirect(Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 || !update_manifest::trusted_url(attempt.url()) {
                attempt.error("updater redirect rejected")
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|_| "cannot initialize updater transport".into())
}

async fn fetch<F>(url: &str, limit: u64, mut progress: F) -> Result<Vec<u8>, String>
where
    F: FnMut(u64),
{
    let parsed = Url::parse(url).map_err(|_| "invalid updater URL")?;
    if !update_manifest::trusted_url(&parsed) {
        return Err("updater URL rejected".into());
    }
    let mut response = client()?
        .get(parsed)
        .send()
        .await
        .map_err(|_| "updater request failed; private releases require manual access")?
        .error_for_status()
        .map_err(|_| "updater release is not accessible")?;
    if response
        .content_length()
        .is_some_and(|length| length > limit)
    {
        return Err("updater response exceeds its authenticated size limit".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "updater download interrupted")?
    {
        if bytes.len() as u64 + chunk.len() as u64 > limit {
            return Err("updater response exceeds its authenticated size limit".into());
        }
        bytes.extend_from_slice(&chunk);
        progress(bytes.len() as u64);
    }
    Ok(bytes)
}

pub async fn discover(tag: Option<&str>) -> Result<Manifest, String> {
    let endpoint = update_manifest::endpoint(tag)?;
    let bytes = fetch(&endpoint, 1024 * 1024, |_| {}).await?;
    let signature = fetch(&format!("{endpoint}.sig.json"), 4096, |_| {}).await?;
    let key = update_manifest::raw_key(&update_manifest::public_key()?)?;
    update_manifest::authenticate(&bytes, &signature, &key)?;
    serde_json::from_slice(&bytes).map_err(|_| "invalid authenticated updater manifest".into())
}

pub fn verify(bytes: &[u8], package: &Package) -> Result<(), String> {
    if bytes.len() as u64 != package.size
        || format!("{:x}", Sha256::digest(bytes)) != package.sha256
    {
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
    let bytes = fetch(&package.url, package.size, progress).await?;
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
            sha256: format!("{:x}", Sha256::digest(b"package")),
            size: 7,
        };
        assert!(verify(b"changed", &package).is_err());
        assert!(verify(b"short", &package).is_err());
        assert!(verify(b"package", &package).is_err());
    }
}
