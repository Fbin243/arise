use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

const FIRST_DELAY: Duration = Duration::from_millis(200);
const MAX_DELAY: Duration = Duration::from_secs(1);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(2);

pub const START_BUDGET: Duration = Duration::from_secs(30);

pub struct Backoff {
    next: Duration,
}

impl Backoff {
    pub fn new() -> Self {
        Self { next: FIRST_DELAY }
    }

    pub fn next_delay(&mut self) -> Duration {
        let current = self.next;
        self.next = (current * 2).min(MAX_DELAY);
        current
    }
}

pub fn wait_until<C, S, N>(budget: Duration, mut now: N, mut check: C, mut sleep: S) -> bool
where
    C: FnMut() -> bool,
    S: FnMut(Duration),
    N: FnMut() -> Duration,
{
    let started = now();
    let mut backoff = Backoff::new();
    loop {
        if check() {
            return true;
        }
        let elapsed = now().saturating_sub(started);
        if elapsed >= budget {
            return false;
        }
        sleep(backoff.next_delay().min(budget - elapsed));
    }
}

pub fn wait_for<C: FnMut() -> bool>(budget: Duration, check: C) -> bool {
    let started = std::time::Instant::now();
    wait_until(budget, || started.elapsed(), check, std::thread::sleep)
}

pub fn health_ok(body: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|value| value.get("ok").and_then(serde_json::Value::as_bool))
        .unwrap_or(false)
}

fn agent(timeout: Duration) -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(timeout))
        .proxy(None)
        .http_status_as_error(false)
        .build()
        .into()
}

pub fn is_healthy(origin: &str) -> bool {
    let response = agent(REQUEST_TIMEOUT)
        .get(format!("{origin}/api/health"))
        .call();
    match response {
        Ok(mut response) if response.status().as_u16() == 200 => response
            .body_mut()
            .read_to_string()
            .map(|body| health_ok(&body))
            .unwrap_or(false),
        _ => false,
    }
}

pub fn post_bearer(url: &str, token: &str) -> Result<String, String> {
    let mut response = agent(REQUEST_TIMEOUT * 2)
        .post(url)
        .header("authorization", format!("Bearer {token}"))
        .send_empty()
        .map_err(|error| error.to_string())?;
    let status = response.status().as_u16();
    let body = response
        .body_mut()
        .read_to_string()
        .map_err(|error| error.to_string())?;
    if (200..300).contains(&status) {
        Ok(body)
    } else {
        Err(format!("{url} answered {status}"))
    }
}

pub fn port_in_use(port: u16) -> bool {
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&address, Duration::from_millis(500)).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use std::net::TcpListener;

    #[test]
    fn backoff_grows_from_200ms_to_1s() {
        let mut backoff = Backoff::new();
        let delays: Vec<u128> = (0..6).map(|_| backoff.next_delay().as_millis()).collect();
        assert_eq!(delays, [200, 400, 800, 1000, 1000, 1000]);
    }

    #[test]
    fn wait_succeeds_as_soon_as_the_check_passes() {
        let clock = Cell::new(Duration::ZERO);
        let calls = Cell::new(0);
        let ok = wait_until(
            START_BUDGET,
            || clock.get(),
            || {
                calls.set(calls.get() + 1);
                calls.get() == 3
            },
            |delay| clock.set(clock.get() + delay),
        );
        assert!(ok);
        assert_eq!(clock.get(), Duration::from_millis(600));
    }

    #[test]
    fn wait_gives_up_after_the_budget_without_oversleeping() {
        let clock = Cell::new(Duration::ZERO);
        let ok = wait_until(
            Duration::from_secs(30),
            || clock.get(),
            || false,
            |delay| clock.set(clock.get() + delay),
        );
        assert!(!ok);
        assert_eq!(clock.get(), Duration::from_secs(30));
    }

    #[test]
    fn health_body_must_report_ok_true() {
        assert!(health_ok("{\"ok\":true}"));
        assert!(!health_ok("{\"ok\":false}"));
        assert!(!health_ok("{}"));
        assert!(!health_ok("<html></html>"));
    }

    #[test]
    fn port_probe_sees_a_listener() {
        let listener = TcpListener::bind("127.0.0.1:0");
        assert!(listener.is_ok());
        if let Ok(listener) = listener {
            let port = listener
                .local_addr()
                .map(|address| address.port())
                .unwrap_or(0);
            assert!(port_in_use(port));
            drop(listener);
            assert!(!port_in_use(port));
        }
    }

    fn serve_once(body: &'static str) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0");
        let port = listener
            .as_ref()
            .map(|listener| {
                listener
                    .local_addr()
                    .map(|address| address.port())
                    .unwrap_or(0)
            })
            .unwrap_or(0);
        std::thread::spawn(move || {
            if let Ok(listener) = listener {
                for _ in 0..2 {
                    if let Ok((mut stream, _)) = listener.accept() {
                        use std::io::{Read, Write};
                        let mut buffer = [0u8; 2048];
                        let _ = stream.read(&mut buffer);
                        let response = format!(
                            "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        );
                        let _ = stream.write_all(response.as_bytes());
                    }
                }
            }
        });
        port
    }

    #[test]
    fn health_check_reads_the_daemon_answer() {
        let port = serve_once("{\"ok\":true}");
        assert!(is_healthy(&format!("http://127.0.0.1:{port}")));
    }

    #[test]
    fn health_check_rejects_other_servers() {
        let port = serve_once("hello");
        assert!(!is_healthy(&format!("http://127.0.0.1:{port}")));
    }

    #[test]
    fn post_returns_the_body_of_a_successful_call() {
        let port = serve_once("{\"path\":\"/auth?token=x\"}");
        let body = post_bearer(&format!("http://127.0.0.1:{port}/api/dashboard/login"), "t");
        assert_eq!(body, Ok("{\"path\":\"/auth?token=x\"}".to_string()));
    }

    #[test]
    fn post_fails_when_nothing_listens() {
        let listener = TcpListener::bind("127.0.0.1:0");
        let port = listener
            .as_ref()
            .map(|listener| {
                listener
                    .local_addr()
                    .map(|address| address.port())
                    .unwrap_or(0)
            })
            .unwrap_or(0);
        drop(listener);
        assert!(post_bearer(&format!("http://127.0.0.1:{port}/x"), "t").is_err());
    }
}
