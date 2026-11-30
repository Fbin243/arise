# 06 — Complete agent surface and guided bootstrap

## Status — deferred

Implementation is deferred at the user's request on 2026-11-30. This branch saves the plan only; no plan 06 product code or implementation commits exist. Resume from the workstreams and decisions below after rechecking the actual integration and upgrade contracts. Plan 05 continues independently.

## Scope and evidence baseline

This file is the implementation plan, not product implementation. Parallel implementation was authorized and then deferred before product changes began. Any future implementation uses a dedicated worktree based on the reviewed integration branch; it does not authorize edits to the read-only integration worktree, actual user agent configurations or real `~/.arise`.

Baseline: `plan/integration`, commit `dc5488264af91c6e3e07f439e274311233b9b481`, inspected read-only at `/private/var/folders/t3/_qgkw0ln1vl8_rrgh96799fm0000gn/T/opencode/wt-integration`. All relative file:line references below refer to that exact snapshot, not the parent session's checkout. HEAD was verified locally. No network, provider calls, installation or real-home daemon was used.

Outcome sought: an external agent can discover, author, validate and operate every supported Arise capability using typed MCP tools or JSON CLI commands; a user can give it one bootstrap document and reach a verified first pipeline matched to their needs.

Hard boundaries: HTTP-only daemon access for CLI/MCP; no store/core imports; configuration is YAML, computation is an external script; user assets stay in `$ARISE_HOME` or a managed project's `.arise/`; only generic shipped assets belong in `defaults/`, builtins or examples. See `AGENTS.md:5-22` and `docs/architecture.md:7-27`. Local installation/configuration of an external agent is a separate client-side setup activity, never a reason to bypass daemon HTTP for registry operations.

Dependency: plan 05's upgrade work is in progress on `plan/05-upgrade`. Its endpoint names, schemas and behavior are **not verified at this baseline**. Reserve an upgrade workstream and capability slot; add concrete coverage only after its contract lands. Do not describe an upgrade endpoint as available today.

## 1. Inventory and coverage

### Reading the matrix

`Y` = implemented for the stated operation; `P` = partial; `—` = absent; `F` = file-defined feature, no dedicated API. The doc column identifies current human documentation, not a claim that an external-agent skill exists. CLI coverage means commands exist, **not** that JSON output exists. The generalized registry API expands into every operation listed for every stated kind.

Source aliases used only to keep the matrix readable:

- `H` = `packages/server/src/http/`
- `C` = `packages/cli/src/`
- `M` = `packages/mcp/src/`
- `D` = `docs/`

### Feature × surface matrix and endpoint inventory

All API paths below have `/api` prefixed except the separate webhook listener and dashboard `/auth`.

