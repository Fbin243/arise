# Changelog

## Unreleased

### Breaking changes

- Reset public numbering to 1: `configVersion` is optional (omitted means 1), other values are rejected, SDK `API_VERSION` is 1, and packs must support API 1 (`arise: ">=1.0 <2"`). Change existing configuration markers to 1 or remove them. Database migration numbering is unchanged.

- Configuration is strict in every layer, with or without the existing `configVersion: 1` marker. Unsupported keys fail validation with replacement hints instead of being normalized or ignored.
- Removed automatic configuration migration and configuration deprecation warnings. Registry validation responses no longer include `deprecations`.
- Script outcomes, API step statuses, loop counters and graph edges use `revise`, not `changes`. Stored step projections remain compatible at the API boundary.
- Git templates expose only `quest.branch`; core `quest.ref` remains available. Notifier payloads expose `ref` without a duplicate `branch`.
- Notifier event filters match exact event names; use `quest.completed` and `quest.blocked` instead of completion/blocking aliases. `cleared` remains display vocabulary.
- Session operations require a recorded runtime owner; pre-m22 default-runtime fallback is removed.
