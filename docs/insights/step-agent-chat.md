# Step agent conversations

The pipeline FSM remains the only execution authority. Chat is a continuation of
a recorded agent invocation, not a signal to the action and not a child quest.
Agent invocation records retain the actual session ID, agent, capability selection
and structured output schema in step state. Core handles generic continuation,
permissions, guardrails, costs and deadlines; the server owns durable submission
jobs and the built-in planning protocol bridge.

Discussion never writes step outputs. Apply validates a full replacement snapshot
at the existing step attempt; it does not increment revision counters or resolve
a wait. Approval text is rendered from current outputs at read time, and the
built-in planning bridge updates its text fact without changing its approval state.

Jobs and user events are committed together. Turns are serialized per quest and
wait for an active pipeline batch to settle. The pipeline yields at that boundary
and resumes after accepted turns drain, so a later step cannot overtake queued
discussion in a shared session. Normal global/label and agent/model/runtime
semaphores also cover discussion turns; capacity waits requeue without consuming
a new provider call. A persisted event cursor
selects the next turn without rescanning settled history. Reply/error events and
cursor/count updates commit together; replaying a settled job performs no provider
call. Jobs retain their leases across normal asynchronous work and recover after
daemon restart. A crash after provider delivery but before recording its response
can repeat that delivery: external runtime prompting is not transactionally
exactly-once. Inspect history before manually resubmitting uncertain work.

History is indexed by quest and step, paged with immutable SQLite row cursors, and
never truncated by a per-conversation count limit. The dashboard keeps drafts
inside the composer, mounts only a paged message list, and offers older/latest
server windows. Loaded windows use the shared page-search index. Three-second
query refresh retains progress visibility when change notifications are lost.

The budget clock resumes for active discussion and pauses again when the quest
was waiting. Cost uses the normal runtime accounting and original quest limits.
Accepted turns retain scratch workspaces through natural completion until drained.
New terminal-quest chat is deliberately disabled, even if private runtime storage
happens to retain a session: terminal workspace retention is not guaranteed.
Finished steps in nonterminal quests remain available for Q&A.

The original agent's allowed tools still apply during discussion; this is not a
read-only sandbox. Reopening work uses existing goto/retry controls. Standalone
sessions, automatic diagnosis and stuck detection are outside this feature.