| Feature / HTTP operation inventory | API source evidence | CLI at baseline | MCP at baseline | Skill / doc and gap |
| --- | --- | --- | --- | --- |
| Liveness `GET health`; authenticated STOP state `GET status` | `H/routes-system.ts:16-17` | P: doctor, no direct status-state read (`C/main.ts:77-87,286-293`) | P: `arise_status` lists quests, not system status (`M/server.ts:44-47`) | `D/api.md:35-49`; add explicit health/system names |
| Global `POST stop`, `resume`, daemon `restart` | `H/routes-system.ts:18-29` | P: stop/resume, no daemon restart (`C/main.ts:141-150,341-347`) | P: stop_all/resume (`M/server.ts:119-121`) | `D/setup.md:165,188`; distinguish STOP from process shutdown |
| CDC/activity SSE `GET events` | `H/routes-system.ts:30-40` | — | — | `D/api.md:44-49`; bounded observation needed |
| Doctor `GET health/doctor`, `POST health/doctor/scan` | `H/routes-recovery.ts:26-31` | P: doctor GET only (`C/api.ts:300-302`) | — | `D/recovery.md`, `D/setup.md:297` |
| Metrics `GET metrics`, JSON/Prometheus | `H/routes-metrics.ts:15-24` | — | — | `D/api.md:47` |
| Dashboard `POST dashboard/login`, `logout`; browser `GET /auth` | `H/app.ts:87-96,135-141` | P: dashboard login URL (`C/main.ts:306-310`) | — | `D/api.md:9-13`; session/login output is sensitive |
| Repositories `GET/POST repos` | `H/routes-quests.ts:62-66` | Y: repo list/add (`C/main.ts:152-170`) | P: arise_repos read only (`M/server.ts:48`) | `D/api.md:55-56`, `D/setup.md:154-163` |
| Quest summaries/detail `GET quests`, `quests/:id` | `H/routes-quests.ts:67,80-83` | Y: status/show, human output (`C/main.ts:77-108`) | P: arise_status/show summarize text and lose detail (`M/tools.ts:14-32`) | `D/api.md:57,61` |
| Submit `POST requests`: text/source, repo/channel/actor/pipeline, maps, facts/body, mode/key | `H/routes-quests.ts:12-34,68-72`; `D/api.md:88-104` | P: quest only prompt/repo/pipeline/labels/plan mode (`C/main.ts:49-75`, `C/api.ts:228-244`) | P: start_quest only prompt/repo/planMode (`M/server.ts:87-95`) | `D/architecture.md:43-53`; expose entire ingress contract |
| Routes `GET routes`, `POST routes/test` | `H/routes-quests.ts:73-79` | P: route test with JSON, limited request fields (`C/route-command.ts:27-56`) | — | `D/config.md:115`, `D/scripts.md:331-367`; preview can run scripts |
| Quest activity `GET quests/:id/activity`, bounded 1–200 | `H/routes-quests.ts:84-86` | P: detail events are not this activity read (`C/main.ts:89-108`) | P: arise_logs is recent activity, not daemon logs or continuous stream (`M/tools.ts:34-37`) | `D/api.md:62` |
| Quest DAG/steps, timeline with costs, transcript | `H/routes-quest-views.ts:68-79,94-100` | P: show embeds steps/events, no transcript/cost-timeline access (`C/main.ts:89-108`) | P: show abbreviated; no dedicated reads (`M/tools.ts:19-32`) | `D/api.md:63-65` omits timeline costs |
| Runtime forms `GET quests/:id/sessions/:session/forms`, `POST .../forms/:form/reply {answer}` | `H/routes-quest-views.ts:16-17,34-61` | — | — | Missing API reference; not interchangeable with decide |
| Worktree `GET quests/:id/worktrees`, `POST .../worktree {target,confirm?}` | `H/routes-quest-views.ts:81-92` | Y: worktree list/use + --yes (`C/main.ts:243-277`) | P: arise_worktrees only (`M/server.ts:62-64`) | `D/api.md:66-67`; retain 409 reasons and 422 refusal |
| Signals `POST quests/:id/signal` union; convenience decide/message/stop | `H/routes-quests.ts:87-104` | P: decide/message/stop + aliases, no full union (`C/quest-commands.ts:6-26`, `C/main.ts:121-150,320-338`) | P: decide/message/stop + answer/feedback/steer/approve/reject (`M/server.ts:67-116`) | `D/api.md:69-84`; approval requires user authority |
| Quest restart `{fromStart?}` | `H/routes-recovery.ts:22-25` | Y: retry/restart (`C/recovery-commands.ts:98-105`, `C/quest-commands.ts:27-39`) | Y: arise_restart/retry (`M/server.ts:79-85,112`) | `D/recovery.md`; replay can repeat effects |
| Pause/unpause/interrupt | `H/routes-recovery.ts:49-60` | Y (`C/recovery-commands.ts:106-128`) | — | `D/api.md:76-78`, `D/recovery.md` |
| Step retry/skip/goto | `H/routes-recovery.ts:32-43` | Y (`C/recovery-commands.ts:32-69`) | — | `D/api.md:79-81`; skip/goto affect correctness and descendants |
| Facts `PUT quests/:id/facts {facts,replace?}`; read via quest | `H/routes-recovery.ts:44-48` | Y: facts read/edit/file/replace (`C/recovery-commands.ts:72-93`) | — | `D/api.md:82` |
| Bounded agent advice `POST agents/ask`, `GET agents/ask/:id` | `H/routes-quests.ts:36-61` | Y: ask (`C/ask-command.ts:4-40`, `C/api.ts:51-56`) | — | Missing API reference; provider-cost safety applies |
| Registry list/get/save/toggle/delete/test: agents, skills, tools, mcps, pipelines, channels, triggers | `H/routes-registry.ts:49-96,144-158,169-174` | — general CRUD/test commands | P: list/get/save/test for all except triggers; no toggle/delete; test body discarded (`M/registry-tools.ts:5,24-51,68-117`) | `D/api.md:117-141`, `D/config.md`; skills import is not CRUD |
| Registry cron/webhooks get/save/toggle/delete; cron test; webhook validate | `H/routes-registry.ts:159-168` | P: cron toggle only (`C/main.ts:199-207`) | P: get/save/test, no toggle/delete; webhook test executes delivery (`M/registry-tools.ts:17-21,47-51`) | `D/api.md:119-141`; list views differ |
| Registry-specific cron/webhook lists `GET registry/entries/{cron,webhooks}` versus operational lists | `H/routes-automation.ts:264-267,284-287` | P: operational cron list only (`C/main.ts:210-240`) | P: operational lists ignore repo (`M/registry-tools.ts:17-21`) | `D/api.md:126-129`; preserve project resolution |
| Registry init/validate/schema list/schema get | `H/routes-registry.ts:99-127` | P: init/config validate; no schema command (`C/config-command.ts:37-74`) | — | `D/setup.md:114-123`, `D/api.md:133-139` |
| Explicit `POST pipelines/:id/run {repo,prompt,facts?}` | `H/routes-registry.ts:35,133-142` | P: quest --pipeline routes through requests, no facts option | P: arise_pipeline_run requires repo, omits facts (`M/registry-tools.ts:54-56,109-116`) | `D/api.md:133`; requests is canonical repo-free ingress |
| Guardrails list/get/save/toggle/delete/test | `H/routes-guardrails.ts:19-41` | — | — | New integration feature; `D/api.md:143-151`, `D/scripts.md:369-373`; separate from registry kinds |
| Cron operational list/manual run/history | `H/routes-automation.ts:264-281` | Y: cron list/run/history (`C/main.ts:210-240`) | P: list only through registry; no run/history | `D/scripts.md:165-200`; disabled still manually runnable |
| Webhooks operational list/history/test; production `POST /hooks/:id`, `GET /health` on separate listener | `H/routes-automation.ts:284-302`, `H/webhooks.ts:8-24` | — | P: registry list and empty-body test only | `D/api.md:157-159,232-240`; test bypasses ingress auth/dedupe/limits |
| Script test, all seven kinds | `H/routes-scripts.ts:10-44` | Y: script test, human formatted (`C/script-command.ts:92-115`) | — | `D/scripts.md:11-74`; executes process, only parses result |
| Compiled triggers `GET compiled-triggers` with wait count and origin/owner | `H/routes-triggers.ts:5-27`, mounted `H/routes-automation.ts:308-311` | — | — | New integration feature; `D/api.md:161`; read-only, all repos, distinct from managed triggers |
| Channel target inventory and latest delivery results | `H/routes-scripts.ts:46-53` | — | — | New integration feature; `D/api.md:162-163`; target ≠ channel registry file |
| Watcher templates `GET watchers`; watches list/get/create/delete/run/resume/reset/history | `H/routes-watch.ts:12-43,58-133` | P: watchers/add/ls/rm/reset/run/runs, lacks get/resume and list filters (`C/watch-command.ts:25-118`) | P: watchers/list/add/remove only; add lacks deliver/origin and list lacks precise filters (`M/watch-tools.ts:17-81`) | `D/api.md:171-183`, `D/scripts.md:202-260`; no watcher-file CRUD |
| Integrations list/get/toggle/config with scope and repo | `H/routes-automation.ts:39-96` | P: list/enable/disable user scope only (`C/main.ts:172-195`, `C/api.ts:148-153`) | — | New Extensions semantics; `D/packs.md:81-90,175` |
| Models and catalog prices `GET models`, `model-prices` | `H/accounts-routes.ts:16`, `H/model-prices-routes.ts:8-18` | P: model list (`C/account-commands.ts:34-42`) | P: arise_models (`M/server.ts:59-61`) | `D/api.md:191`; add prices docs, stale/absent snapshot semantics |
| Providers list; legacy key/OAuth start/status/complete | `H/accounts-routes.ts:17-29` | P: login list/key/interactive OAuth (`C/account-commands.ts:14-31,44-71`) | — | `D/api.md:192-196`; literal --key unsafe for agent use |
| Provider connect key/oauth/command/external, status/cancel for oauth/command | `H/provider-connect-routes.ts:6-48`; mounted `H/accounts-routes.ts:14` | — | — | Missing API reference; optional port methods return 501 |
| Provider profiles list/activate/relabel/delete and settings get/put autoSwitch | `H/provider-profile-routes.ts:7-42`; mounted `H/accounts-routes.ts:15` | — | — | `D/api.md:197-200`; cross-account cost/authority implications |
| Global settings schema/get/replace with scope/repo | `H/routes-ops.ts:53-65` | P: config validate only, no settings read/write | — | `D/api.md:204-206`; PUT preserves packs, replaces general settings |
| Secret key metadata/list, set/delete | `H/routes-ops.ts:66-75` | — | — | `D/api.md:207-209`; never add a secret-read tool |
| Daemon logs bounded read/SSE | `H/routes-ops.ts:76-96` | — | —: arise_logs is quest activity | `D/api.md:210-211` |
| Analytics and session search/filter/limit | `H/routes-ops.ts:97-98,20-36` | — | — | `D/api.md:212-213`; privacy/bounded reads |
| Packs list/get/outdated/verify/search | `H/routes-packs.ts:48-70,108-111` | P: list/outdated/verify/search, no individual get (`C/pack-command.ts:178-207,237-251`) | — | `D/packs.md:7-90,151-175`, `D/api.md:215-230` |
| Pack inspect/update/restore → token-confirm install/cancel | `H/routes-packs.ts:71-98` | P: combined add/update/restore trust flows, no machine two-phase commands (`C/pack-command.ts:31-55,138-162`) | — | `D/packs.md:21,40,54`; content-bound 30-minute review |
| Pack settings/remove(force) | `H/routes-packs.ts:112-125` | Y: config/remove; --json currently means config input (`C/pack-command.ts:163-174,209-234`) | — | `D/packs.md:58-90`; bundled enable belongs to integration |
| Pack validate/test/publish | `H/routes-packs.ts:99-107` | Y: validate/test/publish + local init (`C/pack-command.ts:83-135`) | — | `D/packs.md:92-149`; tests execute scripts, publish creates local tag |
| File-defined actions/events/watcher templates/scripts; pipeline DAG, child calls, waits, outcomes, budgets, permissions | F: loaded declarations, schema/validation available; not dedicated authoring endpoints (`D/api.md:141`) | P: disk editing outside CLI, validation/script test | P: pipeline/agent save only; no complete file-authoring path | `D/architecture.md:29-73`, `D/config.md`, `D/scripts.md:76-163,202-260,295-373`; add bounded HTTP authoring or explicitly scoped local workflow |
| Agent permissions.shell, workspace, skill/MCP bindings; deprecated tools | Y via agent CRUD/config schemas | — dedicated authoring | P via raw agent save, no guidance | `D/config.md:141-170`; enforcement `packages/adapters/src/runtime-opencode/policy.ts:64-82`; do not teach new tools/ entries |
| Script protocol 2 only, seven kinds, capability-gated result fields | Y script test/runtime, no protocol selector | P script test | — script tool | `packages/sdk/src/script.ts:1`; `D/scripts.md:48-99`; shell has no JSON protocol (`D/scripts.md:138-155`) |
| Binary/source install, daemon launch, version, local pack scaffold, skill import | Local setup, intentionally not remote daemon actions | Y (`C/main.ts:279-300`, `C/pack-scaffold.ts`, `C/skills-command.ts:1-22`) | — bootstrap | `D/setup.md:5-84,273-289`; not everything should become a remotely callable tool |
| Upgrade automation | — at baseline | — at baseline | — | Dependency plan 05; manual backup/replace/rollback `D/setup.md:281-289` |

