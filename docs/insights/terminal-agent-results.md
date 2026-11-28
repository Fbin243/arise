# Terminal agent results

An activity stream is not an agent's return value. Progress can contain prose,
tools can return unrelated JSON, and conversation history can contain an earlier
decision. None of these may substitute for the current terminal response.

## Runtime boundary

`AgentRuntime.start()` emits progress separately from one terminal `result`.
That result identifies its `runId`, `sessionId` and `completed` or `needs_input`
status. A matching `done` closes the invocation. The collector rejects missing,
duplicate, foreign or interrupted results and events after completion. Each
invocation receives a fresh run identifier, including conversation retries.

The generic runtime interface and programmatic `RuntimeRegistry` remain
extension points. OpenCode is the only implementation shipped by the daemon;
there is no executable runtime registry directory.

## OpenCode response selection

After successful execution, the adapter reads canonical context using the
user-message identifier returned by the prompt API. Only a completed, non-error
assistant response belonging to that prompt can supply the answer.

If compaction hides the prompt, bounded, paginated message history recovers the
same correlation. Missing history, repeated cursors, incomplete responses and a
newer user prompt fail closed. Concurrent invocations cannot change the same
session's configuration.

When text parts carry phases, only `final_answer` supplies terminal text;
`commentary` remains activity and unsupported phases are rejected. Without
phases, text belongs to the correlated, completed assistant response, not all
streamed messages. Lost final-text events cannot make progress become output.

## Structured decisions

An output schema must describe an object and compile before execution. The
entire terminal text must parse and satisfy it. There is no brace extraction,
Markdown removal, type coercion or additional paid formatting-repair call.

OpenCode's supported prompt API has no native JSON-schema response-format
parameter. The adapter includes the response contract in the prompt; the core
enforces it after canonical selection. This is validated structured output,
not a claim of provider-constrained generation.

Validation runs again after agent and step guardrails. Changing `false` to
`"false"` cannot retain a valid boolean decision. A `needs_input` result is not
a completed decision. Automation without a human interaction path reports that
limitation instead of returning success.

A completed structured value replaces that step's visible output snapshot:
omitted optional fields cannot survive from an earlier approval. Historical
attempts remain stored; unrelated incremental outputs keep their merge
semantics. Rejected structured values still record reported usage and do not
trigger an automatic formatting retry.

## Upgrade boundaries

The direct model and process-protocol runtime implementations, dependencies,
configuration and executable runtime files have been removed. Agents use
`runtime: opencode`; providers are configured through OpenCode.

Back up the database and configuration before upgrading. Remove obsolete `llm`
configuration blocks and archive old `runtimes/` files outside the registry.
The application does not delete user files or credentials. See
[setup](../setup.md#runtime-configuration-changes).

The appended output-snapshot migration runs on database startup. Older readers
do not understand snapshot replacement; do not run an older application against
new snapshots. Retain the pre-upgrade backup for rollback. Blocked quests are
not resumed and historical malformed output is not reinterpreted automatically.

## Regression coverage

- [Terminal collection](../../packages/core/src/runtime/result.test.ts):
  progress separation, invalid schemas and interrupted or foreign results.
- [Terminal execution](../../packages/adapters/src/runtime-opencode/terminal-run.test.ts),
  [canonical selection](../../packages/adapters/src/runtime-opencode/result.test.ts)
  and [history recovery](../../packages/adapters/src/runtime-opencode/read-result.test.ts):
  commentary with a false decision, lost streaming events and session ownership.
- [Structured steps](../../packages/core/src/exec/structured-result.test.ts):
  guardrail validation, false decisions, fresh snapshots and usage accounting.
- [Automation](../../packages/server/src/app/agent-task.test.ts):
  schema and binding forwarding, unsupported interactions and malformed results.
