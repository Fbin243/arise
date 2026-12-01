---

name: arise-upgrade
description: Guide a reviewed Arise daemon upgrade, inspect release and installation blockers, follow an existing upgrade operation, or diagnose a failed upgrade without bypassing signing, approvals or recovery safeguards. Use for update checks, upgrade previews, maintenance, cancellation and rollback questions.
compatibility: Arise API 1 with upgrade protocol 1; discover actual daemon capabilities and CLI help before acting.
---

# Reviewed daemon upgrades

## Prerequisites

Read [upgrade safety and operations](references/upgrading.md). Inspect CLI help and MCP capabilities first. Read `arise_daemon_version` or `arise upgrade version --json` to identify the daemon, not merely the operator executable. If the upgrade contract is unavailable or unsupported, stop and provide manual maintenance guidance; never install or start another daemon to make it appear supported.

## Procedure

1. Ask which daemon and target the user intends to upgrade, their downtime window, backup expectations and permitted external discovery. Preserve the selected daemon origin, home and runtime prerequisite.
2. Obtain trusted approval before release discovery or inspection: these can contact the release source or download metadata. Check the channel and inspect the exact target with `preview:true` first.
3. Explain native blockers, warnings, current/target build, backup scope and rollback limits. A source installation, unknown signer or unsupported platform is a stop condition, not an invitation to force an update.
4. After approval, inspect without preview to obtain a short-lived content-bound token and digest. Ask separately for trusted authorization of the exact apply body. Send the returned token as `inspectionToken`, the returned digest as `confirm`, and one deliberate `idempotencyKey`.
5. Record the accepted full operation ID. Read that operation or observe bounded events. After a lost acknowledgement, report uncertainty and preserve the original key; do not automatically retry or generate a second upgrade.
6. Treat terminal outcome and reconnected daemon identity as separate evidence. A disconnected stream, public health response or old CLI version cannot prove success.

## Exact mappings

MCP: `arise_upgrade_check`, `arise_upgrade_inspect`, `arise_upgrade_apply`, `arise_upgrade_operation_get`, `arise_upgrade_operation_cancel`, `arise_upgrade_events_observe`.

CLI: `arise upgrade check --channel stable --json`; `arise upgrade inspect --input <json-file|->`; `arise upgrade apply --input <json-file|->`; `arise upgrade get <id> --json`; `arise upgrade cancel <id>`; `arise upgrade events <id> --after <seq> --timeout 5 --max-events 100 --json`.

JSON mode never prompts or authorizes discovery, inspection, apply or cancellation. Use MCP with a trusted approval channel, or a separately approved interactive CLI operation. A model-written `confirm` digest is server content binding, not human consent.

## Safety

The mounted API does not establish trusted signer provisioning or upgrade readiness. Never add trust keys, disable signature verification, authorize downgrades, kill unrelated processes or send arbitrary release URLs. Private boot commit/hold/readiness controls belong to the maintenance worker and are not operator tools. Existing scripts use protocol 2; upgrades do not change that contract.

## Verification

Report operation ID, native outcome, target build and fresh daemon identity. Preserve `canApply:false`, blockers and unknown states. Event replay can replace a missing or ahead cursor with `snapshot`; it does not guarantee complete historical replay.

## Recovery

Cancellation is permitted only where the server accepts it and still requires trusted consent. On refusal, preserve the native code and operation. For failed or interrupted maintenance, stop automation and provide the operation-specific guidance to the operator. Offline restore is an explicit local recovery action with ownership and irreversible-intent safeguards; never improvise it through HTTP or assume database rollback reverses external effects.
