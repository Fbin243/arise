---

name: arise-scripts-actions
description: Author and test Arise file scripts, reusable actions and event schemas. Use for protocol 2 envelopes, action capabilities, outputs, interpreters, timeouts, state or shell versus structured execution.
compatibility: Arise API 1, config 1, script protocol 2 only.
---

# Arise scripts and actions

## Prerequisites

Read the [script protocol reference](references/protocol.md). Confirm `arise version`, script command help, daemon-side interpreter and approved target root. Review executable content before testing. Use only protocol 2; no version selector exists.

## Procedure

1. Choose the actual surface: step, cron, webhook, notify, watch, guardrail or route. Select a file script for structured I/O; shell commands have no JSON stdin/stdout protocol.
2. Keep YAML declarative and computation in a script. Store user scripts under the approved home/project `scripts/`, never in application source or immutable packs. Use advertised constrained script-file authoring with explicit scope and basename ID; nested paths are unsupported. Save does not execute. Read back and validate before a separately approved execution test.
3. Define input and result against the chosen kind. Write one JSON object to stdout, diagnostics to stderr, bounded output and explicit timeout. Distinguish success/fail/revise/wait/retry/halt from internal process statuses.
4. For a reusable `actions/<namespace.name>.yaml`, define run/with/outputs object schemas. Declare only needed facts/events/channels/kernel capabilities. Review kernel as expanded authority, not an implementation convenience.
5. For `events/<id>.yaml`, define an object `schema`, optional dotted `key` and description. Use custom event names appropriately and inspect source/trigger/action consumers.
6. After execution consent, create a nonsecret input fixture on the CLI machine and run `arise script test <file> --kind <kind> --input <input.json>`. The script resolves on the daemon; a local input path is not a daemon script path.
7. After separate consent, test the intended pipeline/automation with isolated data; script parsing alone does not prove effects or schema behavior.

## Exact mappings

- `arise script test report.py --kind step --input input.json`: HTTP-backed process execution/parser test.
- Optional `--repo <registered-repo>`, repeatable `--arg <value>`, `--env <name>` or secret-reference mapping are available; inspect help before additional flags.
- MCP `arise_script_test` executes the parser test with kind-specific input. `arise_script_file_save {id,content,executable,scope,repo?}` authors a basename script. `arise_definition_save {kind:"actions"|"events",id,raw,scope,repo?}` authors declarations, not ordinary registry CRUD. If these named tools are unavailable, stop rather than use curl/proxy or storage imports.
- `arise config validate [path]` validates declarations, not the script's external behavior.

## Safety

Scripts run unsandboxed with daemon privileges. No automatic installs, live service access, approvals or spend. Environment names/references only, never literal secrets in YAML, inputs or chat. Tests, route previews and capability declarations are not sandboxes.

## Verification

Verify protocol 2 framing for each chosen kind, parsed result, outcome, required outputs, missing-capability failures and intended effects separately. Use trusted isolated fixtures and avoid live providers. Report parser-only evidence honestly.

## Recovery

On text instead of JSON, inspect stdout contamination, truncation and object shape. On timeout/nonzero exit, inspect redacted stderr and interpreter paths before retry. Preserve state before resetting it; do not replay external effects automatically.
