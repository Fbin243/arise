# Arise — plan v2 (generic platform)

Status: draft for review. Supersedes the v1 plan (plan → research → implement → verify → review → MR → CI → merge), which stays in git history.

Arise is a generic, project-agnostic orchestrator over the OpenCode coding agent. The built-in coding pipeline becomes one default pipeline among many. Anything specific to a person, a company or a toolchain lives on the user's machine and never in this repo.

## Goals

1. Pipelines are data: ordered or parallel steps defined in YAML, editable from the dashboard, with no code change to add, remove or reorder a step.
2. Every step binds its own agent, skills, tools, MCP servers and watchers. These are separate concepts with separate registries.
3. The repo ships generic defaults only: default bots, default pipeline, default tools. Everything else is user-defined and local.
4. The dashboard becomes a management console (Hermes style), with Kanban as one tab.
5. Behaviour of the existing quest flow stays identical when the default pipeline is used.

## Non-goals

- No migration of the old GitLab-based arise concepts (shadows, sensors, gates, raids, chronicle, leveling, inventory, dungeon queue). They are dropped, not ported.
- No repo-hosted skills, agents, MCP definitions or pipelines beyond the generic defaults.
- No new hosted service. Everything runs on loopback.

## Vocabulary

| Term     | Meaning                                                                                                         |
| -------- | --------------------------------------------------------------------------------------------------------------- |
| Quest    | one unit of work run through a pipeline (unchanged)                                                             |
| Pipeline | named definition of steps and how they connect                                                                  |
| Step     | one node of a pipeline                                                                                          |
| Bot      | an agent definition: role, model, prompt, access, defaults                                                      |
| Skill    | a `SKILL.md` folder an agent can load                                                                           |
| Tool     | a callable capability: shell command, script or built-in                                                        |
| MCP      | a configured MCP server                                                                                         |
| Watcher  | step-level wait for an external event (CI result, review comment, deploy status). Replaces the word "listener". |
| Trigger  | pipeline-level start condition (webhook, schedule, manual, inbound message). Plugins provide triggers.          |
| Plugin   | optional attachable package (Telegram today) that contributes notifiers, triggers, watchers or dashboard tabs   |

## Pipeline model: DAG

A pipeline is a DAG of steps. Independent steps run in parallel; a step runs when every `needs` entry has finished.

```yaml
pipelines:
  code-quest:
    description: Plan, implement, verify, review, open PR, wait for CI, merge
    trigger: manual
    steps:
      plan:
        kind: agent
        bot: planner
        gate: plan-approval
      implement:
        kind: agent
        bot: implementer
        needs: [plan]
      verify:
        kind: verify
        needs: [implement]
        on: { fail: { goto: implement, bot: implementer, maxLoops: 3 } }
      review:
        kind: agent
        bot: reviewer
        needs: [verify]
        on: { changes: { goto: implement, maxLoops: 3 } }
      pr:
        kind: vcs.open-pr
        needs: [review]
      ci:
        kind: wait
        needs: [pr]
        watchers: [ci-status, review-comments]
        on: { fail: { goto: ci-fix } }
      ci-fix:
        kind: agent
        bot: ci-fixer
        onlyVia: ci
      merge:
        kind: vcs.merge
        needs: [ci]
        policy: default
```

### Step contract

```yaml
<id>:
  kind: agent | verify | shell | vcs.open-pr | vcs.merge | approval | wait | notify | pipeline
  needs: [stepId]
  when: <expression over quest facts>
  bot: <bot id>
  skills: [skillId]
  tools: [toolId]
  mcps: [mcpId]
  watchers: [watcherId]
  gate: <approval gate id>
  retry: { max: 2, backoffSec: 30 }
  timeoutMin: 30
  budget: { maxUsd: 2 }
  on:
    success: { goto: stepId }
    fail: { goto: stepId, maxLoops: 3 }
    changes: { goto: stepId, maxLoops: 3 }
  with: { ...kind specific options }
```

Rules:

- A step may only reference bots, skills, tools, MCPs and watchers that exist in the resolved registry. Validation happens at load time and in the dashboard editor.
- Loops (`goto` to an earlier step) must carry `maxLoops`; the validator rejects unbounded cycles.
- `kind: pipeline` runs another pipeline as a sub-quest, enabling composition.
- Global limits (concurrency, minutes, cost per quest, cost per day, STOP file) still apply across all pipelines.

### Step kinds are ports, not code paths