### Existing agent guidance and implementation limitations

- `AGENTS.md:1-46` is contributor policy, not an external user onboarding file. Do not repurpose it into a setup prompt.
- The tracked `SKILL.md` inventory contains only `examples/arise/skills/house-style/SKILL.md`; this is an example, not a complete Arise operations skill. Builtin agent directories exist under `packages/builtins/assets/{code,router}/agents/`; those instruct runtime workers, not the external supervising agent. There is no shipped end-to-end external-agent bootstrap or skill bundle.
- `D/setup.md:273-279` documents the existing Bun/source stdio MCP entry and skill import. Import goes **into Arise**, not out to an external agent (`C/skills-import.ts:49-51,98-130`). Its legacy rewrite rules change `.opencode/skills` references to `~/.arise/skills` (`:38-44`); do not reuse that rewriting for external-skill distribution.
- MCP currently exposes 28 named tools: `arise_status`, `arise_repos`, `arise_show`, `arise_logs`, `arise_models`, `arise_worktrees`, `arise_decide`, `arise_message`, `arise_restart`, `arise_start_quest`, `arise_answer`, `arise_feedback`, `arise_steer`, `arise_approve`, `arise_reject`, `arise_stop`, `arise_retry`, `arise_stop_all`, `arise_resume`, `arise_watchers`, `arise_watch_list`, `arise_watch_add`, `arise_watch_remove`, `arise_registry_list`, `arise_registry_get`, `arise_registry_save`, `arise_registry_test`, `arise_pipeline_run`. Inventory tests must count actual registration rather than rely on prose.
- MCP registers tools only, no resources/prompts/output schemas (`M/server.ts:29-41,124-132`, `M/registry-tools.ts:68-117`, `M/watch-tools.ts:44-82`). Most results are formatted text and truncated quest IDs. MCP imports CLI formatting/API helpers (`M/tools.ts:1`, `M/watch-tools.ts:3`); transport is still HTTP, but the proposed surface should use `@arise/client` directly.
- CLI does not have uniform JSON output. Route test explicitly supports it (`C/route-command.ts:37,50`); facts read already prints JSON (`C/recovery-commands.ts:85-87`). `pack config --json` is a **string input**, not a boolean output switch (`C/pack-command.ts:226`). Avoid silently breaking that syntax.
- The shared client has complete typed Hono access (`packages/client/src/api.ts:1-10`) and API error status/problems (`:13-32,53-58`). Default auth reads `ARISE_API_TOKEN` then `$ARISE_HOME/state/api-token`, never returns it (`packages/client/src/auth.ts:3-25`). CLI's convenience constructor currently uses ARISE_PORT, not ARISE_API_URL (`C/api.ts:60-63`); standardize connection selection and test it.
- Shared SSE transport supports authenticated CDC/activity subscription (`packages/client/src/events.ts:48-88`), not a durable replay log. Do not invent cursors or guaranteed recovery.
- Documentation drift to fix: API prose omits forms, agent ask, prices and newer provider connect endpoints; timeline response also includes costs. Architecture's agent permission table should catch up with permissions.shell. “Extensions” is the unified UI concept, not a new `/extensions` API: it combines integrations and packs (`D/packs.md:81-90,175`).

## 2. Agent-surface design

### 2.1 Contract and completeness policy

Create a reviewed, typed surface catalog in `packages/client` containing operation identifiers, request/response contracts and risk metadata. Derive types from `ApiClient`/SDK schemas; never import server implementations at runtime. Split modules by domain under the 500-line rule. MCP Zod validators and CLI argument parsers must be executable validators; avoid a second handwritten copy of every nested pipeline schema.

Every mounted application operation gets a catalog entry and MCP/CLI mapping or a documented transport-only exception. Exceptions: browser cookie exchange/logout semantics are exposed as a dashboard-session workflow, not simulated cookie manipulation; production webhook delivery uses the separate ingress and is never disguised as an authenticated test; local binary install/daemon launch/pack scaffold/external-agent config installation stay local CLI/bootstrap operations. HTTP OPTIONS and dashboard/static assets are transport, not product features.

For concepts currently file-only, “all features” cannot mean falsely claiming registry CRUD exists. Add a narrow authoring API for actions, event schemas, watcher templates and script files in workstream A0 below; alternatively an explicitly deferred decision leaves these features CLI/filesystem-only and fails strict MCP completeness. Recommended default: add this API, not an arbitrary filesystem or HTTP proxy tool.

All reads return full typed data or explicit bounded slices. Keep existing MCP names as documented compatibility aliases; add canonical domain names rather than changing `arise_status` into a system-status tool or `arise_logs` into daemon logs. New tools return MCP `structuredContent` and a small text summary; output schemas wrap primitive/array responses in `{data: ...}`. Always return full accepted quest IDs. Do not scrape formatted CLI output.

### 2.2 Common schemas, results and risk classes

Schema notation below is a design contract, not current code:

- `Scope = {scope: "user"|"project", repo?: nonempty string}`. Default user only for non-destructive reads/new writes; require explicit scope for delete/replace. Project mutations require a registered repo.
- `Id = nonempty string`; URL-encode complete IDs including `/` and `:`. Mutations require exact IDs; unique prefixes remain read/convenience aliases with ambiguity errors.
- `Object = record<string, JSONValue>`; `StringMap = record<string,string>`; recursively narrow JSON values, no `any`.
- `EntryWrite = {kind,id,raw?,value?,system?,...Scope}` with exactly one of raw/value; system only for agents. `kind` is the nine supported registry kinds; guardrails stay separate.
- `Request` mirrors the full `/requests` schema: required text/source; optional pipeline, repo, channel, actor, labels, headers, query, facts, body, mode, key. Default source `mcp`/`cli`, expose override deliberately.
- `ReadResult<T> = {data:T}`; `WriteResult<T> = {data:T}` with native API IDs, changed/reloadProblems/problems preserved. MCP errors: `isError:true`, structured `{error:{code,httpStatus?,message,problems?,needsConfirm?,reasons?}}`. Do not discard 409 worktree confirmation bodies, 422 routing suggestions or 501 unsupported connection methods.
- Execution/test inputs preserve the endpoint's complete typed JSON body, not `{}`. Use schema-constrained bodies for script, guardrail, watch and provider operations; registry test accepts validated JSON object because kinds have different test bodies. Expand per-kind discriminants where the server provides stable schemas.
- `R`: read-only with no intended execution; `N`: read-like network discovery/download; `X`: executes scripts/providers/actions; `W`: configuration/state mutation; `D`: destructive/replay/approval/credential/global mutation. Network inspection is not classified as pure read.
- MCP annotations accurately set readOnly/destructive/idempotent/openWorld hints. Hints are advisory, not authorization. Tests, previews and runs are not readOnly merely because they are named “test.”

### 2.3 Complete MCP tool families

Within each family below, every listed suffix is a distinct registered tool. Inputs/output types are bound to the named HTTP contract in the matrix; do not introduce arbitrary method/path parameters.

