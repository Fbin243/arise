# v1.1.0 preparation handoff

## Decision and authority

Prepared on `release/1.1.0-bootstrap` from `1771bea706cc86a7d4e1bde0a736b6e27c157c03`. v1.1.0 is not tagged, signed or released. Workspace, Tauri and Cargo versions and the approved production public pin are prepared. Older empty-trust binaries require explicit direct bootstrap installation through an independently authenticated channel.

Keep required-reviewer and release-tag protection for the private `release-signing` Environment. GitHub rejected that protection under the current billing plan. No private-key upload, weakened protection, manual-signing fallback or publication is approved while blocked. See [release signing](release-signing.md#current-release-blocker).

The separate dependency-fix owner controls `package.json` and `bun.lock` after the version bump. Main revision `1771bea` had an independently reported critical `cross-spawn@7.0.6` audit finding, `GHSA-ghv9-86vm-4v8m`. The integrated worktree retains that owner's `cross-spawn@7.1.0` override. Its latest production audit checked 282 packages and found no vulnerabilities. This investigation did not edit either file after ownership transfer; exact-revision integrated CI remains required.

## Unresolved worker-cleanup failure

The existing compiled-product run recorded 12 passes and one failure:

```text
signed candidate precommit health refusal restores real old binary and whole-home data with failed evidence
product fixture timed out: worker cleanup
waitUntil → launchUpgradeProduct.stop → test cleanup
```

The original stack pointed to `scripts/upgrade-product-running.ts:78` before cleanup-body extraction. The unchanged wait is now inside `stopUpgradeProduct`. Its deadline remains 15,000 ms; the product test deadline remains 90,000 ms. The environment was Darwin arm64, Bun 1.4.4, Node compatibility version v26.3.0, isolated fixture homes and a fixture runtime reporting 2.3.2.

That first failure's fixture tree was already removed by its existing `afterAll`; no worker/process/transaction evidence can be recovered from it. A schema cleanup timeout was also independently reported. Passing isolated retries do not explain either historical failure and are not a root-cause fix.

An approved instrumented compiled rollback execution subsequently passed, retaining `context.json`, `cleanup-diagnostics.json` and an empty `upgrade-worker.log` under temporary directory `arise-upgrade-product-7cFVQY-evidence`, beneath the exact test-name directory and `cleanup/`. It showed a rolled-back result, exited worker/candidates and removed ownership records after cleanup. No further compiled product/runtime builds were run for the source investigation below.

## Source ordering and bounded proof

- `packages/server/src/upgrade/worker.ts:228–230,312–318`: a terminal rollback event is durable before `runWorker` returns.
- `packages/server/src/upgrade/worker-main.ts:18–22`: result publication follows the worker outcome; transaction release follows publication in `finally`. A publication exception can leave a terminal journal with no result even after ownership is released.
- `packages/server/src/boot/upgrade.ts:59–78` and `packages/server/src/upgrade/worker-ports.ts:103–123`: worker and candidate launches are detached with file-backed stdio. Candidate shutdown has no demonstrated direct signal path to the worker.
- `scripts/upgrade-product-running.ts`: the extracted cleanup body is unchanged: stop identity-matched candidates, stop/await the original child, then wait for `result.json`. No timeout, ownership check or assertion was relaxed.
- `scripts/embed-assets.ts:91–94`: the compiled worker entry exits only after `workerMain` settles.

`scripts/upgrade-worker-ordering.test.ts` first forces an artificial `EEXIST` during real `workerMain` result publication. The terminal journal survives, the result is absent and transaction ownership is released. This establishes a possible mechanism, not the historical cause.

The additional barrier fixture runs an uncompiled, temporary instrumented copy of `worker-main.ts` with its real transaction and result-writing code. It seeds a terminal rollback journal rather than building or executing a complete product rollback. While publication is held, it calls the real shared cleanup helper against an owned disposable Bun candidate. Only after candidate exit does it release the worker to publish. It does not load signing credentials, download releases or launch a managed runtime.

Retained successful trace `arise-sim-jpPUxL-ordering-evidence/ordering.jsonl` records:

```text
transaction-acquired → terminal-visible → cleanup-begin → candidate-exited
→ barrier-release → result-write-begin → result-write-end
→ transaction-release-begin → transaction-release-end → worker-return
```

Worker PID/PGID were both 41573; candidate PID was 41567 in PGID 41528. Both recorded start identities were `Tue Dec 1 12:06:19 2026`. Publication began after candidate exit; the result appeared before transaction release. No worker exception occurred. Result-temp existence was recorded at each worker stage. Candidate cleanup in this forced interval did not kill the detached worker or prevent publication; that ordering alone is not sufficient to reproduce the historical timeout.

Evidence is private and remains outside the repository. The fixture retains a bounded JSON-lines trace containing stage, PID/start/group identity, selected transaction fields, exception and result/temp-file state, plus cleanup diagnostics and the worker log. Do not copy raw logs, tokens, nonces or private signing material into this document.

## Proven test-owned masking defect

A rejected cleanup in a plain `finally` masks an earlier assertion failure. `scripts/fixture-cleanup.test.ts` demonstrates the language behavior and verifies the narrow replacement:

- both work and cleanup fail: throw `AggregateError`, preserving both errors and the primary cause;
- only one fails: preserve that error unchanged;
- both succeed: preserve the work's value and still run cleanup;
- even an undefined primary rejection is retained.

Product and schema test bodies now use `withFixtureCleanup`; production code is unchanged. This improves future evidence but does not establish that assertion masking caused either historical failure. The modified compiled suites subsequently passed once serially as recorded below; that validates the changed tests on this worktree, not the historical cause.

## Commands and evidence limits

### Single serial modified-suite validation

The 38 modified/untracked paths were checkpointed as hashes plus a private content archive before validation. After the following three separate, serial commands, all 38 file hashes were unchanged, including the independently owned dependency patch. There were no concurrent heavy jobs, retries, timeout increases or ownership/assertion relaxations.

```bash
bun test --ci scripts/signed-product.test.ts
bun test --ci scripts/upgrade-product.test.ts
bun test --ci scripts/upgrade-schema.test.ts
```

Results respectively: 6 passed / 31 assertions / 11.08 s; 3 passed / 56 assertions / 69.84 s; 4 passed / 102 assertions / 84.62 s. Total: 13 passed, 189 assertions, no failures. Product cleanup evidence and schema evidence remain in private temporary sibling directories under their existing retention rules. These passes do not fix or waive the historical cleanup failures.

### Preserved combined lightweight validation failure

The earlier standalone diagnostic command passed 13 tests / 57 assertions:

```bash
bun test --ci scripts/fixture-cleanup.test.ts scripts/upgrade-worker-ordering.test.ts scripts/upgrade-cleanup-diagnostics.test.ts
```

The following combined relevant-test command initially failed; the original outcome and artifacts remain preserved despite the later test-owned lifecycle correction:

```bash
bun test --ci scripts/release.test.ts scripts/desktop-version.test.ts scripts/release-config.test.ts scripts/release-notes.test.ts scripts/release-signing.test.ts scripts/upgrade-manifest.test.ts packages/server/src/upgrade/trust.test.ts packages/server/src/upgrade/metadata.test.ts packages/server/src/upgrade/inspection.test.ts scripts/fixture-cleanup.test.ts scripts/upgrade-worker-ordering.test.ts scripts/upgrade-cleanup-diagnostics.test.ts
```

Result: 104 passed, one failed, 537 assertions across 12 files. The failing test was `owned candidate cleanup before result publication does not terminate the detached worker`: `product fixture timed out: publication barrier`, with its existing 3000 ms fixture-startup deadline. Its stack reaches `upgrade-worker-ordering-fixture.ts:128`, before the call to `stopUpgradeProduct`; the historical 15-second result wait was not reached.

Retained private directory `arise-sim-Qn0pW9-ordering-evidence` contains `validation-failure.json`, `cleanup-diagnostics.json` and a zero-byte `upgrade-worker.log`. There was no `ordering.jsonl`: the fixture's first worker stage is emitted only after module loading and transaction acquisition. Consequently the worker's startup identity/stage is not available for this failure. Candidate PID 43001 and its recorded start identity were preserved; it was exited after cleanup. Result and transaction/installation ownership records were absent after cleanup. The primary barrier timeout was preserved; cleanup did not throw a second error. No retry was performed.

Concurrent lightweight context was `check:fast`, audit and version/docs/path checks. That context is not proof of a scheduling cause. The concrete source finding is an evidence gap before the first worker stage, not a demonstrated production worker defect or an explanation of the historical cleanup failure. The finite next diagnostic improvement is to record the spawn PID/start/group and exit/signal in the parent, plus worker-start/module-load/transaction-acquire-begin markers before the existing publication barrier. Do not raise the deadline or change production code on this evidence.

### Test-owned lifecycle correction and current relevant result

Source review established the following fixture behavior:

- The spawn command is the current absolute Bun executable plus the generated temporary `runner.ts`. Its cwd is the canonical, owned `createSim` root. The environment supplies only temporary `HOME`, temporary `TMPDIR` and `/usr/bin:/bin` PATH; Node child-process IPC adds its channel metadata. No inherited provider/signing variables or personal home are used.
- Relative imports in the temporary worker copy are rewritten to absolute repository `.ts` paths. Dependency resolution then follows those repository modules. There is no evidence of an actual import-resolution error in the preserved failure.
- stdout and stderr share the owned temporary worker-log descriptor; the parent closes only its copy after spawn. An empty log is not proof that the process never started: normal startup did not print anything.
- Previously, imports and transaction acquisition preceded the first worker trace. The parent did not persist the spawn identity, and the readiness poll did not race the already-created exit promise. An early exit therefore became a generic readiness timeout rather than an immediate lifecycle error. The worker's release-file polling loop also had no deadline.

These are concrete reporting/lifecycle defects. They do not establish whether the preserved failure was caused by a slow import, acquisition, early exit or another event. That original startup cause remains unproven and is not classified as fixed.

Only `scripts/upgrade-worker-ordering-fixture.ts` and its existing test file changed for this correction:

- replace ready/release files and polling with an explicit IPC acknowledgement/release;
- race readiness against worker exit/error and the unchanged 3000 ms startup deadline;
- bound publication-release acknowledgement to 3000 ms instead of an infinite polling loop;
- record parent spawn PID/start/group and exit code/signal before cleanup;
- use built-in-only instrumentation to record worker-start and module-import begin/end before loading the production worker graph, and transaction-acquire-begin before acquisition;
- keep the original candidate identity checks, shared 15-second result wait and production worker source unchanged.

Regression cases cover early nonzero exit, early zero exit, signal termination, original handshake-error preservation, explicit ready acknowledgement and the unchanged three-second startup timeout. The existing real cleanup/publication test still validates ordering.

The exact combined command above then ran once, serially without other heavy work: **108 tests passed, zero failed, 559 assertions across 12 files in 5.54 s**. No compiled suite was rerun, no timeout was increased and there was no retry loop.

Private evidence `arise-sim-It2xS6-ordering-evidence/ordering.jsonl` records worker PID/PGID 43539 and start identity `Tue Dec 1 12:24:38 2026`, before module loading. Module import completed, the transaction was acquired, candidate PID 43533 exited before result publication, result publication completed before transaction release, and the worker explicitly exited with rollback code 1 and no signal. The original `arise-sim-Qn0pW9-ordering-evidence` artifacts are unchanged.

### Other current local gates

```bash
bun run check:fast
bun run audit
bun scripts/release.ts verify-tag v1.1.0
bun run desktop:version
bun run docs:check
bun run forbidden-paths
git diff --check
```

Fast checks passed with 253 smoke tests and 890 assertions; lint, format and workspace type checks passed. Audit checked 282 production packages with no vulnerabilities. Release and desktop versions are in lockstep; docs checked 45 files with zero problems; forbidden tracked paths and diff whitespace checks passed. Earlier server-upgrade validation passed 334 tests; none of these replaces full exact-revision CI.

Locate retained lightweight evidence without reading unrelated temporary data:

```bash
find "${TMPDIR%/}" -maxdepth 2 -path '*/arise-sim-*-ordering-evidence/ordering.jsonl' -print
```

## Recommended next decision

The single serial compiled validation and current combined relevant tests are green. The proven test-owned lifecycle/reporting defects are corrected, but neither the original three-second startup failure's actual cause nor the historical worker-cleanup failure is established. Stop this finite investigation without claiming root-cause closure or production acceptance. A draft PR may be discussed as explicitly blocked review material; do not present passing validation as waiver of the historical failure, exact-revision full CI or signing protection. Any further reproduction or commit-readiness decision requires an explicit parent decision, not blind retries or deadline changes.

Before merge, require full integrated CI, desktop checks, coverage and audit on the exact integrated revision, including the independently owned dependency fix. Before signing/tag/publication, additionally resolve and verify required Environment protection, protected provisioning, mandatory artifact gates and the independently authenticated bootstrap distribution channel. No automatic-trust claim for legacy installers is permitted.
