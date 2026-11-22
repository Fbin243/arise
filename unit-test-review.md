---

artifact_type: unit-test-review
repository: /Users/lap15223/fbin/repos/arise
scope: package-path
review_mode: standard
review_classes: [standard]
source_branch: refactor/core-kernel
source_revision: 02a61d4b1b539597115b0732d16f33401ec0ec09
review_date: 2026-11-22
review_only: false
working_branch: refactor/core-kernel
final_revision: 02a61d4b1b539597115b0732d16f33401ec0ec09
---

## Testing Basis

| Practice or convention                    | Source                | Evidence                                                                                                                                | How it guided this work                                                                                                         |
| ----------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Explicit E2E budget                       | Repo aligned practice | [examples-support.ts:137](tests/examples-support.ts#L137)                                                                               | Git/script/dispatcher cases use 40 seconds; synchronous builtin checks and the barrier-only cleanup test keep the default.      |
| Drain before closing resources            | Repo known risk       | [dispatcher.ts:149-168](packages/core/src/dispatcher.ts#L149-L168), [service close](packages/server/src/app/quest-service.ts#L186-L189) | Cancel and await bodies/jobs/dispatchers/automation before SQLite close.                                                        |
| Real, local boundaries                    | Repo convention       | [fresh install and execution cases](packages/server/src/packs/resolve.test.ts#L136-L220)                                                | Preserve real git, scripts and dispatcher. Share immutable source snapshots, never writable homes or databases.                 |
| Preserve assertions; focused verification | Repo policy           | [AGENTS.md:23-25](AGENTS.md#L23-L25), [refactor workflow](docs/refactor/README.md#L39-L48)                                              | Keep all 25 scenarios/oracles; add lifecycle/cache regressions, repeat five processes, verify under concurrent full-check load. |

Knowledge gap: no TypeScript/arise knowledge pack is bundled (only a Go base pack and packs for other repositories). These are user-directed integration-test repairs, not a claim of compliance with an unavailable unit-testing pack. No Jira, remote diff, fetch, branch switch or production change is involved.

## Concepts Used

| Concept             | Meaning                                                                  | Expected response                                         |
| ------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------- |
| Flaky               | Outcome varies with process/scheduler load and an inappropriate timeout. | Reduce setup/process cost and use the correct E2E budget. |
| Isolation/lifecycle | A test closes a resource while asynchronous work still owns it.          | Cancel and await work before cleanup.                     |
| Bug                 | Production shutdown closes SQLite while dispatch still owns it.          | Report evidence and propose a separate production fix.    |

## Findings

Immutable pre-edit evidence is outside the worktree. Original violation links never point at rewritten code.

| Severity | Review class | Type                | Origin       | Violating code                                                                                                                                                                                                                                                                                           | Finding                                                                   | Contract evidence                                                                                                                                 | Standard evidence                                                                                                | Impact                                                       | Recommended fix                                                                                       | Resolution evidence                                                                                                                                                                | Status |
| -------- | ------------ | ------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| High     | Standard     | Isolation/lifecycle | Test         | [original resolve:20-22](/private/var/folders/2f/fl21gyts7t1_4qf3p_b4221m0000gn/T/opencode/arise-p11-test-evidence-nztk3box/resolve.test.ts#L20-L22)                                                                                                                                                     | Synchronous cleanup closes the store while timed-out work can continue.   | [dispatcher finally/idle](packages/core/src/dispatcher.ts#L149-L168)                                                                              | Base: N/A — pack unavailable; Repo known risk: [sync close](packages/server/src/app/quest-service.ts#L186-L189). | Closed-database cascade into the next case.                  | Track entire bodies; cancel/drain before close.                                                       | [safe cleanup](packages/server/src/packs/__tests__/integration-support.ts#L81-L120), [barrier regression](packages/server/src/packs/__tests__/integration-support.test.ts#L44-L98) | Fixed  |
| High     | Standard     | Flaky               | Test support | [original deps:18-35](/private/var/folders/2f/fl21gyts7t1_4qf3p_b4221m0000gn/T/opencode/arise-p11-test-evidence-nztk3box/deps.test.ts#L18-L35), [original resolve:300-324](/private/var/folders/2f/fl21gyts7t1_4qf3p_b4221m0000gn/T/opencode/arise-p11-test-evidence-nztk3box/resolve.test.ts#L300-L324) | Repeated process setup plus E2E execution use the default five seconds.   | [per-commit commands](/private/var/folders/2f/fl21gyts7t1_4qf3p_b4221m0000gn/T/opencode/arise-p11-test-evidence-nztk3box/test-support.ts#L50-L61) | Base: N/A — pack unavailable; Repo aligned practice: [E2E budget](tests/examples-support.ts#L137).               | Slow legitimate runs time out.                               | Build/cache sources once per file, seed registry-only homes, use explicit E2E timeouts.               | [snapshots/cache/seeds](packages/server/src/packs/__tests__/integration-support.ts#L9-L78), [setup and budgets](packages/server/src/packs/deps.test.ts#L18-L104)                   | Fixed  |
| High     | Standard     | Bug                 | Production   | [service close](packages/server/src/app/quest-service.ts#L186-L189), [daemon stop](packages/server/src/boot/daemon.ts#L245-L254)                                                                                                                                                                         | Production close does not cancel/drain dispatch before closing its store. | [finally writes](packages/core/src/dispatcher.ts#L153-L160), [hold release](packages/core/src/dispatcher.ts#L179-L184)                            | Base: N/A — pack unavailable; Repo known risk: verified lifecycle path.                                          | Finishing work can raise an unhandled closed-database error. | Separate async shutdown: stop admission/producers, abort/drain work, close SQLite; await from daemon. | N/A — production change not applied; deterministic diagnostic below                                                                                                                | Open   |

## Coverage and boundaries

Production-change matrix: **no production changes in this repair**. Existing uncommitted P11 production work is preserved and excluded from this narrowly scoped review.

| Changed test-owned boundary                    | Direct oracle                                                                                                                                         | Corroboration / exclusions                                                                                                                                                                    |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Snapshot cache, seed homes, writable isolation | [same source realpath/lock, different managers/homes and independent config](packages/server/src/packs/__tests__/integration-support.test.ts#L20-L42) | All 25 original scenarios retain their assertions. Registry-only cases copy a home installed through the real port in `beforeAll`; fresh-install/dependency/dispatcher cases still fetch git. |
| Body tracking, cancellation and close order    | [abort, script/body settled with store open, then store closed](packages/server/src/packs/__tests__/integration-support.test.ts#L44-L98)              | Five sequential runs and concurrent full-check load.                                                                                                                                          |
| Quiescence pump                                | Existing trigger, child quest and saved-output assertions                                                                                             | [drain and due-job check](packages/server/src/packs/resolve.test.ts#L123-L133) replaces forty fixed sleeps. No new retries or delays.                                                         |
| Optional fixture source-base argument          | Isolation regression above                                                                                                                            | Structural test wiring only; production interfaces unchanged.                                                                                                                                 |

## Shutdown evidence (not applied)

[Diagnostic script](/private/var/folders/2f/fl21gyts7t1_4qf3p_b4221m0000gn/T/opencode/arise-p11-test-evidence-nztk3box/shutdown-repro.ts), run with `PATH="/Users/lap15223/.bun/bin:$PATH" bun <diagnostic-path>`, deterministically exits **1**:

```text
dispatcher busy before close: true
RangeError: Cannot use a closed database
  semaphores.release → holds.leave → Dispatcher.drop → dispatcher.ts:157
```

A script-port barrier is entered before calling production `QuestService.close()`, then released. No sleeps, providers or external services. The daemon invokes the same close without a dispatch/job drain. The positive cleanup regression verifies safe test-owned ordering; it does not encode the production defect as correct.

## Verification

- Final five independent sequential commands for the two files: **25 pass, 0 fail, 96 assertions each**; **21.41 / 15.59 / 16.31 / 15.91 / 18.74 seconds**. Repetition, not retries; run one also overlapped helper tests.
- Final JUnit maximum per case: **1.864 seconds**, project watcher/channel scope. An earlier five-run verification before seeded copies also passed but still had a 4.103-second case; final reuse removes more repeated fetches.
- Logs/XML: `/private/var/folders/2f/fl21gyts7t1_4qf3p_b4221m0000gn/T/opencode/arise-p11-test-evidence-nztk3box/final-repeat-*`.
- Helper regressions: **2 pass, 11 assertions**, including genuinely in-flight cancellation.
- Typecheck PASS. Concurrent-load run and final full check are recorded in `docs/refactor/phase-11/progress.md` when complete.
- No weakened assertions, skips, retries, new sleeps, snapshots, dependencies, production behavior/interface changes, commit, push or remote modification.