| Canonical tools | Input schema / output data schema | Risk |
| --- | --- | --- |
| `arise_system_health`, `arise_system_status`, `arise_doctor_get`, `arise_doctor_scan`, `arise_metrics_get` | health/status `{}`; doctor `{cached?:boolean}`; scan `{}`; metrics `{format?:"json"|"prometheus"}` → native health/report/families or `{text}` | R; scan X |
| `arise_system_stop`, `arise_system_resume`, `arise_daemon_restart` | exact target daemon identity + confirmation for resume/restart → `{ok}`; STOP remains immediately available for an explicitly requested emergency | W/D |
| `arise_dashboard_login` | `{}` → `{url,expiresInSec:120,sensitive:true}`; do not put URL in retained logs/resources. Logout via local browser session; document exception | D |
| `arise_events_observe`, `arise_daemon_logs_observe` | `{timeoutSec:1..30,maxEvents:1..200,level?}` → `{events,truncated,timedOut}`; authenticated SSE, cancellation, no cursor claim | R |
| `arise_repo_list`, `arise_repo_add` | `{}` / `{path:absolute string}` → repo list / registered identity | R/W |
| `arise_quest_list`, `arise_quest_get`, `arise_quest_activity`, `arise_quest_steps`, `arise_quest_timeline`, `arise_quest_transcript` | list `{}`; others `{id}`, activity adds `{limit:1..200}` → native arrays/details/transitions+costs/sessions | R |
| `arise_request_submit`, `arise_route_test`, `arise_route_list` | Request / Request / `{repo?}` → native accepted or replayed result / selected-or-rejected preview / effective route catalog | X, X, R |
| `arise_quest_signal`, `arise_quest_decide`, `arise_quest_message`, `arise_quest_stop` | `{id,signal: discriminated decide/message/resume/stop union}` or matching exact convenience body → `{ok}` | W/D for approvals/resume |
| `arise_quest_restart`, `arise_quest_pause`, `arise_quest_unpause`, `arise_quest_interrupt` | `{id,fromStart?}` / `{id,reason?}` / `{id}` / `{id,reason?}` → native ok/interrupted | X/D |
| `arise_step_retry`, `arise_step_skip`, `arise_step_goto`, `arise_quest_facts_set` | `{id,step}` / `{id,step,reason?}` / `{id,step,text?}` / `{id,facts:Object,replace?:boolean}` → native ok/changed | X/D |
| `arise_runtime_forms_list`, `arise_runtime_form_reply` | `{id,session}` / `{id,session,form,answer:Object}` → `{forms}` / `{ok}` | R/W, D for approval-bearing replies |
| `arise_agent_ask`, `arise_agent_ask_get` | exact POST ask contract including quest/agent/message/key and server bounds / `{id}` → dialogue submission/result | X/R |
| `arise_worktree_list`, `arise_worktree_use` | `{id}` / `{id,target,confirm?:boolean}` → worktrees / selected worktree+branch or structured conflict | R/D |
| `arise_registry_list/get/save/set_enabled/delete/test` | list `{kind,repo?,view?:"registry"|"operational"}`; get `{kind,id,repo?}`; save EntryWrite; toggle `{kind,id,enabled,...Scope}`; delete `{kind,id,...Scope}`; test `{kind,id,repo?,input?:Object}` → native entries/editor view/save/change/test result | R/W/D/X by suffix |
| `arise_registry_init`, `arise_registry_validate`, `arise_schema_list`, `arise_schema_get` | init `{path?,scope?,repo?,model?}`; validate `{path?,scope?,repo?}`; schema `{}` / `{concept}` → native init/validation/schema data | W/R/R/R |
| `arise_pipeline_run` | preserve existing `{id,repo,prompt}` and add `facts?:Object` → `{id}`; use request_submit for optional repo | X |
| `arise_guardrail_list/get/save/set_enabled/delete/test` | list/get with repo; save `{id,raw? xor value?,...Scope}`; toggle/delete with Scope; test `{id,repo?,point?,input?,labels?:StringMap}` → native item/raw/shadows/decision/applicability/problems | R/W/D/X |
| `arise_cron_list`, `arise_cron_run`, `arise_cron_history` | `{}` / `{id}` / `{id,limit?}` → operational items / `{ok,runId,run}` / `{key,runs}` | R/X/R |
| `arise_webhook_list`, `arise_webhook_deliveries`, `arise_webhook_validate`, `arise_webhook_test` | `{}` / `{id,limit?}` / `{id,repo?}` / `{id,payload?:JSONValue,headers?:StringMap}` → native views/report/outcome/events/actions | R/R/R/X |
| `arise_script_test` | `{run,kind:step|cron|webhook|notify|watch|guardrail|route,repo?,args?:string[],env?:names-or-secret-refs,timeoutSec?,input?:Object}` → `{ok,result:silent|text|json|failed}` | X |
| `arise_compiled_trigger_list`, `arise_channel_target_list`, `arise_channel_result_list` | `{}` → `{items,waits}` / `{items}` / channel-keyed result object | R |
| `arise_watcher_list`, `arise_watch_list/get/add/remove/run/resume/reset/history` | templates `{}`; list `{status?,quest?,watcher?}`; get/remove/run/reset `{id}`; add full HTTP body watcher/params/origin/ttlMin/quest/session/every/deliver, mutual exclusion quest/session; resume `{id,ttlMin?}`; history `{id,limit:1..500}` → native watch/views/runs | R/W/X/D by operation |
| `arise_integration_list/get/set_enabled/config_set` | `{repo?}` / `{id,repo?}` / `{id,enabled,...Scope}` / `{id,value:Object,...Scope}` → native state/config/contributions/reloadProblems | R/W/D |
| `arise_pack_list/get/outdated/verify/search/inspect/update_review/restore_review/install/cancel/settings_set/remove/validate/test/publish` | list/get with repo and owner/name ID; outdated/verify Scope; search `{q?,indexes?:string[],github?:boolean}`; inspect `{source,...Scope}`; update `{id,...Scope}`; restore Scope; install `{token,confirm}`; cancel `{token}`; settings `{id,enabled?,config?,...Scope}`; remove `{id,force?:boolean,...Scope}`; authoring `{path,tag?,dryRun?}` → native pack/configSchema, inspection/token/diff, reports, install/removal results | R/N/W/D/X as semantics require |
| `arise_model_list`, `arise_model_prices_get`, `arise_provider_list` | `{}` → native models/prices/providers | R |
| `arise_provider_connect`, `arise_provider_connection_get/cancel` | connect mirrors kind/methodId/label/replaceProfile/answer; secret input supplied out of model context; status/cancel `{id,kind:oauth|command,attempt}` → `{attempt}` / status / `{ok}` | D/R/D |
| `arise_provider_oauth_start/status/complete`, legacy `arise_provider_key_set` | exact provider/method/attempt/code shapes; secret value/code via private local input channel, never ordinary tool text → native attempt/status/ok; retain compatibility coverage | D/R/D |
| `arise_provider_profile_list/activate/rename/delete`, `arise_provider_profile_settings_get/set` | `{}`; `{provider,profile}`; rename adds label; settings `{autoSwitch:boolean}` → native profiles/ok/settings | R/D |
| `arise_config_schema/get/set` | `{}` / Scope / `{value:Object,...Scope}` → schema / raw+effective settings / native write result | R/W/D for replace |
| `arise_key_list/set/delete` | list `{}` → metadata only; set `{name,secretRef}` via local broker; delete `{name}` → native ok; no secret get | R/D |
| `arise_daemon_logs_get`, `arise_analytics_get`, `arise_session_list` | logs `{tail:1..5000,level?}`; analytics `{from?,to?,groupBy?,repo?}`; sessions `{q?,questId?,repo?,limit?}` → native typed views | R |
| `arise_definition_list/get/save/delete`, `arise_script_file_get/save/delete` (A0 additions) | constrained concept `actions|events|watchers`, exact ID and Scope, raw/value union; scripts exact relative path plus UTF-8 content/executable flag and Scope → bounded file/editor metadata and validation | R/W/D; no execute in save |

MCP packaging must work for binary-only installations. Add `arise mcp serve` (stdio), preserving `bun packages/mcp/src/main.ts` for development. Avoid CLI↔MCP circular imports: migrate MCP onto `@arise/client` before CLI imports the MCP entry; keep formatting inside each frontend. Include the command in binary smoke tests. Current binary entry compiles CLI only (`scripts/build-binary.ts:16-29`), so the new command must explicitly bring MCP into the compiled graph.

