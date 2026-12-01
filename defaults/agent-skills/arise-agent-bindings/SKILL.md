---

name: arise-agent-bindings
description: Configure Arise runtime agents, models, runtime skills and MCP bindings safely. Use for workspace policy, permissions.shell, deprecated tool migration or isolating an execution agent from external administrative skills.
compatibility: Arise API 1, config 1; discover supported OpenCode runtime from installed diagnostics.
---

# Arise agent bindings

## Prerequisites

Read the [bindings reference](references/bindings.md). Check `arise version`, runtime version, CLI help and connected MCP schemas. Identify user/project scope and existing agent authoring doc before mutation.

## Procedure

1. Ask what the runtime worker must read, edit, execute and contact. Separate that worker from the external supervising client. Never auto-bind defaults/agent-skills into a runtime agent.
2. Discover available models via `arise model` or `arise_models {}`. Resolve config agent override → file model → global model. Do not authenticate a provider or spend without separate consent.
3. Draft an agent with workspace `read`, empty `permissions.shell`, explicit runtime skills/MCPs and minimal system instructions. Widen only for approved needs. OpenCode is the supported runtime; verify it is actually available to the daemon.
4. Read each runtime SKILL.md and local MCP command/args or remote URL/headers definition. Skills bind through the runtime skill tool, not appended prompt text. MCP processes and remote services need their own trust review.
5. Migrate deprecated tools into narrowly reviewed `permissions.shell` patterns; never create new tools-first bindings. Avoid blanket interpreters, wildcard shell access and chained commands. Prefix permissions are not a sandbox.
6. Preview exact doc/scope/effects, obtain consent, then save agent/MCP/skill definitions through `arise_registry_save`; agents alone may use a separate `system` field. Keep secret values out of raw documents.
7. Read back the authoring doc and origin, run configuration validation, then request separate consent before a runtime or MCP execution probe.

## Exact mappings

- MCP `arise_registry_list/get/save {kind:"agents"|"skills"|"mcps",...}`: registry operations. Save requires `id,raw,scope` and optional `repo`; get uses `id,repo?`.
- MCP `arise_registry_test {kind:"skills",id,repo?}` parses a skill. Kind `mcps` probes a process/service; kind `agents` may execute or spend. Tests are not universally safe reads.
- `arise config validate` and `arise doctor`: HTTP-backed CLI validation/runtime diagnosis.
- Missing registry CLI or schema names are unavailable; do not invent commands or generic HTTP fallback. Inspect current tool schemas before using newer fields.

## Safety

No automatic approvals, installs, shell broadening or spend. Use secret names/private configuration, never credential literals or model-context keys. Workspace read does not constrain what an allowed subprocess can do. Runtime permission questions are rejected automatically; do not work around this by allowing everything.

## Verification

Verify model availability, registry problems/warnings, exact bindings and absence of unintended admin skills. Check a trusted fake/deterministic fixture before authorized live work; a saved config is not execution proof.

## Recovery

Preserve the previous raw doc and restore only the approved change. Remove a mistaken grant rather than adding broader access. Missing runtimes or unsupported versions require a reported prerequisite, not automatic installation.
