use tauri::{AppHandle, Manager, WebviewWindow};
use url::Url;

pub const MAIN_LABEL: &str = "main";

pub fn startup_path(development: bool) -> &'static str {
    if development {
        "desktop-startup.html"
    } else {
        "index.html"
    }
}

pub fn is_local_page(url: &Url) -> bool {
    (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
        || (matches!(url.scheme(), "http" | "https") && url.host_str() == Some("tauri.localhost"))
}

pub fn is_daemon_origin(url: &Url, origin: Option<&Url>) -> bool {
    match origin {
        Some(origin) => {
            url.scheme() == origin.scheme()
                && url.host_str() == origin.host_str()
                && url.port_or_known_default() == origin.port_or_known_default()
        }
        None => false,
    }
}

pub fn allows_navigation(url: &Url, origin: Option<&Url>, dev_origin: Option<&Url>) -> bool {
    is_local_page(url)
        || url.scheme() == "about"
        || is_daemon_origin(url, origin)
        || is_daemon_origin(url, dev_origin)
}

pub fn opens_externally(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "mailto")
}

pub fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(MAIN_LABEL)
}

pub fn reveal(app: &AppHandle) {
    if let Some(window) = main_window(app) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn navigate(app: &AppHandle, url: Url) {
    if let Some(window) = main_window(app) {
        let _ = window.navigate(url);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn on(value: &str, check: impl Fn(&Url) -> bool) -> bool {
        Url::parse(value).map(|url| check(&url)).unwrap_or(false)
    }

    fn navigable(value: &str, origin: Option<&str>) -> bool {
        let origin = origin.and_then(|value| Url::parse(value).ok());
        on(value, |url| allows_navigation(url, origin.as_ref(), None))
    }

    #[test]
    fn local_page_is_recognised_on_every_platform_scheme() {
        assert!(on("tauri://localhost/index.html", is_local_page));
        assert!(on("http://tauri.localhost/", is_local_page));
        assert!(!on("http://localhost:7777/", is_local_page));
        assert!(!on("tauri://evil/", is_local_page));
    }

    #[test]
    fn startup_uses_the_loader_in_development_and_production() {
        assert_eq!(startup_path(true), "desktop-startup.html");
        assert_eq!(startup_path(false), "index.html");
    }

    #[test]
    fn navigation_is_limited_to_the_local_page_and_the_daemon_origin() {
        let origin = Some("http://127.0.0.1:7777");
        assert!(navigable("http://127.0.0.1:7777/auth?token=a", origin));
        assert!(navigable("tauri://localhost/", origin));
        assert!(!navigable("http://127.0.0.1:7778/", origin));
        assert!(!navigable("http://localhost:7777/", origin));
        assert!(!navigable("https://example.com/", origin));
        assert!(!navigable("http://127.0.0.1:7777/", None));
        assert!(!navigable("http://127.0.0.1:1430/", origin));
    }

    #[test]
    fn configured_dev_page_stays_in_the_window_without_allowing_other_loopback_origins() {
        let origin = Url::parse("http://127.0.0.1:7777").ok();
        let dev = Url::parse("http://127.0.0.1:1430").ok();
        let allowed = |value| {
            on(value, |url| {
                allows_navigation(url, origin.as_ref(), dev.as_ref())
            })
        };
        assert!(allowed("http://127.0.0.1:1430/"));
        assert!(allowed("http://127.0.0.1:1430/index.html"));
        assert!(allowed("http://127.0.0.1:7777/auth?token=test"));
        assert!(!allowed("http://127.0.0.1:1431/"));
        assert!(!allowed("http://localhost:1430/"));
        assert!(!allowed("https://127.0.0.1:1430/"));
        assert!(!allowed("http://127.0.0.1.evil.test:1430/"));
        assert!(!allowed("https://example.com/"));
        let other_dev = Url::parse("http://127.0.0.1:1431").ok();
        assert!(on("http://127.0.0.1:1431/", |url| {
            allows_navigation(url, origin.as_ref(), other_dev.as_ref())
        }));
    }

    #[test]
    fn only_web_and_mail_links_go_to_the_default_browser() {
        assert!(on("https://example.com/", opens_externally));
        assert!(on("http://127.0.0.1:9/", opens_externally));
        assert!(on("mailto:a@b.c", opens_externally));
        assert!(!on("file:///etc/passwd", opens_externally));
        assert!(!on("javascript:alert(1)", opens_externally));
    }
}