Optional resources/prompts: immutable `arise://docs/concepts`, `arise://schemas/{concept}`, `arise://capabilities`, and bounded quest summary resources. Resources contain no credentials, login URLs or unbounded transcripts. Prompts `arise-onboard`, `arise-author-pipeline`, `arise-debug-quest` point to the same versioned generic skill content. Do not use prompts as an authorization bypass or duplicate a second documentation corpus. Provide tool visibility profiles only if clients hit limits; full profile remains available and capabilities explain missing tools.

### 2.4 Safety and authentication

1. Resolve one daemon connection consistently in CLI/MCP: explicit trusted configuration, then ARISE_API_URL if supported by the new common resolver, then loopback ARISE_PORT. Keep same ARISE_HOME and webhook port throughout bootstrap. Default loopback only; reject or require explicit trust for non-loopback credential forwarding. Never send the local token to an arbitrary model-supplied URL.
2. Use shared authenticated fetch and bearer-capable SSE. Token acquisition stays in the local process, not MCP input arguments, agent config values or output. API token has full authority (`D/api.md:7`), not a scoped agent credential. A read-only MCP mode is helpful defense in depth, not a security boundary for another process holding the token.
3. Require user confirmation for approvals, resuming automation, destructive deletions, facts/settings replacement, replay/from-start/goto/skip, forced pack removal, enabling integrations/schedules, install/update, publication and daemon restart. Show target/scope/effects first. Confirmation must bind to exact normalized operation and relevant content hash; a model-provided `confirm:true` is not evidence a human consented. Default to a client-mediated approval or local private confirmation broker; reject when no approval channel is configured. Pack confirmation keeps the server's existing content-bound token flow.
4. Warnings and MCP annotations alone do not enforce consent. Do not claim an MCP-layer challenge protects against a hostile client that already has full API credentials. Emergency stop requested by the user should not need an extra slow ceremony.
5. Secret parity means access to credential workflows, not putting keys in model context. Add local non-echo stdin/TTY or private-client input for key/code submission; the ordinary MCP tool takes an opaque one-use local secret reference. Redact requests/responses/diagnostics; consume and discard references. If no broker exists, return a dashboard/private-input action-needed response, never ask the user to paste a secret into chat. Do not accept arbitrary files as “secretRef.”
6. Preview, script/guardrail tests, MCP probes, webhook tests, cron/watch manual runs, pack scenarios and agent advice may execute unsandboxed code or spend money. Ask before execution, summarize intended external effects, and distinguish validation from execution. Webhook test never proves production verification.
7. No route for arbitrary shell, arbitrary URL HTTP, DB queries, runtime executable loading or filesystem traversal. File authoring is restricted to declared user/project roots, rejects source-tree writes, symlink escapes, absolute paths and `..`; writes cannot read `.env`, token/state/database files or pack immutable contents.
8. Bound lists, observations and transcripts. Where API currently returns an entire collection/transcript, disclose upstream work and add server-side bounded reads in A0 if needed; client truncation alone is not bounded server work. Preserve search/freshness and unknown/truncated markers per `docs/insights/bounded-ui-work.md`. No invented pagination parameters.

### 2.5 CLI additions and JSON contract

Every catalog operation has a named CLI mapping; no “use curl instead” gaps. Keep existing short commands/aliases and add:

- `system health|status|stop|resume`, `daemon restart`, `doctor --scan|--cached`, `metrics`, `events --follow`, `logs [--follow]`, `analytics`, `sessions`.
- `quest submit --input <json-file|->` for the full ingress body; extend existing quest with facts/mode/key; `route list`, full-body route test; dedicated quest activity/steps/timeline/transcript/forms/form-reply and signal commands.
- `registry list|get|save|enable|disable|delete|test`, all nine kinds, repo/scope and cron/webhook view selection; `schema list|get`; `config get|set|schema` plus existing validate/init.
- `definition list|get|save|delete --kind actions|events|watchers` and `script file get|save|delete` when A0 lands. Local scaffold stays separate from daemon files.
- `guardrail list|get|save|enable|disable|delete|test`; `trigger compiled`; `channel targets|results`; webhook list/deliveries/validate/test; cron history limit; watch get/resume/list filters, TTL/cadence/binding/delivery options.
- `integration get|config`, scoped toggles; pack get and explicit inspect/update-review/restore-review/install/cancel phases alongside existing human-friendly add/update/restore.
- `provider list|connect|connection|cancel|oauth ...`, `profile list|activate|rename|delete|settings`, `model prices`, `key list|set|delete` with safe private inputs; dashboard workflow.
- `mcp serve`, `agent connect`, `agent skills list|install|verify|remove`, with dry-run/manual-config variants.

Uniform boolean `--json` emits exactly one JSON result on stdout (streaming commands emit NDJSON frames, documented); stderr holds progress and diagnostics; nonzero exit stays nonzero for rejection, validation failure, confirmation required and unavailable runtime. Preserve full IDs, route rejection suggestions, problems and reload warnings in structured output. Errors have stable codes and HTTP status where available. JSON mode must never unexpectedly prompt.

Resolve the existing `pack config --json <object>` conflict before rollout: add `--config-json` and `--config-file`, retain old string syntax with deprecation for a compatibility period, and parse bare `--json` as output mode through a tested compatibility adapter. If the parser cannot safely disambiguate, make a documented versioned CLI migration rather than silently changing a flag's type. All other commands use `--input`, `--file`, `--value-file` or `--stdin` for body input, not an overloaded output flag.

### 2.6 Generic skill bundle and installation

Recommended home: `defaults/agent-skills/<name>/SKILL.md` plus small `references/` files. These are generic product-authored external-agent skills, not user registry assets. Keep them outside `defaults/skills/` so the daemon does not accidentally bind setup/admin skills into its private runtime. Verify the default asset loader and embed manifest explicitly distinguish the two directories. Canonical conceptual/API prose remains in `docs/`; bundle the minimum version-matched references for offline binary installs.

Proposed skills:

1. `arise-setup`: link entry, prerequisites, home/port choices, daemon health, external-client connection, safe provider setup and first-run checkpoint.
2. `arise-concepts`: request → route → pipeline → quest → step; facts versus outputs; source → trigger → action; extension/integration/pack; outbound channel versus inbound webhook; permissions versus guardrails.
3. `arise-pipelines`: interview, DAG/with/input/templates, approvals, children, waits, outputs, retries, budgets/limits, validation and explicit submit.
4. `arise-agent-bindings`: agent models/runtime, SKILL.md, MCP local/remote definitions, bindings, workspace and permissions.shell; migrate deprecated tools without broad shell grants.
5. `arise-scripts-actions`: protocol 2-only envelopes/outcomes/capabilities, reusable actions/event schemas, interpreters, timeouts/state and script tests; distinguish shell/no-protocol.
6. `arise-automation`: managed versus compiled triggers, routes, cron/timezones, authenticated webhooks/test caveats, watcher templates/instances/TTL, channel targets/delivery results.
7. `arise-extensions`: integration enable/config ownership, bundled versus installed packs, trust review, locks/verification, dependencies and pack authoring/test/publish.
8. `arise-quests`: submit/observe/forms/approve/message/pause/cancel/retry; exact IDs, idempotency, facts, step recovery and cost confirmation.
9. `arise-troubleshoot`: doctor/logs/metrics/analytics/sessions/transcripts; invalid registry/protocol/auth/ports/runtime/provider/pack failures; minimal redacted evidence and safe recovery.
10. `arise-upgrade`: reserved until plan 05 lands; meanwhile reference manual stop/backup/verified replace/rollback with no invented upgrade command.

Each skill has name/description, trigger conditions, prerequisites, read-first guidance, small task procedure, exact MCP/CLI mappings, safety/consent requirements, verification and recovery. Describe workflows, not an enormous pasted API tool catalog. The setup skill orchestrates the others. Do not bind these administrator skills into runtime agents by default.

