use crate::update_manifest;
use reqwest::header::{HeaderValue, ACCEPT, AUTHORIZATION};
use reqwest::{redirect::Policy, Client, Request, Response};
use std::future::Future;
use std::time::Duration;
use url::Url;

pub const API: &str = "https://api.github.com/repos/Fbin243/arise/releases";

pub struct Fetch {
    pub url: String,
    pub limit: u64,
    pub accept: &'static str,
}

pub struct Transport {
    client: Client,
    token: Option<HeaderValue>,
}

fn api_url(url: &Url) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some("api.github.com")
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && url.path().starts_with("/repos/Fbin243/arise/releases/")
}

fn redirect(from: &Url, response: &Response) -> Result<Url, String> {
    let location = response
        .headers()
        .get(reqwest::header::LOCATION)
        .and_then(|value| value.to_str().ok())
        .ok_or("updater redirect has no valid location")?;
    let next = from
        .join(location)
        .map_err(|_| "invalid updater redirect")?;
    if !update_manifest::trusted_url(&next) {
        return Err("updater redirect rejected".into());
    }
    Ok(next)
}

async fn read<F>(mut response: Response, limit: u64, mut progress: F) -> Result<Vec<u8>, String>
where
    F: FnMut(u64),
{
    if !response.status().is_success() {
        return Err("updater release is not accessible; check repository access and token".into());
    }
    let declared = response
        .headers()
        .get(reqwest::header::CONTENT_LENGTH)
        .map(|value| {
            value
                .to_str()
                .ok()
                .and_then(|value| value.parse::<u64>().ok())
                .ok_or("invalid updater response length")
        })
        .transpose()?;
    if declared.is_some_and(|length| length > limit)
        || response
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

impl Transport {
    pub fn new(token: Option<&str>) -> Result<Self, String> {
        if rustls::crypto::CryptoProvider::get_default().is_none()
            && rustls::crypto::aws_lc_rs::default_provider()
                .install_default()
                .is_err()
            && rustls::crypto::CryptoProvider::get_default().is_none()
        {
            return Err("cannot initialize updater TLS provider".into());
        }
        let token = token
            .filter(|value| !value.is_empty())
            .map(|value| {
                if value.len() > 8192 {
                    return Err("invalid native release token configuration");
                }
                let mut header = HeaderValue::from_str(&format!("Bearer {value}"))
                    .map_err(|_| "invalid native release token configuration")?;
                header.set_sensitive(true);
                Ok(header)
            })
            .transpose()?;
        let client = Client::builder()
            .user_agent("arise-desktop-updater")
            .no_proxy()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(900))
            .redirect(Policy::none())
            .build()
            .map_err(|_| "cannot initialize updater transport")?;
        Ok(Self { client, token })
    }

    pub fn authenticated(&self) -> bool {
        self.token.is_some()
    }

    fn request(&self, url: Url, accept: &'static str, initial: bool) -> Result<Request, String> {
        if !api_url(&url) && !update_manifest::trusted_url(&url) {
            return Err("updater URL rejected".into());
        }
        let authenticate = initial && api_url(&url);
        let mut request = self.client.get(url).header(ACCEPT, accept);
        if authenticate {
            request = request.header("x-github-api-version", "2022-11-28");
            if let Some(token) = &self.token {
                request = request.header(AUTHORIZATION, token.clone());
            }
        }
        request
            .build()
            .map_err(|_| "invalid updater request".into())
    }

    async fn perform<F, S, R>(
        &self,
        fetch: Fetch,
        progress: F,
        mut send: S,
    ) -> Result<Vec<u8>, String>
    where
        F: FnMut(u64),
        S: FnMut(Request) -> R,
        R: Future<Output = Result<Response, String>>,
    {
        let mut url = Url::parse(&fetch.url).map_err(|_| "invalid updater URL")?;
        for hop in 0..=4 {
            let response = send(self.request(url.clone(), fetch.accept, hop == 0)?).await?;
            if response.status().is_redirection() {
                if hop == 4 {
                    return Err("too many updater redirects".into());
                }
                url = redirect(&url, &response)?;
                continue;
            }
            return read(response, fetch.limit, progress).await;
        }
        Err("too many updater redirects".into())
    }

    pub async fn fetch<F>(&self, fetch: Fetch, progress: F) -> Result<Vec<u8>, String>
    where
        F: FnMut(u64),
    {
        self.perform(fetch, progress, |request| async {
            self.client
                .execute(request)
                .await
                .map_err(|_| "updater request failed".into())
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fetch(url: &str, limit: u64) -> Fetch {
        Fetch {
            url: url.into(),
            limit,
            accept: "application/octet-stream",
        }
    }

    fn response(status: u16, location: Option<&str>, body: &str) -> Result<Response, String> {
        let mut builder = http::Response::builder().status(status);
        if let Some(location) = location {
            builder = builder.header("location", location);
        }
        builder
            .body(body.to_string())
            .map(Response::from)
            .map_err(|_| "invalid test response".into())
    }

    #[test]
    fn private_asset_redirects_never_forward_authorization() -> Result<(), String> {
        let transport = Transport::new(Some("native-secret"))?;
        let mut calls = 0;
        let bytes = tauri::async_runtime::block_on(transport.perform(
            fetch(&format!("{API}/assets/42"), 4),
            |_| {},
            |request| {
                calls += 1;
                let authorization = request.headers().get(AUTHORIZATION);
                let response = match calls {
                    1 => {
                        assert_eq!(authorization.map(|value| value.as_bytes()), Some(b"Bearer native-secret".as_slice()));
                        assert!(authorization.is_some_and(HeaderValue::is_sensitive));
                        assert!(!format!("{request:?}").contains("native-secret"));
                        response(302, Some("https://release-assets.githubusercontent.com/download?signature=opaque"), "")
                    }
                    2 => {
                        assert!(authorization.is_none());
                        assert!(request.headers().get("x-github-api-version").is_none());
                        response(307, Some("https://release-assets.githubusercontent.com/final"), "")
                    }
                    _ => {
                        assert!(authorization.is_none());
                        response(200, None, "data")
                    }
                };
                std::future::ready(response)
            },
        ))?;
        assert_eq!(bytes, b"data");
        assert_eq!(calls, 3);
        Ok(())
    }

    #[test]
    fn malicious_redirects_and_requests_are_rejected_without_sending_credentials(
    ) -> Result<(), String> {
        let transport = Transport::new(Some("native-secret"))?;
        for location in [
            "https://evil.test/file",
            "http://release-assets.githubusercontent.com/file",
            "https://secret@release-assets.githubusercontent.com/file",
            "https://api.github.com/repos/other/repository/releases/assets/1",
            "https://api.github.com/repos/Fbin243/arise/releases/assets/2",
            "https://release-assets.githubusercontent.com:444/file",
        ] {
            let mut calls = 0;
            let result = tauri::async_runtime::block_on(transport.perform(
                fetch(&format!("{API}/assets/42"), 4),
                |_| {},
                |_| {
                    calls += 1;
                    std::future::ready(response(302, Some(location), ""))
                },
            ));
            assert!(result.is_err());
            assert_eq!(calls, 1);
        }
        for url in [
            "https://api.github.com/repos/other/repository/releases/latest",
            "https://api.github.com/user",
            "https://token@api.github.com/repos/Fbin243/arise/releases/latest",
        ] {
            assert!(transport
                .request(
                    Url::parse(url).map_err(|_| "test URL")?,
                    "application/json",
                    true
                )
                .is_err());
        }
        assert!(!Transport::new(Some("native-secret\ninjected"))
            .err()
            .ok_or("missing error")?
            .contains("native-secret"));
        Ok(())
    }

    #[test]
    fn anonymous_requests_limits_failures_and_redirect_loops_are_bounded() -> Result<(), String> {
        let transport = Transport::new(None)?;
        assert!(!transport.authenticated());
        let mut progress = Vec::new();
        let result = tauri::async_runtime::block_on(transport.perform(
            fetch(&format!("{API}/latest"), 4),
            |size| progress.push(size),
            |request| {
                assert!(request.headers().get(AUTHORIZATION).is_none());
                std::future::ready(response(200, None, "too large"))
            },
        ));
        assert!(result.is_err());
        assert!(progress.is_empty());
        let mut calls = 0;
        let result = tauri::async_runtime::block_on(transport.perform(
            fetch(&format!("{API}/assets/42"), 4),
            |_| {},
            |_| {
                calls += 1;
                std::future::ready(response(
                    302,
                    Some("https://release-assets.githubusercontent.com/loop"),
                    "",
                ))
            },
        ));
        assert!(result.is_err());
        assert_eq!(calls, 5);
        for status in [401, 403, 404, 429, 500] {
            let result = tauri::async_runtime::block_on(transport.perform(
                fetch(&format!("{API}/latest"), 4),
                |_| {},
                |_| std::future::ready(response(status, None, "private-secret-server-error")),
            ));
            assert!(result.is_err());
            assert!(!result
                .err()
                .ok_or("missing error")?
                .contains("private-secret"));
        }
        Ok(())
    }

    #[test]
    fn configured_tokens_do_not_authorize_web_downloads_and_declared_lengths_are_bounded(
    ) -> Result<(), String> {
        let transport = Transport::new(Some("native-secret"))?;
        assert!(transport.authenticated());
        let mut progress = Vec::new();
        let bytes = tauri::async_runtime::block_on(transport.perform(
            fetch(
                "https://github.com/Fbin243/arise/releases/download/v2.0.0/package.deb",
                4,
            ),
            |size| progress.push(size),
            |request| {
                assert!(request.headers().get(AUTHORIZATION).is_none());
                std::future::ready(response(200, None, "data"))
            },
        ))?;
        assert_eq!(bytes, b"data");
        assert_eq!(progress.last(), Some(&4));
        let oversized = http::Response::builder()
            .status(200)
            .header("content-length", "999")
            .body("data")
            .map(Response::from)
            .map_err(|_| "invalid test response")?;
        let result = tauri::async_runtime::block_on(read(oversized, 4, |_| {}));
        assert!(result.is_err());
        assert!(Transport::new(Some(&"x".repeat(8193))).is_err());
        Ok(())
    }
}
