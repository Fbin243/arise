# Release validation

## Current private RC status and Debian blocker

PR #68 merged with green hosted checks. The annotated `v1.0.0-rc.1` tag points to `d4b20753d292a64057d1d6b0a37a6204a12c73e4`; the [private prerelease](https://github.com/Fbin243/arise/releases/tag/v1.0.0-rc.1) published all nine assets. [Release workflow 45744418456](https://github.com/Fbin243/arise/actions/runs/45744418456) passed on attempt 2; the first attempt exceeded Intel/Linux startup budgets. The rerun changed neither budgets nor code and does not establish the cause of that variability. All eight published artifact checksums were subsequently checked.

[#69](https://github.com/Fbin243/arise/issues/69) blocks the next release: RC1's Debian control version `1.0.0-rc.1` sorts after stable. This fix normalizes only the Debian control version before size, sidecar smoke, upload and checksum gates. It retains SemVer filenames and every product version at `1.0.0-rc.1`; it does not change the published tag/assets or prepare RC2. The [one-time RC1 transition](desktop.md#debian-release-candidate-upgrades) requires an explicit local-package downgrade.

Linux CI must pass real `dpkg` ordering, freshly built/repacked fixture, archive-preservation and simulated APT transition regressions before merge. Corrected hosted bundles must pass the existing release gates before publication in a new RC; RC1 will not be replaced.

Local fix verification (2026-11-26, macOS arm64):

- `bun run check` passed: 2141 tests, zero failures, 15 unchanged snapshots; 11 real-Linux tests skipped. Package/diff coverage and build gates passed without changing thresholds.
- Six Python archive regressions passed, including nonroot metadata preservation and fail-closed validation. Rewriting a temporary copy of the actual published RC1 package preserved payload bytes and control metadata/content except `Version`; the original downloaded asset remained unchanged. This is not Linux installation or `dpkg` verification.
- Actionlint, `docs:check`, documentation static checks, exact `v1.0.0-rc.1` metadata and whitespace checks passed. Denylist passed forbidden paths only; content patterns remain unavailable. No Rust files changed, so Rust checks were not rerun.

Clean-machine GUI/tray/quit validation, 3–7-day real-work soak, real-agent crash recovery and migration from an old development database remain unverified. Dashboard budget, provenance, cosign/SBOM and real-pattern current-content/full-history scans remain open public/stable gates; no public visibility or stable-release approval is implied. Earlier preparation results below are historical, not a claim that RC1 is still unpublished.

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
