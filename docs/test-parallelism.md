# Native test parallelism and manual benchmark

## Status

`test:coverage` and ordinary PR/main/release full gates remain serial. `test:coverage:parallel` is opt-in and uses Bun 1.4.4 native isolated file workers, not global case concurrency. No valid speedup has been established. CI-proof stage one is bootstrap only; PR-only full-suite execution is not active.

The opt-in runner chooses workers from CPU and free memory, accepts an explicit `--workers=N`, propagates failures/cancellation and rejects incomplete native LCOV. It does not merge per-worker coverage itself or weaken coverage floors.

## Manual PR label trigger

The new `test-benchmark.yml` uses `pull_request: types: [labeled]`, so its definition can run from this PR before it exists on the default branch. It deliberately does not advertise `gh workflow run --ref` for an unregistered new workflow. GitHub Actions approval/policy may still require an operator to approve a first workflow run; no repository setting is changed here.

After the ordinary PR CI workflow finishes successfully on the exact checkout, a trusted writer may add the opt-in label:

```sh
gh pr edit <number> --repo Fbin243/arise --add-label 'benchmark:test-parallel'
```

The label does not yet exist in the repository catalog. During separately approved publication, create it once if needed:

```sh
gh label create 'benchmark:test-parallel' --repo Fbin243/arise --color 5319e7 --description 'Manually authorize one finite native test benchmark pair'
```

Only the addition event triggers the pair. Opening/synchronizing a PR, or leaving the label attached during later pushes, does not automatically benchmark. For a deliberate later attempt, remove and re-add the label only after fresh authorization and green CI; do not rerun failed attempts blindly. No label has been created or applied by this patch preparation.

The hosted authorization job rejects forks, public repositories, non-label events, non-writer actors, changed head/base, removed labels and missing/incomplete/stale CI proof. The earlier ordinary CI must have captured this exact synthetic merge commit and completed every configured platform job. It is not enough for an arbitrary status to be green. API or artifact incompatibility fails closed. The API token stays on the hosted authorization job, not in benchmark children.

CI and benchmark use the same repository-wide **workflow-level** concurrency group with cancellation disabled. The lock covers all jobs in each workflow; jobs do not acquire that same group recursively, avoiding single-runner deadlock. A label event does not retrigger ordinary CI's default PR event set. Ordinary PR CI still runs its full suite once, followed by the explicitly requested extra serial/parallel experiment. GitHub may replace an older pending workflow in a concurrency group; this is not a FIFO scheduler or a fairness claim. Separate release workflows and older workflow definitions without this group are not retroactively locked by this patch; add the label only in a parent-confirmed idle resource window after those jobs finish. This bootstrap cannot change the default branch or other PR definitions before merge.

## Dedicated native runner boundary

The job uses `ARISE_MAC_RUNNER`, the existing private macOS ARM64 runner, and requires UID502. It does not switch accounts, use sudo, open an admin card, change the listener/settings or sign/publish anything.

The Python harness makes a new mode0700 workspace under the run's temporary directory. Its local Git clone has independent objects, an exact captured commit/tree, fixed private `origin/main` from the labeled event and a recorded merge base. It never changes shared refs or copies untracked files from the Actions checkout.

It copies only the existing Bun 1.4.4 toolcache executable and managed OpenCode 2.3.2 executable, records their hashes and checks them before and after each measurement. Dependencies install **offline**, from a private copy of the existing runner Bun cache, using the unchanged lockfile, ignored lifecycle scripts and copy-file backend. The copied cache is capped at 5 GiB; a larger or missing cache stops preparation. Missing artifacts/tools/cache entries stop preparation; no runtime installer or network package fallback runs.

Require 35 GiB free before staging and 30 GiB before each run. The workspace and disk-backed private TMPDIR are writable for real fixture products, snapshots, source-adjacent temporary children and Vite caches. Each run gets fresh private HOME/XDG/TMPDIR and the copied runtime; known generated caches are archived before each run. Frozen tracked source and dependency hashes must remain unchanged.

Only owned Bun/runtime and system binaries are placed on the child PATH. Parent Actions/GitHub/provider credentials are not forwarded, no actual home configuration is copied, and no browser or Keychain command is launched by the harness. The existing suite's provider/model/MCP fixtures remain synthetic.

Native execution has **no OS sandbox or kernel-enforced egress isolation**. Offline package installation, clean credentials, disabled runtime updates, file-only Git transport and invalid loopback proxies with a loopback bypass are defensive controls, not proof that every possible socket is blocked. No real provider use or paid network request is authorized. If stricter egress confinement is required, stop rather than silently weakening or reintroducing the process-inspection-denying sandbox.

## Finite pair and acceptance

`scripts/native-benchmark.py` runs one serial full-coverage command first. Only its zero exit, complete source-derived file discovery, nonzero assertions, all 16 real-runtime passes, intact native LCOV and successful unchanged package/diff-coverage gates permit native `--parallel=2`. The only accepted skips on Darwin are the eleven explicitly named Linux-only real Debian-tool cases. Missing Python/runtime or any other hidden prerequisite skip invalidates the attempt.

Both runs use the exact same source, independent fixed Git metadata, dependencies and executable hashes. There are no source edits, retries, timeout increases, guard changes, global `--concurrent`, snapshot updates or timing-history reuse between runs. The finite outer safety limit does not change individual test deadlines.

Artifacts retain wall/CPU time, child maximum RSS where available, test/pass/fail/assertion/snapshot counts, skip names/reasons, discovered files, source/dependency/tool hashes, native LCOV, separate timings and unchanged coverage-gate logs. No HOME, cache or provider credential directory is uploaded. Private disk-backed fixture evidence remains on the runner for bounded failure diagnosis; it is not broadly uploaded.

A percentage is emitted only for two fully valid, count-matching runs. Serial is deliberately first; shared OS caches are not flushed and can favor the second run. One finite pair is not a repeated-trial statistical claim. On failure the harness retains evidence and stops before the next run.

## Earlier invalid experiments

The retained local Darwin serial attempt failed after 568.20 seconds with 218 failures under incompatible process-inspection isolation and changing shared coverage metadata. The later Linux serial attempt failed after 297.93 seconds with 51 failures despite all 16 runtime and 11 Debian cases passing: system Git placement, read-only fixture outputs, an inherited Vite cache loop and temporary-disk exhaustion were confirmed environment omissions; some native assertions and a Bun abort remain unresolved. Neither attempt started its parallel half or established a speedup. Their private evidence is preserved separately, not republished in this PR or used as a cross-platform performance reference.

The local account-switch/admin-card route and Linux repair are stopped. This PR-triggered native workflow is the proposed measurement route, not an activation of parallel-by-default or PR-only proof reuse.
