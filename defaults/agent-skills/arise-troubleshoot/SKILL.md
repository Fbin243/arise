---

name: arise-troubleshoot
description: Diagnose Arise daemon, registry, protocol, authentication, runtime, provider, automation and pack failures. Use for minimal redacted evidence, readiness checks or safe recovery without blind replay.
compatibility: Arise API 1, config 1, protocol 2; check available diagnostic surfaces.
---

# Arise troubleshoot

## Prerequisites

Read the [diagnostics reference](references/diagnostics.md). Record `arise version`, nonsecret home/ports, installed CLI help, MCP schemas and exact failing operation/quest. Do not request complete environments, tokens or unbounded transcripts.

## Procedure

1. Classify failure: liveness, auth/connection, registry/schema, interpreter/protocol, runtime/provider, routing, automation or pack trust. Avoid changing several layers at once.
2. Compare CLI/MCP and daemon home/loopback ports without printing credentials. Minimal health cannot establish authenticated readiness or STOP state. Never forward the local credential to a guessed remote URL.
3. Run `arise doctor` and `arise config validate`; preserve relevant errors, scope and origin. Missing bundled prerequisites remain disclosed even when unrelated to the desired deterministic workflow.
4. For quest failures inspect `arise show <id>`, facts and recent activity. Use advertised bounded daemon logs/metrics/analytics/sessions/transcript tools only if available; otherwise report the missing workflow and use supported dashboard views. Do not label quest activity as daemon logs.
5. For scripts inspect interpreter, protocol 2 object framing, stdout contamination, timeout and capabilities. For providers list login/model readiness without key entry or spend; delegate credentials to private input.
6. For automation compare enabled state, timezone, TTL, actual target and delivery outcome; webhook test success does not prove ingress authentication. For packs verify lock/dependencies/ownership before touching contents.
7. Propose a single minimal recovery with exact scope/effects and ask for approval. Preserve evidence before reset, replay or replacement; verify the same operation after recovery.
8. For a stuck quest, inspect `arise doctor quests` and its evidence identifiers before `arise quest doctor <id>`. The scoped doctor uses diagnose → solution approval → fix → verify. Missing policy sign-off is a human action, never permission to fabricate facts or approve the parent's gates. The repository's docs/quest-doctor.md describes supported actions and limitations.

## Exact mappings

- `arise doctor`: authenticated diagnosis; `--cached` reads cached evidence and `--scan` initiates a scan when advertised. Neither authorizes itself.
- `arise config validate [path]`: HTTP-backed registry validation; relevant problems must not be hidden.
- `arise show <id>`, `arise facts <id>`, MCP `arise_show {id}`, `arise_logs {id}`: quest data/activity, not system logs.
- `arise login`, `arise model` / `arise_models {}`: provider/model reads, not proof a paid call succeeds.
- `arise pack verify`, `arise integration list`, `arise cron history <id>`, `arise watch runs <id>`: targeted evidence.
- New diagnostic tool/command names require installed help and MCP schema confirmation. If absent, report unavailable; no invented curl/proxy, direct database or arbitrary filesystem diagnostic fallback.
- Advertised `arise_doctor_get` may initiate network checks; ask the user first. `arise_system_health` and `arise_system_status` provide narrower read-only checkpoints.
- `arise_daemon_logs_get {tail,level?}` and `arise logs --tail 100 --level error --json` read bounded redacted diagnostics. `arise logs stream --follow --timeout 5 --max-events 100 --json` emits NDJSON with a terminal summary. Do not call a client reconnect durable replay.
- Use advertised `arise_quest_transcript_page` with one known authorized session and a byte/deadline budget. Unsupported runtime, overflow or cancellation is an action-needed checkpoint, not permission to fall back to an unbounded transcript. Retain native error codes and completeness markers.

## Safety

No automatic approval, installs, provider spend, resets or replay. Collect the smallest redacted evidence; local files and process output can contain secrets even if an API error was sanitized. Never ask for keys in chat or enable a broad shell grant to diagnose permissions.

Quest Doctor's optional `modules.doctor.autoDiagnose` explicitly permits bounded diagnostic spend, not automatic recovery. Recovery still requires approval of a specific solution. Its short-lived parent-scoped MCP credential must never be replaced with the global daemon credential. Filesystem and YAML repairs are denied in the scoped workflow.

## Verification

Report observed versus inferred causes, relevant passing checks, remaining failures, data bounds and unsupported capabilities. A passing doctor does not prove all workflows; client-side truncation is not bounded server work. Check exact IDs and retain structured 401/403/409/422/501 details when available.

## Recovery

Stop if authority, exact target or original effects are unknown. Do not remove broad home/pack/state directories or auto-clear global STOP. Restart only an owned authorized daemon. Without advertised upgrade support, manual backup/replacement/rollback follows verified version-matched guidance and explicit consent.
