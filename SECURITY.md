# Security

## Reporting a vulnerability

Report vulnerabilities privately through a GitHub security advisory: <https://github.com/Fbin243/arise/security/advisories/new>. Do not open a public issue or pull request for a suspected vulnerability. Include the version or commit, the configuration involved, and steps to reproduce. You can expect an acknowledgement within a few days; fixes are released as soon as they are verified.

## Supported versions

Security fixes are made for the latest release and for `main`.

## Threat model

arise is a single-user daemon that runs automation with the authority of the user who started it. It is designed for a personal machine or a private server, not as a multi-tenant service.

### Assets

- The ability to create and drive quests: whoever can call the API can start agents and shell steps that run as the daemon's user.
- Registries and scripts: writing a script, pipeline or pack into `~/.arise/` or a project's `.arise/` is code execution.
- Credentials the daemon holds: the API token, `ARISE_WEBHOOK_SECRET`, provider keys stored through the Keys API, `GITHUB_TOKEN` and other secrets from the environment or `$ARISE_HOME/.env`.
- The database (`arise.db`), logs, transcripts and worktrees under `$ARISE_HOME`.

### Trust boundaries

- Local processes of the same user are trusted: they can read `$ARISE_HOME/state/api-token` and `.env`.
- Local processes of other users are not trusted; `$ARISE_HOME` is created `0700` and secret files `0600`.
- The browser is untrusted for cross-site and DNS rebinding attacks: a web page the user visits must not be able to reach the API.
- The network is untrusted. The main listener binds loopback by default; the tunnel and a non-loopback bind are explicit opt-ins.
- The tunnel and webhook senders are untrusted. An entry's `verify` setting can require HMAC, token or provider verification. Without `verify`, the webhook entry accepts requests without sender authentication. Configure verification before exposing a webhook listener.
- Packs and scripts are trusted after the user approves them. They run unsandboxed.

### What is protected

| Threat | Mitigation | Tests |
| --- | --- | --- |
| Unauthenticated API access, including from other local processes without the token | Bearer token or dashboard session on every `/api/*` route and SSE stream; only minimal `GET /api/health` is public. Bearer tokens use constant-time comparison; dashboard sessions are validated against server-side state | `packages/server/src/http/auth.test.ts` |
| Cross-site requests from a browser (CSRF) | Dashboard cookie is `HttpOnly; SameSite=Strict`. Cookie-only non-GET/HEAD requests require an allowed `Origin`; bearer requests and cookie-authenticated GET/HEAD requests may omit `Origin` | `packages/server/src/http/auth.test.ts` |
| Stolen dashboard login links or sessions | Login codes are random, single use and expire in two minutes; sessions expire after 12 hours or an API token change and survive same-token restarts. Logout clears the browser cookie; server-side revocation is in memory only, so restart can revalidate a copied cookie until expiry | `packages/server/src/http/auth.test.ts` |
| DNS rebinding | `Host` allowlist (loopback names plus `ARISE_ALLOWED_HOSTS`) on both listeners; a foreign `Host` is rejected even with a valid token | `packages/server/src/http/host-guard.test.ts` |
| Internet exposure through the tunnel | The tunnel is off by default; when enabled it targets only the webhook listener, and the main listener rejects Cloudflare-forwarded requests | `packages/server/src/boot/daemon.test.ts`, `packages/server/src/http/auth.test.ts` |
| Forged webhooks | Optional per-entry HMAC, token or provider verification; configure it before exposure. Entries without `verify` are unauthenticated. The webhook listener exposes only `/health` and `/hooks/:id` | `packages/server/src/http/webhooks.test.ts` |
| Accidental exposure when binding beyond loopback | `ARISE_HOST` defaults to `127.0.0.1`; a non-loopback value requires an explicit `ARISE_API_TOKEN` from the daemon environment (process variables or `$ARISE_HOME/.env`), never the generated token file, or startup fails. The webhook listener stays on loopback | `packages/server/src/boot/env.test.ts`, `packages/server/src/boot/secrets.test.ts`, `packages/server/src/boot/daemon.test.ts` |
| Secrets on disk readable by others | Home `0700`, token and secret files `0600`, generated secrets never written to `.env` | `packages/server/src/boot/secrets.test.ts` |

### Agent runtime limits

The private OpenCode server separates runtime configuration, sessions and saved credentials from the user's OpenCode service. It is not an OS sandbox. Generated permissions block OpenCode's external-directory mechanism and repository plugins, but allowed shell commands, scripts and MCP processes run with the daemon user's authority and can access resources outside a worktree.

A workspace-read agent can still have side-effecting executables bound to it. Repository and ancestor guidance remain trusted inputs; see [OpenCode runtime isolation](docs/architecture.md#opencode-runtime-isolation).

### Desktop app

The desktop app (`packages/desktop`) is a shell around the daemon; the dashboard is still served by the daemon over HTTP and is never bundled into the app.

| Threat | Mitigation | Tests |
| --- | --- | --- |
| The dashboard page calling Tauri commands | Only the bundled startup and error page has an IPC capability (`capabilities/local-page.json`, local origin only, with three app commands and event listening). The dashboard origin, `http://127.0.0.1:<port>`, has no capability, so it cannot invoke any command or plugin | `packages/desktop/src-tauri/capabilities/local-page.json` |
| Navigation to other sites inside the app window | The window permits the bundled page, `about:` pages and the exact daemon origin; other HTTP/HTTPS/mail links and `window.open` go to the default browser, and other schemes are dropped | `window.rs` unit tests |
| API token in a URL or in browser history | The shell reads `ARISE_API_TOKEN` or `$ARISE_HOME/state/api-token` and calls `POST /api/dashboard/login` with a bearer header; only the returned single-use link is opened, and only when it points at `http://127.0.0.1:<port>`. The token is never put in a URL, a log or the webview | `login.rs` unit tests |
| Arbitrary programs started from the webview | The shell starts only the bundled `arise` sidecar with the argument `daemon`, from Rust; no shell plugin permission is granted to any webview | `daemon.rs` unit tests |
| Killing a daemon the user runs | On quit the app stops the daemon only when line 2 of `$ARISE_HOME/state/daemon.pid` is the app's own pid | `process.rs` unit tests |
| Orphaned daemon after an app crash | The daemon watches `ARISE_PARENT_PID` and stops within seconds | `packages/server/src/boot/parent-watch.test.ts` |

The release bundles are unsigned and not notarised: verify the checksum published with the release, and see [docs/desktop.md](docs/desktop.md) for how to open an unsigned app. A local process of the same user can still read the token file, as before.

### Out of scope

- A compromised machine or user account: anyone who can read `$ARISE_HOME` or run code as the user already has every asset above.
- Malicious packs and scripts. A pack is shown for review before installing, but once installed its scripts, hooks and shell steps run unsandboxed with the user's authority. Install only code you trust.
- Shell access given to agents. Agents and shell steps run commands as the user; limit what they can reach through the repositories and credentials you configure, not through arise.
- Exactly-once execution. Jobs run at least once: after a crash or a retry a step can run again, so side effects must be idempotent.
- Exposing the main API/dashboard listener to the public internet or an untrusted network. The token is a single shared credential with no rate limiting or per-user permissions; use a trusted network or an authenticating reverse proxy, and add its name to `ARISE_ALLOWED_HOSTS`.
- Approvals are not bound to an identity or to the reviewed commit. Whoever can call the API can approve a waiting step, and an approval does not pin the SHA that was reviewed.
- Denial of service against the local daemon.
