# Release validation

Maintainer procedures for building and publishing arise. For end-user installation, see [Setup](setup.md) or [Desktop app](desktop.md).

## Current release

The private prerelease [`v1.0.0-rc.1`](https://github.com/Fbin243/arise/releases/tag/v1.0.0-rc.1) was published on 2026-11-26. Its assets are:

- CLI archives: `arise-1.0.0-rc.1-<target>.tar.gz` for `darwin-arm64`, `darwin-x64`, `linux-x64` and `linux-arm64`.
- macOS: `darwin-arm64-Arise_1.0.0-rc.1_aarch64.dmg` and `darwin-x64-Arise_1.0.0-rc.1_x64.dmg`.
- Linux x64: `linux-x64-Arise_1.0.0-rc.1_amd64.AppImage` and `linux-x64-Arise_1.0.0-rc.1_amd64.deb`.
- `SHA256SUMS`.

Downloads require an account with repository access. Checksums provide integrity, not publisher authentication. No provenance attestations, cosign signatures or SBOM accompany this private release. macOS artifacts are ad-hoc signed, not publisher-signed or notarized.

### Debian RC1 upgrade limitation

RC1's Debian control version `1.0.0-rc.1` sorts after stable ([#69](https://github.com/Fbin243/arise/issues/69)). Release packaging now converts only Debian control versions to `1.0.0~rc.N` before size, sidecar smoke, upload and checksum gates. Payload bytes, product versions and SemVer filenames are preserved. Existing RC1 installs need the [one-time explicit local-package downgrade](desktop.md#debian-release-candidate-upgrades); the published RC1 tag and assets will not be replaced.

PR #71 merged with all five final checks green, including the 11 real-Linux `dpkg`/`dpkg-deb`/simulated APT regressions ([CI](https://github.com/Fbin243/arise/actions/runs/45751366423)). This is not a clean-machine installation test. RC2 (`1.0.0-rc.2`) is prepared but unpublished; corrected full bundles must still pass the release gates before publication.

RC1's [release workflow](https://github.com/Fbin243/arise/actions/runs/45744418456) passed on attempt 2 after Intel/Linux startup-budget failures; no code or thresholds changed, and the cause remains unproven. All eight published archive checksums passed subsequent verification. GUI/tray checks, old-database migration, live-agent recovery and 3–7-day real-work soak remain unverified.

## Prepare and publish a version

`.github/workflows/release.yml` accepts tags `v<major>.<minor>.<patch>` and `v<major>.<minor>.<patch>-rc.<n>`.

1. Choose a new, unused version and run `bun scripts/release.ts bump <version>`. This updates the root and workspace package versions, desktop Tauri/Cargo versions and `Cargo.lock`, then runs `bun install --lockfile-only --ignore-scripts` to synchronize `bun.lock`.
2. Review the version and lockfile diff. Run `bun install --frozen-lockfile`, `bun run check` and `bun run denylist`. Add the release's user-facing changes to `CHANGELOG.md`. Release notes use its exact version section, falling back to the base version for an RC.
3. Open a pull request and merge it into `main`. Tag the merged release commit with the matching `v<version>` and push that tag to trigger publication. Do not reuse or move a published tag.
4. Check the release workflow and published asset inventory, including the validation limits below.

For example, if `1.2.3-rc.1` is the prepared, unused version:

```bash
bun scripts/release.ts verify-tag v1.2.3-rc.1
git tag -a v1.2.3-rc.1 -m v1.2.3-rc.1
git push origin v1.2.3-rc.1
```

These commands publish through CI; they are not a local validation exercise. Run them only on the intended merged release commit.

### Workflow gates

- **verify:** checks tag/version lockstep and, for publication, that execution is on that tag and its commit is an ancestor of `origin/main`. Runs the denylist policy, `bun run check` and dependency audit.
- **cli:** builds four self-contained executables; macOS binaries are ad-hoc signed. Packages each as `arise-<version>-<target>.tar.gz` with `arise`, `LICENSE`, `NOTICE` and `README.md`. Runs the native binary smoke test with 60 seconds idle and tests the installer against the generated archive.
- **desktop:** builds a target-specific sidecar, then native DMGs on `macos-15` (arm64) and `macos-15-intel` (x64), and AppImage/deb on `ubuntu-22.04` (x64). Normalizes Debian control versions, enforces a 150 MiB file budget and smoke-tests the daemon extracted from every bundle without opening a GUI.
- **checksums:** collects CLI and desktop artifacts and creates `SHA256SUMS`.
- **provenance:** runs for public repositories only.
- **release:** waits for mandatory artifacts/checksums and applicable provenance, then publishes changelog notes, limitations and unsigned-app instructions. RC tags are marked as prereleases.

The optional Linux arm64 desktop row requires runner access and account quota. Set the repository variable `ARISE_DESKTOP_ARM64=true` only after confirming access to `ubuntu-22.04-arm`. Once enabled, that build is required. Linux arm64 CLI cross-compilation is always included.

Actions are pinned to full commit SHAs, Bun installs are frozen, and the release's Cargo build uses `--locked`. The CI test matrix covers Linux and macOS; that does not establish clean-machine GUI compatibility.

### Nonpublishing workflow run

From the Actions tab, select **release** with `dry_run=true`, or run:

```bash
gh workflow run release.yml --ref <branch> -f dry_run=true
```

Optionally pass `-f tag=v<version>`, matching the checked-out versions. Without a tag input, a branch dry run uses its package version. It skips publication and retains the `release-assets` workflow artifact for 14 days. Neither dispatch mode creates a tag. To publish with `dry_run=false`, dispatch on the existing tag itself, not on a branch.

## Build and smoke-test binaries

From a prepared source checkout:

```bash
bun run build:binary --host
bun run binary:smoke --no-build
```

Without `--host`, `build:binary` compiles all four targets into `dist/arise-<target>`. Repeat `--target=<target>` to select targets. It builds the dashboard and embeds it with defaults and built-in assets; the executable needs neither Bun nor the source tree to start. Agent runtimes and script interpreters remain external requirements.

`binary:smoke` builds the host binary unless `--no-build` is set. `--binary=<path>` tests another file; `--idle=<seconds>` sets the idle interval before memory measurement. It starts the daemon in an empty directory with a temporary home, free ports, a minimal `PATH` without OpenCode or `gh`, and a dummy GitHub token. It checks version, `/api/health`, dashboard HTML, the `code-quest` pipeline and the `github` webhook, then reports executable size, startup time and resident memory.

Budgets in `scripts/perf-budget.json` are 2000 ms startup, 250 MB resident memory and 120 MB executable size. `--startup-ms`, `--rss-mb` and `--binary-mb` override individual budgets. Ordinary Linux binary-smoke CI uses a 5000 ms startup limit; the release workflow uses the committed limit.

For desktop builds, see [Building from source](desktop.md#building-from-source).

## Pre-public history gate

`bun run denylist` checks the current tree only. Before changing visibility, use a full clone on a machine with the private `~/.arise/denylist.txt` or `ARISE_DENYLIST`:

```bash
bun run denylist
bun run denylist:history
```

The history command (`bun scripts/denylist.ts --history`) is separate from `bun run check`. It scans every blob reachable from `git rev-list --all`, historical paths, ref names and commit metadata (author/committer names and emails, messages and trailers).

Findings report `<commit>:<path>:<line>` or `commit <sha> <field>` plus the pattern number, never pattern text. Any finding, including a forbidden historical path such as `shadows/`, exits nonzero.

It also reports distinct author/committer identities, blobs larger than 1 MB, internal paths (`docs/refactor/**`, `unit-test-review.md`, `skills/**`) and absolute local paths such as `/Users/<name>/` or `/home/<name>/`. Generic names such as `runner` are ignored. These informational findings do not fail by default; `--strict` makes large blobs, internal paths and absolute paths fail. Identity listings remain informational.

Refs under `refs/pull/*` are scanned only if present locally. Review findings before changing visibility; do not rewrite history without an explicit decision.

The sections below retain preparation-time evidence and the original validation checklist. Their historical statements about publication are superseded by [Current release](#current-release).

## Automation preparation (PR23)

**Approved private RC policy:** publish the real private release candidate from `main` without waiting for a nonpublishing dry run, clean-machine testing or the pre-public history gate. Mandatory builds, checksums and extracted-sidecar smoke must succeed during that first real RC workflow before publication. Missing content denylist patterns are disclosed, not a private-RC blocker; real-pattern content/history scans remain mandatory before making the repository public. This exception does not approve or waive public stable-release requirements.

The release workflow and installer were implemented in PR #67 (release plan PR23), merged at `e2fcdcc8dcf52503fe216753f2e9f3692ad20d84` with all hosted checks green. The separate PR24 preparation now sets every product version to `1.0.0-rc.1` with version-only lockfile changes and a dated RC changelog section; it does not publish or tag a release. Required outputs are four CLI tarballs, two native macOS DMGs, Linux x64 AppImage and Debian package, and `SHA256SUMS`. Linux arm64 desktop is opt-in.

CI/release actions are SHA-pinned. Linux and macOS tests, frozen Bun installs, locked Cargo commands, denylist, native daemon budgets, extracted desktop sidecar health and desktop file-size checks are configured. No application or dashboard behavior changes are included.

Local verification (macOS arm64, 2026-11-26):

- `bun run check` passed on the serial rerun: 2118 tests, zero failures; all package and diff-coverage gates passed; SDK API and generated schemas unchanged.
- Frozen Bun install, 38 focused release/installer/smoke tests, actionlint, audit, tag verification for `v0.0.0`, and whitespace validation passed.
- `desktop:check` passed, including 40 Rust tests.
- Native CLI build, ad-hoc signing, 60-second temporary-home daemon smoke and installation from a real checksummed tarball passed. CLI size: 89.2 MiB; health startup: 620 ms; idle RSS: 146.8 MiB.
- Native DMG build with locked Cargo passed (43.87 MiB). The mounted DMG's embedded sidecar passed exact version and temporary-home daemon health smoke without OpenCode or GUI startup (819 ms health startup); the image was detached afterward.
- The first full check passed 2117 tests but failed one existing timing benchmark while Rust was building concurrently (p95 98 ms versus 50 ms). The serial rerun passed without source or threshold changes to that benchmark.
- `bun run denylist` checked forbidden paths only: local patterns are unavailable. The repository's `ARISE_DENYLIST` secret is also absent. The approved private RC may proceed with a prominent workflow warning/summary and release-note disclosure; public release verification fails without effective patterns.
- Policy follow-up verification: 42 focused tests passed, including subprocess regressions rejecting public empty/comment-only patterns and disclosing private missing scans; actionlint, lint, format and whitespace checks passed. The worker's earlier full-check result predates this policy revision.
- Parent integrated the Minimatch, Knip and Octokit updates and independently passed `bun run check`: 2122 tests, zero failures, 15 unchanged snapshots, SDK API/schema/coverage/build gates passed. Parent `desktop:check` passed with 40 Rust tests; actionlint and whitespace checks passed. Denylist verification remains forbidden paths only, not a content-scan pass.

Linux and Intel packaging, hosted workflow execution, provenance generation, GUI latency and clean-machine interaction have not been verified locally.

## Version preparation verification (PR24)

Local macOS arm64 verification on 2026-11-26, based on `e2fcdcc8dcf52503fe216753f2e9f3692ad20d84`:

- `bun scripts/release.ts bump 1.0.0-rc.1`, `bun install --frozen-lockfile`, `bun scripts/release.ts verify-tag v1.0.0-rc.1` and `bun run desktop:version` passed. Bun/Cargo lockfile diffs change only workspace/product versions, not dependency resolutions.
- The six focused release/config/notes/desktop-version/installer/smoke test files passed: 42 tests, zero failures.
- `bun run check` passed: 2122 tests, zero failures, 15 unchanged snapshots; lint, format, typechecks, Knip, SDK API, desktop version, generated schemas, package coverage, diff coverage and dashboard build passed. Diff coverage used the existing local `main` merge-base `6b13e262`; no branch refs were moved. The first attempt was interrupted by the user during tests, not a check failure; the complete serial rerun passed.
- `bun run desktop:check` passed serially after the full check: 17 TypeScript tests and 40 Rust tests, zero failures, with locked Cargo formatting/Clippy/test gates.
- `bun run denylist` passed forbidden-path checks only: neither the local pattern file nor `ARISE_DENYLIST` is available. No content or full-history scan pass is claimed; the approved private RC may proceed with disclosure, but real-pattern scans remain required before public visibility.
- `git diff --check` passed. No workflow was changed, so actionlint was not rerun for PR24. No source code, tests, coverage floors or lint rules were changed.
- Parent independently reviewed the version-only diff and reran `bun run check` (2122 tests, zero failures, 15 unchanged snapshots) and serial `desktop:check` (40 Rust tests); both passed. Exact-tag metadata and forbidden-path denylist checks also passed; content patterns remain unavailable.

Logs are retained outside the repository at `/private/var/folders/t3/_qgkw0ln1vl8_rrgh96799fm0000gn/T/opencode/pr24-*.log`; `pr24-check.log` is the interrupted attempt and `pr24-check-rerun.log` is the passing full run. `pr24-pr67-ci.json` records the merged automation PR's hosted checks. Exact-tag verification validates metadata only: no tag was created, and no RC assets were built or published by this preparation.

## Private candidate publication and subsequent validation

- [x] Review and merge the automation change with green CI, including macOS tests and desktop Rust checks; parent integrated newer dependency merges and ran an independent full check. PR #67 merged at `e2fcdcc8dcf52503fe216753f2e9f3692ad20d84`; all five reported hosted checks passed.
- [x] Prepare the separate PR24 version-bump change and dated `1.0.0-rc.1` changelog; no source, dependency-resolution or workflow changes.
- [x] Parent reviewed/merged PR24 as PR #68 with green CI, then published the real private `v1.0.0-rc.1` from updated `main`; the optional dry run was not required.
- [x] The real RC workflow required all four CLI tarballs and four mandatory desktop bundles, exact-version and temporary-home health smoke from every extracted sidecar, and `SHA256SUMS` before publication.
- [x] That workflow enforced native startup/RSS/binary budgets and the exclusive 150 MiB desktop-file budget; it passed on attempt 2 without changing thresholds.
- [x] Published private RC inventory and all eight checksums were inspected. Release notes disclose absent content scans, unavailable private provenance and pending validations. Debian ordering blocker #69 was found subsequently; RC1 is not stable acceptance.
- [ ] Subsequently measure dashboard bundle size and approve a numeric budget; none is currently asserted.
- [ ] Subsequently test clean macOS arm64/Intel and Ubuntu machines: unsigned-app installation, cold GUI startup under 5 seconds, login, tray, quit, attach, and operation without OpenCode except agent execution.
- [ ] Resolve pending cosign signatures and CycloneDX SBOMs; neither is produced or claimed. These and GUI/dashboard validation do not block the approved private RC, but no public stable-release approval is implied.
- [ ] Before making the repository public, configure real denylist patterns, scan current content including new files and full history, and complete the existing pre-public security/release gates. Findings require an explicit decision; do not invent patterns or rewrite history.
- [ ] Public builds require provenance to succeed; verify with `gh attestation verify <file> --repo Fbin243/arise`.

## Supply-chain limitations

The repository is currently private and personally owned. Provenance is deliberately skipped for private repositories rather than relying on unavailable Enterprise organization support. Release notes and the workflow summary disclose this. Checksums provide integrity, not publisher authentication. Anonymous installer downloads do not work while private; authenticated `gh release download` or source builds are required.

SBOMs need a reviewed generator spanning Bun and Cargo lockfiles. Cosign keyless signing needs a policy for private metadata and public transparency logs. Headless sidecar smoke is not GUI latency or clean-machine validation. These items remain open, not verified by local tests.
