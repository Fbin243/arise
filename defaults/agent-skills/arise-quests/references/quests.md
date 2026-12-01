# Quests reference

Compatibility: API 1, config 1, protocol 2. Sources: `docs/api.md` (Repositories and quests), `docs/recovery.md`, `packages/cli/src/quest-commands.ts`, `packages/cli/src/recovery-commands.ts`, `packages/mcp/src/server.ts`. Gate named operations and fields using installed help/tool schemas.

Submission is POST /api/requests with text/source, not POST /api/quests. Optional key replays an accepted quest or rejection persistently. Script start dedupe only suppresses active chains. Structured submission preserves full identity; mutation must use full ID and exact target.

`arise_status` means quest list and `arise_logs` recent quest activity. Neither means system STOP state or daemon logs. `arise_start_quest` supports prompt/repo/planMode only. `arise_pipeline_run` requires repo and accepts id/repo/prompt/facts, not arbitrary ingress fields.

Runtime forms use quest/session/form and answer object; decide uses choice/note. Control signal kinds are decide/message/resume/stop. Planning aliases are not generic form replies. Pause aborts running work and freezes its clock; unpause resumes a manual pause. Interrupt ends execution as timeout. Retry defaults to failed/interrupted step; from-start can repeat all effects.

Facts merge by default; null removes a key. Replace removes missing keys. Skip marks success without executing. Goto resets a step and descendants. Recovery needs exact IDs and user-reviewed effects. Worktree use may return 409 needsConfirm/reasons or 422 refusal; never discard these.

Activity accepts limit 1–200 on the HTTP contract; older tools may not expose it. Transcript/timeline/steps are separate HTTP views; use only advertised named frontends. Client truncation does not bound server work. SSE is not a durable cursor/replay log. Costs can be missing/estimated; budget settings do not enforce a provider-side spending cap.

## Bounded observation

Installed named `arise_request_submit` and `arise quest submit --input <json-file|-> --json` support full ingress and require trusted execution approval. Exact IDs survive JSON/MCP output. `arise_quest_summary_page` and `arise quest page --json` return bounded ID-ordered candidate windows; follow next even after an empty filtered page. Counts include one SQL lookahead, and summaries explicitly mark child-derived display incomplete. Refresh for inserts behind the cursor. `arise_quest_identity_resolve` preserves exact-first, literal-prefix 404/409 details with two diagnostic ambiguity matches.

Transcript-page operations require an explicitly authorized known session, an opaque scoped cursor and bounded message/byte/deadline input. They expose live consistency, text-only heuristic redaction, version/compatibility metadata and unknown upstream SQL/storage work. Read the returned metadata rather than inferring compatibility from a client version. Legacy collections are unchanged. NDJSON event/log observations and their MCP equivalents have bounded deadlines/count/bytes and no durable replay. Sources: `packages/mcp/src/page-tools.ts`, `packages/client/src/observation.ts`, `packages/server/src/http/routes-transcript-pages.ts`.
