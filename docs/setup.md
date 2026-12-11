# Setup

For guided external-agent onboarding, read [Set up Arise with an external agent](agent-setup.md). Share a commit/release-pinned copy; a private raw URL alone is not usable without repository access. An authenticated checkout, existing `gh` session or attached copy is the fallback.

Install arise, open its dashboard and run a first quest. Choose the CLI, desktop app or source checkout; they use the same daemon and local data.

## CLI commands run without approval

No CLI command asks for approval, a terminal confirmation or a configured grant, in human or `--json` mode. Every command runs as soon as it is invoked; validation, authentication and server safeguards still apply.

`script test` **executes the script** with its interpreter, environment and permissions. It parses the result but does not apply returned orchestration effects. Route previews do not create quests or call the LLM router, but configured routing/filter scripts can execute. Neither command is parse-only or an OS sandbox; review scripts before using them.

`pack add`, `pack update` and `pack restore` print what they will install (scripts, permissions, secrets, binaries) and then install it. A pack with blocking problems is cancelled and exits nonzero. `worktree use` still needs `--yes` when the quest is running or the worktree is dirty, because the daemon reports that as a safety conflict.

## Requirements

- **Prebuilt CLI:** macOS or Linux, arm64 or x64. Neither Bun nor a source checkout is required.
- **Desktop app:** macOS 13+ (Apple silicon or Intel), or Linux x64 with WebKitGTK 4.1 and glibc 2.35+ (Ubuntu 22.04 or equivalent). See [Desktop app](desktop.md) for system packages and unsigned-build warnings.
- **Source:** Git and [Bun](https://bun.sh) 1.4+; `package.json` pins Bun 1.4.4 for development and CI.
- **Repository workflows:** Git on the daemon's `PATH`. The bundled `code-quest` also needs a GitHub repository, push credentials and `GITHUB_TOKEN` or an authenticated `gh` CLI for its GitHub steps.
- **Agent runtime prerequisite:** [OpenCode](https://opencode.ai) is recommended and currently the only supported runtime. Install the arise-managed binary pinned to the SDK client dependency, and configure a model provider separately. See [OpenCode runtime](#opencode-runtime).
- **Scripts:** install the interpreters your scripts need. Non-executable `.js`, `.mjs` and `.ts` files use Bun; `.py` uses Python 3, `.sh` uses Bash and `.rb` uses Ruby. Executable scripts use their own interpreter.
- **Optional webhook tunnel:** `cloudflared` for `ARISE_TUNNEL=quick`.

The release installer requires a verified agent runtime before replacing arise. Source and manual/desktop installations must perform the runtime prerequisite explicitly. The daemon and dashboard can still start with a missing runtime for diagnosis and script-only pipelines; agent steps require it and a daemon restart. An installed incompatible runtime is rejected at startup. Script interpreters are not installed. Windows is not supported.

## Install and run

The repository is currently private. Use a GitHub account with repository access for source checkout or release downloads. The prerelease [`v1.0.0-rc.1`](https://github.com/Fbin243/arise/releases/tag/v1.0.0-rc.1) was published on 2026-11-26.

- [CLI binary](#binary): install one executable, then start the daemon in a terminal.
- [Desktop app](desktop.md#install): install a DMG, AppImage or deb; opening Arise starts or attaches to the daemon.
- [Source checkout](#from-source): run the CLI and daemon with Bun.

After installing, continue with [Start the daemon and open the dashboard](#start-the-daemon-and-open-the-dashboard).

The dashboard header's bell opens notification history. Its badge counts unread notifications, disappears at zero and shows `99+` above 99; the accessible button label retains the exact count.

## Binary

New release CLI archives contain `arise`, `LICENSE`, `NOTICE`, `README.md`, `opencode-version` and `install-runtime.sh`. Choose `darwin-arm64`, `darwin-x64`, `linux-x64` or `linux-arm64`. The previously published RC predates this managed-runtime contract and is not retrofitted by these changes. Use a current source checkout until a release containing runtime metadata is published.

Authenticate with `gh auth login` if needed. Set `ARISE_VERSION` to a published release containing runtime metadata. In an empty download directory, this example selects Apple silicon macOS; change `target` for your machine:

```bash
version="${ARISE_VERSION:?choose a release containing runtime metadata}"
target=darwin-arm64
archive="arise-${version}-${target}.tar.gz"
gh release download "v${version}" --repo Fbin243/arise \
  --pattern "$archive" --pattern SHA256SUMS
grep "  ${archive}$" SHA256SUMS | shasum -a 256 -c
```

On Linux, use `sha256sum -c` instead of `shasum -a 256 -c`. Confirm that verification prints `OK` for the selected archive before extracting or running it:

```bash
tar -xzf "$archive"
release_dir="arise-${version}-${target}"
sh "$release_dir/install-runtime.sh" "$(cat "$release_dir/opencode-version")"
mkdir -p "$HOME/.local/bin"
install "arise-${version}-${target}/arise" "$HOME/.local/bin/arise"
export PATH="$HOME/.local/bin:$PATH"
arise version
```

Add that directory to `PATH` in your shell profile to keep it available in new terminals. `arise version` reports CLI, API and config versions. Checksums detect corruption, not publisher identity. Published private releases have no provenance attestations, cosign signatures or SBOM.

### Install script and mirrors

`scripts/install.sh` verifies the arise archive against `SHA256SUMS`, then installs or reuses its pinned runtime **before** replacing the CLI (default `~/.local/bin`). Missing/malformed runtime metadata, failed checksum verification or a runtime version mismatch aborts installation without replacing existing binaries. It does **not** implement GitHub authentication: anonymous raw installer URLs and release download URLs do not work while the repository is private. Use the authenticated manual download above. Historical releases without runtime metadata are rejected by the new installer.

Successful scripted installs publish `.arise-install.json` beside the executable with schema `1`, source `install.sh` and the installed release version. The installer requires an owned destination directory and refuses symlink destinations, non-file binary/marker paths and foreign-owned existing files. It stages both files privately in that directory, checks the executable before replacement and restores the prior binary if marker publication fails. A verified runtime provisioned earlier can remain after a later CLI installation failure. This is not a crash-durable two-file transaction. Automatic upgrade eligibility still requires the detector's nonroot ownership, resolved executable, writable directory, user-home and platform checks; the marker alone is not authorization. Manual extraction does not create this marker.

From an authenticated checkout, you can inspect and run the installer against a trusted mirror:

```bash
ARISE_VERSION="$version" ARISE_RELEASE_BASE=https://mirror.example/arise \
  sh scripts/install.sh
```

The mirror must serve `<base>/v<version>/<asset>` and `SHA256SUMS`; replace the example URL with your trusted mirror. `ARISE_INSTALL_DIR` changes the destination. Without `ARISE_VERSION`, the script resolves GitHub's latest stable release, which excludes release candidates; set the version explicitly for an RC or mirror.

## From source

Clone with Git credentials that have repository access:

```bash
git clone https://github.com/Fbin243/arise.git
cd arise
bun install --frozen-lockfile
bun run runtime:install
bun run build
cd packages/cli
bun link
cd ../..
arise version
```

`bun link` registers the `arise` command in Bun's global bin directory; ensure that directory is on `PATH`. Alternatively, from the repository root run `bun packages/cli/src/main.ts <command>`. Keep the checkout: packages run from source, and `bun run build` produces the dashboard.

After each `git pull`, run `bun install --frozen-lockfile`, `bun run runtime:install` and `bun run build`, then restart the daemon.

## Start the daemon and open the dashboard

For a CLI or source install:

```bash
arise daemon
```

Keep that terminal running. In another terminal with the same `ARISE_HOME` and port settings:

```bash
arise dashboard
```

Open the printed login link within two minutes. The default dashboard address is `http://127.0.0.1:7777`. The link is single-use; run the command again for a new one. The desktop app signs in automatically and offers **Open in Browser** in its tray menu; a separate CLI install is not required to use the app.

If a port is occupied, choose a free main port and webhook port with `ARISE_PORT` and `ARISE_WEBHOOK_PORT` before starting the daemon. The webhook port defaults to the main port plus one. Set the same `ARISE_PORT` for CLI commands. See [Credentials and listeners](#credentials-and-listeners) before changing bind addresses or exposing ports.

## Connect a provider and choose a model

These steps use the bundled OpenCode agents. Install the shared managed OpenCode runtime matching this checkout's client dependency first; if the daemon was already running, restart it. Personal OpenCode logins are not reused.

1. Run `arise login` to **list** providers and connection state.
2. For a provider with OAuth, run `arise login <provider-id>` and follow the sign-in instructions. For an API key, choose **Models** in the dashboard to open the **Providers** panel and save the key there, or add the provider's environment variable (such as `OPENAI_API_KEY`) to `$ARISE_HOME/.env` and restart the daemon. Keep `.env` mode `0600`. Avoid putting keys in shell history; the CLI's `--key` option takes a literal key.
3. Run `arise model` and copy an available `provider/model` reference.
4. On a fresh home, replace `provider/model` below with that reference:

```bash
arise init --model provider/model
arise config validate
arise doctor
```

`arise init` creates registry folders, editor schemas and a starter `config.yaml` with a router route over installed enabled pipelines and a closing `else: reject`. It **does not overwrite an existing config**, even with `--model`. For an existing home, set `model` in the dashboard's **Config** page or edit `~/.arise/config.yaml` and restart the daemon.

Builtin agents inherit the configured model. A model in an agent file wins over the default; config `agents.<id>.model` wins over both. Model changes apply to subsequent runs.

Check validation and doctor output before starting agent work. On a fresh home without GitHub credentials, `config validate` exits nonzero because the bundled `code-quest` references GitHub actions and events whose module requires `GITHUB_TOKEN`. This does not prevent the daemon or dashboard from starting, but the coding pipeline is not ready. Configure GitHub credentials in the daemon environment or home `.env` (or use an authenticated `gh` CLI), restart and validate again before a coding quest. A missing OpenCode installation is a separate runtime warning.

### First local quest

To check orchestration without running an agent step or modifying a repository, create `$ARISE_HOME/pipelines/first-run.yaml` (`~/.arise/pipelines/first-run.yaml` by default). You can do this before provider setup: run `arise init` without `--model` to create the folders if needed.

On an existing home with `model` or `summarizer.model` configured, quest naming can still call a model even when the pipeline has no agent steps. A fresh home without either setting avoids that call.

```yaml
description: Check that a quest can complete
steps:
  - id: ready
    uses: facts.set
    with:
      values:
        result: ready
```

Restart the daemon after saving the file, then run these commands from outside a Git repository:

```bash
arise quest "Check the local setup" --pipeline first-run
arise status
```

The CLI prints an accepted quest ID; `arise status` should then show **Done**. Inspect it with `arise show <id>` or open it in the dashboard. This explicit pipeline does not use the GitHub integration or call an agent, so it can run while those prerequisites are missing. It checks local orchestration, not provider authentication or coding-workflow readiness.

### Run a coding quest

The bundled `code-quest` plans, edits, verifies, reviews, pushes a branch, opens a GitHub pull request, waits for CI and merges. Use a trusted test repository where you authorize those effects, with working push credentials and a GitHub token that can perform those operations. Ensure its configured base branch exists (`workspace.base` defaults to `main`; use `auto` for the repository default).

Replace `/path/to/project` with that repository's absolute path:

```bash
arise repo add /path/to/project
arise route test "add a health endpoint" --repo /path/to/project
arise quest "add a health endpoint" --repo /path/to/project --pipeline code-quest
arise status
```

`route test` checks routing without creating a quest or calling the LLM router; configured route/filter scripts do execute. The explicit `--pipeline code-quest` in this first coding run skips routing. Omit it to use your configured routes.

Follow the accepted ID with `arise show <id>`. Answer planning questions with `arise answer <id> "..."`, approve a proposed plan with `arise approve <id>` or request revisions with `arise feedback <id> "..."`. Other controls include `arise steer`, `arise reject` and `arise decide`; the dashboard presents the choices for waiting steps. `arise stop --all` sets global STOP; `arise resume` clears it. These are work controls, not daemon shutdown commands: use Ctrl-C in the daemon terminal or quit the desktop app to stop its owned daemon.

### Routes in an existing config

Without matching routes, a request is rejected with the list of available pipelines. Merge this into an existing `config.yaml` to route requests through the bundled router:

```yaml
routes:
  - pipeline: router
    with:
      pipelines: [code-quest]
      mode: "{{ event.mode }}"
  - else: reject
```

The router allowlist above contains only `code-quest`; add other pipelines when you intend to route to them. See [Routes](config.md#routes) for precedence, conditions and non-LLM alternatives.

## Binary runtime details

The compiled executable embeds defaults, built-in assets and the dashboard. At daemon start it extracts them to `$ARISE_HOME/runtime/assets/<hash>/`; the hash covers the content and older extractions are removed. Do not edit extracted assets. `ARISE_DASHBOARD_DIR` overrides the dashboard directory. `arise version` works without a running daemon.

If the managed OpenCode binary is missing, the daemon logs a warning. Doctor's `runtime` check warns, the dashboard shows a persistent setup banner and agent steps fail with `opencode runtime unavailable`. Pipelines without agent steps remain available. An installed incompatible runtime causes daemon startup to fail; reinstall the pinned version before restarting. A personal OpenCode on `PATH` is not used as a fallback.

An embedding application (such as a desktop shell) can set `ARISE_PARENT_PID` to its own process id and `ARISE_PARENT_START_ID` to its start identity. The daemon validates the parent before initialization and checks every two seconds thereafter. It shuts down when the parent disappears or the PID belongs to a different start identity. Unknown identity data (including permission errors) is never proof of death. Without an explicit start identity, the first successful observation binds the identity; this cannot detect reuse before that observation. A restart (`SIGUSR2` or `POST /api/restart`) keeps both variables.

Node/Bun consumers can use `probeProcess` from `@arise/sdk/process` to obtain `{ pid, startId, groupId }` from a targeted PID query. Linux start IDs use `/proc/<pid>/stat` start ticks; macOS uses `utc:` followed by the `ps -o lstart=` format with a fixed UTC timezone and C locale, independent of the caller's environment. Legacy untagged macOS home-lock identities cannot be compared safely: they preserve ownership until the recorded PID is confirmed gone. Keep this Node-only subpath out of browser imports. Unsupported platforms and unavailable or malformed identity data return `unknown`. This probe does not supervise children or clean orphaned resources.

The macOS query has a one-second timeout, uses SIGKILL on timeout, and retains at most 4096 output bytes. Timed-out observations are retried at most three times; failure still returns `unknown`, never proof of death. Supervisor polling schedules its next check one second after the preceding check completes, avoiding a backlog of overdue identity queries.

### Managed script and shell execution

The script runner, shell runner, owned OpenCode server and executable-version check, MCP stdio discovery, tool probes, and official Claude login and subscription verification use `spawnManaged` from `@arise/sdk/managed-process`. A detached supervisor creates a process group, durably registers its identity and its owner's identity, and waits for the owner's acknowledgement before running the command. Commands and environment variables travel over IPC, not through the ledger. The supervisor watches the owner independently, including after owner `SIGKILL`, and sends group-wide TERM followed by KILL after two seconds. Normal completion also terminates remaining descendants. Attached completion waits up to five seconds after supervisor exit for the group to become empty; an unconfirmed group rejects completion and retains its ownership record. Tool scratch resources are retained when termination cannot be confirmed. Descendants that deliberately leave the process group are not covered.

Managed commands receive `ARISE_PARENT_PID` and `ARISE_PARENT_START_ID` for their actual supervising parent, replacing stale inherited bindings. The ledger separately records the calling owner's identity. Managed processes expose their completed command exit code and can discard output without leaving unread pipes that block long-running servers. MCP discovery waits for group termination before returning.

Claude login retains its synchronous start/status interface while managed registration completes asynchronously. Cancellation and shutdown wait for pending registration and terminate both the login command and subscription verification, including their descendants. Registration errors produce a safe failed status rather than exposing command output. Account namespaces and subscription checks are unchanged. Native keychain credential lookup is also managed, with a five-second command deadline and a one-MiB limit per output stream; failure still permits file-credential fallback.

Ownership records live in `$ARISE_HOME/state/ownership` (default `~/.arise/state/ownership`): directory mode `0700`, files `0600`. Symlinks, unknown entries, invalid records and unsafe permissions fail closed. Do not put unrelated files in this directory.

Upgrade snapshots exclude `state/ownership` and `state/resources`. These ledgers describe current OS and filesystem identities, not application data to roll back. Recovery preserves them in place so launching a recovery worker cannot invalidate a partially completed restore or resurrect stale ownership evidence.

Registration writes and synchronizes a private `.UUID.pending` staging file before atomically renaming it to its final UUID JSON filename and synchronizing the directory. Readers ignore unpublished staging contents while still validating their file type and permissions. A writer crash can leave staging files, but those files cannot authorize execution or cleanup and do not invalidate completed records. Concurrent removal of an already-deleted record is idempotent.

Built-in repository operations, remote discovery, revert commands and `gh auth token` also use managed execution. `runManagedCommand` is available from the SDK root through a lazy implementation import, so built-ins do not need a Node-only subpath import. It writes optional `input` while draining both output streams, preserves nonzero exit codes and strips one final newline unless `stripFinalNewline` is false, and waits for supervisor teardown before returning an output-limit error. Each stream is limited to 100 MB by default; callers can set `maxOutputBytes`. Optional `timeoutMs` deadlines trigger supervised group termination and return the resulting nonzero exit code when `reject` is false. Command errors expose exit code, stdout and stderr without including arguments in the error message. Commands without an explicit environment receive a current environment snapshot and use the owner's configured `ARISE_HOME` for their ownership ledger; `extendEnv` adds explicit variables to that snapshot. `runManagedCommandBytes` returns stdout as bytes, and exceeded output limits reject with `ManagedOutputLimitError`.

The daemon runs process reconciliation at startup and every fifteen minutes, logging the report. Reconciliation ignores records younger than sixty seconds, preserves live or unknown owners, revalidates identities before each signal, and limits a sweep to twenty-five candidate process groups. `reconcileProcesses` from `@arise/sdk/process-reconcile` supports mutation-free dry runs; unreadable or invalid ledger entries abort the sweep before any cleanup.

Authenticated `GET /api/janitor` reports running state and the latest applied report; the same state is included under `janitor` in `GET /api/status`. `POST /api/janitor/dry-run` previews reconciliation without changing ledger files, the latest applied report, or emitting applied-report logs. `POST /api/janitor/run` explicitly applies reconciliation. Concurrent sweeps return HTTP 409; an unavailable service or invalid ledger returns HTTP 503. Responses are not cacheable. CLI equivalents are `arise janitor` (or `arise janitor status`), `arise janitor --dry-run` and `arise janitor run`; these use the daemon API, not local process inspection.

Public reports identify their scope as `processes` and contain completion time, counts for every result, total action count, and at most the first 100 action details with a `truncated` flag. The last applied report is retained in memory until daemon restart. Status reads do not scan the ledger.

Authenticated `GET /api/janitor/events` emits SSE `ready`, `janitor` (applied report), and fifteen-second `ping` events. Previews never emit applied events. Slow readers retain only the latest waiting report, not an unbounded history. Preferences shows read-only process-janitor status, refreshed every thirty seconds while the page is active, with bounded action details and full result counts. Applied reports also appear in daemon logs and as an `arise.janitor.completed` bus event with process and resource counts.

Pack Git operations, pack publishing, workspace initialization, upgrade smoke checks and quick tunnels also use managed execution. Restart and upgrade launches use explicit handoffs: the supervisor atomically replaces the owner with the live target identity before acknowledging startup. Only acknowledged handoffs can detach. Restart retains the original desktop identity binding; upgrade workers and replacement daemons have independent supervision. Log files are opened without following symlinks.

Pack staging, tool scratch and native test fixture (`arise-native-fixtures-*`) directories register private filesystem ownership under `state/resources`. Records contain canonical paths, owner start identities, target and parent device/inode identities, and an optional generic scope. The janitor checks these registrations after process reconciliation, with a sixty-second grace, a twenty-five-resource removal cap, owner and filesystem identity revalidation, and mutation-free previews. Live or unknown owners, replaced paths, unsafe ledgers and surviving owned process groups preserve resources. Interrupted unpublished staging files cannot authorize deletion. Reports expose a bounded `resources` section with full counts and at most one hundred action details, including through HTTP, CLI, events and Preferences.

`scripts/rules.ts` rejects `Bun.spawn`, `Bun.spawnSync`, `Bun.$`, `execa` and `child_process` in package sources outside the SDK process helpers (`managed-process.ts`, `process-supervisor.ts` and `process-query.ts`). Bounded synchronous probes use `probeCommand` from `@arise/sdk/process-query`. Tests, test support and repository scripts are not covered. The janitor does not scan the process table for unregistered orphans, remove quest worktrees or reconcile quest sessions; stuck quests remain the watchdog's responsibility. Home locks, pid files and transaction gates recover from dead owners when next acquired. A dead supervisor identity alone does not authorize signalling a surviving group. Records are retained while that group exists or cannot be queried, including after both owner and supervisor are killed. Only a confirmed empty group permits removal; surviving descendants without independently verifiable identities require manual investigation, not automatic group signalling.

While running, the daemon writes `$ARISE_HOME/state/daemon.pid` (mode `0600`): line 1 is the daemon pid, line 2 the `ARISE_PARENT_PID` when set. A graceful stop removes it; after a crash the file may be stale, so check that the pid is alive before trusting it.

The desktop app bundles this binary as a sidecar and starts `arise daemon` with `ARISE_PARENT_PID` set; see [Desktop app](desktop.md). The bundled daemon uses the same `ARISE_HOME` (default `~/.arise`) and `ARISE_PORT` as a daemon you start yourself, so the app attaches to a running daemon instead of starting a second one.

For compilation targets and the binary smoke test, see [Release validation](release-checklist.md#build-and-smoke-test-binaries).

Maintainer CI uses the private Apple silicon self-hosted runner by default. Linux x64 release artifacts and Linux validation are temporarily deferred, not removed. See [Runner and platform controls](release-checklist.md#runner-and-platform-controls) for labels, Linux opt-ins, hosted-runner restoration and the public-repository/fork-PR prohibition.

## Credentials and listeners

The API/dashboard binds `127.0.0.1:7777` (`ARISE_HOST`, `ARISE_PORT`). All `/api/*` routes and SSE require bearer or dashboard-session authentication except minimal `GET /api/health`. Authenticated `GET /api/status` includes STOP state.

The daemon uses `ARISE_API_TOKEN` when set. Otherwise, on macOS it stores the API token in the login Keychain under service `arise.local`, account `<canonical ARISE_HOME>:api-token`. On other platforms it creates `$ARISE_HOME/state/api-token` (mode `0600`). This credential grants full API access. CLI, MCP, Telegram and the default Bun client transport use the same environment/home-scoped credential. On macOS, Node-only clients must supply `ARISE_API_TOKEN` or a custom authenticated transport; automatic Keychain access requires Bun. Custom fetch transports must supply credentials themselves.

On macOS, an existing token file is migrated without changing its value, then removed only after the Keychain value is verified. A locked or denied Keychain fails closed rather than writing a plaintext fallback. macOS may ask you to allow the daemon, CLI or desktop binary to access the item; Arise does not enable unrestricted application access. Existing backups are not rewritten and can still contain the old plaintext token. Moving or renaming the home changes its credential identity.

Desktop and local API clients share one in-memory lookup per canonical home and credential name within each process. Concurrent callers share the pending lookup; subsequent calls reuse the result, including an access failure, without prompting again. After unlocking the Keychain or changing the stored token, restart the affected process to read it again. Each new CLI process can still need Keychain access. Initial creation or migration also reads back the saved item to verify it before deleting any legacy file. Ad-hoc signed local rebuilds can require renewed macOS approval; this cache does not change signing identity or Keychain access controls.

Older binaries without Keychain support require an explicit `ARISE_API_TOKEN` after migration; they cannot discover the removed file. Upgrade workers carry the credential in their child process environment for daemon rollback, not in the persisted upgrade plan. A later manual downgrade or desktop rollback to a pre-Keychain build requires the same explicit environment configuration.

CLI and its current MCP frontend resolve the daemon from an explicit local connection option, then `ARISE_API_URL`, then `http://127.0.0.1:$ARISE_PORT` (default `7777`). Use an origin only: no credentials, path, query or fragment. Environment settings alone cannot authorize sending credentials to a remote host. The shared resolver requires explicit local `trustRemote: true` and HTTPS for remote origins; this is a programmatic option, not a new CLI flag or MCP argument. Default Node/Bun authenticated fetch is loopback-only. Credential-bound fetches reject other origins and never follow redirects, including same-origin redirects. Custom transports remain responsible for their own trust and authentication policy.

`arise dashboard` prints a single-use login link valid for two minutes. Startup logs also contain one. Opening the link creates an HttpOnly, SameSite=Strict cookie for API requests and streams. Sessions survive daemon restarts with the same API token and expire after 12 hours or a token change. `POST /api/dashboard/logout` clears the browser cookie and revokes it only in the running daemon; a copied cookie can become valid again after restart until expiry unless the API token changes. Browser writes require an allowed Origin.

The main listener answers `403` to any request whose `Host` is not `127.0.0.1`, `localhost` or `[::1]` (any port), even with a valid token; this blocks DNS rebinding. Add names reached through a reverse proxy or LAN with `ARISE_ALLOWED_HOSTS`, a comma list of `host` (any port) or `host:port` entries. Each listed host is also accepted as a browser Origin (`http://` and `https://`).

`ARISE_HOST` (default `127.0.0.1`) sets the bind address of the main listener. A non-loopback value, such as `0.0.0.0`, makes the daemon refuse to start unless `ARISE_API_TOKEN` is set in the environment or the home `.env`; the generated token file is never used for exposed binds. The daemon logs a warning when it binds beyond loopback. Treat the token as the only protection and publish the port to loopback or a trusted network only. The webhook listener always binds `127.0.0.1`.

Webhooks have a separate loopback listener, `ARISE_WEBHOOK_PORT`, default `ARISE_PORT + 1` (`7778`). Only `GET /health` and `POST /hooks/:id` exist there. Set each entry's `verify` before exposing it. API credentials and dashboard login links do not belong in webhook URLs.

`ARISE_TUNNEL=none` is the default. `ARISE_TUNNEL=quick` starts cloudflared against only the webhook listener. The main listener also rejects Cloudflare-forwarded requests. The webhook listener applies the same `Host` allowlist, plus the quick tunnel hostname, which is learned when the tunnel comes up because it is random per start. A reverse proxy in front of the webhook port must have its public hostname in `ARISE_ALLOWED_HOSTS`. Never expose the main API/dashboard port publicly. See [SECURITY.md](../SECURITY.md) for the threat model and how to report vulnerabilities.

## OpenCode runtime

Agents with `runtime: opencode` run on a private OpenCode server that the daemon starts, health-checks, restarts after a crash and stops on shutdown. It is separate from any OpenCode you use yourself: it listens on a free loopback port with a random password and keeps its state under `$ARISE_HOME/runtime/opencode/`:

- `config/opencode.json` and `config/bound-skills/`: generated on every registry load; never edit them.
- `data/` (including `opencode.db`), `state/`, `cache/`, `home/`, `xdg-config/`: server state. Sessions created by arise are stored here and do not show up in your own OpenCode.

The server does not read your machine or user scope: not `~/.config/opencode`, `~/.claude`, `~/.agents`, nor your OpenCode database and logins. arise sets `OPENCODE_CONFIG_DIR`, `OPENCODE_TEST_HOME`, `OPENCODE_DB` and the `XDG_*` directories to private folders, and strips any inherited `OPENCODE_*` variable, so a global `AGENTS.md`, global skills and global plugins never reach arise agents.

The repository scope is not blocked. In a quest worktree OpenCode behaves like regular OpenCode: it loads the repository's `AGENTS.md`, `.claude/` and `.opencode/` skills, `opencode.json(c)` and `.opencode/` folder, and agents, skills and MCP servers defined there appear next to the generated `arise-<id>` agents. Guidance in the agent's `system`, skills and MCP entries is still passed through the generated config.

Security notes:

- Repository configuration can widen what arise agents see and do inside the worktree (more instructions, MCP servers, skills, commands). Run arise only on repositories you trust, as you would run OpenCode in them.
- Two policies in the generated config cannot be undone by any repository file: `external_directory:*` tool use and every plugin (`plugin.use *`) are denied. Per-agent permissions from arise still deny everything the agent does not declare.
- OpenCode searches for configuration, `AGENTS.md` and `CLAUDE.md` from the worktree up to `/`. Files in directories above the repository are loaded into arise agents too; arise logs a warning once per file when it finds `opencode.json(c)`, `.opencode/opencode.json(c)`, `AGENTS.md` or `CLAUDE.md` above the repository root.

Permissions are enforced by OpenCode; see [Configuration](config.md#opencode-permissions).

Provider credentials: the server inherits the daemon's environment, so provider variables such as `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `AWS_*` work as usual. Accounts connected with `arise login <provider-id>` or the dashboard are saved in the arise-owned database. Personal OpenCode logins are never read or copied; connect the provider separately for arise.

The binary is shared at `$HOME/.local/share/arise/runtime/opencode`, independent of project paths, `ARISE_HOME` and CLI installation directories. No per-project binary is installed and personal `opencode` commands are not replaced. Each daemon still owns its own server process and private state.

Run `bun run runtime:install` from a source checkout, or the helper from a verified release archive as shown above. The helper downloads official OpenCode release assets and verifies their `SHA256SUMS` entry and exact `--version` before an atomic replacement. An exact matching existing runtime is reused offline. x64 uses the baseline build; Linux selects musl when its loader is present, otherwise glibc. `ARISE_OPENCODE_RELEASE_BASE` can select a trusted mirror with the same release layout; checksum verification is not publisher authentication. Symlink runtime destinations are refused.

The exact `@opencode/client` dependency in `packages/adapters/package.json` is the single version source. The daemon rejects mismatches both before launching and through `/api/info` on every health check, including restarts; unknown tools stay denied. Different arise revisions requiring different runtime versions cannot use one shared binary concurrently without a version conflict: align their versions, reinstall the shared runtime and restart their daemons.

Claude sign-in and model discovery report isolated runtime failures without hiding other providers. `GET /api/models` returns `{ available, errors }`, and `arise model` prints models to stdout and warnings to stderr.

## Local data

The home is `~/.arise/`, overridden with `ARISE_HOME`. It contains:

- `config.yaml`: settings and pack declarations.
- `.env`: secrets; process variables take precedence. Keep mode `0600`.
- `agents/`, `skills/`, `tools/`, `mcps/`, `pipelines/`, `cron/`, `webhooks/`, `channels/`, `watchers/`, `triggers/`, `actions/`, `events/`, `guardrails/`: registry files.
- `scripts/`: your executables; `schemas/`: editor schemas written by init.
- `arise.db`: orchestration state; `state/`: generated API/webhook credentials and `daemon.pid`.
- `runtime/opencode/`: private OpenCode server state, see above.
- `runtime/assets/`: assets extracted by the compiled binary.
- `worktrees/`: repository-backed quest workdirs; `workspaces/`: repository-free scratch workdirs.
- `logs/daemon.log`, `cron/output/`, `STOP`.

Back up arise by stopping the daemon and copying `$ARISE_HOME` (database, registries and `.env`). The database is upgraded automatically on startup; see Upgrade and rollback.

Managed projects may supply `config.yaml` and registry folders under `<project>/.arise/`. Bundled defaults and built-in packs provide base entries; user/project layers override them. Invalid registry entries surface problems in the log, dashboard and API. API edits reload configuration; restart after direct disk edits when a reload has not occurred.

On the dashboard's **Pipelines** page, **Shared pipelines** in the **Project** picker shows definitions available without a project. Choose a registered project in that picker to see its effective pipeline list, including its project-specific definitions. The **Write scope** control separately determines where edits are saved.

`workspace.base` defaults to `main`; `auto` uses each repository's default branch. `workspace.keep` preserves repository-free scratch directories. `ARISE_WORKTREE_ROOT` overrides the worktree root; `ARISE_WORKSPACE` selects the fallback workspace repository. See [Configuration](config.md).

Secrets are loaded at startup from the environment and home `.env`. `GITHUB_TOKEN` falls back to `gh auth token`. A missing `ARISE_WEBHOOK_SECRET` is generated in `state/webhook-secret`. Generated credentials are not written into `.env`.

## Built-in integrations

Configure built-ins under `modules.<id>`, or use the Extensions page or CLI. Invalid integration settings disable that integration with reported problems; dependent pipelines cannot run.

`--scope user` selects the user configuration and cannot be combined with `--repo`:

```sh
arise integration list --scope user
arise integration enable code --scope user
arise integration disable code --scope user
```

`--scope project` selects one registered repository and requires `--repo` on every integration command, including `list`. Register the repository with `arise repo add` as shown below and replace `/absolute/path/to/repo` throughout with its absolute path (quote the path if it contains spaces):

```sh
arise repo add /absolute/path/to/repo
arise integration list --scope project --repo /absolute/path/to/repo
arise integration enable code --scope project --repo /absolute/path/to/repo
arise integration disable code --scope project --repo /absolute/path/to/repo
```

The code planner uses `modules.code.plan.mode`: `auto`, `grill`, `direct`. Override per quest with `--grill` or `--direct`. Answer with `arise answer <id> "..."`, approve with `arise approve <id>`, request revisions with `arise feedback <id> "..."`.

For Telegram, set `ARISE_TELEGRAM_TOKEN` and `ARISE_TELEGRAM_CHAT_ID` in the home `.env`; it only accepts that chat. Telegram is an integration that contributes a send-only channel named `telegram`; inbound commands go through its authenticated HTTP API client. See the [glossary](glossary.md). To run separately, set `modules.telegram.enabled: false` and run `bun packages/server/src/boot/telegram-main.ts`, with matching API credentials and `ARISE_API_URL` or `ARISE_PORT`. Locale is selected by `ARISE_LOCALE` or `notify.locale`.

### Runtime configuration changes

OpenCode is the only shipped agent runtime. Remove obsolete provider blocks from the application configuration and select `runtime: opencode` in agent definitions. Provider authentication and model availability are managed through OpenCode. User-defined runtime registry files are no longer loaded; keep any old files backed up outside the active configuration while migrating.

Token costs use positive reported costs or models.dev rates for supported usage. Messages without usage or a reported cost are excluded. Estimated usage costs are not subscription invoices; monetary limits cannot account for excluded usage.

## MCP and packs

Run `bun /path/to/arise/packages/mcp/src/main.ts` as a stdio MCP server. It uses the same daemon URL and credentials as the CLI.

Tools cover quest reads (`arise_status`, `arise_show`, `arise_logs`), start/control (`arise_start_quest`, `arise_decide`, `arise_message`, `arise_restart`, `arise_stop`), convenience controls, global stop/resume, repositories, models, worktrees, registry list/get/save/test, pipeline run and watch management. MCP registry operations cover agents, skills, tools, MCPs, pipelines, cron, webhooks and channels; they do not expose every HTTP registry kind.

Install reviewed workflows with `arise pack add <source>`. See [Packs](packs.md). Import skill folders with `arise skills import /path/to/skills --dry-run`, then repeat without `--dry-run`.

## Upgrade and rollback

The daemon now mounts a [reviewed upgrade contract](upgrading.md) with capability-gated CLI/MCP operations, content-bound inspection and explicit trusted consent. Availability is not apply readiness: source installs cannot apply. v1.1.0 prepares the first production public pin; the operator confirmed tag-only signing configuration and secret upload under the [approved no-reviewer policy](release-signing.md#current-signing-policy), but no signing, dry run, tag or publication has occurred. Eligible tags can sign without human Environment approval; signed-manifest and public-pin verification are unchanged. Older empty-trust binaries need explicit direct installation through an independently authenticated channel, not an automatic trust upgrade. Do not bypass remaining release gates or confuse the shared managed runtime prerequisite with an Arise product upgrade.

For binary upgrades, stop the daemon, back up the home, replace the executable with a verified release and restart. For desktop upgrades, quit Arise before replacing the app/package; it uses the same home on the next launch.

The published RC1 Debian package has a [version-ordering limitation](https://github.com/Fbin243/arise/issues/69): package managers consider `1.0.0-rc.1` newer than stable `1.0.0`. A normal version-ordered upgrade may not select stable; follow the future transition guidance in that issue rather than assuming an automatic upgrade.

Before pending migrations on an existing database, arise creates a consistent SQLite backup beside it: `arise.db.bak-<schema-index>-<timestamp>-<unique-id>`. Startup logs its path and retains the five most recent automatic backups. Fresh, in-memory and up-to-date databases are not backed up.

Backup failure stops startup before migration. A database newer than the running application is refused. For rollback, stop the daemon, preserve the current database and its `-wal`/`-shm` files elsewhere, then copy a compatible backup to `arise.db` with no stale sidecars alongside it. Start the matching application version. Restoring discards changes since the backup.

## Releases

Maintainer procedures, artifact validation and publication limits are in [Release validation](release-checklist.md). For installation, use [Binary](#binary) or [Desktop app](desktop.md#install).

## Operations and development

Use `arise doctor` for health, `arise stop --all` for global STOP and `arise resume` to clear it. See [Recovery](recovery.md). Logs are JSON lines; metrics are available in JSON or Prometheus format through the authenticated API. Optional `observability.otlp` exports traces; restart after changing exporter settings.

Report vulnerabilities as described in [SECURITY.md](../SECURITY.md). Development checks and contribution rules are in [CONTRIBUTING](../CONTRIBUTING.md). Do not put secrets or user registries in the source tree.

### Pre-public history gate

The required visibility-change checks moved to [Pre-public history gate](release-checklist.md#pre-public-history-gate). `bun run forbidden-paths` checks tracked index paths only, not history, content or secrets. No private pattern file or environment variable is required.
