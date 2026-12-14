# Desktop app

The desktop app starts or finds the arise daemon, signs in to its dashboard and keeps a tray icon. Closing the window leaves cron jobs and webhooks running.

The daemon serves the dashboard; the app opens it at `http://127.0.0.1:<port>`. You can use the app and a browser at the same time. For a [web-only setup](#using-only-the-browser), run the daemon from the CLI or source instead.

## Install

The private prerelease [`v1.0.0-rc.1`](https://github.com/Fbin243/arise/releases/tag/v1.0.0-rc.1), published on 2026-11-26, includes:

- Apple silicon macOS: `darwin-arm64-Arise_1.0.0-rc.1_aarch64.dmg`.
- Intel macOS: `darwin-x64-Arise_1.0.0-rc.1_x64.dmg`.
- Linux x64: `linux-x64-Arise_1.0.0-rc.1_amd64.AppImage` or `linux-x64-Arise_1.0.0-rc.1_amd64.deb`.

Future desktop releases omit the Intel DMG to reduce hosted-runner usage. The published RC1 Intel DMG remains available and unchanged. Intel CLI archives remain cross-compiled on Apple silicon; use the CLI and browser dashboard if a later release has no Intel desktop bundle. Cross-compilation does not establish native Intel runtime compatibility.

Requirements: macOS 13+, or Linux with WebKitGTK 4.1 and glibc 2.35+ (Ubuntu 22.04 or equivalent). No Bun or source checkout is needed. Repository workflows need Git; bundled agents also need [OpenCode](#opencode) and provider/model setup. Linux arm64 desktop bundles and Windows builds are not included in this RC.

### Download and verify

Use a GitHub account with repository access. After `gh auth login`, download one asset and its checksums in an empty directory. This example selects Apple silicon macOS; replace `asset` with the filename for your platform:

```bash
asset=darwin-arm64-Arise_1.0.0-rc.1_aarch64.dmg
gh release download v1.0.0-rc.1 --repo Fbin243/arise \
  --pattern "$asset" --pattern SHA256SUMS
grep "  ${asset}$" SHA256SUMS | shasum -a 256 -c
```

On Linux, use `sha256sum -c` instead of `shasum -a 256 -c`. Confirm the selected file prints `OK` before installation. You can also download through a signed-in browser; anonymous release and raw installer URLs do not work while the repository is private.

Checksums detect corruption, not publisher identity. These builds are **not publisher-signed or notarized**: macOS uses ad-hoc signing only. The private RC has no provenance attestations, cosign signatures or SBOM. Headless sidecar checks in the release workflow do not verify clean-machine GUI installation or startup latency.

### macOS

1. Verify the download, open the `.dmg` and drag `Arise.app` to Applications.
2. First launch:
   - macOS 14 and earlier: right-click `Arise.app`, choose **Open**, then **Open**.
   - macOS 15 (Sequoia) and later: the right-click route is usually not enough. Open the app once (macOS blocks it), then go to **System Settings → Privacy & Security**, scroll to the message about Arise and choose **Open Anyway**.
   - If macOS reports the app as damaged, first recheck the checksum and source. Only for a verified download you trust, remove its quarantine flag and open it again:

     ```bash
     xattr -dr com.apple.quarantine /Applications/Arise.app
     ```

   Removing quarantine bypasses that macOS protection for this app; it does not verify the publisher. Do not disable Gatekeeper system-wide.

### Linux

- AppImage:

  ```bash
  chmod +x linux-x64-Arise_1.0.0-rc.1_amd64.AppImage
  ./linux-x64-Arise_1.0.0-rc.1_amd64.AppImage
  ```

  AppImages may require FUSE 2 support (`sudo apt install libfuse2` on Ubuntu 22.04; package names vary on newer distributions). Alternatively, run `./linux-x64-Arise_1.0.0-rc.1_amd64.AppImage --appimage-extract-and-run`. WebKitGTK and tray-library dependencies still need to be available.

- Debian and Ubuntu package:

  ```bash
  sudo apt install ./linux-x64-Arise_1.0.0-rc.1_amd64.deb
  ```

  This pulls in `libwebkit2gtk-4.1-0` and `libayatana-appindicator3-1`. The package installs `arise-desktop` and the bundled `arise` binary side by side.

  **RC1 upgrade limitation:** Debian considers package version `1.0.0-rc.1` newer than stable `1.0.0`. A normal version-ordered upgrade may not select stable. Follow the [one-time transition](#debian-release-candidate-upgrades); do not assume an automatic upgrade.

On GNOME the tray icon needs the AppIndicator extension; without it the app still works but the tray menu is not shown.

### Debian release-candidate upgrades

Release packaging normalizes Debian control versions from `1.0.0-rc.N` to `1.0.0~rc.N`, so RCs sort before stable. The app, tags and asset filenames retain SemVer; other platforms are unchanged. Stable Debian versions are unchanged.

**Private RC1 exception ([#69](https://github.com/Fbin243/arise/issues/69)):** the published RC1 `.deb` contains `1.0.0-rc.1`, which Debian sorts _after_ both normalized RC2 and `1.0.0`. Correcting later packages cannot repair that installed version. RC1's tag and assets remain unchanged.

If you installed that `.deb`, quit the app and stop any separately started daemon, then back up `~/.arise` (or your `ARISE_HOME`). Once a corrected RC2 or stable package is published, download it and verify its checksum. Select that exact local file for a one-time explicit downgrade:

```bash
sudo apt-get --allow-downgrades --no-remove install ./linux-x64-Arise_1.0.0-rc.2_amd64.deb
```

Substitute the actual downloaded filename (for stable, `linux-x64-Arise_1.0.0_amd64.deb`). Review the proposed change before confirming; do not add `-y` or use this exception for unrelated packages. This reinstalls the application without deleting `~/.arise`; do not purge the package or remove your data directory. Check `dpkg-query -W -f='${Version}\n' arise` afterward: expect `1.0.0~rc.2` or `1.0.0`, while `arise version` still reports SemVer. Subsequent normalized RC-to-stable upgrades use the ordinary install command.

## First launch

Open Arise. It should start or attach to the daemon and display the dashboard without asking you to paste a login link. Closing the window hides it; use the tray to reopen it or quit.

To run agents, install OpenCode and restart the daemon from the tray. Choose **Models** to open the **Providers** panel and connect a provider. In **Config**, set `model` to an available `provider/model` reference. See [model setup](setup.md#connect-a-provider-and-choose-a-model) for configuration initialization and a first quest. The desktop app does not install a globally available `arise` command on macOS; install the [CLI](setup.md#binary) separately to follow terminal examples.

Without GitHub credentials, the bundled coding pipeline reports validation problems even though the dashboard is usable. The [local first-run example](setup.md#first-local-quest) avoids GitHub and agent steps. Before starting `code-quest`, configure GitHub/push credentials and review its effects: it can push, open a pull request and merge.

## What it does

1. **One instance.** Launching it again only focuses the existing window.
2. **Configuration.** `ARISE_HOME` (default `~/.arise`, unchanged) and `ARISE_PORT` (default `7777`) are read from the environment of the app. Your existing data, config, registries and database are used as they are.
3. **Attach or start.** The app calls `GET http://127.0.0.1:<port>/api/health`.
   - If an arise daemon answers, the app **attaches** to it and starts nothing. This is the case when you already run `arise daemon` yourself, from a terminal or a service.
   - If the port answers but is not arise, the app shows a "port in use" screen with **Try again** and **Open logs**. Set `ARISE_PORT` to a free port and start the app again.
   - If nothing listens, it starts the bundled `arise daemon` as a child process with `ARISE_HOME`, `ARISE_PORT` and `ARISE_PARENT_PID` set, and waits up to 30 seconds for the health check. The daemon output goes to `$ARISE_HOME/logs/desktop-sidecar.log`. `PATH` is extended with the usual tool folders (`/opt/homebrew/bin`, `/usr/local/bin`, `~/.opencode/bin`, `~/.local/bin`, `~/.bun/bin`, `~/.cargo/bin`) because apps started from the Finder or a launcher do not inherit your shell `PATH`.
4. **Sign in.** The app reads `ARISE_API_TOKEN` or the home-scoped macOS Keychain item (the private token file on other platforms), asks the daemon for a single-use login link (`POST /api/dashboard/login`), checks that the link points at `http://127.0.0.1:<port>`, and opens it in the window. The API token never appears in a URL or in dashboard JavaScript. On macOS, a legacy token file is moved into Keychain after successful verification.
5. **Window and tray.** Closing the window hides it to the tray; the daemon keeps running. The tray menu has:
   - **Open Dashboard**: signs in again and shows the window.
   - **Open in Browser**: asks for a fresh single-use login link and opens it in your default browser, so the web dashboard is one click away.
   - **Restart daemon**: calls `POST /api/restart`, waits for the daemon to come back and signs in again.
   - **Open logs**: opens `$ARISE_HOME/logs` in the file manager.
   - **Quit**: exits the app (and see below for the daemon).
6. **Quit and daemon ownership.** The daemon writes `$ARISE_HOME/state/daemon.pid`; line 2 is the `ARISE_PARENT_PID`. On Quit the app stops the daemon (`SIGTERM`, then `SIGKILL` after 6 seconds) only if line 2 is the app's own pid, meaning the app started it, including after a restart. A daemon you started yourself is left running. If the app crashes, the daemon's parent watchdog stops it within a few seconds, and the next launch simply starts or attaches again.

External links in the dashboard open in the default browser, and the window refuses to navigate anywhere except the daemon address.

When starting its own daemon, the app clears any inherited `ARISE_PARENT_START_ID` alongside setting `ARISE_PARENT_PID` to its own PID. The daemon captures the app's current process identity for its parent watchdog instead of comparing the app against a launcher's stale identity. This also applies when an installer or another managed process relaunches the app.

## Using only the browser

You never need the app. With the daemon running (`arise daemon`), `arise dashboard` prints a single-use login link for `http://127.0.0.1:7777`, valid for two minutes; open it in any browser. See [Setup](setup.md#credentials-and-listeners).

## Desktop upgrade safety

Desktop sidecars report `installation.applyMechanism: "desktop"` in `/api/version` and `arise upgrade version --json`.
This identifies the required owner, not an available updater. A parent PID alone does not prove that the shell supports
verified, recoverable upgrades. A writable, user-owned macOS application with its own live sidecar can advertise
`canApply: true` with `applyMechanism: desktop`; other installations remain manual.
The dashboard and standalone apply coordinator refuse to route desktop updates through the standalone binary replacement
path, even if a review incorrectly advertises apply capability. Browser, source and independently installed CLI upgrades
retain their existing behavior. Automatic background desktop checks are not enabled.

### Current manual flow

Download and verify the official desktop package before interrupting work. Wait for running agents, scripts and jobs to
finish before quitting. Do not forcibly discard quests to install an update. Back up `$ARISE_HOME` while its daemon is
stopped, retain the previous application or Debian package outside the installation being replaced, then install and
relaunch. A daemon started outside the desktop shell remains externally owned: stop or upgrade it through its original
owner, not through the desktop updater. Do not replace a bundled sidecar with a standalone CLI archive.

macOS installations use the complete application bundle; AppImage installations use the AppImage. Debian installations
require an OS-authorized package-manager operation on a verified `.deb`, never an AppImage substitution. Retain the
previous verified `.deb` before approving any package change, including the RC1 transition described above.

Releases without an updater need one final manual installation once an updater-enabled release becomes available.
The native macOS updater installs complete verified application bundles. Other platforms still require manual installation;
there is no privileged Debian adapter.

### Revised delivery scope

[Issue #107](https://github.com/Fbin243/arise/issues/107) now targets macOS installation and relaunch, a pause-and-wait
confirmation for running quests, an offline home backup, clean owned-sidecar shutdown, version/build validation and
restoration of the previous application on failure. Its acceptance still requires a scripted local macOS run using two
locally built versions, a throwaway signing key, a localhost manifest and an isolated temporary installation, home and port.
No test may contact the user's real daemon.

[Issue #120](https://github.com/Fbin243/arise/issues/120) tracks production signing credentials and publication,
notarized `/Applications` acceptance, Linux/Debian/Windows native acceptance and automatic checks. Those are not
prerequisites for completing the revised local macOS scope of #107.

The server and native shell share a private desktop handoff. Bearer-authenticated
`POST /api/upgrade/desktop/prepare` requires a matching private `$ARISE_HOME/state/desktop-upgrade.json` nonce and an
apply-capable desktop identity. Capability requires a private ownership record, the actual bundled sidecar path, a live
parent shell and a user-owned writable macOS application. Preparation pauses new work and waits
up to five minutes for current work to finish. A timeout or error cancels the handoff and resumes scheduling.
`POST /api/upgrade/desktop/cancel` can cancel only a prepared or drained handoff, never a replacement or commit.
The native-only seal step closes cancellation before shutdown; an abort can release this seal only before replacement.

An unfinished handoff holds boot automation in maintenance. Releasing it requires the same operation and nonce, a
committing or restoring decision, a matching version/build, healthy database and assets, no readiness problems, and the
current boot proof. Terminal outcomes do not hold subsequent boots. Awaiting approval prompts remain persisted rather
than being discarded or resolved by the updater.

### Native review and download preflight

Packaged shells expose a restricted native bridge for release review, download, installation, cancellation and status.
**Install and restart** requires a verified download, validated macOS ownership and explicit confirmation to pause new
quests, await current work, back up the home and restart. Startup pages, other windows, development pages and origins other than the exact configured loopback dashboard
origin receive no updater permission. The dashboard never receives raw updater-plugin, filesystem, process or package-manager
permissions. Native commands independently validate the invoking window and origin; review and download also require a live
sidecar whose ownership record matches the shell. Externally owned daemons are not stopped or replaced.

The dashboard can explicitly check the stable channel, or opt in to a specific prerelease tag. There are no automatic native
release checks. Native discovery verifies `latest.json.sig.json` against the compiled release pin before displaying the
version, publication date or release notes. The installed bundle format selects the exact manifest entry, without a Debian
to AppImage fallback. The signed assets hash must derive the expected daemon build ID. Package downloads verify the
authenticated size and SHA-256 hash and the standard Minisign artifact signature before reporting success.

Transport accepts only HTTPS release paths in the configured GitHub repository, its GitHub API and GitHub's release-asset
CDN, and bounds redirects and response sizes. Metadata is limited to 1 MiB and packages to 256 MiB. Without credentials it
uses the public release path. Review/download failures remain visible and do not trigger standalone apply.

For private releases, set `ARISE_UPGRADE_GITHUB_TOKEN` in the environment that launches the desktop shell, then restart the
shell. Use a token with read-only Contents access to the release repository. This is the same explicit upgrade-token
setting used by standalone upgrades; the shell does not read browser credentials or accept tokens through IPC or dashboard
forms. The token stays native and is never included in updater snapshots, release metadata or error messages.

With this token, native discovery resolves the stable release or explicit prerelease tag through the fixed repository's
GitHub API, rejects drafts/channel mismatches and selects assets by exact name and numeric asset ID. Metadata and its detached
signature come from the same selected release. Its tag must match the authenticated manifest version; package requests
resolve the immutable signed version's release. API-provided download URLs are ignored. Credentials are sent only to the
initial fixed-repository API request, never to GitHub web downloads, redirected requests or the asset CDN. Redirects back
into the API, untrusted hosts, insecure URLs and credential-bearing URLs are rejected. Errors are redacted rather than
including response bodies, token values or signed CDN URLs. Inaccessible private releases require corrected native token
configuration or manual access; the dashboard has no credential-forwarding fallback.

The shell retains at most one verified package in memory. Cancellation aborts the request, clears cached bytes and invalidates
late progress/completion. Reopening the dashboard reads the shell's current status; **Refresh desktop status** reconciles an
unknown IPC response without replaying a request. Progress is polled only while a native request is active. Quitting the shell
discards an uninstalled download. Once installation begins, the shell safely extracts and verifies the application seal,
copies an independent recovery helper, and persists a private operation journal before draining the daemon.

### Signed desktop release metadata

New release workflows record the desktop build identity and require every enabled target's complete package inventory.
After Debian version normalization, the protected `release-signing` job authenticates package names, byte sizes,
SHA-256 hashes and expected daemon build identities in `desktop-release.json`, with an Ed25519 signature in
`desktop-release.json.sig`. A desktop build must match the corresponding CLI release build identity.
Each normalized Debian package also receives a detached Ed25519 signature document named `<package>.deb.sig.json`.
Missing packages or build records and inconsistent identities prevent publication. The existing pinned release key
and protected signing credentials are used; private credentials are never embedded in dashboard assets.

The shell now includes the updater plugin, enables updater artifacts and pins the existing protected release key in
Tauri's Minisign public-key format. The protected signing job produces Tauri-compatible prehashed Minisign `.sig` files
for the complete macOS `.app.tar.gz`, AppImages and normalized Debian packages. No signing secret enters the desktop
build matrix. macOS packaging explicitly ad-hoc seals the sidecar, executable and application before creating both the
disk image and updater archive; this is not Developer ID signing or notarization.

`latest.json` binds immutable tag download URLs and signatures to the expected build identity, assets hash, size and
SHA-256 hash. Its `notes` preserve the matching `CHANGELOG.md` section used by the release-notes generator (an exact
candidate section takes precedence over the stable section). Its RFC3339 UTC `pub_date` records the publication
metadata's issuance time in the protected signing job, not a later GitHub API `published_at` value. Missing notes or an
invalid date stop updater publication. `latest.json.sig.json` authenticates all those fields with the pinned release key.
Stable discovery uses GitHub's latest stable release; prerelease manifests point to their explicit release tag and require opt-in.
Linux entries are format-specific (`linux-x86_64-appimage`, `linux-x86_64-deb`, and their `aarch64` equivalents):
a future native adapter must choose the installed format explicitly. A Debian signature does not authorize package
installation or provide a privileged adapter. The published `desktop-updater.pub` is informational, not a trust source.

Publication alone does not enable desktop apply support. The macOS installer additionally validates ownership and writability,
binds installation to the confirmed review and re-verifies cached package bytes. Linux and Debian remain review/download only.
Private releases require the native upgrade-token configuration above or GitHub access through the manual download flow.
Stable users must not receive prereleases without explicit opt-in.

### Recovery guidance

Upgrade journals and offline snapshots live under `$ARISE_HOME/state/upgrades` and `$ARISE_HOME/backups/upgrades`.
New snapshots cover only [Arise application state](upgrading.md#backup-scope-and-snapshots); OpenCode, browser profiles and discovery source copies stay in place and are not copied or rolled back.
Desktop operations retain `plan.json`, launch intent/receipts, `helper.log`, a copied home worker and
`previous.app` in a private `.arise-update-<nonce>` sibling of the installed application. The helper runs outside the app,
requires clean owned-sidecar shutdown and the authoritative server home lease before snapshotting or restoring data.
The copied worker reuses verified server snapshots under `$ARISE_HOME/backups/upgrades/<nonce>` and holds the lease
through the entire operation, including ledger-based restoration without renaming the home or its lock. The helper swaps the complete application. The candidate
starts in maintenance; its version, build identity, boot proof, database and assets must pass before work resumes.

A pre-commit failure stops only the identified candidate, restores the previous application and offline home, verifies
the old daemon, and resumes it. Failed snapshot entries and applications are retained for diagnosis. A candidate first
persists a transaction-bound launch receipt and cannot initialize Tauri or its daemon until the helper durably acknowledges
its PID and process identity. Recovery cancels the launch intent before reconciling even an unacknowledged child;
uncertain ownership refuses data restoration. An interrupted helper
uses its durable phase and an exclusive lock to resume recovery. Commit-response ambiguity never triggers data rollback:
the helper reconciles the actual running identity and maintenance state first. Reopened dashboards show committed,
rolled-back or recovery-required outcomes without resubmitting installation.

For manual recovery, retain logs and backups outside the installation being replaced. If the new application fails before accepting work, quit it and restore the previous
application and a compatible offline home backup together. Never restore an old data snapshot automatically after the
candidate has accepted work: doing so loses new data. Preserve logs, backups and any operation journals when the outcome
is uncertain, keep work paused and establish which version last accepted work before recovery.

The isolated local acceptance builds two real versions, ad-hoc seals them, signs localhost release metadata and packages
with a throwaway key, preserves a pending approval across upgrade and rollback, rejects tampered downloads and wrong keys,
and injects helper death immediately after spawning a candidate but before persisting its PID acknowledgement:

```bash
ARISE_DESKTOP_E2E=1 bun test --timeout 600000 scripts/desktop-e2e-build.test.ts
ARISE_DESKTOP_E2E=1 bun test --timeout 600000 scripts/desktop-update-e2e.test.ts
```

Evidence, build logs, helper journals and isolated homes remain under the path recorded in ignored
`local/desktop-e2e-path`. The test-only compile feature uses a separate application identifier and accepts only an explicit
localhost release endpoint; production builds cannot override their pinned trust through these test settings.
Production and other-platform evidence belongs to #120. Local evidence does not establish notarized `/Applications`
or Linux/Debian/Windows acceptance. Do not upload or edit a PR automatically; attach retained evidence during the review handoff.

## OpenCode

The desktop bundle does not download or install an agent runtime automatically. Before using agents, install the shared arise-managed OpenCode runtime matching the client dependency using `bun run runtime:install` from a source checkout, or the helper in a verified new CLI release archive; see [Setup](setup.md#opencode-runtime). The app can start without it for diagnosis: the dashboard shows a setup banner, `arise doctor` warns, and agent steps fail. A personal OpenCode on `PATH` is not a substitute. After installation use **Restart daemon** from the tray. Provider login remains separate from your personal OpenCode login.

## Troubleshooting

- **"Port 7777 is used by another program."** Something other than arise listens on the port. Stop it, or quit Arise and launch it directly from a terminal with `ARISE_PORT=7790 /Applications/Arise.app/Contents/MacOS/arise-desktop` on macOS or `ARISE_PORT=7790 ./linux-x64-Arise_1.0.0-rc.1_amd64.AppImage` on Linux. Ensure the webhook port (by default `7791` in this example) is also free. The CLI needs the same `ARISE_PORT`.
- **"The daemon did not start."** Open the logs (tray, or `$ARISE_HOME/logs/desktop-sidecar.log`). A common cause is another daemon using the same `ARISE_HOME`.
- **"Could not sign in."** The app needs the API token of the daemon it attached to. If that daemon uses `ARISE_API_TOKEN` from its environment, start the app with the same variable. Otherwise use the same home and, on macOS, allow access to its Keychain credential if prompted. A locked or denied Keychain does not fall back to a plaintext file.
- **The desktop asks you to sign in again after sleep.** Sessions survive restarts with the same API token, but expire after 12 hours or a token change. Click **Sign in again** inside the desktop window to create a fresh session without restarting the daemon or opening the tray. Browser windows still require a new `arise dashboard` link or **Open in Browser** from the tray.
- **No tray icon on Linux.** Install the AppIndicator support for your desktop (`gnome-shell-extension-appindicator` on GNOME).
- **Large sidecar log.** Quit the app before rotating or removing `$ARISE_HOME/logs/desktop-sidecar.log`. Your data lives in `$ARISE_HOME`; removing the application does not remove that home. See [Local data](setup.md#local-data) and [Upgrade and rollback](setup.md#upgrade-and-rollback) before changing or restoring it.

## Building from source

Start from the [source checkout](setup.md#from-source) with dependencies installed. You also need the stable Rust toolchain and, on Linux, the WebKit build packages listed in [CONTRIBUTING](../CONTRIBUTING.md#desktop-app).

```bash
bun run desktop:build
```

This compiles the `arise` binary for the current machine, copies it to `packages/desktop/src-tauri/binaries/arise-<target triple>` (`bun run desktop:sidecar`), and runs `tauri build`. Bundles are written to `packages/desktop/src-tauri/target/release/bundle/`. On macOS the `.dmg` step styles the window through Finder; in a session without a desktop (SSH, CI) run it with `CI=true` to skip that. To run the app against a source checkout during development, use `bun run --filter @arise/desktop dev` after preparing the sidecar.

Updater-enabled local builds require Tauri signing credentials. For an unsigned development bundle, prepare the binary
and sidecar as above, then use `bun run --filter @arise/desktop build --no-sign`. Do not publish that bundle directly;
the release workflow seals macOS applications and signs the final updater bytes in the protected signing job.

The app version is kept in lockstep with the repository: `bun run desktop:version` checks `package.json`, the desktop `package.json`, `tauri.conf.json`, `Cargo.toml` and `Cargo.lock`, and `bun run desktop:version --set <version>` rewrites the desktop files.
