# Upgrade contract and boundaries

Compatibility: API 1 and upgrade protocol 1. Read current capability and installation metadata rather than assuming support from a command name. Scripts remain protocol 2.

Sources: `docs/upgrading.md`, `packages/server/src/http/routes-upgrade.ts`, `packages/server/src/http/routes-upgrade-operations.ts`, `packages/server/src/upgrade/coordinator.ts`, `packages/client/src/surface-upgrade.ts`.

## Review and apply

Check accepts `channel: stable|prerelease` and optional refresh. Inspection accepts only optional target, channel and preview. Preview returns no apply token. Applicable non-preview inspection can return `token` and `digest`; apply accepts exactly `inspectionToken`, `confirm`, and `idempotencyKey`. Preserve the chosen key across uncertainty. No force, arbitrary path, command, URL, unsigned release or downgrade option exists.

Discovery and inspection need explicit network authority. Apply and cancellation need a separate trusted content/origin-bound approval. Default MCP and JSON CLI fail closed without that channel. Server digest confirmation is not user authentication.

## Observations

Read the exact accepted operation ID. Bounded observation accepts a nonnegative safe integer `after`, at most 200 frames and a deadline up to 30 seconds. Native `upgrade` events contain journal sequence numbers. Native `snapshot` events replace missing or ahead-cursor history with an operation view. Record the sequence from the payload, distinguish snapshot from replay, and never infer success from stream closure.

## Unsupported and interrupted maintenance

Availability of the version contract is separate from installation eligibility, release availability, signer trust, compatibility, backup readiness and actual apply permission. Preserve every native blocker. After restart, verify the reviewed target version and build before reporting success.

Backups have a declared scope and do not undo external side effects. Recovery requires the fixed operation, owned home, durable journal and process evidence. Irreversible commit/resume intent can prohibit destructive restore. Hand off native recovery guidance; never invoke internal worker controls as a substitute.
