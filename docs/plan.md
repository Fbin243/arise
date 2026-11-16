# Arise — canonical plan

Status: approved (grilling complete). Reusable, project-agnostic orchestrator over the OpenCode coding agent.
Pipeline: plan → research → implement → verify → review → MR → CI → merge → post-merge deploy check.

## Boundaries

- Repo `Fbin243/arise` (private), cloned at `~/code/arise`. Never references any consumer project.
- Per-project `.arise/config.yaml`; register with `arise repo add <path>`. Machine data in `~/.arise/`.
- Sandbox repo `Fbin243/arise-sandbox` must pass E2E before any real project adopts arise.
- Anthropic models only (configurable per agent).

## Architecture

- `arise daemon` on 127.0.0.1 (Hono REST + SSE). CLI is a thin HTTP client.
- OBSERVE (webhooks, 10-min reconcile, OpenCode SDK events) → UPDATE durable facts in SQLite via a single `lifecycle` write path → DERIVE display status at read time (never stored).
- CDC: SQLite triggers → `change_log` → poller → SSE / Telegram.
- Nudge engine: CI failure → beru; review comments, merge conflicts → igris. Messages queue while agent busy, batched, idempotency keys.
- Ports/adapters: adapters are leaves (runtime, vcs, ci, notifier, research).
- Failed probe is not death. Never force-delete dirty worktrees. Never edit old migrations.
- Display status precedence: cleared/terminated > needs_input (penalty zone) > PR pipeline (ci_failed, changes_requested, conflict, mergeable…) > working > idle.

## Agents (LLM, run inside OpenCode; config generated from `.arise/config.yaml`)

| name    | role        | model                       | access                                                                 |
| ------- | ----------- | --------------------------- | ---------------------------------------------------------------------- |
| bellion | planner     | anthropic/claude-opus-5-5   | read-only                                                              |
| jima    | researcher  | anthropic/claude-haiku-5-5  | read-only; ChatGPT web via chrome-devtools, fallback Claude web search |
| igris   | implementer | anthropic/claude-sonnet-5-5 | write in worktree + shell                                              |
| tusk    | reviewer    | anthropic/claude-opus-5-5   | read-only; reports `arise/review` check                                |
| beru    | ci-fixer    | anthropic/claude-sonnet-5-5 | write in worktree                                                      |

Code components: `dispatcher` (System), `verify` (Iron; Haiku summarizes logs), `release` (Kaisel).
Projects may rename via `role` and add custom agents bound to a pipeline step.
Vocabulary: task=quest, needs-human=penalty zone, merged=quest cleared, retry=re-arise.

## Planning gate

Bellion reads the code, then replies with `QUESTIONS:` (numbered, each with a `Recommended:` line), `RESEARCH:` lines for jima, or `PLAN:`. Questions park the quest as awaiting answers; a plan parks it as awaiting plan approval; igris starts only after approval (except `plan.mode: direct`). One bellion session spans all rounds. Waiting time is excluded from the time limit; restarts resume the wait. The approved plan goes into the PR description.

## Safety

- Auto-merge only if CI green + tusk approve + verify pass + diff ≤ 400 lines + no protected paths; else penalty zone.
- Max 2 concurrent quests; Playwright/build serialized. Per quest: 3 fix loops, 60 min, $5. Global $20/day. Global STOP file.
- Rebase on main before merge; igris one conflict attempt; never force-push main.
- Post-merge deploy failure → revert PR (not auto-merged), Telegram alert, status failed-post-merge.
- Secrets in `~/.arise/.env` (0600); agents get allowlisted env only.
- Webhooks HMAC-verified, deduped by delivery ID; tunnel exposes only `/webhooks/*`; dashboard on loopback, strict Origin check; Telegram accepts only the owner chat ID.
- Never auto production deploy or real data migrations.

## UI / notify

- Kanban lanes: Working / Needs you / In review-CI / Ready to merge / Quest cleared; Needs you on top. Quest timeline with cost/time per step, live agent stream, steer box, "Open in OpenCode". No PTY, no mobile app.
- Telegram (Vietnamese) with approve/reject/stop; everything else English.

## Stack

Node 22+, pnpm workspace (core, cli, server, dashboard, adapters), Hono, Drizzle + better-sqlite3, croner, Octokit, grammY, simple-git, execa, p-queue, c12 + Zod, citty, pino, Vite + React + shadcn + TanStack, Vitest, `@opencode/client` (connects to the local OpenCode background service; all models, including Haiku helpers, run through the OpenCode Anthropic login; no API key).

## Build order

1. core (domain, config, SQLite, lifecycle, derive, budget, merge policy, dispatcher) — done
2. GitHub / CI adapters, release — done
3. webhooks, cron, tunnel — done
4. dashboard — done (plain CSS, no shadcn)
5. Telegram — done (adapter wired in daemon)
6. container — Dockerfile and compose written; image build not yet verified
7. post-merge check — done (deployment_status webhook opens a revert PR)
8. live E2E on arise-sandbox — done (quest cleared, PR #1 merged, $0.13)

## Tests / acceptance

Unit (lifecycle, merge policy, budget, reconcile, webhook signature); integration with fake runtime + fake GitHub; E2E on arise-sandbox. Acceptance: a real small quest on the first consumer reaches quest cleared with correct dashboard timeline and cost.
