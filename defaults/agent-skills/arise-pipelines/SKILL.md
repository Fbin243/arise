---

name: arise-pipelines
description: Design, author, validate and explicitly run an Arise pipeline. Use for DAG dependencies, action options, facts and outputs, approvals, child quests, waits, retry loops, budgets or first deterministic workflows.
compatibility: Arise API 1, config 1, protocol 2; inspect installed command and MCP schemas.
---

# Arise pipelines

## Prerequisites

Read the [pipelines reference](references/pipelines.md), the [agent permissions reference](references/agent-permissions.md) and, when agents hand work to each other, the [agent handoff reference](references/agent-handoff.md). Confirm `arise version`, CLI help, MCP schemas and target scope. Ask outcome, sample input/output, repo needs, trusted data/services, budget, failure behavior and human gates. Use arise-agent-bindings or arise-scripts-actions when those dependencies are needed.

## Infrastructure preflight

Before saving or enabling any pipeline, prove that every tool, runtime and service its steps need is reachable from the daemon, not only from your shell. The daemon and its script and verify steps run with the daemon's own environment, which can differ from an interactive terminal.

1. List every executable the steps call: verify commands, `script` and `shell` steps, git hooks the agents trigger, package managers, MCP commands and CLIs such as `gh`.
2. Resolve each one with the daemon's `PATH` and working directory, for example through a throwaway `shell` step or `arise doctor`; a hit in your own shell does not count. Record absolute paths when a tool lives outside the default `PATH`.
3. Check credentials and services the same way: authenticated CLIs, model providers and agents, MCP servers, network reachability, CI runners online when the pipeline waits on CI.
4. Measure the slowest command against the step and command timeouts, including fixed limits in actions; leave at least 50% headroom or split the command.
5. Add a first `preflight` script step that repeats these checks at run time and halts with a clear message when something is missing, so an environment problem never loops back into an agent step that cannot fix it.
6. Report each dependency as ok or missing before asking for consent to save or enable. Do not save, enable or schedule the pipeline while any dependency is missing; fix it or ask the user.

## Procedure

1. Propose a small DAG with stable step IDs, `needs`, routed `input`, `with` options and per-step outputs. Independent steps run concurrently. Put computation in scripts, not YAML.
2. Inspect action schemas before selecting `uses`. Bound retries, loops, map concurrency, child calls and waits; include cancellation effects. Place an approval before external effects, not after them.
3. For a first smoke run, choose `facts.set` only on a fresh no-model/no-summarizer home. Do not inherit provider settings: even quest naming can spend.
4. Obtain consent for the exact definition and user/project scope. Save with MCP `arise_registry_save {kind:"pipelines",id,raw,scope,repo?}`; read back with `arise_registry_get`. Project writes need a registered repo. Never edit extracted defaults or immutable pack files.
5. Run `arise config validate`, inspect relevant problems, and use `arise_registry_test {kind:"pipelines",id,repo?}` for validation/DAG. Do not generalize that guarantee to other registry tests.
6. Preview routing only if needed with `arise route test "<text>" --pipeline <id> --json`; obtain execution consent because filter/route scripts may run.
7. Ask before actual execution. Prefer advertised `arise_request_submit {text,source,pipeline,key,facts?}` or `arise quest submit --input <json-file|-> --json` for full ingress. Neither waits for any approval, so the user's go-ahead is the only gate. The convenience `arise quest "<text>" --pipeline <id>` remains available. Use cwd outside repositories for repo-free work. Use arise-quests for observation and human waits.

## Exact mappings

- Definition list/read/write: `arise_registry_list/get/save`, kind `pipelines`.
- Validate: `arise config validate [path]`; path is daemon-side.
- DAG: `arise_registry_test {kind:"pipelines",id,repo?,input?}`; a pipeline test can execute configured scripts, so ask first.
- `arise_pipeline_run {id,repo,prompt,facts?}` requires repo; it is not a repo-free/full-ingress substitute.
- `arise_request_submit` carries explicit pipeline, facts, key and the full request body. `arise_start_quest` still has no pipeline argument. If these newer operations are absent from installed help/schema, report unavailable rather than inventing flags or curl.

## Safety

No automatic approval, replay, publication, install or provider spend. There is no universal side-effect-free pipeline dry run. Budget estimates depend on provider usage and are not provider-side hard caps. Never put credentials in definitions or chat.

## Verification

Verify authoring doc, effective origin, enabled state, DAG and relevant validation errors. Then inspect actual quest completion, outputs/facts and intended delivery. Report abbreviated IDs, missing costs or unrelated registry failures honestly.

## Recovery

Preserve the previous authoring document before replacement. On failure, inspect the exact step and external effects before retry. Do not skip/goto/restart from the beginning to make a status look green; those require explicit replay consent.
