# Desktop app

arise has two ways to reach the dashboard, and they work side by side:

- **Web dashboard.** Run `arise daemon` (from source or the prebuilt binary) and open `http://127.0.0.1:7777` in any browser, using the single-use link from `arise dashboard`. Nothing about this path depends on the desktop app.
- **Desktop app.** A small Tauri shell that starts or finds the daemon for you, signs in without a link, and keeps a tray icon so cron jobs and webhooks keep running when the window is closed.

The desktop app does not contain the dashboard. The dashboard stays inside the daemon and is served over HTTP exactly as before; the app only opens a window on `http://127.0.0.1:<port>` and can hand the same address to your browser (tray item **Open in Browser**). You can run the web dashboard and the desktop app at the same time against the same daemon.

## Install

Releases are attached to [GitHub releases](https://github.com/Fbin243/arise/releases): `Arise_<version>_<arch>.dmg` for macOS (Apple silicon and Intel), and an AppImage and a `.deb` for Linux. The bundles are **not signed or notarised**, so the first launch needs one extra step.

Requirements: macOS 13 or later, or Linux with webkit2gtk 4.1 (Ubuntu 22.04 or equivalent, glibc 2.35 or later). `git` must be installed. The OpenCode CLI is only needed for agent steps; see [OpenCode](#opencode).

### macOS

1. Open the `.dmg` and drag `Arise.app` to Applications.
2. First launch:
   - macOS 14 and earlier: right-click `Arise.app`, choose **Open**, then **Open**.
   - macOS 15 (Sequoia) and later: the right-click route is usually not enough. Open the app once (macOS blocks it), then go to **System Settings → Privacy & Security**, scroll to the message about Arise and choose **Open Anyway**.
   - If the browser download makes macOS say that the app is damaged, remove the quarantine flag and open it again:

     ```bash
     xattr -dr com.apple.quarantine /Applications/Arise.app
     ```

   Files fetched with `curl` carry no quarantine flag and open normally.

### Linux

- AppImage:

  ```bash
  chmod +x Arise_*.AppImage
  ./Arise_*.AppImage
  ```

  Ubuntu 22.04 and later need `libfuse2` (`sudo apt install libfuse2`), or run `./Arise_*.AppImage --appimage-extract-and-run`.

- Debian and Ubuntu package:

  ```bash
  sudo apt install ./<downloaded file>.deb
  ```

  This pulls in `libwebkit2gtk-4.1-0` and `libayatana-appindicator3-1`. The package installs `arise-desktop` and the bundled `arise` binary side by side.

On GNOME the tray icon needs the AppIndicator extension; without it the app still works but the tray menu is not shown.

### Debian release-candidate upgrades

Release packaging normalizes Debian control versions from `1.0.0-rc.N` to `1.0.0~rc.N`, so RCs sort before stable. The app, tags and asset filenames retain SemVer; other platforms are unchanged. Stable Debian versions are unchanged.

**Private RC1 exception ([#69](https://github.com/Fbin243/arise/issues/69)):** the published RC1 `.deb` contains `1.0.0-rc.1`, which Debian sorts _after_ both normalized RC2 and `1.0.0`. Correcting later packages cannot repair that installed version. RC1's tag and assets remain unchanged.

If you installed that `.deb`, quit the app and stop any separately started daemon, then back up `~/.arise` (or your `ARISE_HOME`). Once a corrected RC2 or stable package is published, download it and verify its checksum. Select that exact local file for a one-time explicit downgrade:

```bash
sudo apt-get --allow-downgrades --no-remove install ./linux-x64-Arise_1.0.0-rc.2_amd64.deb
```

Substitute the actual downloaded filename (for stable, `linux-x64-Arise_1.0.0_amd64.deb`). Review the proposed change before confirming; do not add `-y` or use this exception for unrelated packages. This reinstalls the application without deleting `~/.arise`; do not purge the package or remove your data directory. Check `dpkg-query -W -f='${Version}\n' arise` afterward: expect `1.0.0~rc.2` or `1.0.0`, while `arise version` still reports SemVer. Subsequent normalized RC-to-stable upgrades use the ordinary install command.

## What it does

1. **One instance.** Launching it again only focuses the existing window.
2. **Configuration.** `ARISE_HOME` (default `~/.arise`, unchanged) and `ARISE_PORT` (default `7777`) are read from the environment of the app. Your existing data, config, registries and database are used as they are.
3. **Attach or start.** The app calls `GET http://127.0.0.1:<port>/api/health`.
   - If an arise daemon answers, the app **attaches** to it and starts nothing. This is the case when you already run `arise daemon` yourself, from a terminal or a service.
   - If the port answers but is not arise, the app shows a "port in use" screen with **Try again** and **Open logs**. Set `ARISE_PORT` to a free port and start the app again.
   - If nothing listens, it starts the bundled `arise daemon` as a child process with `ARISE_HOME`, `ARISE_PORT` and `ARISE_PARENT_PID` set, and waits up to 30 seconds for the health check. The daemon output goes to `$ARISE_HOME/logs/desktop-sidecar.log`. `PATH` is extended with the usual tool folders (`/opt/homebrew/bin`, `/usr/local/bin`, `~/.opencode/bin`, `~/.local/bin`, `~/.bun/bin`, `~/.cargo/bin`) because apps started from the Finder or a launcher do not inherit your shell `PATH`.
4. **Sign in.** The app reads `ARISE_API_TOKEN` or `$ARISE_HOME/state/api-token`, asks the daemon for a single-use login link (`POST /api/dashboard/login`), checks that the link points at `http://127.0.0.1:<port>`, and opens it in the window. The token never appears in a URL.
5. **Window and tray.** Closing the window hides it to the tray; the daemon keeps running. The tray menu has:
   - **Open Dashboard**: signs in again and shows the window.
   - **Open in Browser**: asks for a fresh single-use login link and opens it in your default browser, so the web dashboard is one click away.
   - **Restart daemon**: calls `POST /api/restart`, waits for the daemon to come back and signs in again.
   - **Open logs**: opens `$ARISE_HOME/logs` in the file manager.
   - **Quit**: exits the app (and see below for the daemon).
6. **Quit and daemon ownership.** The daemon writes `$ARISE_HOME/state/daemon.pid`; line 2 is the `ARISE_PARENT_PID`. On Quit the app stops the daemon (`SIGTERM`, then `SIGKILL` after 6 seconds) only if line 2 is the app's own pid, meaning the app started it, including after a restart. A daemon you started yourself is left running. If the app crashes, the daemon's parent watchdog stops it within a few seconds, and the next launch simply starts or attaches again.

External links in the dashboard open in the default browser, and the window refuses to navigate anywhere except the daemon address.

## Using only the browser

You never need the app. With the daemon running (`arise daemon`), `arise dashboard` prints a single-use login link for `http://127.0.0.1:7777`, valid for two minutes; open it in any browser. See [Setup](setup.md#credentials-and-listeners).

## OpenCode

The app starts without OpenCode. When it is missing, the dashboard shows a banner with the install command, `arise doctor` warns, and only steps that run agents on the OpenCode runtime fail, with a clear message. Install it from [opencode.ai](https://opencode.ai), then use **Restart daemon** from the tray. See [Setup](setup.md#binary).

## Troubleshooting

- **"Port 7777 is used by another program."** Something other than arise listens on the port. Stop it, or set `ARISE_PORT` for the app (launch it from a terminal with `ARISE_PORT=7790 open -a Arise` on macOS or `ARISE_PORT=7790 ./Arise_*.AppImage` on Linux). The CLI needs the same `ARISE_PORT`.
- **"The daemon did not start."** Open the logs (tray, or `$ARISE_HOME/logs/desktop-sidecar.log`). A common cause is another daemon using the same `ARISE_HOME`.
- **"Could not sign in."** The app needs the API token of the daemon it attached to. If that daemon uses `ARISE_API_TOKEN` from its environment, start the app with the same variable, or use the home that holds `state/api-token`.
- **The window is blank after the daemon restarted by itself.** Dashboard sessions end when the daemon restarts; choose **Open Dashboard** in the tray.
- **No tray icon on Linux.** Install the AppIndicator support for your desktop (`gnome-shell-extension-appindicator` on GNOME).
- **Reset.** Quit the app, then remove `$ARISE_HOME/logs/desktop-sidecar.log` if it grows too large. Your data lives in `$ARISE_HOME`; uninstalling the app never touches it.

## Building from source

Requirements: Bun, the stable Rust toolchain and, on Linux, the WebKit build packages listed in [CONTRIBUTING](../CONTRIBUTING.md#desktop-app).

```bash
bun run desktop:build
```

This compiles the `arise` binary for the current machine, copies it to `packages/desktop/src-tauri/binaries/arise-<target triple>` (`bun run desktop:sidecar`), and runs `tauri build`. Bundles are written to `packages/desktop/src-tauri/target/release/bundle/`. On macOS the `.dmg` step styles the window through Finder; in a session without a desktop (SSH, CI) run it with `CI=true` to skip that. To run the app against a source checkout during development, use `bun run --filter @arise/desktop dev` after preparing the sidecar.

The app version is kept in lockstep with the repository: `bun run desktop:version` checks `package.json`, the desktop `package.json`, `tauri.conf.json`, `Cargo.toml` and `Cargo.lock`, and `bun run desktop:version --set <version>` rewrites the desktop files.