Distribution:

- `arise agent skills install --agent opencode|claude-code|codex|cursor --scope user|project --dry-run --json`, then apply only after user consent. Choose client explicitly when multiple are detected; never guess from one environment variable. `--dest` supports custom approved skill directories.
- Default candidate skill roots, to verify against each client's installed version during implementation: OpenCode `~/.config/opencode/skills` / `.opencode/skills`; Claude Code `~/.claude/skills` / `.claude/skills`; Codex `~/.agents/skills` / `.agents/skills`; Cursor `.cursor/skills` with user scope only when supported. Unsupported clients get export/manual instructions, not guessed directories.
- `arise agent connect --agent ... --scope ...` previews and merges the detected client's MCP config through dedicated format adapters; never replace unrelated entries. OpenCode, Claude Code, Codex and Cursor have different JSON/JSONC/TOML layouts and version-dependent settings. Validate against fixtures, actual client help/config schema, and supported-version docs during implementation; this read-only review made no online compatibility claims.
- MCP registration uses absolute `arise mcp serve` command and nonsecret ARISE_HOME/API loopback connection settings; no token literal. Handle paths with spaces. Provide manual print-only config for sandboxed agents unable to edit their client settings, and explain restart/reload and reconnect checks.
- Install from the binary's embedded versioned assets or the source checkout. Maintain checksums/ownership metadata in client-local state for safe verify/update/removal; do not overwrite user-modified skills without explicit consent and backup. No daemon writes into external-agent config folders.
- Keep Arise's `skills import` as the **inbound** registry import. Never run its legacy rewriting rules on the external bundle.

### 2.7 The single bootstrap file

Canonical path: **`docs/agent-setup.md`**. After release, the user-facing entry is a version/commit-pinned raw GitHub URL, for example `https://raw.githubusercontent.com/Fbin243/arise/<release-or-commit>/docs/agent-setup.md`. README/setup link to it. A branch URL is convenient discovery but not reproducible setup.

Exact document outline and completion gates:

1. **Purpose, supported version, authority and stop rules.** Address the executing agent: read the whole file, inspect before executing, preserve existing user work, ask before installs/config changes/provider spend/external writes. State expected checkpoints and never promise automatic provider login.
2. **Can you read this private repository?** Explain anonymous raw URLs may return 404. Use an already authenticated local GitHub session: `gh api repos/Fbin243/arise/contents/docs/agent-setup.md?ref=<pin> --header 'Accept: application/vnd.github.raw+json'` without printing tokens. Fallback: authenticated checkout and local file, or user attaches the file/reviewed release bundle. If the agent cannot read the link, it cannot bootstrap itself from hidden instructions: provide this fallback in the user-facing link description/README as well. No credential in URL and no advice to make the repo public.
3. **Detect prerequisites by OS and architecture.** Read uname/platform/arch, PATH and installed versions without mutation. macOS/Linux arm64/x64 candidates; Windows stop with unsupported message. Binary route needs download/archive/checksum tools; source route needs Git and pinned Bun 1.4.4. Agent work needs OpenCode 2.3.0, scripts need their interpreters; cloudflared optional, never auto-enabled. Linux artifact availability is a release-metadata check, not an assumption (see `D/setup.md:196`).
4. **Choose install method and version.** Prefer authenticated private release download. Read and explain `scripts/install.sh` when using an authenticated checkout or trusted mirror; it verifies checksums but has no GitHub auth (`scripts/install.sh:27-76`, `D/setup.md:54-65`). Download selected archive and SHA256SUMS using authenticated gh, require exactly one checksum match and verify before extracting/running. Explain checksums ≠ publisher signature. Use explicit RC version where appropriate. Source fallback clone/install/build/link with frozen lockfile and user's consent. Verify `arise version` and report actual version/API/config, do not assume baseline equals published RC.
5. **Choose home, scope and ports.** Ask whether to reuse default home or start isolated; recommended initial verification in a fresh private temporary home, then explicit durable home selection. Never overwrite existing home/config. Choose two free loopback ports; carry ARISE_HOME/ARISE_PORT/ARISE_WEBHOOK_PORT consistently, ARISE_TUNNEL=none. Working directory outside source repo and outside an unrelated repo for repo-free check. A custom home must be recorded in later client config.
6. **Start daemon and establish readiness.** Launch foreground in a user-owned terminal or a clearly tracked local process; record ownership/PID/ports, avoid starting a duplicate. Poll public health with a deadline, then authenticated system status, registry validation, doctor and intended runtime readiness. Minimal health is not setup success. Warn about unrelated bundled GitHub/model failures separately; never suppress or claim full validation passed when it did not.
7. **Connect the external agent.** Detect supported client/version, ask if ambiguous, preview `arise agent connect` and skill installation, preserve existing configuration, apply after consent. Register `arise mcp serve`, install generic bundle, reload/reconnect, call capabilities/system status/read schema. A successful config write is not proof the host connected; if it needs a new session, stop with exact continuation instructions. CLI JSON is a complete fallback.
8. **Teach a two-minute glossary.** Explain the glossary relationships above with one example linked to the user's context. Contrast pipeline definition/quest run; configuration/script; inbound webhook/outbound channel; execution runtime/external operator. Ask user to confirm understanding before advanced automation.
9. **Guided interview.** Ask desired outcome and concrete sample input/output; manual/scheduled/event source; repository or repo-free; tools/data/services; frequency/timezone; budget/model preference; workspace/network/secrets needs; approval boundaries; success/failure and delivery destination. Ask only missing details, offer a simple default, do not force a coding/GitHub workflow.
10. **Design and review first pipeline.** Show proposed DAG, inputs/facts/outputs, trusted scripts, permissions.shell allowlist, costs/effects and human gate. Choose `$ARISE_HOME` or managed project `.arise` explicitly, never this source tree. Prefer a deterministic repo-free facts-only local smoke test first; it must not set model/summarizer.model or inherit provider settings that could generate titles. A meaningful user task can follow with providers only after consent.
11. **Author, validate and inspect.** Write through HTTP-backed registry/definition tools, read back authoring doc/origin/problems, validate the target configuration and show DAG/schema checks. Preserve existing settings/packs; direct script files only through constrained authoring or approved user-home editing. Protocol 2 only. Resolve relevant errors; unrelated failures remain disclosed, not “passed.”
12. **Preview, consent and submit.** Test routing/validation as appropriate, explicitly warning scripts can execute. There is no universal side-effect-free pipeline dry run at this baseline. For safe deterministic demonstration, submit explicitly with a fresh idempotency key; use a human approval boundary before external effects. For provider steps, complete private credential setup, model discovery and explicit cost approval first.
13. **Observe and explain.** Use full quest ID, bounded observation until completion/human wait/failure/deadline; show facts/outputs, transitions/cost caveats and delivery results. Explain what happened and how the user reruns, changes, pauses, stops, approves or retries safely. Never auto-approve on the user's behalf.
14. **Handoff, cleanup and troubleshooting.** Record nonsecret version/home/ports/asset paths/client config paths/first quest; distinguish global STOP from process shutdown. Shut down only the temporary process this guide started, preserve durable home/user configuration, clean only owned temporary directories after consent. Link to health/auth/runtime/pack diagnosis and plan 05's future upgrade section.

## 3. Parallel implementation workstreams / PRs

All PRs obey no comments in source, strict layering/types/function limits, sibling tests where required, and existing coverage floors. Every behavior change has regression tests. Implementation delegation is authorized by the subsequent instruction, using GPT 6.1 Sol after verifying the model catalog, with nonoverlapping ownership and a new dedicated integration worktree. Load skill-authoring instructions before creating skills and OpenCode instructions before implementing its configuration adapter. Do not push, open PRs or merge without parent handoff.

### F — Contract/catalog and coverage baseline (small foundation PR)

