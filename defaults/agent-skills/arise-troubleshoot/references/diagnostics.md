# Diagnostics reference

Compatibility: API 1, config 1, protocol 2. Sources: `docs/recovery.md`, `docs/api.md`, `docs/setup.md`, `docs/scripts.md`, `docs/packs.md`. Check installed CLI help and MCP schemas first; API existence does not imply a named frontend is available.

401 usually means authentication mismatch; 403 can mean Host/Origin restrictions, not only a wrong token. API token grants full authority and is acquired privately by local transport. Keep the same home/API origin between processes. Remote connection trust requires explicit approved HTTPS; default remains loopback.

409 may carry worktree confirmation reasons or ownership/conflict details; 422 can carry schema problems or routing suggestions; 501 means an unsupported provider connection method, not permission to try arbitrary commands. Do not lose structured errors or auto-retry writes.

GET health is minimal liveness; system status reports STOP separately. Doctor can initiate checks and requires trusted authorization. Registry validation can fail from unrelated enabled bundles; isolate intended workflow readiness without claiming all validation passed. A missing supported runtime needs explicit installation authority, not provider changes. Inspect actual daemon diagnostics and runtime resolution before proposing a path change.

Diagnostic HTTP bounds, only when an installed named frontend exposes them: activity limit 1–200, daemon logs tail 1–5000, watch history limit 1–500. Sessions has search/filter/limit; metrics supports JSON/Prometheus; analytics uses time/repo/group filters. Do not invent pagination for whole quest collections/transcripts. Preserve unknown/truncated markers, freshness and search semantics.

Script test executes unsandboxed processes but applies no returned effects. Protocol 2 is universal for file scripts; shell has no JSON protocol. Pack verify checks locks/dependencies, not scripts' safety or provider readiness. Latest channel results are in-memory. SSE observations require cancellation/deadline and have no durable replay cursor.

Evidence handoff: version, nonsecret connection identity, exact operation/ID, time window, status/problems, relevant origin and bounded redacted excerpt. Never include credential values, one-time dashboard login links, environment dumps or entire transcripts by default. No upgrade API is assumed.

## Bounded diagnostics

Doctor GET can initiate checks and is gated by trusted MCP authorization, unlike narrower system health/status reads. Preserve that refusal rather than bypassing it. Bounded summaries, exact/prefix identity, explicit-session transcript pages, CLI NDJSON and MCP event/log observation are implemented only through their advertised named frontends; legacy collections remain unchanged. Event/log observation shares one bounded client transport, including stalled-open/read deadlines, cancellation cleanup and redaction. Reconnecting provides a new live observation, not replay.

Native transcript errors distinguish unsupported (501), invalid cursor (400), byte overflow (413), deadline/cancellation (504) and upstream failure (502), with unknown completeness on failure. Inspect returned client/runtime compatibility metadata; upstream storage work remains unverified. Sources: `packages/mcp/src/system-tools.ts`, `packages/mcp/src/observe-tools.ts`, `packages/client/src/observation.ts`, `packages/server/src/http/routes-transcript-pages.ts`.
