use crate::update_manifest::RELEASES;
use crate::update_transport::{Fetch, Transport, API};
use semver::Version;
use serde::Deserialize;

#[derive(Deserialize)]
struct Asset {
    id: u64,
    name: String,
    size: u64,
}

#[derive(Deserialize)]
pub struct Release {
    pub tag_name: String,
    draft: bool,
    prerelease: bool,
    assets: Vec<Asset>,
}

fn tag_version(tag: &str) -> Result<Version, String> {
    let version = tag
        .strip_prefix('v')
        .and_then(|value| Version::parse(value).ok())
        .filter(|version| version.build.is_empty())
        .ok_or("invalid release version tag")?;
    if tag != format!("v{version}") {
        return Err("invalid release version tag".into());
    }
    Ok(version)
}

impl Release {
    pub fn validate_version(&self, version: &str) -> Result<(), String> {
        if self.tag_name != format!("v{version}") {
            return Err("authenticated metadata does not belong to the selected release".into());
        }
        Ok(())
    }

    fn parse(bytes: &[u8], tag: Option<&str>) -> Result<Self, String> {
        let release: Self =
            serde_json::from_slice(bytes).map_err(|_| "invalid GitHub release response")?;
        let version = tag_version(&release.tag_name)?;
        if release.draft
            || tag.is_some_and(|tag| tag != release.tag_name)
            || (tag.is_none() && (release.prerelease || !version.pre.is_empty()))
        {
            return Err("GitHub release does not match the requested channel or tag".into());
        }
        Ok(release)
    }

    fn asset(&self, name: &str, limit: u64) -> Result<Fetch, String> {
        let mut matching = self.assets.iter().filter(|asset| asset.name == name);
        let asset = matching.next().ok_or("release asset is not published")?;
        if matching.next().is_some() || asset.id == 0 || asset.size == 0 || asset.size > limit {
            return Err("invalid release asset inventory".into());
        }
        Ok(Fetch {
            url: format!("{API}/assets/{}", asset.id),
            limit,
            accept: "application/octet-stream",
        })
    }

    pub async fn download<F>(
        &self,
        transport: &Transport,
        asset: (&str, u64),
        progress: F,
    ) -> Result<Vec<u8>, String>
    where
        F: FnMut(u64),
    {
        transport
            .fetch(self.asset(asset.0, asset.1)?, progress)
            .await
    }
}

pub async fn lookup(transport: &Transport, tag: Option<&str>) -> Result<Release, String> {
    let endpoint = match tag {
        Some(tag) => {
            tag_version(tag)?;
            format!("{API}/tags/{tag}")
        }
        None => format!("{API}/latest"),
    };
    let bytes = transport
        .fetch(
            Fetch {
                url: endpoint,
                limit: 1024 * 1024,
                accept: "application/vnd.github+json",
            },
            |_| {},
        )
        .await?;
    Release::parse(&bytes, tag)
}

pub fn package_location(url: &str) -> Result<(&str, &str), String> {
    let path = url
        .strip_prefix(RELEASES)
        .and_then(|path| path.strip_prefix("/download/"))
        .ok_or("package does not belong to the release repository")?;
    let (tag, name) = path.split_once('/').ok_or("invalid package location")?;
    tag_version(tag)?;
    if name.is_empty()
        || !name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_.".contains(&byte))
    {
        return Err("invalid release asset name".into());
    }
    Ok((tag, name))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str, prerelease: bool, draft: bool) -> Vec<u8> {
        serde_json::json!({
            "tag_name": tag,
            "prerelease": prerelease,
            "draft": draft,
            "assets": [
                {"id": 42, "name": "latest.json", "size": 100, "url": "https://evil.test/steal"},
                {"id": 43, "name": "latest.json.sig.json", "size": 200}
            ]
        })
        .to_string()
        .into_bytes()
    }

    #[test]
    fn private_release_listing_is_bound_to_channel_tag_and_numeric_asset_identity(
    ) -> Result<(), String> {
        let stable = Release::parse(&release("v2.0.0", false, false), None)?;
        assert!(stable.validate_version("2.0.0").is_ok());
        assert!(stable.validate_version("3.0.0").is_err());
        let asset = stable.asset("latest.json", 1024)?;
        assert_eq!(asset.url, format!("{API}/assets/42"));
        assert_eq!(asset.accept, "application/octet-stream");
        assert!(stable.asset("missing", 1024).is_err());
        assert!(stable.asset("latest.json", 99).is_err());
        assert!(Release::parse(&release("v2.0.0", false, true), None).is_err());
        assert!(Release::parse(&release("v2.0.0-rc.1", false, false), None).is_err());
        assert!(Release::parse(&release("v2.0.0", true, false), None).is_err());
        assert!(Release::parse(&release("v2.0.0", false, false), Some("v3.0.0")).is_err());
        assert!(Release::parse(&release("v2.0.0-rc.1", true, false), Some("v2.0.0-rc.1")).is_ok());
        assert!(Release::parse(&release("v2.0.0+local", false, false), None).is_err());
        Ok(())
    }

    #[test]
    fn duplicate_or_unusable_asset_inventory_is_rejected() -> Result<(), String> {
        let mut stable = Release::parse(&release("v2.0.0", false, false), None)?;
        stable.assets.push(Asset {
            id: 99,
            name: "latest.json".into(),
            size: 100,
        });
        assert!(stable.asset("latest.json", 1024).is_err());
        stable.assets.pop();
        if let Some(asset) = stable.assets.first_mut() {
            asset.id = 0;
        }
        assert!(stable.asset("latest.json", 1024).is_err());
        if let Some(asset) = stable.assets.first_mut() {
            asset.id = 42;
            asset.size = 0;
        }
        assert!(stable.asset("latest.json", 1024).is_err());
        Ok(())
    }

    #[test]
    fn authenticated_package_resolution_cannot_select_a_different_repository_or_inject_a_path() {
        assert_eq!(
            package_location(&format!(
                "{RELEASES}/download/v2.0.0/Arise_2.0.0_aarch64.app.tar.gz"
            )),
            Ok(("v2.0.0", "Arise_2.0.0_aarch64.app.tar.gz"))
        );
        for url in [
            "https://github.com/other/repository/releases/download/v2.0.0/package.deb",
            "https://github.com/Fbin243/arise/releases/download/../../secrets",
            "https://github.com/Fbin243/arise/releases/download/v2.0.0/folder/package",
            "https://github.com/Fbin243/arise/releases/download/v2.0.0/package%2fsecret",
            "https://github.com/Fbin243/arise/releases/download/v2.0.0/package?token=secret",
        ] {
            assert!(package_location(url).is_err());
        }
    }
}