The engine knows only the generic `StepKind` interface:

```ts
interface StepKind<Opts> {
  id: string;
  schema: ZodType<Opts>;
  run(ctx: StepContext, step: ResolvedStep<Opts>): Promise<StepOutcome>;
}
type StepOutcome = { kind: "success" | "fail" | "changes" | "wait" | "needs_human"; detail?: string };
```

Built-in kinds map onto the existing ports (`runtime`, `workspace`, `vcs`, `verify`, `notifier`). A plugin can register more kinds.

### Quest state

- `quests.stage` becomes the id of the active step(s); display stages come from the pipeline definition instead of a hardcoded list.
- New `quest_steps` table: one row per step execution (status, attempt, started/finished, outcome, cost, session id). Existing tables keep their meaning.
- Display status is still derived at read time and never stored.
- Migrations stay append-only. Existing quests are backfilled to pipeline `code-quest` with steps inferred from their stage.

## Registries

Four registries share one shape: `id`, `source` (`builtin` | `user` | `project`), `enabled`, definition.

| Registry  | Defined as                                               | Notes                                                                              |
| --------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Bots      | `bots/<id>.yaml` + optional `bots/<id>.md` system prompt | role, model, access (`read-only` or `worktree-write`), default skills, tools, mcps |
| Skills    | `skills/<id>/SKILL.md`                                   | same layout OpenCode uses                                                          |
| Tools     | `tools/<id>.yaml`                                        | `shell` (command template, input schema, env allowlist) or `script`                |
| MCPs      | `mcps/<id>.yaml`                                         | stdio or HTTP/SSE, env refs by name only, never values                             |
| Watchers  | `watchers/<id>.yaml`                                     | `source` (provided by a VCS adapter or plugin), selector, ttl, what event it emits |
| Pipelines | `pipelines/<id>.yaml`                                    | as above                                                                           |

A bot's lists are defaults; a step may add or restrict (`skills`, `tools`, `mcps` on the step override the bot). The runtime adapter materializes the resolved set into the OpenCode session (agent config, skills path, MCP list) so the same step always runs with a deterministic capability set.

### Default bots (shipped in the repo)

| Bot                 | Role                              | Model  | Access         | Used by default in |
| ------------------- | --------------------------------- | ------ | -------------- | ------------------ |
| planner (bellion)   | plans, asks grill questions       | opus   | read-only      | `plan`             |
| researcher (jima)   | web and docs research for planner | haiku  | read-only      | planner sub-calls  |
| implementer (igris) | writes code in the worktree       | sonnet | worktree-write | `implement`, fixes |
| reviewer (tusk)     | reviews diff, verdict             | opus   | read-only      | `review`           |
| ci-fixer (beru)     | fixes CI failures                 | sonnet | worktree-write | `ci-fix`           |

Defaults are plain generic files under `defaults/` in the repo. The Bots tab lists them with a `builtin` badge; they can be disabled or overridden but not deleted.

### Default watchers (generic, GitHub based)

`ci-status`, `review-comments`, `pr-merged`, `deployment-status`. Each is implemented by a VCS adapter. Other sources (for example another forge or a chat mention) arrive as plugin- or user-provided watchers.

## Where things live

| Location            | Content                                                                                                          | In git?                                                                |
| ------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| repo `defaults/`    | generic default bots, pipeline, tools, watchers                                                                  | yes                                                                    |
| `~/.arise/`         | user global: `config.yaml`, `.env`, `bots/`, `skills/`, `tools/`, `mcps/`, `watchers/`, `pipelines/`, `plugins/` | never                                                                  |
| `<project>/.arise/` | project override of any registry plus `config.yaml`                                                              | the user's own project decides; arise never writes into the arise repo |

Resolution order, last wins: `defaults/` → `~/.arise/` → `<project>/.arise/`.

### Hard separation rule

- Anything user-defined is written only under `~/.arise/` or the project's `.arise/`. The daemon and dashboard refuse to write registries into the arise source tree.
- `.gitignore` in the repo lists `.arise/`, `shadows/`, `skills/`, `local/`, `*.local.yaml`. A pre-commit check fails if a tracked file path matches those or contains a configured denylist pattern (`~/.arise/denylist.txt`, local only, for names the user never wants to leak: company names, internal hosts).
- CI repeats the check on pushes to GitHub.
- No example or doc in the repo mentions a consumer project (existing rule in `AGENTS.md`).

