# Automation reference

Compatibility: API 1, config 1, protocol 2. Sources: `docs/scripts.md` (Cron through Channels; Route scripts; Guardrails), `docs/api.md` (Automation, Webhook ingress), `packages/cli/src/watch-command.ts`, `packages/mcp/src/watch-tools.ts`, `packages/mcp/src/automation-tools.ts`. Gate every named operation with installed help/schema; missing operations stay unavailable.

Routes select first match; triggers fan out. Managed triggers live in triggers/. Compiled engine triggers include cron/webhook/watcher origins and owners and cannot be edited via managed-trigger CRUD. Temporary wait bindings are counted separately.

Cron omitted timezone is daemon-local for wall-clock schedules, not UTC. Set an IANA timezone. `every`/`in` are durations; ISO one-shots need offsets. Defaults: concurrency skip, catchUp false, enabled true; override enablement during authoring. `then` invokes actions; approval and wait cannot run there.

Webhooks verify hmac-sha256, token or provider. Omitted verify is unauthenticated. Incoming payload is body/headers/query?/repo; headers are lowercase, match uses body.action, template uses event.body.action. Admission can accept asynchronously with 202; inspect final history. The authenticated test bypasses signature verification, rate limits and delivery-id dedupe. It is not production-auth evidence.

Standalone watcher templates use run/every/expires and JSON Schema params; script cron templates use a named parameter list. Runtime parameters are strings. Instances execute, not templates: TTL defaults 120 minutes, cadence defaults one minute/minimum five seconds, unless template supplies values. Bind quest or session, never both. Missing state preserves it; null clears; done ends the watch.

Channels use send/args/env/defaults/timeout/events; they are outbound. Do not author the ignored receive field or deprecated pipeline routing shorthand. Live targets include integrations beyond channel registry files; latest delivery results are in-memory, not durable audit history.

Script start dedupe suppresses only while an earlier quest chain is active, unlike persistent request replay keys. Route preview executes route/filter scripts but creates no quest/routing event and invokes no LLM router. No universal dry run or safe automatic execution is implied.
