# Changelog

## Unreleased

### Breaking changes

- Every new request goes through `POST /api/requests` and `routes:`. `POST /api/quests` is removed (`prompt` is now `text`, `source` is required), `config.pipeline` is removed (the key is rejected; add `routes:` with a final `else: reject`), and `pipeline.start` without `pipeline` is routed. With no routes, a request is rejected with the list of available pipelines. `arise init` writes starter routes.
- Quests still running on a pipeline that no longer exists (for example the removed `intake`) are terminated at startup or when a wait resolves, with reason `pipeline "intake" no longer exists`.
- The `router.mode` fact is gone; pass `mode: "{{ event.mode }}"` in the route's `with`. Project routes are evaluated before user routes.
- Reset public numbering to 1: `configVersion` is optional (omitted means 1), other values are rejected, SDK `API_VERSION` is 1, and packs must support API 1 (`arise: ">=1.0 <2"`). Change existing configuration markers to 1 or remove them. Database migration numbering is unchanged.

- Configuration is strict in every layer, with or without the existing `configVersion: 1` marker. Unsupported keys fail validation with replacement hints instead of being normalized or ignored.
- Removed automatic configuration migration and configuration deprecation warnings. Registry validation responses no longer include `deprecations`.
- Script outcomes, API step statuses, loop counters and graph edges use `revise`, not `changes`. Stored step projections remain compatible at the API boundary.
- Git templates expose only `quest.branch`; core `quest.ref` remains available. Notifier payloads expose `ref` without a duplicate `branch`.
- Notifier event filters match exact event names; use `quest.completed` and `quest.blocked` instead of completion/blocking aliases. `cleared` remains display vocabulary.
- Session operations require a recorded runtime owner; pre-m22 default-runtime fallback is removed.
- The built-in `code` agents have neutral display names (`planner`, `implementer`, `researcher`, `reviewer`, `ci-fixer`) and no `aliases`. The former names no longer resolve in config overrides, `then` actions or scripts; use the agent ids.

### Added

- The `quest.completed` event payload carries `pipeline` and `labels` (additive), so a trigger can `match` on them.

### Fixed

- The built-in `github.merge` is idempotent: re-running it for an already merged pull request succeeds without merging again.
