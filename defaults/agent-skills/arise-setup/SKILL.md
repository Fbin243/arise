---

name: arise-setup
description: Set up and verify Arise for an external supervising agent. Use for first-run onboarding, daemon connection, home and port selection, provider readiness, or connecting an external client.
compatibility: Arise API 1, config 1, script protocol 2; inspect installed CLI help and MCP tool schemas.
---

# Arise setup

## Prerequisites

Read the [setup reference](references/setup.md) before acting. These are external administrative skills, not runtime agent bindings. Record `arise version`, OS, client version and installed command help. Do not infer a released feature from this bundle.

## Procedure

1. Ask for outcome, sample input/output, repo or repo-free scope, budget, approval boundaries and delivery target. Explain the request → route → pipeline → quest → step relationship using arise-concepts.
2. Inspect installation without mutation. Binary users need a verified platform artifact; source users read the package manifest for the supported Bun version. Check the daemon's actual runtime readiness and supported version; file scripts need their interpreter. Installation acceptance requires an agent runtime, recommends OpenCode and one shared supported version across Arise instances, not a per-project runtime. If the installer cannot provision it, report the prerequisite and request separate installation consent. A no-runtime facts smoke is orchestration evidence only. Windows is unsupported. Never install automatically or overwrite personal PATH configuration.
3. Agree on a fresh private verification home before durable configuration. Carry the same `ARISE_HOME`, free loopback `ARISE_PORT` and separate `ARISE_WEBHOOK_PORT` throughout; set `ARISE_TUNNEL=none`. Preserve existing homes. Start only an explicitly authorized, owned daemon with `arise daemon`, recording PID and ports.
4. Use `arise doctor` and `arise config validate`. Minimal health proves liveness only; authenticated reads, registry problems and runtime readiness are separate checkpoints. Do not hide unrelated missing-model or integration failures.
5. Inspect the external client's current MCP tools. Use `arise mcp serve` for supported source/binary stdio, or `bun packages/mcp/src/main.ts` in development. `arise agent connect` defaults to a manual descriptor. For an explicit existing-file OpenCode merge, compare the installed client version with preview's adapter evidence; unsupported versions remain manual. Schema compatibility does not prove runtime compatibility or host reconnect. Inspect `arise agent skills list` and preview an explicit approved destination before installing. Never guess config paths or overwrite another MCP entry.
6. For a deterministic first run, use a fresh home with neither `model` nor `summarizer.model`, no inherited provider model configuration, and cwd outside repositories. With consent, save a `facts.set` pipeline through `arise_registry_save` and inspect it with `arise_registry_get`. Use arise-pipelines to validate and submit explicitly.
7. For later provider work, list with `arise login`, discover with `arise model`, and delegate key/OAuth entry to private dashboard or user-owned interactive input. Provider readiness and explicit spend consent precede any agent execution.
8. Hand off nonsecret version/home/ports, chosen scope, pipeline and exact quest identity. If client reload needs another session, stop with continuation instructions rather than claiming connection success.

## Exact mappings

- `arise doctor`: authenticated daemon doctor report, not a guaranteed full scan.
- `arise init`: HTTP-backed registry initialization; writes only after consent, preserves existing config.
- `arise config validate`: HTTP-backed validation.
- `arise repo list` / MCP `arise_repos {}`: registered repositories; add only with consent using `arise repo add <absolute-path>`.
- `arise status` / MCP `arise_status {}`: quest list, not global STOP state.
- `arise quest "<text>" --pipeline <id>`: explicit request submission; run outside a repository for repo-free verification.

## Safety

No automatic approvals, installs, schedule enablement or provider spend. Never put secrets in prompts, command arguments or client configuration. The API credential has full authority; let local transport acquire it. Default to loopback and never forward credentials to a model-supplied URL. Do not import these skills into Arise with `skills import`: that command is inbound runtime import.

## Verification

Read back the saved authoring doc, scope, origin and problems; inspect the actual quest and the pipeline's declared output facts. Report orchestration separately from model/runtime readiness. Current structured CLI/MCP data preserves full IDs; never use a formatted legacy prefix for mutations. High-risk JSON operations fail closed without trusted authorization; do not evade that gate through another transport.

## Recovery

For mismatched auth/ports/home, stop and reconcile settings without printing tokens. If a required capability is unavailable, stop with the exact local continuation rather than bypassing consent. Preserve failing diagnostics redacted. Global STOP (`arise stop --all`) is not process shutdown; shut down only the daemon this workflow owns. Without advertised upgrade support, consult version-matched manual stop/backup/verified replacement/rollback guidance, never invent an upgrade command.
