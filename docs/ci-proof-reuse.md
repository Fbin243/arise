# PR-only full-suite execution: bootstrap and trust contract

## Status and authority

The user approved running the full suite only on PRs, with main and future releases consuming validated trusted proof instead of rerunning the suite. This is independent of the completed v1.1.0 release and the separately opt-in [native benchmark](test-parallelism.md). Changes belong only to `perf/test-parallel`; no release checkout, repository setting, commit, push or tag has been changed during patch preparation.

The parent explicitly selected the existing repository trust boundary: maintainers/admins and same-repository Actions workflow producers are trusted, just as they are already trusted to execute same-repository PR code on the self-hosted runner. The reviewed source-controlled contract is not an independent security root. Defense against malicious maintainers, admins, altered workflow/verifier code or a compromised runner is out of scope. No external policy pin or new repository setting is required.

Stage one is implemented here: isolated pre-test capture, exact-SHA checkout for check/build jobs, API-validated completion receipts, and consumer verification code with offline regressions. Existing PR/main/release full suites deliberately remain for bootstrap. This is an explicit temporary rollout stage, not a permanent fallback when proof is absent. The separate stage-two switch to PR-only execution requires an approved live PR/artifact integration gate first. No workflow has been pushed or run for this change.

## Observed workflows

`.github/workflows/ci.yml` triggers on PR and pushes to main. Its `check` job performs lint, path policy, formatting, types, unused-code/API/version/schema checks, the exact managed runtime prerequisite, full coverage, fixed package floors, diff coverage, dashboard build and audit. Binary smoke and desktop checks depend on it; Linux is explicitly conditional on repository configuration.

PR checkout currently defaults to the synthetic merge ref. The Git commit actually checked out can differ from the run API's `head_sha`, which commonly identifies the PR head. A successful run matched only by `head_sha` is therefore insufficient.

`.github/workflows/release.yml` separately verifies version/tag/publication ancestry, path policy, managed runtime, `bun run check` and fresh audit, before CLI/desktop asset construction, native/package smoke, asset inventory, protected signing and publication. Replacing its full check must not remove any other gate. Existing current-tag execution is immutable and outside this work.

## Why isolated capture is necessary

Application tests and package scripts must not replace their own pre-test identity. A JSON file uploaded after tests in the same workspace can be replaced by those tests. The capture job therefore runs only the reviewed capture/data modules on a fresh hosted runner, before installs, tests or caches, and uploads its identity before dependent jobs start. The receipt job runs separately on a fresh hosted runner as well.

Fetching an artifact through GitHub authenticates ownership and bytes, not defense against a trusted maintainer replacing the producer. That latter threat is explicitly excluded. Comparing the captured workflow hash with GitHub's tested-source bytes detects mismatches, not malicious reviewed workflow changes. Squash commits have a different SHA; consumers require matching actual tested tree plus associated-PR identity and exact base/head lineage, never tree-only reuse.

## Source-controlled contract and operational recommendations

`scripts/ci-proof-data.ts` defines version 1, the expected CI workflow path, strict identity parsing and the exhaustive job inventory. Capture records the actual checkout/tree/parents, platform-provided PR/head/base/repository/run/attempt, workflow and lock hashes, package-manager/Bun/runtime pins and enabled-platform configuration. Script and workflow evolution requires ordinary repository review; legitimate application, test and gate changes are not frozen behind an external source hash.

`scripts/ci-proof-github.ts` queries the expected repository over the GitHub API with read-only credentials. Artifact names bind run ID and attempt; API metadata binds repository/head-repository/run/head ownership, expiration, size and SHA-256 digest. Downloads are bounded, HTTPS storage redirects receive no GitHub token, and the ZIP reader accepts one bounded `proof.json` data entry only.

`scripts/ci-proof.ts` creates a receipt or verifies a target. It uses GitHub's workflow ID/path, run event/conclusion/attempt and repository/PR association, fetched commit/source metadata, API job inventory and digest-verified artifacts. It never accepts overall green status or `head_sha` alone. Current runner/Linux configuration must match captured configuration, so enabling Linux cannot silently reuse a proof that had it disabled.

The receipt additionally requires the capture upload action's original artifact ID and digest through GitHub job outputs; a same-name post-test replacement is not sufficient. Consumer CLI commands check that the requested target equals the actual local checkout and, inside Actions, the platform event's commit. Annotated tag event objects are dereferenced with Git rather than confused with a commit SHA. Inconsistent target-commit or associated-PR API responses fail closed.

Run and artifact head metadata may name either the PR head or the captured synthetic merge commit; both are bound by the actual isolated checkout and PR association. Candidate discovery uses the associated PR's head branch rather than assuming `head_sha` is always one of those representations. Final acceptance still checks every identity, tree, parent, job and artifact condition. Synthetic commit/source availability through the GitHub API after merge is part of the live integration gate; garbage collection or unavailable metadata blocks reuse rather than triggering an unsafe fallback.

