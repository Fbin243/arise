# Release reliability

## Measured bottlenecks

The successful [v1.4.13 run](https://github.com/Fbin243/arise/actions/runs/47420788335) spent 232 seconds on the full check and 249 seconds on native upgrade/recovery tests. Its artifact uploads and downloads totaled 760 seconds across jobs; desktop bundling took 68 seconds. These are step durations, not additive estimates of the workflow critical path.

The [v1.4.23 run](https://github.com/Fbin243/arise/actions/runs/47473887953) failed at two independent gates:

- CLI startup measured 2006ms against the unchanged 2000ms budget.
- Desktop bundling and smoke passed, but its upload stalled after 32 MiB and failed after 1100 seconds. The underlying network cause is unproven.

The earlier [v1.4.21 run](https://github.com/Fbin243/arise/actions/runs/47469590708) failed the explicit-schema native upgrade test when its worker did not acknowledge startup. A passing local rerun is not evidence that this failure is fixed.

## Transfer policy

Release build uploads, signing inputs/outputs and publication inputs get at most two attempts, each bounded to ten minutes. The second attempt runs only after failure and never after cancellation. Its failure remains fatal. Ten minutes accommodates the observed 365-second successful publication-input download; a six-minute timeout would reject that successful case.

Uploads use compression level zero because release archives are already compressed. A retry replaces only its named artifact in the current workflow run. Downloads still feed the required asset inventory and signing gates. Signing, tests, smoke, upgrades and publication are not retried by this policy.

Checksum/signing and publication stay on GitHub-hosted Ubuntu, and macOS builds stay on hosted `macos-15` with the 5-second macOS smoke limit. The [v1.4.26 run](https://github.com/Fbin243/arise/actions/runs/47483300012) finished in 16 minutes that way: checksums 33 seconds, publication 18 seconds.

## Checkout

In the v1.4.26 run, the self-hosted verify checkout spent 3 minutes 7 seconds fetching every branch, including the `arise-evidence` screenshot branch. Verification now checks out only the tag commit, then fetches `main` and the tag's own history. That is all diff coverage and the ancestry gate read.

## Startup work

Pristine databases initialize in one atomic transaction, with foreign-key validation before commit and restoration of the caller's foreign-key setting. A failure leaves no partially initialized schema. Existing databases still back up and commit each pending migration separately, preserving recovery of a committed migration prefix.

Five local file-backed database samples changed from 24–36ms to 13–17ms. This isolates database initialization; it does not prove the complete compiled daemon meets its startup budget on every runner. The release startup threshold, worker acknowledgement deadline, health windows, native tests and coverage floors are unchanged.

Do not parallelize full verification and native startup measurements on a shared physical Mac without checking resource contention. Multiple registered runner names do not prove independent CPU, memory or disk capacity.
