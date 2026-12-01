# Script protocol reference

Compatibility: API 1, config 1, protocol 2 only. Sources: `docs/scripts.md`, `packages/sdk/src/script.ts`, `packages/sdk/src/protocol.ts`, `packages/cli/src/script-command.ts`. Verify installed help and schemas; no protocol opt-in or legacy envelope is supported.

All file kinds receive one JSON object with `protocol: 2` and `kind`: step, cron, webhook, notify, watch, guardrail or route. Runner variables include ARISE_PROTOCOL=2, ARISE_KIND, ARISE_HOME and ARISE_FEATURES=retry. Inherited daemon environment is not an isolation boundary.

Step framing includes quest/step/dir/entering/input/facts/steps/params. Named-action params is caller `with`; it is not routed input. Outcomes are success, fail, revise, wait, retry, halt. Silent or text succeeds; text becomes detail. Timeout/pause are internal results, not valid JSON outcomes.

Named-action result gates: facts needs `facts`; events needs `events`; notify needs `channels`; repo and wait need `kernel`. Missing capability fails before effects apply. Wait polls with every (default 60s). In cron/webhook `then`, named-action facts stay local; wait/repo are unavailable. Required outputs are schema-checked even for text/silent returns.

Cron file scripts can return persisted state and start requests. Watch scripts use state/events/notify/start/done; absent state preserves it and null clears it. Webhook parsers can replace body, ignore, emit or notify. Notify receives event and delivery succeeds on exit zero. Route must return pipeline with optional with/facts/prompt; silence ignores. Guardrails must return decision allow/block/modify/retry; retry is only afterAgent, and silent/text is an error.

Executable files run directly; non-executable .py uses Python 3, .sh Bash, .js/.mjs/.ts Bun, .rb Ruby, other files sh. Default process timeout is 300s, notify default 30s. Timeout sends SIGTERM then SIGKILL after 2s. Exit 75 is transient where retry is supported. Each output stream is capped at 1,000,000 bytes; JSON arrays/malformed/mixed output parse as text.

Shell uses exactly one `with.shell` command instead of `with.run`. It has no structured protocol; printed JSON does not set facts/outcomes. File args/env/timeout/every do not configure shell; shell deadline is 15m, with a shorter engine step timeout possible. Script test runs the process and parses only: no facts/events/start effects are applied, so validate intended integration separately.