Recommended external controls are required checks from the expected Actions producer, reviewed workflow changes and protected main/tag publication. They are recommendations, not assertions that protections are configured. Matrix jobs now have explicit stable names (`binary-<first runner label>` and `desktop-<first runner label>`); existing required-check settings, if any, need operator review for the renamed contexts. No setting has been read or changed for this task.

## PR capture and execution

1. An isolated capture job checks out the actual synthetic merge commit and executes only the reviewed minimal capture modules, without application code, installs, tests or caches.
2. Capture reads the platform-provided event and environment to validate repository ID, run ID/attempt, event, PR number, same-repository head/base and main as the base branch. Receipt/consumer validation independently checks the corresponding GitHub API metadata and workflow identity.
3. Capture records actual `git HEAD`, tree ID and parents; expected PR head/base commits; lockfile hash; package/toolchain pins; runner/platform configuration; and workflow identity. The merge commit's two parents must match the event's base/head, and actual HEAD must equal the platform merge SHA. Source paths and all IDs are strictly validated.
4. Capture uploads an immutable, uniquely named identity artifact before untrusted tests run. Every test/build/check job checks out the exact captured commit, not a mutable ref or an independently resolved default checkout.
5. The full suite, unchanged coverage/diff floors, runtime prerequisite, binary smoke and desktop checks remain required on PRs. Enabled Linux validation remains required. Linux disabled by policy is recorded as disabled, never passed.

The checkout SHA is an output of isolated reviewed capture, not a post-test assertion. A fork, foreign base branch, unexpected workflow or unsupported proof version cannot produce reusable proof. Fork workflows remain outside the existing supported same-repository self-hosted execution boundary.

## Completion receipt

A separate isolated receipt job waits for all required jobs and executes only the reviewed proof modules, without installs, application tests or caches. It queries GitHub for the exact run attempt's jobs and validates the complete expected platform/job inventory. Failed, cancelled, timed-out, neutral, unexpectedly skipped, duplicate or missing required jobs invalidate the receipt. Overall workflow success or a successful `check` job alone is insufficient.

The receipt binds the previously uploaded identity artifact, its GitHub artifact ID/digest and exact sorted job IDs. That identity binds tested commit/tree, workflow, lock/toolchain and platform configuration. Required conclusions come from the API, not a success list supplied by tests. During receipt creation only the receipt's own in-progress job is exempt from completion; its ID is still bound. Consumers subsequently require that same job and the overall run to have completed successfully. There is no circular demand that the receipt job be complete before it uploads its artifact.

## Main consumer

The implemented `verify` command is the future lightweight main consumer. It executes reviewed proof modules and uses no install, application tests or caches. Workflow activation is intentionally deferred to stage two.

For the exact pushed main commit, it queries GitHub for associated PRs and requires a merged, same-repository PR into main whose `merge_commit_sha` equals that commit. It then finds the successful matching PR run/attempt and validates both immutable artifacts and every required job using GitHub APIs.

For supported merge or squash integration, all of the following are required:

- Main commit tree equals the actual tested synthetic merge tree.
- The merged PR's final head equals the captured PR head.
- The resulting main commit's first parent equals the captured base commit.
- The capture's synthetic merge parents equal that base/head pair.
- API PR association, merged state, repository IDs, base branch, workflow path/ID, exact run attempt and complete job inventory all agree.
- Tested workflow/lock hashes agree with fetched source, the project Bun pin matches capture's actual Bun, and current enabled-platform configuration agrees.

Tree equality alone is explicitly insufficient. A changed base, multi-commit rebase with a different first parent, direct main push without exact merged-PR proof, unmatched associated PR, stale attempt, changed platform configuration, expired artifact or missing proof fails. A single-commit rebase graph-identical to squash cannot be distinguished from squash by this API/graph contract and meets the same tree/base/head association conditions; no stronger merge-method claim is made. An unproven direct push fails verification rather than starting a full-suite fallback.

Binary/desktop gates on main are retained unless separately approved for removal; their dependency and matrix wiring must not accidentally skip them because PR-only full checks are skipped. A trusted preparation step supplies configuration for the appropriate successful path, rather than treating skipped dependencies as success.

## Release consumer

The implemented `verify-release` command additionally requires successful main proof verification for the exact target integration commit plus the original PR receipt. It does not accept unrelated success elsewhere on the branch. It rechecks repository/workflow/run/artifact identity and tree/lineage instead of trusting a stored main-workspace JSON claim. It is not wired into the current release workflow.

Only the duplicate full-suite invocation and its duplicate runtime-test prerequisite are candidates for replacement. Tag/version checks, publication-on-tag requirement, tag-on-main ancestry, path policy, fresh audit, expected asset inventory, native builds, package/install smoke, signing trust checks and publication conditions remain intact. The signing environment remains tag-only under its existing operator-approved policy.