- Scope: define reviewed operation IDs, shared connection resolution, structured error preservation and risk metadata; enumerate mounted routes including dynamic registry expansion.
- Files: `packages/client/src/connection*.ts`, `surface-*.ts`, `api.ts`, `packages/cli/src/api.ts`, corresponding tests; contract/route coverage fixtures in `tests/`.
- Tests: API_URL/PORT/HOME precedence, URL trust, token redaction, 401/403/409/422/501, exact IDs and namespace encoding, mounted-route inventory drift.
- Acceptance: every matrix operation mapped or approved transport/local exception; compile-time response bindings; no runtime server import, no route string escape hatch.
- Dependencies: baseline integration branch only. Merge first; publish stable names/types early so A/B/C can develop in parallel against it.

### A0 — Close server authoring and bounded-read gaps

- Scope: narrow actions/events/watcher-template/script-file APIs; bounds/search for otherwise unbounded observations where required. Preserve file-defined contracts, no dynamic TS loading or generic filesystem access.
- Files: new `packages/server/src/http/routes-definitions*.ts`, app services/root checks, `app.ts`, `api-type.ts`, relevant docs/schemas and `packages/client` bindings. Do not touch core SQL/migrations unless separately justified.
- Tests: temp user and managed-project roots; traversal/encoded slash/symlink/source-tree/pack/state/.env/token rejection; UTF-8 size limits, atomic writes, executable bit consent, reload/validation; thousands of entries/transcript messages with bounded server work.
- Acceptance: all currently file-only supported authoring features have safe HTTP paths; no shell execution on save; no arbitrary delete/read. API contract updated and exact new routes added to catalog.
- Dependencies: F; can run alongside A1/B1/C-content. Merge before final strict completeness gate.

### A1 — MCP core operations and binary stdio entry

- Scope: replace CLI imports with client use, structured outputs/errors/annotations; system/quest/registry/guardrail/routing/forms/agent dialogue/worktree tools; `arise mcp serve`.
- Files: `packages/mcp/src/{server,tools,registry-tools,main}.ts`, new domain modules/tests, `packages/mcp/package.json`, CLI entry and binary smoke fixtures.
- Tests: in-memory SDK MCP client over transport; names/input/output schemas, no stdout pollution, HTTP method/path/body and auth, approval gate, aliases and full IDs.
- Acceptance: core families above usable in source and compiled binary without Bun; compatibility aliases retain meaning; no CLI/MCP dependency cycle.
- Dependencies: F; A0 additions integrated in follow-up. Reserve CLI main.ts registration to this PR to avoid B conflict.

### A2 — MCP automation/extensions/providers/operations

- Scope: automation, watches, channels, packs/integrations, provider profiles/connections/keys, metrics/logs/analytics/SSE and local consent/secret references.
- Files: new `packages/mcp/src/*-tools.ts` domain modules, watch-tools and tests; client contract/risk reuse.
- Tests: all endpoints/body options, two-phase pack token mismatch/expiry/cancel, bundled ownership 409, watcher conflict/TTL/limits, unsupported provider ports, secret redaction, cancel/timeout/disconnect SSE, no automatic mutation retry.
- Acceptance: all nonlocal catalog operations exposed; no literal secret required in ordinary MCP chat arguments; execution tests never labeled read-only.
- Dependencies: F and A1 responder/approval interfaces. Develop domain modules in parallel after those interfaces are frozen; A1 owns final server wiring.

### B1 — Uniform CLI JSON and existing commands

- Scope: output/error contract, all current commands JSON/NDJSON, full request submission, safe key/stdin inputs, pack --json compatibility migration.
- Files: `packages/cli/src/output*.ts`, command modules/API helpers/env module, tests.
- Tests: spawned CLI stdout parses independently of stderr; full IDs; nonzero errors; no prompts in JSON; body input/file/stdin errors; repeat flags; current human output/old pack syntax regressions.
- Acceptance: JSON never mixes prose; all currently implemented operations have parseable output; documented compatibility strategy passes.
- Dependencies: F. Parallel with A and C; coordinate main.ts ownership, avoid broad reformatting.

### B2 — CLI missing operation families

- Scope: named commands for every uncovered HTTP operation, including A0 and two-phase pack flows, provider accounts, guardrails/triggers/channel views, observation/forms.
- Files: new `packages/cli/src/*-command.ts`, `api.ts` split by domain as needed, tests; main.ts registration through one designated integration owner.
- Tests: command parser/body fidelity/auth/risk confirmation with mock HTTP, no direct filesystem registry mutation, non-default home/ports, scope/query/encoding/limits.
- Acceptance: every catalog entry has a CLI mapping and `--json`; no API-only feature accidentally omitted by help docs.
- Dependencies: F and B1 interfaces; A0 for added authoring commands. Split domain work safely if more subagents are authorized.

### C1 — Generic skill content

- Scope: nine current skills, small shared references, future-upgrade reservation without fake API, versions/capability gates and CLI/MCP fallback.
- Files: `defaults/agent-skills/**`, sample-only assets in `examples/` as needed.
- Tests: skill frontmatter/name/description validation, links/relative references, catalog command/tool coverage and forbidden deprecated protocol/tool guidance; examples schema validation.
- Acceptance: tasks cover all concepts in matrix; each skill gives safety/verification/recovery; no user-specific registry/secrets; setup/admin skills not auto-bound to runtime agents.
- Dependencies: F names and baseline docs; content can start in parallel and reconcile at integration.

### C2 — External agent connection/skill distribution

- Scope: offline versioned bundle delivery, `agent connect`, skill list/install/verify/remove, client-format adapters and no-overwrite/dry-run rules.
- Files: `packages/cli/src/agent-*.ts`, `scripts/embed-assets.ts`, `packages/server/src/boot/assets.ts` only as needed for asset access, binary assets tests, CLI package dependencies.
- Tests: temp HOME/XDG roots, JSON/JSONC/TOML preservation, unrelated MCP settings untouched, duplicate/idempotent installs, modified skill conflict, symlink/path with spaces, multiple client detection, custom dest and unsupported client, binary without source/Bun.
- Acceptance: supported client/version fixtures verified; token never written; explicit client/scope and preview; manual export works; Arise runtime isolation unchanged.
- Dependencies: C1/F and A1 binary MCP command; develop adapters in parallel using frozen command shape. Keep local client setup separate from daemon registry authoring.

### D — Single bootstrap guide and executable onboarding acceptance

- Scope: `docs/agent-setup.md` with exact outline above; authenticated private link/fallback, OS routes/checksum verification, safe first pipeline and need-based interview.
- Files: new guide, `tests/agent-onboarding*.test.ts`, trusted fixtures, installer fixture tests if needed.
- Tests: execute explicitly allowlisted guide snippets/steps in a subprocess with temp HOME/ARISE_HOME and non-default main/webhook ports; fixture release/mirror/checksums, deterministic no-provider pipeline; provider path through a fake runtime only.
- Acceptance: a source and binary user can follow the same file; first quest completes and user-specific pipeline is validated; no real home touched, credentials printed, provider/network execution or automatic approval; cleanup proves only owned process/directory removal.
- Dependencies: draft in parallel after F; executable end-to-end depends on A/B/C. Do not make install.sh magically support authenticated raw URLs.

### E — Documentation, glossary, links and completeness gates

- Scope: reconcile API reference with actual routes; update setup/architecture/config/packs/glossary; link bootstrap and external skills; extend docs checker beyond command names.
- Files: `docs/{api,setup,architecture,config,packs,glossary,agent-setup}.md`, README, `scripts/docs-check.ts`, `scripts/docs-commands.ts`, new skill/contract checker modules/tests.
- Tests: links/anchors/frontmatter, real flags/options and catalog mappings, no examples requiring live providers, skill inclusion in docs checks, source route drift.
- Acceptance: “Extensions” ownership, protocol 2-only, permissions.shell, managed/compiled triggers, channel semantics and HTTP authoring limitations correct everywhere.
- Dependencies: initial corrections can run parallel; final reconciliation after A/B/C/D. Current docs checker only scans selected Markdown globs and command tree (`scripts/docs-check.ts:7,17-23,35-40`); do not claim it proves links/flags/execution.

