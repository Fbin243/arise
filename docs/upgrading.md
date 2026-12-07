# Reviewed daemon upgrades

Upgrade routes are mounted behind the daemon's existing authentication, Host and Origin guards. This contract does **not** mean production upgrades are ready: v1.1.0 prepares the first production public pin, and the operator confirmed tag-only signing configuration and secret upload under the [approved no-reviewer policy](release-signing.md#current-signing-policy), but no actual signing, signed dry run, tag or publication has occurred. Eligible tags may sign without human Environment approval; signed-manifest verification remains unchanged. Source installations cannot apply. The shared managed OpenCode runtime remains an installation prerequisite; an Arise upgrade does not silently provision or replace it.

v1.1.0 requires explicit direct installation through an independently authenticated channel after its release gates pass. Older binaries with empty trust sets cannot automatically authenticate it, and legacy checksum-only installers cannot establish initial publisher trust. A later signed target and old-to-new acceptance require separate approval.

## Operator workflow

Use `arise upgrade version --json` to inspect the daemon identity and installation capability. This differs from `arise version`, which describes the local CLI. MCP exposes `arise_daemon_version`; `arise_capabilities` probes the configured daemon and distinguishes protocol availability from apply readiness. Legacy daemons without a JSON version contract are unsupported, not automatically bootstrapped.

Release discovery and inspection may access the network. Apply requires the exact inspection token, content digest and idempotency key from a prior inspection. No CLI or MCP command prompts for approval.

| CLI                                                                       | MCP                              | Native input                                             |
| ------------------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------- |
| `arise upgrade check --channel stable --refresh`                          | `arise_upgrade_check`            | optional stable/prerelease channel and refresh           |
| `arise upgrade inspect --input <json-file\|->`                            | `arise_upgrade_inspect`          | optional target, channel, preview                        |
| `arise upgrade apply --input <json-file\|->`                              | `arise_upgrade_apply`            | inspectionToken, confirm, idempotencyKey                 |
| `arise upgrade get <id> --json`                                           | `arise_upgrade_operation_get`    | exact operation ID                                       |
| `arise upgrade cancel <id>`                                               | `arise_upgrade_operation_cancel` | exact operation ID; empty HTTP body                      |
| `arise upgrade events <id> --after 0 --timeout 5 --max-events 100 --json` | `arise_upgrade_events_observe`   | exact ID, optional replay cursor and bounded observation |

Inspect first with `preview:true`; review the native blockers, warnings, backup scope, compatibility and rollback limits. Preview never yields a token. A subsequent eligible non-preview inspection yields a short-lived `token` and content `digest`. Apply uses that token as `inspectionToken`, digest as `confirm`, and one deliberate idempotency key. Do not change the target after approval or automatically retry mutations after an uncertain acknowledgement. The server returns 202 with `{ok:true,operationId,reused}`; preserve the full ID and original key.

### Dashboard review

The version button opens a compact update panel. The reviewed version, download progress, installation consent, blockers and errors remain visible; release notes, package verification, installation paths, backup policy and operation history expand on demand. Closed details are not mounted, but their text remains available to page search, which opens a matching disclosure.

The panel stays within the viewport and scrolls its content on short screens. Long expanded release notes have their own bounded reading area. Close or Escape returns focus to the version button. Desktop installation still requires explicit consent for the exact native review; changing the reviewed release clears that consent. These layout changes do not change the native upgrade protocol, daemon confirmation tokens or recovery policy.

## Operation observation and recovery

Operation reads retain native outcome, sequence, error and guidance. Events accept a nonnegative safe integer `after`; the HTTP API also supports Last-Event-ID. Native `upgrade` frames contain journal events; replay gaps or ahead cursors produce `snapshot` with the current operation instead. Operator clients preserve those event names and payload sequence numbers. Observations are bounded to 30 seconds, 200 frames, 64 KiB per frame and 1 MiB total. They do not automatically replay or reconnect.

After a restart, verify both terminal committed outcome and a freshly read daemon identity matching the reviewed target version/build. A reconnect timeout, stream closure or public health result is not success. Cancellation may be refused after its safe boundary; preserve `cancel-refused` and operation guidance.

Maintenance blocks ordinary mutations while preserving emergency stop and the upgrade workflow. Boot readiness, commit and hold routes are private maintenance-worker controls, not general MCP/CLI operator actions. Never supply their nonce, kill unrelated processes, bypass signatures, force a downgrade or proxy arbitrary release URLs.

The compiled internal recovery entry requires an explicit owned home and fixed operation ID. It verifies transaction/process evidence and can refuse destructive restore after irreversible commit/resume intent. Recover only under separately approved native operation-specific guidance; do not improvise filesystem rollback. Database and file backups do not undo external side effects.