Missing, expired, inaccessible or invalid proof fails before signing/publication. It does not weaken asset gates, rerun the full suite as a hidden fallback or reuse another tree's result. Proof retention must cover the intended support/release window; storage expiration is a deliberate release blocker, not permission to ignore provenance.

## Deployment and validation gates

Stage one requires parent review and approval to publish a new same-repository PR. The live gate must confirm actual artifact ZIP/digest/run-attempt fields, explicit matrix job names, association metadata after integration, and successful offline-plus-live receipt consumption. Historical runs without identity/receipt artifacts are ineligible. Missing API digest fields or incompatible response shapes fail; adapt reviewed code based on retained live evidence rather than bypassing validation.

Minimal live integration handoff:

1. After separate publication approval, run the stage-one PR workflow with its unchanged full suites. Keep capture/receipt on hosted fresh runners; keep actual application checks on their existing configured platforms. Neither proof job installs packages, runs application tests or restores caches.
2. Confirm capture uploaded before checks began and that the receipt binds that upload's ID/digest, exact run attempt and every expected job. Record disabled Linux as disabled. On an attempt change, rerun the whole PR workflow: failed-only reruns without a fresh matching capture are intentionally ineligible.
3. After separate merge approval, retain the transitional main full suite. From an approved read-only verification context checked out at the actual merged target, run `bun scripts/ci-proof.ts verify` with `TARGET_SHA`, repository, existing platform variables and a read-only token for contents/actions/pull requests. Do not print the token. This step validates post-merge synthetic commit availability, API association, tree/parents and both artifacts; no live API validation has occurred locally.
4. Retain the resulting run/attempt, artifact IDs/digests, required-job inventory and target tree as review evidence. Do not treat the offline fixtures as deployment proof. Only then submit the separate activation patch below for review.

Branch-protection recommendations and stable check-name changes still require operator review; no protection or setting is claimed active or modified. The separately authorized Draft PR and explicit PR-label benchmark do not activate proof reuse or parallel-by-default. Publication remains the parent's action after review and commit-message confirmation.

Stage two is a separate reviewed change with these exact activation steps:

1. Restrict the `check` job and all full-suite commands, including optional Linux full checks, to `pull_request`.
2. Add a push/main-only job named `verify-pr-proof` on a hosted runner, with `contents`, `actions` and `pull-requests` read permissions. Checkout the exact pushed SHA, set `TARGET_SHA` to that SHA, pass the existing runner/Linux variables and run `bun scripts/ci-proof.ts verify`. No full-test fallback is permitted.
3. After verification, compute the existing matrix with `bun scripts/release-config.ts ci`; publish that matrix and the target SHA as outputs. Binary/desktop jobs must use the successful PR-check or main-verification path through explicit `always()`, cancellation and success conditions. Their Linux/platform coverage must remain unchanged. An empty/skipped prerequisite must not become a successful shortcut.
4. Update the versioned job-inventory contract and regressions to include the main-only `verify-pr-proof` job as explicitly skipped on PRs. New stage-two PR proofs must account for that job; do not silently allow arbitrary extra jobs or accept old mismatched inventory.
5. In release `verify`, replace only `bun run check` and its duplicate runtime-suite prerequisite with `bun scripts/ci-proof.ts verify-release`, using actual checked-out commit SHA and the same platform variables/read permissions. Retain version/tag/ancestry, path policy and fresh audit, plus every downstream build/smoke/inventory/signing/publication gate.
6. Validate one approved stage-two PR, merged target and future dry-run/tag path using real GitHub metadata before declaring the PR-only policy active. No proof-less historical commit receives grandfathered acceptance.

This activation sequence is deliberately not applied in this bootstrap patch. The current v1.1.0 workflow and release agent remain independent.

Offline regressions cover real temporary two-parent Git capture, actual-checkout/head-SHA distinction, valid synthetic merge/squash reuse, fork/off-branch/direct push, stale base and wrong lineage, workflow/lock mismatch, failed/skipped/missing/duplicate jobs, enabled-platform drift, wrong attempt, missing/expired/foreign/digest-mismatched artifacts, bounded ZIP parsing, redirect token stripping and exact-SHA main verification. Bootstrap workflow tests deliberately require the existing PR/main/release full gates to remain present. PR-only reachability assertions belong to stage two.

Live integration must demonstrate actual GitHub API/artifact semantics on an approved test PR before accepting the feature. Offline fixtures and a green status alone cannot certify that deployment. Native parallelism remains opt-in and unproven for the whole suite. The new PR-label workflow requires successful ordinary CI on the exact captured checkout before the finite experiment; it preserves the ordinary full gates and does not depend on local admin cards or additional downloads.
