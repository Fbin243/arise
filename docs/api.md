# HTTP API

## Step focus

`GET /api/quests/:id` includes `sessionIds` on each step: deduplicated current
step-state sessions and historical sessions recorded with step costs. Steps
without recorded sessions return an empty array.

Selecting a pipeline node scopes dashboard logs to these sessions and filters
timeline lanes, costs and events. Script output stays in the selected step panel.
Click the node again or use Show all to restore the quest-wide view.
Agent events without explicit step IDs are matched by agent and execution time;
parallel steps sharing an agent can therefore show overlapping events.

## Step agent chat

- `GET /api/quests/:id/chat?step=<step>&before=<cursor>` returns `step`, available
  `targets` (`step`, `agent`, `canApply`), chronological `items` and an older-page
  `before` cursor. Pages contain at most 50 events. Omit `before` for the latest
  page; omit `step` to select the most recent step with a recorded agent session.
  Before an agent starts, the default read returns `step: null` and empty items.
- `POST /api/quests/:id/chat` takes `{text, step?}` (nonblank text, at most 16,000
  characters), returning HTTP 202 `{request, step, state: "queued"}`.
- `POST /api/quests/:id/chat/apply` takes `{step?}` and returns the same queued
  response. It asks for a complete replacement of the target's structured
  outputs, validates them against the original schema and leaves approval waiting.
  Built-in `code.plan` instead re-emits its `PLAN:` protocol and refreshes plan text.

Messages resume the **same recorded session ID** with that agent's current
permissions and original tool/skill/MCP selection. Ordinary discussion does not
replace outputs, revise, retry or advance a step. Turns submitted while a session
is running wait until it is idle, in submission order. Existing interrupt and
step goto/retry operations remain separate controls.

`chat.user`, `chat.reply`, `chat.error` and `chat.applied` quest events persist
discussion and outcomes. Read history after submission to observe the reply or
error; acceptance does not mean the provider completed successfully. Provider
costs accrue to the original quest, without a message-count cap. Existing
quest/global/label budgets, STOP and quest time limits apply. Waiting time is
excluded, but time spent discussing counts. No new conversations are accepted
for completed or terminated quests; retained history remains readable. Already
accepted turns may finish after natural completion; stopped quests refuse them.
Deleted provider sessions fail rather than being silently recreated.

Approve and message signals are refused while chat turns are pending, so approval
cannot race Apply. After all turns settle, approve continues normally. Apply is
available only while the quest has a waiting step and the target has structured
agent outputs (or is `code.plan`). Failed validation keeps the previous outputs.

CLI: `arise chat send <quest> "message" [--step step]`,
`arise chat apply <quest> [--step step]`, and
`arise chat history <quest> [--step step] [--before cursor]`.
MCP: `arise_quest_chat {id,text,step?}`, `arise_quest_chat_apply {id,step?}` and
`arise_quest_chat_history {id,step?,before?}`. The two provider-invoking tools are
disabled in read-only mode. The dashboard exposes the same operations in the
quest's **Discuss with an agent** panel.

See [design and recovery semantics](insights/step-agent-chat.md).

## Agent chats

Agent chats are long-lived conversations with one agent that belong to no
pipeline. See [Chat](chat.md).

- `GET /api/chats?quest=<id>` lists chats, most recently updated first, optionally
  only those linked to a quest.
- `POST /api/chats` takes `{agent?, text?, title?, quest?, files?}` and returns HTTP 201
  with the chat. `agent` defaults to `arise`; `quest` links the chat to a quest.
- `GET /api/chats/:id?before=<message id>&limit=<1-100>` returns `{chat, messages}`:
  the newest `limit` messages (default 100) older than `before`, oldest first. A
  page shorter than `limit` is the start of the history. A chat has `status`
  `working`, `idle` or `closed`, `queued`, `costUsd` and `preview`.
  Each message has `files`: `{id, name, mime, size}` for every attached file.
- `PATCH /api/chats/:id` takes `{pinned?, done?}` booleans and returns the
  chat with `pinnedAt` and `doneAt` set to the mark time or `null`. Chats also
  report `project`, the repository name of their linked quest, or `null`.
- `POST /api/chats/:id/messages` takes `{text?, files?}` and queues a turn; a
  closed chat reopens and a done chat is no longer done.
  A message needs nonblank text, at least one file, or both.
- `files` is a list of `{name, mime?, data}` with base64 `data`: at most 8 files,
  10 MB each and 20 MB per message. Invalid data or too many files return 400;
  oversized files or request bodies return 413. Files are saved under
  `$ARISE_HOME/chat-files/<chat>/` and removed with the chat. The prompt lists
  each file's path; the OpenCode runtime also sends PNG, JPEG, GIF, WebP and PDF
  files to the model inline.
- `GET /api/chats/:id/files/:file` returns an attached file. PNG, JPEG, GIF and
  WebP images are served inline with their type; every other file is a download
  (`application/octet-stream`).
- `POST /api/chats/:id/interrupt` aborts the running turn and keeps the chat.
- `POST /api/chats/:id/stop` drops queued turns, aborts the running one and
  closes the chat.
- `DELETE /api/chats/:id` deletes the chat and its messages.
- `GET /api/chats/:id/transcript` returns the agent's full transcript (reasoning,
  tool, skill and MCP calls) with an `ETag`.

