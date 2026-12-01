# Concepts reference

Compatibility: API 1, config 1, protocol 2. Sources: `docs/architecture.md`, `docs/config.md`, `docs/scripts.md`, `docs/packs.md`, `docs/api.md`. Confirm actual CLI help and MCP tool schemas; this reference does not guarantee release availability.

`POST /api/requests` requires text/source, accepts explicit pipeline, optional repo, labels, facts, mode and persistent replay key. An accepted key replays the original acceptance; a rejected key replays rejection. Script start dedupe only suppresses while the earlier chain is active, so it is not that same guarantee.

Facts merge (`null` removes a key); replacement is destructive. Step outputs are addressed as `steps.<id>.outputs.<field>`. A `with` block configures an action; routed input is not automatically that block. CEL conditions are restricted, not arbitrary computation. Whole-value templates preserve object/array types.

Registry precedence is builtin < pack < user < project. Authoring `doc`/raw differs from normalized effective `value`; origins and shadows matter. Actions, event schemas and watcher templates are file-defined, with constrained definition authoring rather than ordinary registry CRUD. Guardrails are a separate family.

Managed triggers are files. Compiled triggers include cron/webhook/watcher-derived engine entries and are read-only; temporary wait bindings have a separate count. A watcher template is not an executing instance. Outbound channel targets include live integration channels and are distinct from channel registry definitions. Webhook ingress has its own listener and verification, not API bearer authentication.

Extensions combine integrations and packs; there is no `/extensions` API. The installed runtime is OpenCode; an SDK interface is not a claim that another runtime is installed. Shell prefix permissions and MCP process access are not OS isolation. No universal dry run, automatic approval or upgrade API is assumed.