## Backup scope and snapshots

An upgrade snapshot is a verified offline recovery copy, not a second running home or a source-code snapshot. It remains necessary: startup can migrate the database, and replacing the executable alone cannot undo those migrations.

New snapshots use manifest schema 2 and include only the Arise database and its SQLite sidecars, `config.yaml`, `.env`, `STOP`, `packs.lock`, `state/`, registry directories, `scripts/`, `skills/`, `skillfiles/`, installed `packs/` and `quests/` output files referenced by stored steps. Registry directories are `agents/`, `tools/`, `mcps/`, `pipelines/`, `cron/`, `webhooks/`, `channels/`, `triggers/`, `watchers/`, `actions/`, `events/` and `guardrails/`.

OpenCode data and caches, Chrome profiles, brainstorm source snapshots, logs, cron output, generated editor schemas, workdirs, older database backups and unrecognized home files are outside this scope. They are neither traversed nor copied into new snapshots and remain in place during rollback; Arise does not delete their sessions, credentials, cookies or custom data. Runtime compatibility and external effects are not rolled back. A brainstorm source snapshot merely pins code for proposal evidence; it is not needed to start Arise and is not an upgrade backup.

The inspection estimate uses the same scope as the snapshot. Restoration, resumable restore ledgers and restored-state verification use the scope recorded by the manifest version. Schema-1 snapshots retain their original broader rollback semantics; they are not silently reinterpreted as narrow snapshots. New schema-2 manifests cannot introduce paths outside the application-state allowlist. Live locks, acquisition controls, upgrade journals, backup trees and PID files remain excluded in both formats.

These snapshots protect the upgrade transaction, not every file under the home. Keep a separate full backup when protection of runtime sessions, browser profiles, workdirs or custom application data is required. No running user installation is changed by the source-code policy update.

## Permanent acquisition mutexes

Home and installation acquisition paths use separate permanent SQLite mutex databases: `state/upgrade.lock.gate.sqlite` under the home and `.arise-upgrade.lock.gate.sqlite` beside the installation. They are not the product database and have no product migrations. Normal acquisition, explicit recovery and transaction-owner release serialize through kernel-backed SQLite exclusive transactions. Contention fails immediately; simultaneous attempts may all report busy. A later explicit attempt is not a timeout-based takeover or permission to remove ownership files.

The `.gate` is a permanent protocol-2 marker bound to the exact mutex device/inode; release never removes it. Only explicit recovery for the same operation may promote a complete, positively proven-dead legacy gate through its existing descriptor, without unlinking or renaming its pathname. Old binaries that only use exclusive file creation remain blocked by the permanent marker. Unknown, partial, live, foreign-operation or replaced ownership is preserved and refused. Never delete a gate to force mixed-version compatibility.

Mutex files and rollback journals must be private, owned regular files with one link and mode `0600`, under canonical stable parents owned by the process user and not writable by others. Unknown nonempty database formats, WAL/shared-memory sidecars and unknown/network filesystems refuse without repair. Local filesystem capability policy is not certification of every filesystem or physical power-loss durability.

Never rename, unlink, replace, rotate, copy or open a mutex database through another SQLite connection or ordinary file reader while the process holds it. POSIX SQLite locks are process-wide: closing another descriptor to the same inode can release ownership. The generic core primitive permits only the main runtime thread, rejects local reentry and inode aliases before opening another descriptor, retains anchors until SQLite closes, and poisons local ownership until process exit on an uncertain close. It is not a confinement boundary against hostile same-user replacement.

Snapshots and restoration exclude live locks, permanent acquisition markers, mutex databases and their sidecars, and PID files. Nested installation controls require a valid private scope and binding; unrecognized reserved filenames refuse inventory rather than silently omitting user data. Acquisition refuses managed disposable stage/snapshot ancestors. Pruning scans before deletion and refuses snapshots containing reserved controls without opening their databases. Older manifests containing forbidden controls fail closed; recovery does not silently edit their inventory.

## Local evidence versus release acceptance

Hermetic fixtures exercise the actual mounted HTTP API, native errors, idempotent acknowledgement, cancellation, SSE replay/snapshot and fail-closed frontend approvals without live signing keys, release downloads, real runtime installation or provider calls. Those fixtures do not establish trusted signer provisioning, signed production upgrade readiness, Linux/platform behavior, physical power-loss durability, real client reconnect or exact-revision CI/coverage approval.

See [agent setup](agent-setup.md), [setup](setup.md) and [API reference](api.md).
