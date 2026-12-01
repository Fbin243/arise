---

name: arise-pipelines
description: Design, author, validate and explicitly run an Arise pipeline. Use for DAG dependencies, action options, facts and outputs, approvals, child quests, waits, retry loops, budgets or first deterministic workflows.
compatibility: Arise API 1, config 1, protocol 2; inspect installed command and MCP schemas.
---

# Arise pipelines

## Prerequisites

Read the [pipelines reference](references/pipelines.md) and, when agents hand work to each other, the [agent handoff reference](references/agent-handoff.md). Confirm `arise version`, CLI help, MCP schemas and target scope. Ask outcome, sample input/output, repo needs, trusted data/services, budget, failure behavior and human gates. Use arise-agent-bindings or arise-scripts-actions when those dependencies are needed.

## Procedure

1. Propose a small DAG with stable step IDs, `needs`, routed `input`, `with` options and per-step outputs. Independent steps run concurrently. Put computation in scripts, not YAML.
2. Inspect action schemas before selecting `uses`. Bound retries, loops, map concurrency, child calls and waits; include cancellation effects. Place an approval before external effects, not after them.
3. For a first smoke run, choose `facts.set` only on a fresh no-model/no-summarizer home. Do not inherit provider settings: even quest naming can spend.
4. Obtain consent for the exact definition and user/project scope. Save with MCP `arise_registry_save {kind:"pipelines",id,raw,scope,repo?}`; read back with `arise_registry_get`. Project writes need a registered repo. Never edit extracted defaults or immutable pack files.
5. Run `arise config validate`, inspect relevant problems, and use `arise_registry_test {kind:"pipelines",id,repo?}` for validation/DAG. Do not generalize that guarantee to other registry tests.
6. Preview routing only if needed with `arise route test "<text>" --pipeline <id> --json`; obtain execution consent because filter/route scripts may run.
7. Ask before actual execution. Prefer advertised `arise_request_submit {text,source,pipeline,key,facts?}` or `arise quest submit --input <json-file|-> --json` for full ingress. JSON cannot approve execution by itself; use a trusted approval channel or stop. The convenience `arise quest "<text>" --pipeline <id>` remains available. Use cwd outside repositories for repo-free work. Use arise-quests for observation and human waits.

## Exact mappings

- Definition list/read/write: `arise_registry_list/get/save`, kind `pipelines`.
- Validate: `arise config validate [path]`; path is daemon-side.
- DAG: `arise_registry_test {kind:"pipelines",id,repo?,input?}`; trusted authorization is required even for a validation-only pipeline test.
- `arise_pipeline_run {id,repo,prompt,facts?}` requires repo; it is not a repo-free/full-ingress substitute.
- `arise_request_submit` carries explicit pipeline, facts, key and the full request body. `arise_start_quest` still has no pipeline argument. If these newer operations are absent from installed help/schema, report unavailable rather than inventing flags or curl.

## Safety

No automatic approval, replay, publication, install or provider spend. There is no universal side-effect-free pipeline dry run. Budget estimates depend on provider usage and are not provider-side hard caps. Never put credentials in definitions or chat.

## Verification

Verify authoring doc, effective origin, enabled state, DAG and relevant validation errors. Then inspect actual quest completion, outputs/facts and intended delivery. Report abbreviated IDs, missing costs or unrelated registry failures honestly.

## Recovery

Preserve the previous authoring document before replacement. On failure, inspect the exact step and external effects before retry. Do not skip/goto/restart from the beginning to make a status look green; those require explicit replay consent.
