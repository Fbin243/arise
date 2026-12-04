# Hosted daemon startup budget (#74)

The gate is 2,000 ms from immediately before spawning the compiled daemon with a fresh Arise home until the parent observes a successful `/api/health` response. It is not a GUI launch, full daemon readiness, or clean-machine benchmark.

## Release baseline

| Release                                                                     | Commit                                     | Attempt | Intel DMG (ms) |             Linux AppImage (ms) |           Linux native CLI (ms) |
| --------------------------------------------------------------------------- | ------------------------------------------ | ------- | -------------: | ------------------------------: | ------------------------------: |
| [RC1](https://github.com/Fbin243/arise/actions/runs/45744418456/attempts/1) | `d4b20753d292a64057d1d6b0a37a6204a12c73e4` | 1       |        2,311.1 |                         3,040.3 |                           1,227 |
| [RC1](https://github.com/Fbin243/arise/actions/runs/45744418456/attempts/2) | same                                       | 2       |          1,861 |                             931 | 1,227 (original successful job) |
| [RC2](https://github.com/Fbin243/arise/actions/runs/45753606446/attempts/1) | `286370c57120c9b48c18e7dd24f53afb58e70546` | 1       |        2,259.6 |                           1,037 |                         2,259.2 |
| [RC2](https://github.com/Fbin243/arise/actions/runs/45753606446/attempts/2) | same                                       | 2       |        2,124.8 | 1,037 (original successful job) |                           1,029 |

The logs identify Actions runner `2.338.2`. Intel used `macos-15-intel`, image `macos-15` `20260824.0482.1`; AppImage used `ubuntu-22.04` `20261116.365.1`; CLI used `ubuntu-latest`, image `ubuntu-26.04` `20261116.202.1`.

- Intel: release file `release/darwin-x64-Arise_<version>_x64.dmg`, mounted read-only, executable `$mount/Arise.app/Contents/MacOS/arise`.
- Linux desktop: release file `release/linux-x64-Arise_<version>_amd64.AppImage`, executable `$extract/appimage/squashfs-root/usr/bin/arise`. The Debian package had its own extracted-sidecar smoke.
- Both desktop jobs checked `"$sidecar" version` and then ran `bun run binary:smoke --no-build --binary="$sidecar" --idle=5`. Native CLI used `bun run binary:smoke --no-build --binary=dist/arise-linux-x64 --idle=60`. The smoke itself invoked `version` before timing the daemon in all cases. No startup-budget or confirmation flags were supplied.

RC2 attempt 2 was the unchanged diagnostic retry. It failed and no further candidate retry is warranted before a reviewed fix. RC1's unchanged retry passing does not explain its first failures. Both release attempts logged build and smoke inputs, not a startup breakdown; there is no evidenced attribution yet.

## Collect evidence before changing the gate or product

The `startup validation (non-publishing)` workflow profiles the release-built native Linux x64 binary. A same-repository startup-budget pull request starts the profile on open. To profile another exact revision before merge, apply the `startup-profile` label to the pull request or dispatch `profile` once GitHub registers the workflow on the default branch. Its jobs compare the standard uninstrumented release smoke with a parent-only probe trace and with a parent-and-child trace. Each profiled configuration runs on separate hosted runners with both orderings: the normal `version`-first order and `daemon`-first to assess executable warming. The traced jobs also make a separate diagnostic warm-home launch; it cannot pass the fresh-home gate. A fresh runner with no preceding `version` command still has caches from building the binary; this experiment does not prove a clean OS cache.

Read the run's runner setup log and the `startup-profile-*` artifacts. Each artifact includes the checked-out SHA and binary digest; unrelated daemon logs, bearer tokens and one-time login URLs are not uploaded. Parent and child diagnostic timestamps use the host's `CLOCK_MONOTONIC`; the CLI's earlier process-local import mark is translated using a clock pair sampled in the child. The child JSONL includes cumulative process CPU usage. The parent JSON reports phase, probe and health observation timing relative to the pre-spawn clock anchor; `startupMs` remains the independent release stopwatch result. Do not use traces from the earlier process-local implementation to compare parent and child timestamps.

Compare the child health-response mark with the successful parent probe and the final observation. The handler mark is response construction, not kernel transmission. The time before the compiled entry includes kernel launch, Bun startup and eager module evaluation. Use the child wall/CPU deltas and Linux `/proc` counters before attributing a gap to scheduling or I/O. Child `/proc` counters are cumulative at the successful probe; `schedstat` describes the main thread, not all threads or all subprocesses. Parent counters straddle the timed window. Compare the measured overhead across equivalent scenarios: phase writes and probe tracing can perturb timings, so traces alone cannot certify a release pass.

The release stopwatch still uses the interval before spawn through parent observation, sequential probes with a 1,000 ms timeout and a 25 ms sleep after a failed probe. It does not subtract polling, CPU wait, or any other latency. Dashboard and authenticated registry assertions still follow health and are mandatory. Leave the issue open if correct attribution and a fix at the original budget cannot be demonstrated.

## Verify a reviewed fix

Apply `startup-validate` to the same-repository pull request only after the evidence-backed fix is reviewed, or dispatch `validate` on that revision once. Require all five independent first-attempt jobs per artifact, plus the full, desktop, native upgrade/recovery and audit checks on the same revision. The Intel row is limited to this read-only workflow; there is no release asset upload or publication. Use the workflow's actual `HEAD`, artifact hashes, runner images and unrounded pass/fail result when reporting. This runs the release smoke unchanged, not the tracing mode. Link the baseline, raw profile, attribution, regression, and all validation results in the pull request before merging. If an artifact fails, do not rerun to obtain five green jobs.
