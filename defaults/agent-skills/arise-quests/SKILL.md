---

name: arise-quests
description: Submit, inspect and safely control Arise quest runs. Use for human waits/forms, approval, messages, pause/stop, facts, idempotency or step retry and recovery.
compatibility: Arise API 1, config 1, protocol 2; inspect actual command and tool schemas.
---

# Arise quests

## Prerequisites

Read the [quests reference](references/quests.md). Inspect `arise version`, CLI help, MCP schemas, intended pipeline and effects. Record full quest ID, scope and current waiting/running state before mutation.

## Procedure

1. Ask desired input/output, pipeline, optional registered repo, approval and budget boundaries. Validate readiness and ask before submitting work that may execute scripts/providers.
2. Prefer explicit `arise quest "<text>" --pipeline <id>`; outside a repository avoids implicit repo selection. MCP `arise_start_quest {prompt,repo?,planMode?}` routes and cannot select a pipeline. Do not use direct mode to bypass required approval.
3. For full-ingress facts/mode/key, use advertised `arise_request_submit` or `arise quest submit --input <json-file|-> --json`, after the user agrees to execution. Persistent request keys replay accepted or rejected results; never invent a convenience CLI key flag or blindly resubmit after timeout.
4. Prefer `arise_quest_summary_page {limit,q?,after?,repo?}` or `arise quest page --limit 100 --json`; continue next even when a filtered page is empty. Summaries explicitly omit child-derived detail. Observe the exact quest with a deadline, stopping on completion, human wait or failure. Use `arise_quest_identity_resolve {prefix}` or `arise quest resolve <prefix> --json` for exact-first bounded resolution, not a full quest-list scan.
5. Inspect the actual wait. A runtime form reply needs quest/session/form and its answer object; it is not interchangeable with decide or an approval alias. If no named form operation is advertised, report unavailable and use the supported dashboard workflow.
6. Show the exact target, choice and effects to the user; approve only their explicit decision. Send guidance separately from approval.
7. Before retry, facts replacement, skip/goto, restart or unpause, inspect prior external effects and propose minimal recovery. Ask for replay/cost consent; never auto-retry a mutation.

## Exact mappings

- `arise status` / `arise_status {}` lists quests; `arise show <id>` / `arise_show {id}` details; `arise_logs {id}` is recent quest activity, not daemon logs or guaranteed live follow.
- `arise message <id> "<text>"` / `arise_message {id,text}` sends guidance; `arise decide <id> <choice>` / `arise_decide {id,choice,note?}` chooses a waiting option.
- `arise chat send <id> "<text>" --step <step>` / `arise_quest_chat {id,text,step?}` discusses with that step's existing session without revising or advancing. Omitting the step chooses the most recent agent step. `arise chat history <id>` / `arise_quest_chat_history {id,step?,before?}` reads 50-event pages. Ask before provider spend.
- `arise chat apply <id> --step <step>` / `arise_quest_chat_apply {id,step?}` asks for replacement structured outputs while a gate stays waiting. Apply is not approve; inspect refreshed outputs before asking the user to approve. Running-session messages queue, costs/time count against the quest, and new terminal-quest messages are refused.
- `arise pause <id>`, `arise unpause <id>`, `arise interrupt <id>`, `arise stop <id>` control work.
- `arise retry <id>` / `arise_restart {id,fromStart?}` restarts; `arise retry <id> --from-start` repeats the pipeline.
- `arise facts <id>` reads JSON; `arise facts <id> --file <facts.json>` merges; `--replace` is destructive.
- `arise step retry <id> <step>`, `arise step skip <id> <step>` and `arise step goto <id> <step>` change step execution; inspect help for reason/text flags.
- `arise stop --all` sets global STOP; `arise resume` clears it, not process restart. Missing newer structured or bounded observation operations remain unavailable, not curl/proxy fallbacks.
- `arise_quest_transcript_page {id,sessionId,limit?,maxBytes?,deadlineMs?,cursor?}` / `arise quest transcript-page <id> --session <session-id> --json` reads one known authorized session. Do not enumerate all sessions or use legacy transcript as a bounded fallback.
- `arise events --follow --timeout 5 --max-events 100 --json` emits bounded NDJSON events plus one terminal summary, not a normal result envelope; errors use stderr. Reconnect opens a new observation, not durable replay.

## Safety

No automatic approval, install or provider spend. Human decision text is authority, not a model-supplied confirm flag. Never collect keys or expose transcript secrets. A worktree confirmation conflict requires reviewing reasons and explicit user authority, not adding `--yes` automatically.

## Verification

Read state after control, inspect facts/outputs and relevant timeline/cost evidence. A successful signal is not completion. Disclose shortened legacy IDs, incomplete summary display, truncation and unknown upstream transcript storage work. Transcript pages are live, text-only heuristic redactions; inspect returned version/compatibility metadata and never call them a snapshot or storage proof. Legacy reads remain upstream-unbounded; no durable SSE replay.

## Recovery

On uncertain submission, inspect before repeating; reused keys can replay rejection. On ambiguous prefixes stop until exact ID is available. Preserve redacted validation/routing/conflict reasons. Replay may repeat external writes, and skip/goto can invalidate downstream correctness.
