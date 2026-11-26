# Release validation

## Automation preparation (PR23)

**Approved private RC policy:** publish the real private release candidate from `main` without waiting for a nonpublishing dry run, clean-machine testing or the pre-public history gate. Mandatory builds, checksums and extracted-sidecar smoke must succeed during that first real RC workflow before publication. Missing content denylist patterns are disclosed, not a private-RC blocker; real-pattern content/history scans remain mandatory before making the repository public. This exception does not approve or waive public stable-release requirements.

The release workflow and installer are implemented without changing the current `0.0.0` version. Required outputs are four CLI tarballs, two native macOS DMGs, Linux x64 AppImage and Debian package, and `SHA256SUMS`. Linux arm64 desktop is opt-in.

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

## Private candidate publication and subsequent validation

- [ ] Review and merge the automation change with green CI, including macOS tests and desktop Rust checks; parent integrates newer dependency merges and runs an independent full check.
- [ ] Use the separate version-bump change, review lockfiles/changelog, merge into `main`, and create the real private candidate tag. `dry_run=true` remains available but is optional, not a prerequisite.
- [ ] During the real RC workflow, require all four CLI tarballs and four mandatory desktop bundles, exact-version and temporary-home health smoke from every extracted sidecar, and `SHA256SUMS` before the release job may publish.
- [ ] During that workflow, enforce startup/RSS/binary budgets after 60 seconds idle on native macOS arm64 and Linux x64 and the exclusive 150 MiB desktop-file budget.
- [ ] Inspect the published private RC assets and checksums; verify there are no filename collisions or missing bundle types. Confirm release notes disclose absent content scans, unavailable private provenance and pending validations.
- [ ] Subsequently measure dashboard bundle size and approve a numeric budget; none is currently asserted.
- [ ] Subsequently test clean macOS arm64/Intel and Ubuntu machines: unsigned-app installation, cold GUI startup under 5 seconds, login, tray, quit, attach, and operation without OpenCode except agent execution.
- [ ] Resolve pending cosign signatures and CycloneDX SBOMs; neither is produced or claimed. These and GUI/dashboard validation do not block the approved private RC, but no public stable-release approval is implied.
- [ ] Before making the repository public, configure real denylist patterns, scan current content including new files and full history, and complete the existing pre-public security/release gates. Findings require an explicit decision; do not invent patterns or rewrite history.
- [ ] Public builds require provenance to succeed; verify with `gh attestation verify <file> --repo Fbin243/arise`.

## Supply-chain limitations

The repository is currently private and personally owned. Provenance is deliberately skipped for private repositories rather than relying on unavailable Enterprise organization support. Release notes and the workflow summary disclose this. Checksums provide integrity, not publisher authentication. Anonymous installer downloads do not work while private; authenticated `gh release download` or source builds are required.

SBOMs need a reviewed generator spanning Bun and Cargo lockfiles. Cosign keyless signing needs a policy for private metadata and public transparency logs. Headless sidecar smoke is not GUI latency or clean-machine validation. These items remain open, not verified by local tests.