## Old skills

The 8 skills of the previous arise (`code-review`, `execute-jira`, `git-commit`, `merge-request`, `opensearch-alert`, `ready-for-testing`, `repo-management`, `send-teams-msg`) are specific to a private environment, so they are copied to `~/.arise/skills/` and never enter this repo. They show up in the Skills tab with a `user` badge and can be attached to any bot or step. Paths that point at the old arise layout (`arise inventory`, `shadows/…`) are rewritten once during the copy. A local `arise skills import <dir>` command does the copy and prints the rewrites for review.

## Dashboard: management console

Sidebar navigation, deep-linkable routes, project switcher in the header (like Hermes' profile switcher), a banner when a non-default scope is selected.

| Tab       | Purpose                                                                             | Backed by                            |
| --------- | ----------------------------------------------------------------------------------- | ------------------------------------ |
| Quests    | Kanban lanes, quest timeline, steer, controls (today's UI, kept)                    | quests, quest_steps                  |
| Pipelines | list, visual DAG, YAML editor with live validation, run now, duplicate              | pipelines registry                   |
| Bots      | default and user bots, edit model, prompt, access, defaults; enable/disable         | bots registry                        |
| Skills    | browse, enable, edit `SKILL.md`, attach to bots, import from folder                 | skills registry                      |
| Tools     | shell/script tools, test-run, input schema                                          | tools registry                       |
| MCP       | add stdio/HTTP servers, enable, test connection and list tools                      | mcps registry                        |
| Watchers  | watchers, ttl, matches, last event; triggers per pipeline                           | watchers registry                    |
| Sessions  | every OpenCode session by quest, step and bot; search; transcript viewer (existing) | transcript port                      |
| Analytics | cost and tokens by day, bot, model, pipeline                                        | costs                                |
| Logs      | daemon and engine logs with level filter and tail                                   | log files                            |
| Schedules | cron triggers that start a pipeline with a prompt                                   | scheduler (croner, already in stack) |
| Config    | schema-driven form for `config.yaml` (limits, merge policy, plan mode, notify)      | config schema                        |
| Keys      | `.env` editor, values redacted, never returned in full                              | `~/.arise/.env`                      |
| Plugins   | enable/disable, required env, status, plugin tabs                                   | plugin host (exists)                 |

API pattern for every registry tab: `GET /api/<registry>`, `GET/PUT/DELETE /api/<registry>/:id`, `POST /api/<registry>/:id/test`. Writes go through one `registry.save` path that validates, writes the file under the user's `.arise/`, and hot-reloads. The Config tab is generated from the Zod schema so new config keys appear without UI work.

## Package layout

```
packages/core         domain, config schema, registries (types, resolve, validate), pipeline engine, step kind interface, store
packages/adapters     opencode runtime, git workspace, shell verify, github vcs, step kinds that need IO
packages/server       daemon, REST, SSE, webhooks, tunnel, scheduler, registry loaders, hot reload
packages/dashboard    console UI
packages/cli          thin HTTP client (new: pipelines, bots, skills, mcp, tools, watchers, schedule subcommands)
packages/mcp          MCP server (new tools for the registries)
packages/plugin-telegram  unchanged contract, plus optional triggers/watchers
defaults/             generic bots, pipelines, tools, watchers (data only)
```

Layering rules from `AGENTS.md` are unchanged: core imports nothing from adapters/server/cli/dashboard; adapters import only core; server imports core and adapters; cli talks over HTTP only.

## Phases

Each phase ends green on `bun run check` and keeps the default pipeline behaviour identical. Status per phase is in brackets.

1. **[done] Core: registries and config.** Zod schemas for bot, skill, tool, mcp, watcher, pipeline; layered resolver (`defaults` → user → project); load-time validation; move the five hardcoded agents to `defaults/bots`. Tests for resolution and validation.
2. **[done] Core: pipeline engine.** Step kinds `agent`, `verify`, `shell`, `vcs.open-pr`, `vcs.merge`, `approval`, `wait`, `notify`; DAG scheduler, bounded loops, outcomes, `quest_steps` migration. Rewrite `Pipeline` so `defaults/pipelines/code-quest.yaml` reproduces today's flow. Existing pipeline tests must pass unchanged, plus new DAG tests.
3. **[done] Runtime binding.** Materialize resolved bot, skills, tools and MCPs into each OpenCode session; per-step overrides; watcher framework with GitHub-backed defaults; triggers (manual, webhook, schedule).
4. **[done] Server API.** Registry CRUD, test endpoints, hot reload, scheduler, config schema endpoint, logs and analytics endpoints, write-location guard.
5. **[done] Dashboard console.** Router + sidebar shell, then tabs in this order: Pipelines, Bots, Skills, MCP, Tools, Watchers, Sessions, Analytics, Logs, Schedules, Config, Keys, Plugins. Quests tab keeps current behaviour.
6. **[done] Local separation and import.** `.gitignore`, denylist pre-commit and CI check, `arise skills import`, copy the 8 old skills to `~/.arise/skills/`, docs rewrite (`setup.md`, `AGENTS.md` additions).
7. **[done] Cleanup.** Remove dead hardcoded agent names from `core`, `derive.ts` stage list, dashboard `STAGES`; update `README.md`, `examples/`. Display status now also uses `quest_steps`: an `approval` step in `wait` shows `awaiting_approval` (lane `needs_you`) and a pipeline whose steps all succeeded is `cleared` even without a `vcs.merge` step. `examples/pipelines/` and `examples/triggers/` are validated by a test.

Deferred, with reasons:

- `kind: pipeline` (sub-pipelines): needs a parent/child quest model and result propagation; the validator rejects it with a clear message.
- Step `retry` (`max`, `backoffSec`) and `timeoutMin`: need per-step timers that survive daemon restarts and interact with watcher re-polling; the schema ignores them today. Use `on.fail` loops with `maxLoops` instead.
- Step `when`, `gate`, `budget` and `on.success`: not in the schema yet; the default pipeline does not need them.

## Risks and decisions to confirm

- **DAG vs simple flow.** Decided: only one `worktree-write` step runs at a time per quest; parallelism applies to read-only steps (for example several reviewers or researchers).
- **Bot ids.** Decided: ids are role names (`planner`, `researcher`, `implementer`, `reviewer`, `ci-fixer`); the Solo Leveling names (`bellion`, `jima`, `igris`, `tusk`, `beru`) are display names. Old ids in existing project configs and model overrides are accepted as aliases.
- **Gates** (`plan-approval`, merge approval) stay modelled as `approval` steps/gates rather than special cases; the planning Q&A protocol becomes the `plan` step's behaviour.
- **Migration of in-flight quests.** Backfill is best effort; the daemon refuses to start the new engine while quests are mid-step unless `arise migrate` was run.
- **Denylist** is local-only by design, so it protects only users who populate it; the structural rule (user data lives outside the tree) is the real guard.
- **Naming.** Decided: "Watchers" for step-level waits and "Triggers" for pipeline starts.
- **Step bindings.** Decided: step `skills`, `tools` and `mcps` are added to the bot's defaults (union, bot order first, duplicates dropped); a step cannot remove a bot default. The runtime renders the bot system prompt, skill bodies and tool commands into the session's system preamble, attaches MCPs to the worktree location through OpenCode's MCP API (env and header values are names of daemon env vars), and keeps the read-only porcelain guard driven by the bot's `access`.
- **Watcher semantics.** Decided: a `wait` step succeeds when every watcher reports `fired`, fails (and follows `on.fail`) when any reports `failed`, otherwise waits. Watcher events become idempotent nudges (`ci:<sha>`, `review:<sha>`, `conflict:<sha>`) drained by the step's `with.fixers`. `review-comments` is informational by default (`block: false`) so the default `code-quest` keeps merging on green CI as before. Waiting steps are re-polled at the smallest `intervalSec` of their watchers.
- **Triggers.** Decided: `triggers/<id>.yaml` with `kind: manual|webhook|schedule`. Schedule triggers apply to a repo when defined in its `.arise/` or when `repo` matches; webhook triggers apply to the repo that sent the event. Cron is evaluated with croner on a 15 s tick without catch-up of missed runs.
- **Kind validation.** Decided: unknown step or watcher kinds are tolerated at daemon load (plugins register kinds after startup) and rejected on every API save and test; at runtime an unknown kind blocks the quest.

## Acceptance

- Default `code-quest` reproduces the current end-to-end behaviour on the sandbox repo.
- A user can, from the dashboard only, create a new bot, attach a skill and an MCP, add a step to a pipeline, and run it, with no file edited inside the arise repo.
- `git status` in the arise repo is clean after all of the above.
- A grep of the tracked tree for the user's denylist returns nothing.
