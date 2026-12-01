# Pipelines reference

Compatibility: API 1, config 1, protocol 2. Sources: `docs/config.md` (Pipelines, Flow control, Expressions and templates), `docs/recovery.md`, `packages/mcp/src/registry-tools.ts`, `packages/cli/src/main.ts`. Gate operations by installed help and MCP schemas; an offline bundle alone does not establish availability.

Minimal deterministic definition:

```yaml
description: Check local orchestration
steps:
  - id: ready
    uses: facts.set
    with:
      values:
        result: ready
```

Save only to an approved user/project scope. No model/summarizer on the smoke home; no provider calls are needed for this action itself. Read back using the registry, then submit outside a repository with an explicit pipeline. Use structured output for full quest IDs; obtain an unambiguous full ID before changing a quest.

Steps require `id`/`uses`; options go under `with`. `needs` establishes DAG dependencies. `timeout`, `idle`, `maxWait`, `remind` use durations. `retry` accepts max/backoff; `on.fail`, `on.revise`, `on.timeout` have bounded goto controls. Pipeline limits are `maxLoops`, `maxMinutes`, `maxCostUsd`.

Templates read `facts.<key>` and `steps.<id>.outputs.<field>`. `map` uses over/as/maxParallel. `pipeline.call` waits for a child and returns questId/steps/result; stopping or redoing its parent stops active children. `pipeline.start` may omit pipeline to route. `wait` creates durable scoped bindings; `wait.resolve` is only available in those bindings and accepts success/fail. Bound all waits.

The `approval` action receives a message; a waiting decision is not a runtime form reply. `on.cancel` compensation can have effects. Provider work, notifications, script execution and retries each need authority. Missing named CLI/MCP authoring features stay unavailable; there is no arbitrary HTTP/proxy fallback.

## Submission and validation

The named `arise_request_submit` operation accepts full text/source/pipeline/facts/mode/key and other ingress fields, while `arise quest submit --input <json-file|-> --json` carries the full JSON body. Both require a trusted execution approval channel; JSON flags/hash alone cannot authorize. Pipeline test accepts an optional input object; `arise_pipeline_run` accepts facts but still requires repo.

Verify the example with approved save, authoring readback, schema/DAG validation, approved keyed submit, replay of that same key, exact quest completion and bounded observation on isolated no-provider data. This proves deterministic orchestration only, not runtime installation or autonomous instruction following. Sources: `packages/mcp/src/quest-tools.ts`, `packages/mcp/src/registry-tools.ts`, `packages/cli/src/quest-surface-command.ts`.
