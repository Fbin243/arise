# Phase 5: Agent runtime trung lập

## Trạng thái

- **Parent accept** sau pass 3 (review độc lập: check, denylist, diff --check PASS). Commit `refactor(runtime): introduce neutral agent runtime and runtime registry`. Chưa push.
- `bun run format`, `bun run check`, `bun run denylist`, `git diff --check` PASS.
- 1220 tests, 15 characterization snapshots không đổi.
- `scripts/phase.json` = P5. Metric P5 = 0: `catch-undefined` (gồm `.catch(() => {})` **và** reporter `(param) => { void param; }` / `function f(param) { void param; }`), `use-await`. Không nâng `quality-baseline.json`.

## Review items

1. Không nuốt promise: hết empty catch và hết reporter chỉ `void <param>`. Best-effort dùng `ignoreFailure` / `fallbackValue` với sink thật (log, `ctx.warn`, transcript error entry). `createTypingLoop` bắt buộc `report`.
2. Activity-map + transcript-opencode nằm trong `packages/adapters/src/runtime-opencode/` (ACL OpenCode). **Accept.**
3. `start()` yield live. **Accept.**
4. Kernel chỉ `AgentRuntime` + `RuntimeRegistry`. **Accept.**
5. Daemon `runtime: llm` qua `llm.providers`. **Accept.**
6. `runtimeOptions.opencode.tools` là map. **Accept.**

## Pass 3 (item 1)

- OpenCode known-session get fail → `report` + error entry trên transcript.
- GitHub slug fail → `WebhookParseContext.warn` (server đẩy vào delivery errors).
- Telegram: `warn` từ `host.log.warn`; typing/accounts bắt buộc `warn`/`report`.
- Fitness: `catch-undefined` bắt lambda/function chỉ `void` param.

## Bước tiếp theo

Parent review độc lập. Ổn thì commit P5. Sau accept: subagent P6.
