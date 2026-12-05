# Release validation

Maintainer procedures for building and publishing arise. For end-user installation, see [Setup](setup.md) or [Desktop app](desktop.md).

## Current release

Latest published release: `v1.0.0`. `v1.1.0` is prepared, not tagged or released, as the first signed bootstrap with public pin `arise-release-20261201T033543212Z`. Older empty-trust binaries require explicit direct installation through an independently authenticated channel; they cannot automatically authenticate this bootstrap.

**Approved signing policy and provisioning:** after the earlier HTTP 422 required-reviewer rejection, the operator explicitly approved option 2: tag-scoped `release-signing` with no required reviewers or human Environment approval. The operator verified only deployment policy `v*`, type `tag`, ID `68992606`, with no branch allowances; only the deployment-policy Environment payload succeeded. Environment-scoped public variables and secret upload are confirmed, with secret metadata updated at `2026-12-01T06:09:55Z`. The signing-configuration blocker is removed. Eligible tags can sign automatically after other workflow gates pass; the loss of a human Environment gate is an accepted risk, not a security equivalence claim. Signed-manifest/public-pin verification remains unchanged. No signing, dry run, tag or publication has occurred. See [release signing](release-signing.md).

Draft [PR #82](https://github.com/Fbin243/arise/pull/82) is pushed at `6ece0b5ccf22f15cefa92d3cd20f313162f36269`. The operator reports [CI run 46583540411](https://github.com/Fbin243/arise/actions/runs/46583540411) and required checks green for check, binary, desktop and GitGuardian; Linux was skipped, not passed. This documentation/test delta requires full CI again on its exact final revision before merge or tagging.

The [v1.1.0 preparation handoff](release-1.1.0-handoff.md) records the unresolved worker-cleanup failure, bounded fixture evidence, test-owned primary-error preservation and exact validation limits. Passing retries are not a root-cause fix or release approval.

Preparation checkpoint: the fixture-only barrier previously forced owned candidate cleanup before result publication without killing the detached worker. Artificial publication `EEXIST` proves a missing-result mechanism, not the historical root cause. A proven test-owned masking defect is addressed by retaining both primary and cleanup errors in product/schema tests; no production worker code or cleanup deadline changed. Historical cleanup failures remain unresolved.

The three modified compiled suites subsequently ran once serially without heavy concurrency or retries: signed product 6 passed / 31 assertions, upgrade product 3 passed / 56 assertions, schema upgrade 4 passed / 102 assertions. All 38 checkpointed path hashes remained unchanged afterward. Fast smoke passed 253 tests; the integrated `cross-spawn@7.1.0` override passed production audit over 282 packages with no vulnerabilities.

**Preserved failure and current status:** a combined relevant-test run had 104 passes and one failure at the ordering fixture's existing 3000 ms publication barrier, before shared candidate cleanup was invoked. Source review proved that the fixture ignored early exits during readiness, deferred identity/stage logging until after imports/acquisition and had an unbounded worker-side release poll. Test-owned correction now uses ready/release IPC, exit/error-aware startup with the same 3000 ms limit, a bounded release wait, and spawn/import/acquisition/exit evidence. The full relevant command then ran once: 108 passed, zero failed, 559 assertions. No compiled suite was rebuilt or timeout/ownership guard relaxed for that correction.

The original failed artifacts are preserved. Their actual pre-readiness cause remains unproven and distinct from the historical worker-result failure; neither is closed by the later pass. See the handoff for commands, evidence and limitations. Any draft PR must remain explicitly blocked review material pending a parent readiness decision; full exact-revision CI, desktop, coverage, audit and release artifact gates remain required before merge/publication.

```bash
bun test --ci scripts/fixture-cleanup.test.ts scripts/upgrade-worker-ordering.test.ts scripts/upgrade-cleanup-diagnostics.test.ts
bun run check:fast
bun run docs:check
bun run forbidden-paths
```

### Historical release-candidate evidence

The private prerelease [`v1.0.0-rc.1`](https://github.com/Fbin243/arise/releases/tag/v1.0.0-rc.1) was published on 2026-11-26T03:09:53Z. Its nine assets are:

- CLI archives: `arise-1.0.0-rc.1-<target>.tar.gz` for `darwin-arm64`, `darwin-x64`, `linux-x64` and `linux-arm64`.
- macOS: `darwin-arm64-Arise_1.0.0-rc.1_aarch64.dmg` and `darwin-x64-Arise_1.0.0-rc.1_x64.dmg`.
- Linux x64: `linux-x64-Arise_1.0.0-rc.1_amd64.AppImage` and `linux-x64-Arise_1.0.0-rc.1_amd64.deb`.
- `SHA256SUMS`.

Downloads require an account with repository access. Checksums provide integrity, not publisher authentication. No provenance attestations, cosign signatures or SBOM accompany this private release. macOS artifacts are ad-hoc signed, not publisher-signed or notarized.

### Debian RC1 upgrade limitation

RC1's Debian control version `1.0.0-rc.1` sorts after stable ([#69](https://github.com/Fbin243/arise/issues/69)). Release packaging now converts only Debian control versions to `1.0.0~rc.N` before size, sidecar smoke, upload and checksum gates. Payload bytes, product versions and SemVer filenames are preserved. Existing RC1 installs need the [one-time explicit local-package downgrade](desktop.md#debian-release-candidate-upgrades); the published RC1 tag and assets will not be replaced.

The normalization fix merged in PR #71 with all five final checks green, including the 11 real-Linux `dpkg`/`dpkg-deb`/simulated APT regressions ([CI](https://github.com/Fbin243/arise/actions/runs/45751366423)). This is not a clean-machine installation test.

RC2 (`v1.0.0-rc.2`) remains an immutable, unpublished tag: Intel desktop sidecar startup exceeded the unchanged 2000 ms gate on both attempts. RC3 (`1.0.0-rc.3`) is prepared but has no tag or published assets yet; its enabled bundles must pass the release gates before publication.

PR #76 merged the private self-hosted Mac runner configuration. Its [post-merge run](https://github.com/Fbin243/arise/actions/runs/45768810055) exposed the cache action removing the shared Rustup manager. PR #77 restricts that action to GitHub-hosted runners and merged after all enabled CI checks passed; the restored toolchain remained functional after cleanup. Local desktop checks passed, including all 40 Rust tests. Local emulated Linux Docker builds and all four artifact checksums passed, but establish no native Linux runtime/performance acceptance. Docker is build tooling, not application distribution. Linux release work remains deferred behind opt-ins; the default RC3 inventory is exactly two Darwin CLI tarballs, the Apple silicon DMG and `SHA256SUMS`.

RC1's [release workflow](https://github.com/Fbin243/arise/actions/runs/45744418456) passed on attempt 2 after Intel/Linux startup-budget failures; no code or thresholds changed, and the cause remains unproven. All eight published archive checksums passed subsequent verification. GUI/tray checks, old-database migration, live-agent recovery and 3–7-day real-work soak remain unverified.

## Prepare and publish a version

`.github/workflows/release.yml` accepts tags `v<major>.<minor>.<patch>` and `v<major>.<minor>.<patch>-rc.<n>`.

1. Choose a new, unused version and run `bun scripts/release.ts bump <version>`. This updates the root and workspace package versions, desktop Tauri/Cargo versions and `Cargo.lock`, then runs `bun install --lockfile-only --ignore-scripts` to synchronize `bun.lock`.
2. Review the version and lockfile diff. Run `bun install --frozen-lockfile`, `bun run check` and `bun run forbidden-paths`. Add the release's user-facing changes to `CHANGELOG.md`. Release notes use its exact version section, falling back to the base version for an RC.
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

Signed upgrade publication additionally requires the [tag-scoped signing and trusted bootstrap configuration](release-signing.md). The v1.1.0 source pins the approved production public key, and the operator confirmed environment-scoped provisioning under the explicitly approved no-reviewer policy. This removes the configuration blocker, not the remaining exact-revision CI, artifact, execution and bootstrap gates. No human Environment approval gates eligible tags.

- **verify:** checks tag/version lockstep and, for publication, that execution is on that tag and its commit is an ancestor of `origin/main`. Runs built-in forbidden-path checks, the required managed-runtime acceptance preflight, `bun run check` and dependency audit, in that order. Neither path checks nor runtime acceptance depend on private-pattern configuration.
- **cli:** builds self-contained Darwin arm64 and x64 executables on Apple silicon; both are ad-hoc signed. Linux x64 and arm64 rows require opt-in. Packages each as `arise-<version>-<target>.tar.gz` with `arise`, `LICENSE`, `NOTICE`, `README.md`, `build-info.json`, `opencode-version` and `install-runtime.sh`. Runs each enabled native binary smoke test with 60 seconds idle and tests the installer against the generated archive using a temporary home, including the verified runtime prerequisite. Darwin x64 is cross-compiled, not natively smoke-tested.
- **desktop:** builds a target-specific sidecar and an Apple silicon DMG. Linux x64 AppImage/deb rows remain defined but disabled by default; Intel DMGs remain omitted. Enabled Linux bundles retain Debian control-version normalization. Every enabled bundle must pass the 150 MiB file budget and extracted-sidecar smoke; the DMG is mounted without opening a GUI.
- **checksums:** requires the exact enabled CLI/desktop asset inventory and tag-scoped `release-signing` environment, installs frozen dependencies, signs the upgrade manifest against independently pinned public metadata, then creates `SHA256SUMS`. The approved Environment has no reviewer approval step; only the signing step receives the private signing secret.
- **provenance:** runs for public repositories only.
- **release:** waits for mandatory artifacts/checksums and applicable provenance, then publishes changelog notes, limitations and unsigned-app instructions. RC tags are marked as prereleases.

### Runner and platform controls

Regular CI and release verification default to the registered `arise-mac-arm64` runner with labels `self-hosted`, `macOS`, `ARM64`, `arise`. The repository variable `ARISE_MAC_RUNNER` overrides these labels as a nonempty JSON array; set it to `["macos-15"]` to run those checks on hosted Apple silicon.

Mac CLI and desktop release builds and artifact uploads run on GitHub-hosted `macos-15`, independent of `ARISE_MAC_RUNNER`. Release checksums, signing and publication run on GitHub-hosted Ubuntu. Release artifact transfers therefore do not depend on the self-hosted Mac's connection.

Keep a self-hosted laptop awake with its lid open during checks. If the runner loses communication, rerun the CI workflow with **Re-run all jobs**. On a rerun, the primary check and the Mac jobs it schedules use GitHub-hosted `macos-15` so they can finish without the original runner. This does not change release runner selection or the CI eligibility rules for public repositories and fork PRs.

Linux work is temporarily deferred to conserve hosted quota, not dropped:

- `ARISE_LINUX_RELEASE=true` enables Linux x64 and arm64 CLI builds/native smoke plus Linux x64 AppImage/deb builds and smoke.
- `ARISE_DESKTOP_ARM64=true` additionally enables Linux arm64 desktop bundles, but only when Linux release work is enabled. Confirm access to `ubuntu-22.04-arm` first.
- `ARISE_LINUX_CI=true` enables Linux checks, including the 11 real-Linux Debian regressions, binary smoke and desktop checks.

Unset variables default to Linux disabled. Every enabled row is required: a build, smoke, size or inventory failure blocks release. After signing is provisioned, default releases contain six files: Darwin arm64 and x64 CLI tarballs, the Apple silicon DMG, `upgrade-manifest.json`, `upgrade-manifest.json.sig` and `SHA256SUMS`. Enabling Linux release work produces ten files; adding Linux arm64 desktop produces twelve. Linux x64 artifacts are temporarily neither produced nor validated by default. Published RC1 assets are unchanged.

The self-hosted runner must never serve a public repository or fork PR code: jobs require a private repository, with only the exact hosted override `["macos-15"]` allowed for public repositories. CI rejects fork PRs explicitly. Before changing visibility, switch to hosted runners and complete the pre-public gates. Checkout credentials are not persisted; secrets remain step environment values. Smoke uses isolated temporary homes and ports; install/mount temporary directories are removed on exit. The runner runs as the user's account, so same-repository changes must be trusted.

Actions are pinned to full commit SHAs, Bun installs are frozen, and the release's Cargo build uses `--locked`. Default CI runs checks, native binary smoke and desktop Rust checks on macOS; the former separate macOS test job is covered by the main check job. Linux validation requires opt-in. Neither establishes clean-machine GUI compatibility.

### Nonpublishing workflow run

Only an existing, separately authorized eligible tag can enter the signing Environment, including for a nonpublishing dry run. From the Actions tab, select that tag and **release** with `dry_run=true`, or, after execution approval, run:

```bash
gh workflow run release.yml --ref v<version> -f dry_run=true -f tag=v<version>
```

Use the actual existing tag as `--ref`, matching the checked-out versions. A branch dry run cannot enter the tag-only Environment; a tag input does not change a branch dispatch's ref. Do not allow branches, relocate the secret or bypass signing to make it proceed. A signed dry run uses the operator-provisioned credentials, skips GitHub release publication and retains the `release-assets` workflow artifact for 14 days. No such run has been performed yet. Neither dispatch mode creates a tag, but creating/pushing a matching tag separately triggers the publishing workflow through its push event; tag creation needs separate coordination and approval. To publish with `dry_run=false`, dispatch on the existing tag itself, not on a branch.

## Build and smoke-test binaries

From a prepared source checkout:

```bash
bun run build:binary --host
bun run binary:smoke --no-build
```

Without `--host`, `build:binary` compiles all four targets into `dist/arise-<target>`. Repeat `--target=<target>` to select targets. It builds the dashboard and embeds it with defaults and built-in assets; the executable needs neither Bun nor the source tree to start. Agent runtimes and script interpreters remain external requirements.

`binary:smoke` builds the host binary unless `--no-build` is set. `--binary=<path>` tests another file; `--idle=<seconds>` sets the idle interval before memory measurement. It starts the daemon in an empty directory with a temporary home, free ports, a minimal `PATH` without OpenCode or `gh`, and a dummy GitHub token. It checks version, `/api/health`, dashboard HTML, the `code-quest` pipeline and the `github` webhook, then reports executable size, startup time and idle memory. macOS uses the daemon's physical footprint, which excludes reclaimable clean file-backed pages and includes compressed memory charged to the process. Linux uses RSS.

Budgets in `scripts/perf-budget.json` are 2000 ms startup, 250 MB idle memory and 120 MB executable size. `--startup-ms`, `--rss-mb` and `--binary-mb` override individual budgets. Ordinary binary-smoke CI on macOS and Linux uses a 5000 ms startup limit. macOS CI uses `--confirm-slow-startup`: if startup time is the only failed check, two consecutive fresh starts must pass every check within the existing budgets. A second slow start or any functional, memory or size failure fails the job. Release smoke takes one sample: the macOS CLI and DMG sidecar use the same 5000 ms startup limit as CI, while Linux uses the committed 2000 ms limit.

For desktop builds, see [Building from source](desktop.md#building-from-source).

## Pre-public history gate

The custom private-pattern policy and its file/environment dependency have been removed. No configured-pattern content, metadata or ref-name matching is performed or required by the release workflow. This does not approve public distribution or waive security review. Before changing visibility, use a full clone with all relevant refs fetched:

```bash
bun run forbidden-paths
bun run forbidden-paths:history
```

The history command (`bun scripts/forbidden-paths.ts --history`) is separate from `bun run check`. It checks historical paths reachable from local refs against the same built-in forbidden-path rules. Any forbidden historical path, including a deleted `shadows/` entry, exits nonzero.

Findings report `<commit>:<path>` and the built-in rule. Neither command is a content or secret scanner; a pass must not be presented as secret-scan evidence.

It also reports distinct author/committer identities, blobs larger than 1 MB, internal paths (`docs/refactor/**`, `unit-test-review.md`, `skills/**`) and absolute local paths such as `/Users/<name>/` or `/home/<name>/`. Generic names such as `runner` are ignored. These informational findings do not fail by default; `--strict` makes large blobs, internal paths and absolute paths fail. Identity listings remain informational.

History reachable through `refs/pull/*` is checked only if those refs are present locally. Review current content (including new files), history, identities and other potentially private material as part of the existing pre-public security review; the automated path gate does not replace that review. Review findings before changing visibility; do not rewrite history without an explicit decision.

## Private release-candidate policy

**Approved private RC policy:** publish the real private release candidate from `main` without waiting for a nonpublishing dry run, clean-machine testing or the pre-public history gate. Mandatory builds, checksums and extracted-sidecar smoke must succeed during that first real RC workflow before publication. Release notes disclose that forbidden-path checks are not content or secret scans; private-pattern configuration is no longer a release prerequisite. This exception does not approve or waive public stable-release requirements.

## Remaining validation

RC1 publication, its nine-asset inventory and eight artifact checksums are confirmed. RC3 preparation, prior green Mac CI and the Debian regressions do not verify RC3 release assets, GUI behavior or public stable-release readiness.

- [ ] Build and validate RC3 bundles through the release workflow before publication; inspect all four default assets and checksums. Linux x64 and arm64 validation remains deferred while Linux opt-ins are disabled; inspect Debian control versions when Linux bundles are enabled.
- [ ] Validate old-database migration, live-agent recovery and 3–7-day real-work soak; these remain unverified.
- [ ] Subsequently measure dashboard bundle size and approve a numeric budget; none is currently asserted.
- [ ] Subsequently test clean macOS arm64 and Ubuntu machines: unsigned-app installation, cold GUI startup under 5 seconds, login, tray, quit, attach, and operation without OpenCode except agent execution. Native Intel CLI testing remains unverified; an Intel DMG is not part of the future release matrix.
- [ ] Resolve pending cosign signatures and CycloneDX SBOMs; neither is produced or claimed. These and GUI/dashboard validation do not block the approved private RC, but no public stable-release approval is implied.
- [ ] Before making the repository public, check current and historical forbidden paths and complete the existing pre-public security/release review of current content (including new files) and full history. Custom private-pattern configuration is no longer required; no content or secret scan is claimed by the path gate. Findings require an explicit decision; do not rewrite history without approval.
- [ ] Public builds require provenance to succeed; verify with `gh attestation verify <file> --repo Fbin243/arise`.

## Supply-chain limitations

The repository is currently private and personally owned. Provenance is deliberately skipped for private repositories rather than relying on unavailable Enterprise organization support. Release notes and the workflow summary disclose this. Checksums provide integrity, not publisher authentication. Anonymous installer downloads do not work while private; authenticated `gh release download` or source builds are required.

SBOMs need a reviewed generator spanning Bun and Cargo lockfiles. Cosign keyless signing needs a policy for private metadata and public transparency logs. Headless sidecar smoke is not GUI latency or clean-machine validation. These items remain open, not verified by local tests.
