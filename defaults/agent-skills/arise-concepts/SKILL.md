---

name: arise-concepts
description: Explain Arise concepts and choose the correct execution or configuration surface. Use for facts versus outputs, pipelines versus quests, sources and triggers, Extensions, permissions, or inbound versus outbound delivery.
compatibility: Arise API 1, config 1, script protocol 2; version-gated external administration.
---

# Arise concepts

## Prerequisites

Read the [concepts reference](references/concepts.md). Inspect `arise version`, CLI help and connected MCP schemas before mapping an explanation to an operation. These skills supervise Arise externally; do not bind them to runtime agents.

## Procedure

1. Ask which outcome or confusing term the user needs explained. Give one small example, not an assumed software-development workflow.
2. Trace request → route → pipeline → quest → step. A pipeline is a definition; a quest is one durable execution. Submission goes through requests, not a quest-creation endpoint.
3. Separate shared mutable facts from per-step outputs, routed input, action `with` options and templates. YAML declares configuration; scripts compute values.
4. Trace source → event → trigger → action. Routes choose a pipeline for an incoming request; matching triggers fan out and may execute several actions.
5. Contrast inbound authenticated webhooks and outbound send-only channels; distinguish channel configuration files from live channel delivery targets.
6. Contrast an external operator's client with the private OpenCode runtime. Permissions constrain agent tools; guardrails execute checks at lifecycle points. Neither manifest permissions nor script capabilities sandbox a process.
7. Explain Extensions as the combined integrations/packs UI, not a new API family. Integrations own bundled enable state; installed packs distribute locked configuration/scripts.

## Exact mappings

- `arise status` / MCP `arise_status {}` lists quests; `arise show <id>` / `arise_show {id}` inspects one.
- MCP `arise_registry_get {kind:"pipelines",id,repo?}` reads definition authoring and effective data.
- `arise integration list` and `arise pack list` expose the two Extensions owners.
- `arise route test "<text>" --source cli --json` previews route selection but executes configured scripts.
- Missing concepts' named operations are unavailable on that client; use existing named HTTP-backed CLI operations only where present. Do not invent curl/proxy fallbacks.

## Safety

Do not turn an explanation into a mutation, execution, approval or spend. Ask before all such effects. Do not collect secrets or enable automation. Avoid teaching deprecated tools-first bindings or channel receive/routing shorthands.

## Verification

Have the operator identify the intended definition, run, input, effect and authority boundary. Show origin/problems and distinguish complete data from abbreviated legacy text. Do not claim universal JSON or bounded server work.

## Recovery

If installed schema differs, report actual version and the unavailable field/operation; stop rather than silently translate to a different effect. Route rejection is not a failed quest. Missing runtime or provider does not mean deterministic orchestration is broken.
