use crate::config::Config;
use crate::login::pick_token;
use serde_json::{json, Value};
use std::fs;
use std::time::Duration;

pub fn call(config: &Config, path: &str, body: Option<Value>) -> Result<Value, String> {
    let file = fs::read_to_string(config.token_file()).ok();
    let configured = crate::config::api_token();
    let token =
        pick_token(configured.as_deref(), file.as_deref()).ok_or("native API token unavailable")?;
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(310)))
        .proxy(None)
        .max_redirects(0)
        .http_status_as_error(false)
        .build()
        .into();
    let url = format!("{}/api/{path}", config.origin());
    let mut response = match body {
        Some(body) => agent
            .post(url)
            .header("authorization", format!("Bearer {token}"))
            .header("content-type", "application/json")
            .send(body.to_string().as_bytes()),
        None => agent
            .get(url)
            .header("authorization", format!("Bearer {token}"))
            .call(),
    }
    .map_err(|_| "local desktop upgrade request failed")?;
    if response.status().as_u16() != 200 {
        return Err("local desktop upgrade request refused".into());
    }
    let text = response
        .body_mut()
        .with_config()
        .limit(1_048_576)
        .read_to_string()
        .map_err(|_| "invalid desktop readiness response")?;
    serde_json::from_str(&text).map_err(|_| "invalid desktop readiness response".into())
}

pub fn control(config: &Config, action: &str, nonce: &str) -> Result<(), String> {
    call(
        config,
        &format!("upgrade/desktop/{action}"),
        Some(json!({ "nonce": nonce })),
    )
    .map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_native_token_never_invents_browser_credentials() {
        let config = Config {
            home: std::env::temp_dir().join("arise-no-such-token"),
            port: 1,
        };
        assert!(call(&config, "upgrade/readiness", None).is_err());
    }
}
