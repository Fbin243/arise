# Quest Doctor

Quest Doctor reuses the daemon watchdog (`recovery.watchdogSec`), not another scheduler. Run `arise doctor scan` to scan immediately and `arise doctor quests` to list evidence. Normal `arise doctor` includes detected stuck quests.

## Detection

Configure `modules.doctor` globally or per project:

```yaml
modules:
  doctor:
    enabled: true
    repeatFailures: 3
    repeatCycles: 3
    idleMinutes: 20
    blockedHours: 2
    gateHours: 24
    autoDiagnose: false
    maxCostUsd: 1
    dailyCostUsd: 5
```

The detector considers the latest 256 quest events and 256 transitions. It groups repeated failure/refusal details after normalizing counters, UUIDs and whitespace. Successful work resets failure history. It recognizes suffixes of repeated step-start cycles of 2–12 steps only when failure/revision evidence exists. Running steps with no recent quest events are idle; long human blocks are stuck; approval gates generate reminders only.

`doctor.stuck` and `doctor.reminder` timeline entries retain reason fingerprints, event/transition identifiers and counts. Corresponding bus events are `arise.quest.stuck` and `arise.quest.reminder`; existing channels deliver notifications. Fingerprints deduplicate notifications across watchdog ticks and restarts. Automatic admission errors are deduplicated as `doctor.error` / `arise.doctor.error`. `doctor.signal` is evidence, not stored display status. Reads validate its control-state signature; changed control state or completion hides stale evidence. Stuck quests derive the `needs_you` lane.

## Diagnosis and approval

- `POST /api/quests/:id/doctor` or `arise quest doctor <id>` starts a child linked with kind `doctor`.
- `GET /api/quests/:id/doctor` returns child links and structured reports.
- `POST /api/quests/:id/doctor/decide` accepts `{child, solution}` or `{child, feedback}`. Rejection/feedback returns to diagnosis.
- `GET /api/health/doctor/quests` returns current findings.
- MCP exposes `arise_doctor_quests`, `arise_quest_doctor`, `arise_quest_doctor_get`, and `arise_quest_doctor_decide`.

The dashboard shows stuck badges, reasons, Diagnose, evidence, solutions, explicit approval and a link to the live child stream. Report polling runs only while the panel is open; parent transcripts are not fetched by the panel.

The `quest-doctor` pipeline and agent ship in `arise/code`, alongside agent-dialogue, and run diagnose → approval → fix → verify. Tier 2 requires that pack and a configured model; deterministic detection remains independent under `modules.doctor`. Completed parents, nested doctors and healthy working parents are rejected. Existing active children are reused. Reason-keyed requests deduplicate submissions; creation is serialized. Automatic diagnosis is opt-in. Admission respects quest concurrency, a bounded pipeline (at most ten active minutes), per-run pipeline cost and rolling 24-hour budget reservations. Reservations are conservative: they are not refunded when a run finishes cheaply.

## Security boundary

Each doctor agent invocation receives a fresh loopback MCP endpoint and random bearer credential scoped to one parent, child and running step. It expires after ten minutes and the listener is closed when the invocation ends. Tokens are never copied from the daemon environment or exposed through the main API. Existing OpenCode sessions, MCP bindings, skills, shell grants and filesystem tools are removed. Optional runtime health/session methods remain delegated to the underlying runtime.

Scoped tools read only the parent state, recent timeline, resolved definitions, outputs and bounded transcript pages. Transcript sessions must belong to the parent; reads use 20 messages, 32 KB and a five-second deadline. Unsupported paging is reported, never replaced by an unbounded read. The doctor cannot list other quests, create children, change configuration, approve gates, run shell commands or edit files.

Only the fix step can call `arise_doctor_apply`. It revalidates the exact human-approved report digest and executes only the selected solution's declarative actions: retry a failed non-approval step, unpause, or resume with a human-approved message. Waiting parent approval gates cannot be bypassed. Every action is transactionally audited on the parent as `doctor.action` and `arise.doctor.action`, with idempotency keys. Approval and feedback are also recorded on the parent.

## Limitations

This first version intentionally denies filesystem repairs, arbitrary step jumps/skips/restarts, facts edits and definition edits. YAML changes must be performed separately through `arise_definition_save` by an authorized human; the scoped doctor does not receive that tool. Repository worktree status and raw YAML inspection are not collected; the doctor sees the stored workdir and resolved definitions. Missing design sign-off requires an action-free human solution, never invented approval. Arise-source defects should produce issue draft text only.

Event silence is not proof an upstream model is dead. Historical detection is bounded, so old repetitions outside the evidence window may be missed. Similarity is deterministic normalization, not semantic comparison. Verification reports observed state, not a guarantee that a resumed quest will finish. Pipeline cost limits are enforced by the existing engine between calls, not a provider-side hard spending ceiling. Configuration and registered repositories remain trusted; the OpenCode permission boundary is not an operating-system sandbox.
