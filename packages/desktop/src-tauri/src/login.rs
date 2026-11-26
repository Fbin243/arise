use crate::config::Config;
use crate::health::post_bearer;
use std::env;
use std::fs;
use url::Url;

pub fn pick_token(from_env: Option<&str>, from_file: Option<&str>) -> Option<String> {
    [from_env, from_file]
        .into_iter()
        .flatten()
        .map(str::trim)
        .find(|value| !value.is_empty())
        .map(str::to_string)
}

pub fn same_origin(candidate: &str, origin: &str) -> bool {
    match (Url::parse(candidate), Url::parse(origin)) {
        (Ok(candidate), Ok(origin)) => {
            candidate.scheme() == origin.scheme()
                && candidate.host_str() == origin.host_str()
                && candidate.port_or_known_default() == origin.port_or_known_default()
                && candidate.username().is_empty()
                && candidate.password().is_none()
        }
        _ => false,
    }
}

pub fn login_target(body: &str, origin: &str) -> Result<String, String> {
    let value: serde_json::Value =
        serde_json::from_str(body).map_err(|_| "login answer is not JSON".to_string())?;
    let field = |name: &str| value.get(name).and_then(serde_json::Value::as_str);
    let raw = field("url")
        .or_else(|| field("path"))
        .ok_or_else(|| "login answer has no url".to_string())?;
    let resolved = if raw.starts_with('/') && !raw.starts_with("//") {
        format!("{origin}{raw}")
    } else {
        raw.to_string()
    };
    if same_origin(&resolved, origin) {
        Ok(resolved)
    } else {
        Err("login url points outside the daemon origin".to_string())
    }
}

fn load_token(config: &Config) -> Result<String, String> {
    let from_file = fs::read_to_string(config.token_file()).ok();
    pick_token(
        env::var("ARISE_API_TOKEN").ok().as_deref(),
        from_file.as_deref(),
    )
    .ok_or_else(|| {
        format!(
            "no API token: set ARISE_API_TOKEN or create {}",
            config.token_file().display()
        )
    })
}

pub fn request_login_url(config: &Config) -> Result<Url, String> {
    let token = load_token(config)?;
    let origin = config.origin();
    let body = post_bearer(&format!("{origin}/api/dashboard/login"), &token)?;
    let target = login_target(&body, &origin)?;
    Url::parse(&target).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const ORIGIN: &str = "http://127.0.0.1:7777";

    #[test]
    fn token_prefers_the_environment_over_the_file() {
        assert_eq!(
            pick_token(Some(" env "), Some("file\n")),
            Some("env".to_string())
        );
        assert_eq!(pick_token(None, Some("file\n")), Some("file".to_string()));
        assert_eq!(pick_token(Some(""), Some("file")), Some("file".to_string()));
        assert_eq!(pick_token(None, Some("  ")), None);
        assert_eq!(pick_token(None, None), None);
    }

    #[test]
    fn same_origin_compares_scheme_host_and_port() {
        assert!(same_origin("http://127.0.0.1:7777/auth?token=a", ORIGIN));
        assert!(!same_origin("http://127.0.0.1:7778/auth", ORIGIN));
        assert!(!same_origin("https://127.0.0.1:7777/auth", ORIGIN));
        assert!(!same_origin("http://localhost:7777/auth", ORIGIN));
        assert!(!same_origin("http://127.0.0.1.evil.test:7777/", ORIGIN));
        assert!(!same_origin("http://user@127.0.0.1:7777/", ORIGIN));
        assert!(!same_origin("not a url", ORIGIN));
    }

    #[test]
    fn relative_paths_resolve_against_the_origin() {
        let target = login_target("{\"path\":\"/auth?token=abc\"}", ORIGIN);
        assert_eq!(
            target,
            Ok("http://127.0.0.1:7777/auth?token=abc".to_string())
        );
    }

    #[test]
    fn absolute_urls_are_accepted_only_on_the_same_origin() {
        let good = login_target("{\"url\":\"http://127.0.0.1:7777/login?code=a\"}", ORIGIN);
        assert_eq!(good, Ok("http://127.0.0.1:7777/login?code=a".to_string()));
        assert!(login_target("{\"url\":\"http://evil.test/login?code=a\"}", ORIGIN).is_err());
        assert!(login_target("{\"path\":\"//evil.test/auth\"}", ORIGIN).is_err());
    }

    #[test]
    fn malformed_answers_are_rejected() {
        assert!(login_target("nope", ORIGIN).is_err());
        assert!(login_target("{}", ORIGIN).is_err());
    }
}
