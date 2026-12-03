# Maintenance status

P0–P11 remain complete; no refactor phase is resumed and the Phase 3 WIP patch must never be reapplied.

Private `v1.0.0-rc.1` remains published from `d4b20753d292a64057d1d6b0a37a6204a12c73e4`, with nine assets and all eight artifact checksums verified. Its tag and assets are unchanged. PR #71 fixed future Debian control-version ordering and documented the [one-time RC1 transition](../desktop.md#debian-release-candidate-upgrades). PR #72 prepared `1.0.0-rc.2`; RC2 is not published.

PR #76 moved Mac jobs to the private `arise-mac-arm64` self-hosted runner. Default future releases contain exactly two Darwin CLI tarballs, the Apple silicon DMG and `SHA256SUMS`. Linux CI/release remains opt-in, not removed; Intel desktop is omitted, and Intel CLI cross-compilation is not native validation.

Local emulated Linux Docker builds completed and all four artifact checksums passed. Docker is build tooling, not application distribution; these results establish no native Linux runtime/performance acceptance.

RC2's immutable tag remains unpublished after Intel sidecar startup exceeded the unchanged 2000 ms gate on both attempts. Startup diagnostics remain a separate unfinished scope.

PR #77 merged at `7f0244953e3c6f9fd502aa3d4296df34ec3bcfd8` after all enabled CI checks passed. It restricts the Rust cache action to GitHub-hosted runners: post-save cleanup had removed the shared Rustup manager. The manager was restored without upgrading the toolchain and remained functional after self-hosted job cleanup. Parent full checks passed with 2185 tests, 11 Linux-only skips and no failures; independent review found no actionable issues.

RC3 is prepared in version lockstep with a dated changelog; no RC3 tag or assets are published. Frozen install, tag/version checks and 47 focused tests passed. After integrating #77, the independent full check passed with 2185 tests, 11 Linux-only skips, no failures and 15 unchanged snapshots. Parent desktop checks passed typecheck, 17 TypeScript tests, Rust formatting/Clippy and all 40 Rust tests. Independent review found no version/dependency drift or integration findings. Forbidden-path checks passed, but content patterns were unavailable. Next: open the version PR, require successful CI, then tag and validate enabled release bundles and checksums.

RC3 bundles still require release-workflow validation. GUI/clean-machine interaction, old-database migration, live-agent recovery, 3–7-day real-work soak, cosign/SBOM, dashboard-size budget and public/security gates remain unverified. See [release validation and policy](../release-checklist.md) for the authoritative status, requirements and remaining checks. No public/stable acceptance is implied.

## Shared agent runtime milestone

The working-tree installer now requires a verified OpenCode runtime before replacing arise. The exact `@opencode/client` dependency drives release metadata, source onboarding and adapter checks. This historical verification does not establish acceptance of the current dependency pin. One binary lives at `$HOME/.local/share/arise/runtime/opencode` across all projects and `ARISE_HOME` instances; personal OpenCode on `PATH` is neither replaced nor used as fallback. Runtime downloads verify upstream checksums and executable version before atomic replacement. Executable preflight and server API checks reject mismatches on initial launch and restart.

Local verification: `check:fast` passed (252 tests); focused installer, Linux packaging, adapter, dashboard-notice and doctor regressions passed (129 tests, 18 skipped real-runtime tests). Documentation checks, knip and forbidden-path checks passed. The installer tests use local ZIP/tar fixtures and temporary homes, covering failed prerequisites, old-binary preservation, reuse, concurrent installation, custom arise destinations and PATH isolation. Source onboarding also passed against a local runtime fixture in a temporary home. Both CI and local Linux archives include runtime metadata; release installer smoke uses a temporary home rather than installing into the self-hosted runner's home. Upstream packaging source and published checksum entries for the dependency pin at the time were inspected; no live user runtime, provider credentials or `~/.arise` state were installed or changed.

This is not release or full-CI acceptance. The pinned real runtime was absent, so its permission/isolation acceptance tests remain unverified; existing 2.3.0-specific permission observations are historical evidence, not validation of the dependency-derived runtime pin. Desktop bundles still require an explicit managed-runtime prerequisite and do not download it automatically. Historical releases lack the new metadata. No new commit, push, tag or merge is authorized or performed.