### U — Upgrade follow-up after plan 05

- Scope: import plan 05's real contract into catalog, MCP/CLI, upgrade skill and bootstrap maintenance section, including backups/restart/rollback consent.
- Tests/acceptance: bind to plan 05's exact endpoint schemas and its safety/rollback fixtures; no invented install/update semantics or automatic migration approval.
- Dependencies: merged `plan/05-upgrade`, F/A/B/C. Do not block first onboarding release on unpublished upgrade endpoints; explicitly list the deferred capability.

### Parallelism and merge order

1. Merge F first. Freeze operation names, error shape and command-registration ownership.
2. Run A0, A1, B1, C1 and E's factual corrections in parallel. A2 starts against A1 interfaces; B2 starts against B1; C2 uses A1 command/C1 bundle. D drafts alongside them.
3. Merge A0 contracts → A1/A2 tools and B1/B2 commands → C1/C2 distribution. Add staged follow-ups instead of conflicting edits in `main.ts`, `server.ts`, shared catalog and embed manifest.
4. Merge D executable onboarding → E final coverage/docs gate. Run exact-revision full CI before merge/release. U follows plan 05 independently.

## 4. Open decisions and recommended defaults

| Decision | Recommended default / consequence |
| --- | --- |
| Meaning of “all features” for file-only concepts | Add A0's bounded authoring APIs; otherwise explicitly admit incomplete MCP authoring instead of an unrestricted shell/proxy workaround. |
| One large MCP versus separate MCPs | One `arise mcp serve`, domain-organized tools and optional profiles. Avoid several competing full-authority tokens/configs. Existing names remain aliases. |
| Typed granularity versus generic dispatch | Named operations plus shared registry families, no arbitrary HTTP tool. Catalog gate catches missing routes. |
| Actual human consent enforcement | Client-mediated approval or local broker; fail closed for high-risk tools without one. A challenge string alone is not human authentication. Keep emergency stop fast. |
| Secret tools | Opaque one-use local broker references/private UI, CLI non-echo stdin; no model-context key/code. Dashboard action-needed fallback when private input unavailable. |
| Client configuration formats/paths | Explicit supported-version adapters, dry-run then merge; candidate paths above are not promises. If uncertain, export instructions rather than overwrite. |
| Skill location/distribution | `defaults/agent-skills`, offline embedded version-matched export via CLI, not tracked user `.arise` registries and not auto-bound daemon skills. |
| Home selection in bootstrap | Fresh temporary verification first; ask before durable default/project selection; never reset existing home. |
| Private link usability | Pinned raw URL plus authenticated gh/checkout/attachment fallback, explained outside the unreadable file too. A bare private URL cannot work for an unauthorized agent. |
| Binary delivery | `arise mcp serve` and embedded skills mandatory; Bun/source-only instructions do not satisfy binary onboarding. |
| Uniform --json versus existing pack syntax | Add config input flags and a tested deprecation adapter; if disambiguation is impossible, explicit versioned migration, never silent reinterpretation. |
| Read-only tool mode | Offer it, but document API credentials remain full-authority and host policy is not OS isolation. |
| First pipeline and provider cost | Deterministic repo-free smoke on no-model home, then user-needs pipeline after interview and explicit authority/cost consent. Never default to code-quest/merge. |
| Universal dry run | Do not advertise one. Validation/DAG/route preview and deterministic actual execution have different guarantees. |
| Upgrades | Ship manual safety guidance now, add tool/skill contract only after plan 05 lands; show deferred status in capabilities. |
| OS support | macOS/Linux supported targets, actual release asset availability checked; Windows unsupported. Platform claims need platform CI evidence. |

## 5. Test strategy and release gates

### Contract coverage

- Build a route manifest from actual mounted Hono routes, expanding registry helpers and checking nested account/automation routers. Compare method+path to the reviewed catalog and CLI/MCP mapping. Every route is covered or explicitly exempted with reason. Golden tests are reviewed, not blindly regenerated.
- MCP transport tests list/call every tool and validate both inputSchema and outputSchema/structuredContent. Test malformed JSON, unknown fields, ID collisions/encoding, project/user precedence, authoring doc versus normalized value, proper HTTP status errors, bounded limits and stable aliases.
- Use injected HTTP fetchers/local test app with fake accounts/runtime; never instantiate stores inside CLI/MCP code. Server integration tests may use temporary stores under their existing test harness.

### Safety and isolation

- Tests prove no writes to real `~/.arise`, external agent config or source-tree registries. Override HOME, XDG roots, ARISE_HOME and ports in child process environment, assert target paths, and strip inherited provider credentials/model settings. Disable tunnel and network by default; use only owned loopback fixtures.
- Test destructive operations without consent, mismatched/stale/content-changed approvals, forced dependency removal, pack token hash/expiry checks, no implicit enablement of integrations, global STOP versus process exit and mutation retry behavior.
- Secret fixture values must never appear in stdout/stderr, structured errors, tool history-like diagnostic payloads, config previews, snapshots or generated MCP config. Test private-input cancellation and one-use reference expiry/consumption.
- File authoring tests reject traversal, symlink escapes, protected subtrees, installed immutable packs and source tree. No execution or provider call occurs during save/validation. Execute named script tests only after explicit consent.

### Skills and guide tests

- Validate SKILL.md frontmatter, unique names, references, links/anchors, minimum workflow/safety sections and concept coverage. Scan for protocol 1 opt-ins, deprecated tools-first examples, fictitious CLI flags/MCP methods, embedded secrets and consumer-specific content.
- Run schema-valid examples through real validation and pack fake-runtime scenarios. Pin protocol 2 stdin/stdout examples, capability-gated fields, shell/no-protocol distinction, guardrail decisions, source/trigger/action and send-only channel semantics.
- Execute a curated guide-step harness, not arbitrary Markdown fences. Temporary fresh home, cwd outside source/repo, no models/summarizer, non-default free loopback ports; start tracked daemon, wait with deadline, init/save/validate/test/submit/read/observe to completion. Assert full quest ID, facts/outputs and absence of provider calls.
- Add onboarding scenarios for existing config preservation, occupied port, missing runtime/interpreter, auth mismatch, private-download unavailable, checksum failure, missing artifact, unsupported OS, MCP reconnect required, project scope, routing rejection and explicit approval wait.
- Test install/checksum steps using authenticated-download mocks or local fixture mirrors only; no live release download/provider required in CI. Test binary includes MCP and skill assets without source checkout or Bun. Test source flow separately.
- Large fixtures validate bounded list/stream/transcript work, cancellation/backpressure, memory caps, truncation reporting, search and freshness. Where server does unbounded work, mark blocked until bounded server path exists rather than claiming responsiveness from client slicing.
- macOS and Linux executable evidence required for platform success claims; mock uname tests are parser tests, not proof an artifact works. Mark unavailable platform runs unverified.

### Completion checklist

1. Zero untracked feature gaps in matrix/catalog except approved transport/local exceptions and the explicitly deferred plan 05 upgrade contract.
2. Targeted client/CLI/MCP/server/asset/skill/onboarding regressions pass; every test contains an expectation and changed-line coverage meets repository floors.
3. `bun run docs:check` plus extended skill/link/flag/catalog checks pass. Current command-name checker alone is insufficient.
4. Before implementation commits: `bun run check:fast`, relevant regression tests and `bun run denylist`; never print denylist patterns.
5. Exact revision full `bun run check` passes in CI, with coverage/knip/API/schema/build gates intact. Run desktop gate only if desktop code is affected; do not weaken unrelated existing checks.
6. Independent review checks safety claims, private-link fallback, installed client compatibility and all-feature coverage. Record verified/unverified/blocked honestly.

This planning review did not run implementation tests and makes no claim that any proposed new command, tool, guide or endpoint already exists.