CLI: `arise chats` with the subcommands list, new, show, send, interrupt,
stop, delete and transcript. MCP:
`arise_chat_list`, `arise_chat_create`, `arise_chat_get`, `arise_chat_mark`, `arise_chat_send`,
`arise_chat_interrupt`, `arise_chat_stop`, `arise_chat_delete` and
`arise_chat_transcript`.

Use this reference to build a daemon client. The main listener is `http://127.0.0.1:7777` (`ARISE_PORT`). Paths below include `/api`. Send JSON bodies with `Content-Type: application/json`; errors normally contain `error`, optionally `problems`. See [Setup](setup.md#credentials-and-listeners) for listener and credential configuration.

## Authentication

All API routes and streams require `Authorization: Bearer <token>` or a dashboard session cookie, except minimal `GET /api/health`. The daemon uses `ARISE_API_TOKEN`, otherwise stores a generated token in macOS Keychain (service `arise.local`, account `<canonical ARISE_HOME>:api-token`) or `$ARISE_HOME/state/api-token` with mode `0600` on other platforms. This credential grants full API authority. CLI, MCP and the default Bun client transport read it automatically; macOS Node-only clients need `ARISE_API_TOKEN` or a custom authenticated transport. See [Setup](setup.md#credentials-and-listeners) for migration and Keychain access prompts.

`POST /api/dashboard/login` requires bearer authentication and returns `{ path }`, a single-use `/auth?token=...` link valid for two minutes. Opening it sets an HttpOnly, SameSite=Strict cookie and redirects to `/`. Sessions survive daemon restarts with the same API token and expire after 12 hours or a token change. `POST /api/dashboard/logout` clears the browser cookie and revokes it in the running daemon; that in-memory revocation does not survive restart, so a copied cookie can remain valid until expiry unless the API token changes. Browser-session writes (including logout) require an allowed Origin. `arise dashboard` prints a fresh link.

Every request, including `/api/health`, must carry an allowed `Host`: `127.0.0.1`, `localhost` or `[::1]` (any port), or an entry of the daemon process's `ARISE_ALLOWED_HOSTS`. Otherwise the response is `403 { "error": "host not allowed" }` regardless of credentials. On authenticated API routes, a supplied foreign Origin is rejected even with bearer authentication. The main listener also rejects Cloudflare forwarding headers.

Webhook ingress is a [separate listener](#webhook-ingress). Never expose the API listener through a public proxy. Do not put the API token in query parameters, webhook URLs, logs or shared examples.

### Make an authenticated read

With a running daemon, Python 3 and the same home/environment as that daemon, this reads status without printing the token or placing it in command arguments:

```bash
python3 - <<'PY'
import json
import os
import subprocess
import sys
from pathlib import Path
import urllib.request
from urllib.parse import urlsplit

home = Path(os.environ.get("ARISE_HOME", str(Path.home() / ".arise")))
token = os.environ.get("ARISE_API_TOKEN")
if not token and sys.platform == "darwin":
    token = subprocess.check_output(
        ["/usr/bin/security", "find-generic-password", "-s", "arise.local",
         "-a", str(home.resolve()) + ":api-token", "-w"], text=True
    ).strip()
elif not token:
    token = (home / "state" / "api-token").read_text().strip()
if not token:
    raise SystemExit("API credential is empty")
base = os.environ.get("ARISE_API_URL") or "http://127.0.0.1:" + os.environ.get("ARISE_PORT", "7777")
url = urlsplit(base)
if url.scheme not in ("http", "https") or url.hostname not in ("127.0.0.1", "localhost", "::1"):
    raise SystemExit("This example only forwards credentials to loopback")
if url.username or url.password or url.path not in ("", "/") or url.query or url.fragment:
    raise SystemExit("Use an origin without credentials, path, query or fragment")
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, file, code, message, headers, new_url):
        return None
request = urllib.request.Request(base + "/api/status", headers={"Authorization": "Bearer " + token})
with urllib.request.build_opener(NoRedirect).open(request, timeout=10) as response:
    print(json.dumps(json.load(response)))
PY
```

Expect `{"ok": true, "stop": false}` when global STOP is clear. A minimal health response only proves liveness; it does not prove authentication, registry validity or runtime readiness.

## System and streams

- `GET /api/health`: minimal `{ ok: true }`, unauthenticated.
- `GET /api/status`: `{ ok: true, stop, janitor }`; `janitor` is null when unavailable.
- `GET /api/janitor`: `{ scope: "processes", running, last? }`, with the most recent applied report.
- `POST /api/janitor/dry-run`: preview process reconciliation without changing ownership files or the latest applied report.
- `POST /api/janitor/run`: apply process reconciliation. Concurrent run/preview requests return `409`; unavailable services or unreadable ledgers return `503`.
- `GET /api/janitor/events`: authenticated SSE `ready`, `janitor` applied-report and fifteen-second `ping` events. Slow readers coalesce pending reports to the latest; previews emit no applied event.
- `GET /api/version`: authenticated daemon build, boot, schema and upgrade-protocol identity plus installation capability; not the local CLI version.
- `POST /api/stop`: set global STOP.
- `POST /api/resume`: clear global STOP.
- `POST /api/restart`: request daemon restart.
- `GET /api/events`: SSE `ready`, `change`, `activity`, `ping`. Change events carry CDC batches; activity events carry agent activity.
- `GET /api/health/doctor`: `{ status, at, checks }`; `?cached=1` prefers the latest report.
- `POST /api/health/doctor/scan`: run watchdog checks now.
- `GET /api/health/doctor/quests`: detected quest evidence and gate reminders.
  See [Monitor](monitor.md) for the agent that handles detected problems.
- `GET /api/metrics`: `{ families }`; `?format=prometheus` returns Prometheus text. `arise_routes_total{route,tier,outcome}` counts request resolutions (`outcome` is `routed` or `rejected`).

Janitor reports contain `scope`, `dryRun`, `completedAt` (Unix milliseconds), `counts`, `totalActions`, `truncated`, at most 100 process `actions`, and optional `error`. The optional `resources` section independently contains `dryRun`, `counts`, `totalActions`, `truncated`, at most 100 filesystem `actions`, and optional `error`. Status and report endpoints are not cacheable. Registered pack staging, tool scratch and native fixture resources are covered; quest worktree and session cleanup are not. Applied reports also emit an `arise.janitor.completed` bus event. CLI equivalents are `arise janitor [status]`, `arise janitor --dry-run` and `arise janitor run`.

## Reviewed upgrades

- `GET /api/upgrade/check`: optional `channel=stable|prerelease`, `refresh=true|false`; release discovery can access the network.
- `POST /api/upgrade/inspect`: strict `{target?,channel?,preview?}`; preview does not issue an apply token. Preserve all native installation, trust, compatibility and backup blockers.
- `POST /api/upgrade/apply`: strict `{inspectionToken,confirm,idempotencyKey}`; `confirm` is the reviewed content digest, not human authorization. Accepted/reused requests return 202 `{ok:true,operationId,reused}`.
- `GET /api/upgrade/operations/:id`: exact native operation view.
- `POST /api/upgrade/operations/:id/cancel`: strict empty object; refusal returns native `cancel-refused`.
- `GET /api/upgrade/operations/:id/events`: authenticated SSE, optional safe nonnegative `after` cursor or Last-Event-ID fallback. `upgrade` carries journal events; `snapshot` carries an operation view when replay is unavailable or the cursor is ahead. Terminal outcomes close the stream.

Errors preserve `{error,code}`. Maintenance can return 503 `maintenance` with Retry-After. Internal `/api/upgrade/readiness`, `/api/upgrade/commit` and `/api/upgrade/hold` are maintenance-worker controls and intentionally have no ordinary operator tool. v1.1.0 prepares the first production public pin; tag-only signing configuration and secret upload are operator-confirmed under the approved no-reviewer policy, but no signing, dry run, tag or publication has occurred. Mounted routes do not mean production apply is ready, and signed-manifest/trust verification remains unchanged. Older empty-trust binaries require explicit independently authenticated bootstrap installation. See [reviewed upgrade workflow](upgrading.md) for consent, backups, restart and rollback limits.

Both `/api/events` and `/api/logs/stream` require authentication, send a `ready` event and heartbeat `ping` events every 15 seconds. Use a bearer-capable SSE client or a dashboard session cookie; there is no query-token authentication.

## Repositories and quests

Create work with `POST /api/requests`, not `POST /api/quests`. The current ingress uses `text` and required `source`; see [Changelog](../CHANGELOG.md) for migration history.

- `GET /api/repos`: registered repositories.
- `POST /api/repos`: `{ path }`; returns `{ id, name }`.
- `GET /api/quests`: quest summaries.
- `GET /api/quest-summaries?limit=100&q=...&after=...&repo=...`: bounded candidate-window summaries. Limit is 1–200; SQL returns at most limit plus one lookahead. Response is `{items,next?,truncated,examined,scanLimit,searchMode:"candidate-window"}`. Counts include lookahead. Follow `next` even when filtered `items` is empty. Search is a literal case-insensitive id/title substring; repo is an exact stored repository ID. Cursor order is immutable ID ascending, not creation time; refresh to discover inserts behind it. Items include `halted` with lane `needs_you` when a step has halted and no higher-priority status applies. `displayScope:"quest",displayComplete:false` means other step-derived status details may be omitted.
- `GET /api/quest-identities/:prefix`: indexed exact-ID-first, otherwise literal case-sensitive prefix resolution. Returns `{id}`, `404` with `code:"QUEST_NOT_FOUND"`, or `409` with `code:"QUEST_AMBIGUOUS",matches:[first,second],truncated:true`. Matches are diagnostic examples, not the entire ambiguous set.
- `POST /api/requests`: submit new work; [request contract](#request-body-and-routing) below.
- `POST /api/routes/test`: preview routing using the same body, ignoring `key`; [preview responses](#route-preview) below.
- `GET /api/routes?repo=...`: `{ routes, channels, pipelines }`: the effective `routes:` entries in order, the channels that have a `pipeline`, and the enabled pipeline ids.
- `GET /api/quests/:id`: detail including facts, steps and timeline events, and `route`: `{ by, rule?, confidence? }` (the decision that started the quest; `by` is `explicit`, `channel`, `static`, `script` or `llm`) or `null` for quests without one.
- `GET /api/quests/:id/activity?limit=100`: recent activity; limit is 1–200.
- `GET /api/quests/:id/steps`: DAG and step progress. Waiting approval steps can include `approvalPreview` (rendered Markdown, up to 750,000 UTF-8 bytes), also present on the step in quest detail.
- `GET /api/quests/:id/steps/:step/output`: on-demand full UTF-8 output as `{ text, reference }`, with `Cache-Control: no-store`. Reads only the file recorded for that quest and step; no filesystem path parameter is accepted. Returns `404` with `output file not recorded` or `output file missing`, and `403` with `output file unavailable` for unsafe/unreadable references. Step views expose `input: string | null` (the step's `with` options rendered against current quest data, as pretty JSON, once the step has started), `outputs: string | null` (recorded step outputs as pretty JSON), both capped at 8000 characters, and `outputFile: { reference, chars } | null`; `reference` identifies an immutable output version and `chars` is the original JavaScript string length. Initial step views contain only the bounded detail, never the file content.
- `GET /api/quests/:id/timeline`: `{ transitions, costs }`.
- `GET /api/quests/:id/transcript`: `{ sessions }`; unavailable transcripts return `503`, upstream errors `502`.
- `GET /api/quests/:id/transcript-page?sessionId=...`: one explicit authorized session, with optional `limit` (1–50, default 20), `maxBytes` (1024–262144, default 65536), `deadlineMs` (100–5000, default 3000) and opaque `cursor`. Primary-session or indexed stored ownership is required; no session enumeration. Page includes text-only redacted messages, `nextCursor`, `truncated`, `completeness`, `consistency:"live"` and explicit evidence limits. The client and managed runtime contracts follow the exact dependency in `packages/adapters/package.json`; historical 2.3.x observations do not establish current compatibility, and upstream storage work remains unknown. Byte/count caps and cancellation do not prove upstream SQL boundedness. Errors preserve native codes: unsupported `501`, invalid cursor `400`, byte overflow `413`, deadline/cancellation `504`, upstream failure `502`; no fallback to the legacy transcript collection.
- `GET /api/quests/:id/worktrees`:
  - `200 OK` for a repository-backed quest: an array of `{ dir, branch, head, current, usedBy }` worktree entries, which may be empty.
  - `404 Not Found` for an unknown quest: `{"error":"not found"}`.
  - `409 Conflict` for a quest without a repository: `{"error":"quest has no repository"}`.

The dashboard embeds the workdir explorer on the right of the quest, with an independently scrolling, resizable file/diff pane. Selecting or closing files preserves the quest interaction draft. Both separators support pointer dragging and arrow keys; narrow screens stack the panes with vertical resizing. Existing `#/quests/:id/files?path=...` links open the same quest workspace with the file selected rather than navigating to a separate file-only page.

- `POST /api/quests/:id/worktree`: `{ target, confirm? }`; returns the selected worktree and branch. Confirmation required returns `409` with `needsConfirm` and `reasons`; refusal returns `422`.
- `GET /api/quests/:id/workdir/changes`: files changed against the merge base with the quest's base, each with kind, `saved`/`pending` state and line counts. Includes `readOnly`; without a workdir, an existing quest branch is read from the registered repository, never its working files. Returns `{ available: false }` when neither source exists and `{ available: true, vcs: false, readOnly: false }` outside version control. Capped at 5000 files with `truncated`.
- `GET /api/quests/:id/workdir/tree?path=`: one folder of the workdir, folders first, ignored entries flagged.
- `GET /api/quests/:id/workdir/diff?path=&from=&context=&ws=`: one file's hunks with stable hunk ids; `from` is a rename's previous path, `context` 0–50 (default 3), `ws=1` ignores whitespace. Capped at 20000 lines.
- `GET /api/quests/:id/workdir/file?path=&rev=work|head|base`: file text up to 1 MB with `binary` and `truncated` flags.
- `GET /api/quests/:id/workdir/ranges`: saved before/after revisions for observed step attempts. Optional `range=<id>` on changes, diff, file and patch selects one attempt; it excludes unsaved edits and is read-only. Older quests have no ranges; missing retained revisions return `410`. In historical views, `work` reads the selected end revision.
- `GET /api/quests/:id/workdir/patch?path=&range=`: `{ text }`, an applicable binary-capable patch including untracked additions. Omit `path` for all changes; includes both paths of a detected rename. Exceeds 1 MB or export budget: `413`, never a silently truncated patch.
- `POST /api/quests/:id/workdir/editor`: `{ path }` returns a validated `vscode://file` URI for a regular file in the live workdir; it never launches a server-side process. The dashboard launches on the browser's device, not a remote daemon host.
- `GET /api/quests/:id/workdir/watch?dirs=`: authenticated dashboard SSE transport, newline-separated relative visible directories (at most 64), non-recursive watches, 250 ms debounce with a 1 second maximum delay, 15 second heartbeats and `fallback` on resource/error limits. Watchers close on disconnect; the process caps native registrations at 256. The dashboard also refreshes every 15 seconds while open (3 seconds during active execution), so changes outside watched directories remain discoverable. This transport is not an agent operation; agents use the read endpoints.
- `GET /api/quests/:id/workdir/snapshots`: restore snapshots that can be undone, newest last; at most 20 per quest are kept.
- `POST /api/quests/:id/workdir/revert`: `{ files: [{ path, from? }], to: head|base, hunks?, context?, notify?, confirm? }` restores files to the last save or the base, or reverts the given hunks of one file against the base (send the `context` the hunk ids were read with). Takes a snapshot first and returns `{ ok, snapshot, paths }`. A running quest returns `409` with `needsPause`; deleting files the target lacks returns `409` with `needsConfirm` and `deletes`; changed hunks return `409` with `stale`; a patch that no longer applies returns `409` with `conflict`.
- `POST /api/quests/:id/workdir/undo`: `{ snapshot, notify? }` restores the files a snapshot captured and drops it; a running quest returns `409` with `needsPause`.
- `GET /api/quests/:id/sessions/:session/forms`: `{ forms }` from the runtime. Unknown quests return `404`; an unavailable forms runtime returns `503`.
- `POST /api/quests/:id/sessions/:session/forms/:form/reply`: `{ answer }`, a JSON object, returns `{ ok: true }`. This answers a runtime form, not a quest decision. Approval-bearing replies require the user's authority.
- `POST /api/agents/ask`: `{ quest, agent, message, key }`; message is 1–16000 trimmed characters, key 1–120. Returns `201` dialogue submission; may invoke a provider and incur cost.
- `GET /api/agents/ask/:id`: read the bounded advice result. Use the returned dialogue ID, not a quest prefix.

Quest controls:

- `POST /api/quests/:id/decide`: `{ choice, note? }`; returns `200 OK` with `{ ok: true }` on success. A completed quest returns `409 Conflict` with `{"error":"Quest is already complete and no longer awaiting approval."}`. Replaying a decision after completion leaves the recorded decision unchanged.
- `POST /api/quests/:id/message`: `{ text }`.
- `POST /api/quests/:id/stop`: `{ reason? }`.
- `POST /api/quests/:id/signal`: a signal object with `kind`: `decide` (`choice`, `note?`), `message` (`text`), `resume`, or `stop` (`reason?`).
- `POST /api/quests/:id/restart`: `{ fromStart? }`; default continues from the failed step.
- `POST /api/quests/:id/pause`: `{ reason? }`.
- `POST /api/quests/:id/unpause`: resume a manual pause.
- `POST /api/quests/:id/interrupt`: `{ reason? }`; abort current execution.
- `POST /api/quests/:id/steps/:step/retry`: retry one step.
- `POST /api/quests/:id/steps/:step/skip`: `{ reason? }`.
- `POST /api/quests/:id/steps/:step/goto`: `{ text? }`.
- `PUT /api/quests/:id/facts`: `{ facts, replace? }`. In a merge (the default), `null` deletes the named key and omitted keys are left unchanged. With `replace: true`, every supplied key is kept with its supplied value, including `null`, and omitted keys are deleted.

Stop, pause, unpause, restart, interrupt, step retry, message, and decide return `404` with `{"error":"unknown quest <id>"}` when the quest does not exist. Request body validation still runs first on routes that validate a body.

Control responses normally contain `{ ok: true }`. Facts responses also contain `changed`; interrupt responses contain `interrupted`. Preconditions and recovery behavior are described in [Recovery](recovery.md).

### Request body and routing

`POST /api/requests` accepts:

```json
{ "text": "Prepare a report", "source": "http", "pipeline": "daily-report", "facts": { "report.date": "2026-11-25" } }
```

This is a body-shape example; `daily-report` must name an installed, enabled pipeline before you submit it.

- Required `text` and nonempty `source`. Source names the sender, such as `cli`, `mcp`, `http` or `telegram`; it is not a closed enum.
- Optional `channel`, `repo` (managed id, name or path), `actor`, `pipeline`.
- Optional `labels`, `headers`, `query`: string maps; `facts`: object seeding quest facts; `body`: arbitrary JSON for routing.
- Optional `mode`: `interactive` or `autonomous`. Omitted mode is autonomous for source prefixes `webhook:`, `cron:`, `watch:`, and interactive otherwise. Explicit mode overrides that default.
- Optional `key`: redelivery key. Reusing an accepted key returns the original quest; reusing a rejected key returns its rejection.

Resolution is explicit pipeline → channel shorthand (deprecated) → first matching route. The daemon records `request.received`, creates the quest and records `quest.routed` in one transaction after resolution.

Accepted work returns `201 { id, pipeline, route: { by, rule } }`; accepted-key replay returns `200` with the same shape before looking up the repository or resolving a route. No matching route returns `422 { error, suggestions, problems }`, with enabled pipelines in suggestions. Invalid bodies return `400`. If a supplied nonempty `repo` cannot be resolved, the daemon returns `404` with `{"error":"unknown repo <ref>"}` and creates neither a repository nor a quest. See [Routes](config.md#routes) for selection and enrichment.

### Route preview

`POST /api/routes/test` returns `200` for either selection or rejection:

- Selected: `{ ok: true, pipeline, route: { by, rule }, with, reason, router, problems }`.
- Rejected: `{ ok: false, rejected, suggestions, problems, action, deliver }`. Action is `reject` or `reply`; preview delivers nothing.

`router` is `{ pipelines }` when the selected route offers an allowlist to the router, otherwise `null`. Problems lists route/filter failures.

Preview creates no quest or routing events, increments no route-resolution metrics and does not call the LLM router. **Route/filter scripts still execute and can have side effects.** Invalid bodies return `400`. If a supplied nonempty `repo` cannot be resolved, preview returns `404` with `{"error":"unknown repo <ref>"}` before route resolution and creates neither a repository nor a quest.

## Registry

The following operations exist for each of `agents`, `skills`, `tools`, `mcps`, `pipelines`, `cron`, `webhooks`, `channels`, `triggers`:

- `GET /api/<kind>/:id?repo=...`: resolved `value`, authoring `doc`, source `files`, origin, problems and warnings.
- `PUT /api/<kind>/:id?scope=user|project&repo=...`: save `{ raw }` (YAML, or SKILL.md for skills), or `{ value }` with a structured entry object; agents also accept `system` alongside `raw`.
- `PATCH /api/<kind>/:id?scope=user|project&repo=...`: `{ enabled }`.
- `DELETE /api/<kind>/:id?scope=user|project&repo=...`: remove a writable override.

`GET /api/<kind>?repo=...` lists entries for `agents`, `skills`, `tools`, `mcps`, `pipelines`, `channels`, `triggers`. Cron and webhook lists are operational views:

- `GET /api/cron`; `GET /api/webhooks`.
- `GET /api/registry/entries/cron?repo=...`; `GET /api/registry/entries/webhooks?repo=...`: registry views.

`POST /api/<kind>/:id/test?repo=...` accepts a JSON object for `agents`, `skills`, `tools`, `mcps`, `pipelines`, `cron`, `channels`, `triggers`. Tests can execute trusted scripts or probe external services. Webhook testing is separate below.

- `POST /api/pipelines/:id/run`: `{ repo, prompt, facts? }`; returns `{ id }`.
- `POST /api/registry/validate`: `{ path?, scope?, repo? }`; returns validation results and problems.
- `POST /api/registry/init`: `{ path?, scope?, repo?, model? }`; create configuration folders and editor schemas. Model is written only when creating a new config; existing config is preserved.
- `GET /api/registry/schemas`: schema documents.
- `GET /api/registry/schemas/:concept`: one schema.

Reads may select project resolution with `repo`; writes default to user scope. Project writes require a managed repository. Writes inside the arise source tree are refused. Bundled entries cannot be deleted; disable or override them instead. Installed pack entries cannot be toggled or deleted through individual registry routes: configure/remove the pack, or create your own short-id override.

These registry CRUD routes do not extend to every schema concept. Actions, event schemas and watcher-template files use the constrained authoring API below; guardrails have their own endpoints. Use [Configuration](config.md) for document shapes. Resolved `value` may contain normalized numeric timing fields; it is not interchangeable with authoring `doc` or raw YAML.

### Constrained definition and script authoring

All these operations require query `scope=user|project`; project requires a registered `repo`, while user scope rejects `repo`. They address only writable user/project files, not resolved bundled/installed-pack assets:

- `GET /api/definitions/:kind`: kind `actions`, `events` or `watchers`.
- `GET /api/definitions/:kind/:id`: `{ id, kind, scope, raw, value, bytes }`.
- `PUT /api/definitions/:kind/:id`: exactly `{ raw }` or `{ value }`; validates the authoring schema and rolls back a semantically invalid definition.
- `DELETE /api/definitions/:kind/:id`: remove that exact scope's definition.
- `GET /api/script-files`; `GET /api/script-files/:id`: script read returns `{ id, scope, content, bytes, executable }`.
- `PUT /api/script-files/:id`: `{ content, executable }`; executable is explicitly required. Saving never executes the script.
- `DELETE /api/script-files/:id`: remove that exact script file.

Lists accept `limit=1..200` (default 100), return `{ items: [{ id, bytes, executable }], truncated }`, and stop after scanning at most 1000 directory entries. There is no pagination cursor; `truncated` means the result is incomplete. Read/save sizes are bounded to 64 KiB for definitions and 256 KiB for scripts; request bodies are limited to 1 MiB.

IDs are single safe basenames: omit `.yaml`/`.yml` for definitions; include a script's extension. Dot-namespaced action IDs work; slash-containing IDs, nested paths, percent encodings, traversal, protected names, symlinks, hardlinks and source-tree paths are refused. Ambiguous simultaneous `.yaml` and `.yml` files return `409`. These restrictions deliberately do not provide arbitrary filesystem access or nested script authoring.

Saves return `{ ok, id, scope, bytes, reloadProblems }`; deletions return `{ ok, id, scope, reloadProblems }`. Reload warnings are not silent success for unrelated configuration. Review and approve code/configuration effects before mutation; changing executable mode is an explicit privileged action.

## Guardrails

Guardrails are not registry kinds. Ids are plain (`id`) for project and user files, or `<owner>/<name>:<id>` for pack files (URL-encode them).

- `GET /api/guardrails?repo=...`: `{ items, problems }`. Each item has `id`, `origin` (`project`, `user` or a pack origin), `path`, `shadowedBy` (`project`, `user` or null when a higher tier overrides it), `enabled`, `on`, `run`, `description` and `problems`. Lookup order is project, user, then packs. An ambiguous pack id is reported in `problems`.
- `GET /api/guardrails/:id?repo=...`: the effective item plus `raw` file text; 404 if unknown.
- `PUT /api/guardrails/:id?scope=user|project&repo=...`: body `{ raw }` or `{ value }`, validated against the guardrail schema (422 with `problems`). Pack ids return 409; writes inside the arise source tree are refused. Returns `shadows`, the pack guardrails this file overrides.
- `PATCH /api/guardrails/:id?scope=...`: `{ enabled }`. `DELETE /api/guardrails/:id?scope=...` removes the scope's file (404 if none).
- `POST /api/guardrails/:id/test?repo=...`: `{ point?, input?, labels? }`; runs the trusted script with the runtime stdin shape and returns `{ ok, applies, point, decision?, problems }`. `applies` is false when `point` is not in `on` or `appliesTo.labels` do not match.

## Automation

- `POST /api/cron/:id/run`: run a non-template job even when disabled; returns `{ ok, runId, run }`. `run` can be null while still executing.
- `GET /api/cron/:id/runs?limit=50`: `{ key, runs }`.
- `GET /api/webhooks/:id/deliveries?limit=50`: `{ deliveries }`.
- `POST /api/webhooks/:id/validate?repo=...`: validate an entry without sending a delivery.
- `POST /api/webhooks/:id/test`: `{ payload?, headers? }`; bypasses signature verification, admission rate limits and delivery-id dedupe, waits for processing and returns `{ ok, status, body, outcome, events, actions }`. It does not verify production ingress authentication.
- `POST /api/scripts/test`: `{ run, kind, repo?, args?, env?, timeoutSec?, input? }`; returns `{ ok, result }`. Kinds: `step`, `cron`, `webhook`, `notify`, `watch`, `guardrail`, `route`. Result is parsed `silent`, `text`, `json` or `failed`, not a full surface-specific execution; see [script testing](scripts.md#try-a-file-script).
- `GET /api/compiled-triggers`: every trigger the engine holds as `{ items, waits }`. `GET /api/triggers` lists only files in `triggers/`; this endpoint adds the triggers compiled from cron jobs, webhooks and watchers. Each item has `id`, `source`, `origin` (`managed`, `cron`, `webhook`, `watcher` or `other`), `owner` (the cron, webhook or watcher id, else null), `when`, `ifExpr`, `filterScript`, `dedupeKey`, `debounceMs`, `maxWaitMs`, `rateLimit`, `concurrency` and `action` (the compiled `then`). Temporary triggers of `wait` steps are not listed; `waits` counts them. The list covers all repositories and is read only: compiled triggers cannot be edited through `/api/triggers/:id`.
- `GET /api/channel-targets`: `{ items }` of the built-in, extra and integration channels that can receive deliveries, as `{ id, kind, owner, running, receives, broadcast }`. `kind` is `local`, `extra` or `integration`; `owner` is the integration id; `running` is false for an integration whose service is not started. Channels defined in `channels/` are listed by `GET /api/channels`.
- `GET /api/channel-results`: in-memory latest delivery results keyed by channel id.

Core events that triggers can subscribe to with `when`:

- `quest.completed`: `{ quest, pipeline, labels }`; `match` can use `pipeline` or `labels.<key>`.
- `quest.blocked`: `{ quest, reason }`.
- `quest.restarted`: `{ quest }`.

Watchers and instances:

- `GET /api/watchers`: `{ items }` with available templates.
- `GET /api/watches`: `{ items }`; filters `status=active|stopped|expired|failed`, `quest`, `watcher`.
- `POST /api/watches`: `{ watcher, params?, origin?, ttlMin?, quest?, session?, every?, deliver? }`; returns `{ ok, created, watch }`.
- `GET /api/watches/:id`: instance detail.
- `DELETE /api/watches/:id`: stop an instance.
- `POST /api/watches/:id/run`: run now; `409` if already running.
- `POST /api/watches/:id/resume`: `{ ttlMin? }`, default 120.
- `POST /api/watches/:id/reset`: clear script state.
- `GET /api/watches/:id/runs?limit=50`: history (limit 1–500).

Instances require a positive TTL and cadence of at least five seconds; defaults are the template's values, or one minute and 120 minutes. Bind to a quest or a session, not both. Unknown or missing required parameters are rejected. See [Watchers](scripts.md#watchers) for named parameters and delivery behavior.

## Integrations and accounts

- `GET /api/integrations`: built-in integration state, contributions, configuration and problems; does not return schemas. Each item also carries `pack` (the bundled pack `{ id, enabled, status }`, or `null`), `enabledBy` (`module`, or `pack` when a deprecated `packs.<id>.enabled` decides), `conflicts` (strings describing a `packs.<id>.enabled` override or its deprecation) and `dependents` (ids of installed packs that list the integration under `requires.integrations`).
- `GET /api/integrations/:id`: one integration.
- `PATCH /api/integrations/:id`: `{ enabled }`; also removes a stale `enabled` from the bundled pack entry under `packs` in the same file. Response: `{ ok, reloadProblems, integration }`.
- `PUT /api/integrations/:id/config`: `{ value }` (configuration object).
- `GET /api/models`: `{ available, errors }`, with `errors: [{ provider, message }]`. Returns HTTP 200 with usable models when isolated Claude discovery fails; failed isolated Claude models are not replaced with shared Claude models. Errors are safe endpoint/status diagnostics scoped to this request and disappear after recovery. The optional SDK `listModels()` supplies this typed result; existing `models(): Promise<ModelEntry[]>` implementations remain supported with an empty errors array.
- `GET /api/model-prices`: `{ source, fetchedAt, rates }` from the saved models.dev catalog, not a live refresh. No snapshot returns `fetchedAt: null` and empty rates; invalid saved data returns `503`. A timestamp is freshness evidence, not a guarantee prices remain current.
- `GET /api/providers`: provider authentication state.
- `POST /api/providers/:id/key`: `{ key }`.
- `POST /api/providers/:id/oauth`: `{ methodId }`; starts an authentication attempt.
- `GET /api/providers/:id/oauth/:attempt`: attempt status.
- `POST /api/providers/:id/oauth/:attempt/complete`: `{ code? }`.
- `POST /api/providers/:id/connect`: `{ kind, methodId, key?, label?, replaceProfile?, answer? }`; kind is `key`, `oauth`, `command` or `external`. Key connections require a nonblank key. `answer` maps strings to strings, numbers, booleans or string arrays. Returns `{ attempt }`. Supply secrets privately, never through ordinary agent chat, command arguments or retained diagnostics.
- `GET /api/providers/:id/connection/:kind/:attempt`: status for kind `oauth` or `command`.
- `DELETE /api/providers/:id/connection/:kind/:attempt`: cancel that attempt. These connection operations return `501` when the runtime does not implement the corresponding optional port; this is not an authentication failure.
- `GET /api/provider-profiles`: every saved account with its provider, label, active flag and usage.
- `POST /api/providers/:id/profiles/:profile/activate`, `PATCH /api/providers/:id/profiles/:profile` (`{ label }`), `DELETE /api/providers/:id/profiles/:profile`: manage one account of provider `:id`.
- `GET /api/provider-profiles/settings`: `{ autoSwitch }`; off by default and stored in `state/profile-settings.json`.
- `PUT /api/provider-profiles/settings`: `{ autoSwitch }`. When on, a run that hits a usage limit switches to another usable account of the same provider and continues the same session once; when off, the run fails without switching. Accounts of other providers are never used.

## Settings and observability

- `GET /api/config/schema`: global settings JSON Schema.
- `GET /api/config?scope=user|project&repo=...`: `{ scope, repo, path, exists, raw, value, effective }`; original YAML bytes, parsed file settings and effective merged/defaulted settings.
- `PUT /api/config?scope=user|project&repo=...`: `{ value }` replaces general settings in the selected file, preserving existing `packs`. Alternatively, `{ raw }` validates and replaces the complete YAML file while retaining its formatting; this full-file form includes any `packs` content, so preserve unrelated settings explicitly.

The CLI `arise config set --scope user --input config.json` and MCP `arise_config_set` accept exactly one of `raw` or `value`. Project scope requires a registered repository. Supplying both variants or embedding confirmation fields is rejected. Prefer pack settings endpoints for a pack-only change. Pack configuration's CLI inline, file and stdin JSON inputs reject overflowing numbers rather than silently transporting them as `null`.

- `GET /api/keys`: key metadata, not full secret values.
- `PUT /api/keys/:name`: `{ value }`.
- `DELETE /api/keys/:name`: remove a key.
- `GET /api/logs?tail=200&level=info`: `{ path, entries }`; default tail 200, clamped to 1–5000. `level=info` is an example filter; omitted level defaults to `trace`. Without a logger, returns `{ path: null, entries: [] }`.
- `GET /api/logs/stream?level=info`: authenticated SSE `ready`, `log`, `ping`; same level default/filter.
- `GET /api/analytics`: filters `from`, `to`, `groupBy`, `repo`.
- `GET /api/sessions`: filters `q`, `questId`, `repo`, `limit`.

## Packs

- `GET /api/packs?repo=...`; `GET /api/packs/:owner/:name?repo=...`: pack state, source, commit/hash, permissions, dependencies, config and `configSchema`.
- `GET /api/packs/outdated?scope=user|project&repo=...`.
- `GET /api/packs/verify?scope=user|project&repo=...`: `{ results }` with `{ id, version, ok, problems, integrations: [{ id, state: ok|disabled|missing }] }`; a required integration that is disabled or missing makes the result not ok.
- `GET /api/packs/search?q=...&index=...&github=false`.
- `POST /api/packs/inspect`: `{ source, scope?, repo? }`.
- `POST /api/packs/update`: `{ id, scope?, repo? }`.
- `POST /api/packs/restore`: `{ scope?, repo? }`.
- `POST /api/packs/install`: `{ token, confirm }`; confirmation must match the inspection token.
- `POST /api/packs/cancel`: `{ token }`.
- `PUT /api/packs/:owner/:name/settings?scope=user|project&repo=...`: `{ enabled?, config? }`. For a bundled pack, `enabled` is owned by its integration and returns `409` pointing at `PATCH /api/integrations/:id`; `config` is accepted. Pack views include `warnings` (for example a required integration that is not active).
- `DELETE /api/packs/:owner/:name?scope=user|project&repo=...&force=true`.
- `POST /api/packs/validate`, `POST /api/packs/test`, `POST /api/packs/publish`: `{ path, tag?, dryRun? }`.

Inspect/update/restore prepare a trust review before installation. Install confirmation must match the token for the reviewed content; pending reviews expire after 30 minutes. These operations can download sources, and tests run trusted scripts. See [Packs](packs.md).

## Webhook ingress

Only `GET /health` and `POST /hooks/:id` are mounted on `127.0.0.1:ARISE_WEBHOOK_PORT`. The webhook port defaults to the main API port plus one (`7778` with the default API port). This listener has no daemon API or dashboard. It applies the same `Host` allowlist (`403 { "error": "host not allowed" }`), extended with the quick tunnel hostname once the tunnel is up.

Authentication is the entry's `verify` configuration, not the API bearer token. Omitting verify leaves ingress unauthenticated. Configure it before exposing a hook.

Admission returns `404` for unknown/disabled entries, `401` for verification failure, `400` for invalid JSON without a script parser, `429` for rate limits, or `200` for ignored/duplicate deliveries. Accepted asynchronous work returns `202` (`accepted` or `coalesced`). Inspect delivery history for the final outcome.

The public event payload is `{ body, headers, query?, repo }`; headers are lowercase. `match` uses relative payload paths such as `body.action`; templates use `event.body.action`. Raw delivery bookkeeping is internal, not a public payload contract.
