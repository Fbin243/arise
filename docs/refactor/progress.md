# Maintenance status

P0–P11 remain complete; no refactor phase is resumed and the Phase 3 WIP patch must never be reapplied.

Private `v1.0.0-rc.1` remains published from `d4b20753d292a64057d1d6b0a37a6204a12c73e4`, with nine assets and all eight artifact checksums verified. Its tag and assets are unchanged. PR #71 fixed future Debian control-version ordering and documented the [one-time RC1 transition](../desktop.md#debian-release-candidate-upgrades). PR #72 prepared `1.0.0-rc.2`; RC2 is not published.

PR #76 moved Mac jobs to the private `arise-mac-arm64` self-hosted runner. Default future releases contain exactly two Darwin CLI tarballs, the Apple silicon DMG and `SHA256SUMS`. Linux CI/release remains opt-in, not removed; Intel desktop is omitted, and Intel CLI cross-compilation is not native validation.

Local emulated Linux Docker builds completed and all four artifact checksums passed. Docker is build tooling, not application distribution; these results establish no native Linux runtime/performance acceptance.

RC2's immutable tag remains unpublished after Intel sidecar startup exceeded the unchanged 2000 ms gate on both attempts. Startup diagnostics remain a separate unfinished scope.

PR #77 merged at `7f0244953e3c6f9fd502aa3d4296df34ec3bcfd8` after all enabled CI checks passed. It restricts the Rust cache action to GitHub-hosted runners: post-save cleanup had removed the shared Rustup manager. The manager was restored without upgrading the toolchain and remained functional after self-hosted job cleanup. Parent full checks passed with 2185 tests, 11 Linux-only skips and no failures; independent review found no actionable issues.

RC3 is prepared in version lockstep with a dated changelog; no RC3 tag or assets are published. Frozen install, tag/version checks and 47 focused tests passed. After integrating #77, the independent full check passed with 2185 tests, 11 Linux-only skips, no failures and 15 unchanged snapshots. Parent desktop checks passed typecheck, 17 TypeScript tests, Rust formatting/Clippy and all 40 Rust tests. Independent review found no version/dependency drift or integration findings. Forbidden-path checks passed, but content patterns were unavailable. Next: open the version PR, require successful CI, then tag and validate enabled release bundles and checksums.

RC3 bundles still require release-workflow validation. GUI/clean-machine interaction, old-database migration, live-agent recovery, 3–7-day real-work soak, cosign/SBOM, dashboard-size budget and public/security gates remain unverified. See [release validation and policy](../release-checklist.md) for the authoritative status, requirements and remaining checks. No public/stable acceptance is implied.
