# Tiến độ refactor

Nhánh: `refactor/core-kernel`. Quy trình: `docs/refactor/README.md`. Kế hoạch: `docs/refactor/plan.md`.

## Tổng quan

| Phase | Tên                                                | Trạng thái          | Commit                                                                        |
| ----- | -------------------------------------------------- | ------------------- | ----------------------------------------------------------------------------- |
| P0    | Lưới an toàn                                       | Xong                | `0748298`                                                                     |
| P1    | Persistence: Repository và Unit of Work            | Xong                | `0e94a27`                                                                     |
| PQ    | Cổng chất lượng                                    | Xong                | `872a414`                                                                     |
| P2    | Máy trạng thái tường minh                          | Xong                | `a60feec`                                                                     |
| P3    | SDK v2: Action, capability, output có kiểu         | Xong; parent accept | `refactor(core): introduce sdk v2 actions and capabilities`                   |
| P4    | Microkernel: repo không bắt buộc, git ra khỏi core | Xong                | `refactor(core): run quests without a repository and move git into builtins`  |
| P5    | Agent runtime trung lập                            | Xong; parent accept | `1935d1d`                                                                     |
| P6    | Durable execution, event, Trigger và Watcher       | Xong; parent accept | `refactor(core): persist jobs events triggers and watcher execution`          |
| PC    | Định dạng cấu hình YAML                            | Xong; parent accept | `refactor(config): adopt per-concept yaml v2 and shared wait triggers`        |
| P7    | Điều khiển luồng                                   | Xong; parent accept | `refactor(core): add when map pipeline.call and structured cancellation`      |
| P8    | Application layer và server                        | Xong; parent accept | `refactor(server): split engine into application services and typed http api` |
| P9    | Observability                                      | Xong; parent accept | `refactor(server): add correlated logs traces metrics and quest timeline`     |
| P10   | Kiểm chứng 3 use case không phải code              | Xong; parent accept | `test(examples): validate three non-code use cases end to end`                |
| P11   | Pack                                               | Xong; parent accept | `refactor(server): add packs with namespaced layers, lockfile and trust`      |

Thứ tự phụ thuộc: P0 → P1 → PQ → P2 → P3 → P4 → P5 → P6 → PC → P7 → P8 → P9 → P10 → P11 (xem flowchart trong `plan.md` mục 0).

## Bước tiếp theo

Release R0.2 / PR 1 (2026-11-24): Biome dùng allowlist cây source và config root, giữ các negation và bật `ignoreUnknown`; Git bỏ qua `research_notes/` và `reports/`. Regression thủ công với TypeScript lỗi trong `research_notes/` và thư mục scratch không gitignore: lint fail trước, lint/format pass sau; đã xóa fixture. Ratchet, external metrics và hook kế thừa cùng config, không cần sửa.

Kiểm chứng: `bun run check` PASS (1782 tests, 0 fail, 15 snapshots), mọi metric ratchet vẫn 0, baseline không đổi; denylist PASS phần forbidden paths (không có pattern file hoặc secret). Check đầu hết timeout 120 giây; chạy lại với 600 giây PASS. Không có phần R0.2 hoãn; tiếp theo review/merge PR lint scope rồi tiếp tục release plan ngoài repo.

P11 local **parent accept** (2026-11-22): parent check độc lập PASS (**1776 tests, 0 fail, 15 snapshots không đổi**, ratchet P11 mọi metric 0, SDK API không đổi, diff coverage core+sdk 98.7%), denylist và `git diff --check` sạch, sau khi test pack (`resolve.test.ts`, `deps.test.ts`) được làm ổn định dưới tải (fixture git một lần mỗi file, timeout E2E rõ ràng, teardown đóng store sau khi dispatcher dừng). Remote: `examples/packs/` đã publish lên `Fbin243/arise-packs` tag `v1.0.0` (commit `73e788e`); fresh home cài cả ba pack từ GitHub, `pack verify` và `pack test` pass. **Toàn bộ plan P0 → P11 đã xong.** Hoãn (cần quyết định riêng, không thuộc P11): daemon shutdown đóng DB khi dispatcher còn chạy (`quest-service.ts` close đồng bộ, `boot/daemon.ts` không chờ jobs/dispatcher) gây `Cannot use a closed database`; bằng chứng ở `phase-11/progress.md`. Lịch sử worker: final follow-up `bun run check` PASS (**1774 tests, 0 fail, 15 snapshots không đổi, 6254 expects**), denylist/diff check PASS, phase P11 mọi metric 0, SDK API và baseline không đổi. Parent review yêu cầu khôi phục PII guardrail `beforeAgent` gắn ở `triager` và bỏ standalone duplicate: đã sửa, installed-pack E2E quan sát script thật trả `modify` trước fake runtime; cả ba use case chỉ còn dưới `examples/packs/`. Đã có regression production cho seam guardrail generic được duyệt, namespace/override, project watcher/channel/config scope, builtin TS aliases và staging/archive integrity. Người dùng chọn `https://github.com/Fbin243/arise-packs` (parent tạo empty public repo, topic `arise-pack`); `examples/packs/` chuẩn bị để copy nguyên nội dung lên repo root với tag chung `v1.0.0`. Worker không commit/push/publish. Tiêu chí remote/fresh install thật còn MỞ cho parent sau accept. Chi tiết và command evidence: [phase-11/progress.md](phase-11/progress.md).

P10 đã được parent accept, commit và push. Follow-up 2026-11-22: người dùng chọn sửa quan sát 1 đến 3 trước P11; parent đã accept sau review và check độc lập PASS (1624 test, 15 snapshot không đổi, SDK API không đổi, ratchet P10 mọi metric bằng 0; diff coverage core+sdk 98.7%, khác 82.5%; denylist và `git diff --check` sạch). Commit: `fix(core): validate scoped events and queue semaphore contention`. Event schema theo đúng project phát event, contention không tiêu hao retry, biểu thức id có gạch ngang có hướng dẫn bracket access. Bước tiếp: P11 bằng subagent mới; triển khai và kiểm thử local trước, chờ người dùng chọn repo GitHub để publish pack mẫu. Chi tiết và phần hoãn: [phase-10/progress.md](phase-10/progress.md).

P9 (Observability) đã được parent accept, commit và push: `bun run check` PASS (1598 test, 15 snapshot không đổi, ratchet phase P9, sdk api không đổi), denylist và `git diff --check` sạch. Parent chấp nhận các quyết định mở (seam telemetry ở core, AsyncLocalStorage, metric trong bộ nhớ, OTLP chỉ trace, `run_id` hai nghĩa; abort giữa lượt của `llm`/`acp` để sau). Bước tiếp: P10 bằng subagent mới.

P8 đã được parent accept, commit và push: `bun run check` PASS (1553 test, 15 snapshot không đổi, ratchet phase P8 mọi metric bằng 0), denylist và `git diff --check` sạch. Chi tiết, quyết định mở (port theo phạm vi, layering `@arise/client`, override `noProcessEnv` hẹp, zod-openapi bỏ qua, form dashboard cho `map`/`on.cancel` chưa làm) tại [phase-8/progress.md](phase-8/progress.md). Không re-apply `phase-3/wip.patch`. Parent chấp nhận các quyết định mở: package `@arise/client` (builtins được import, ghi vào AGENTS.md layering), override `noProcessEnv` chỉ cho `server/src/boot/env.ts` và `cli/src/env.ts`, `QuestControl.restart`, Keys API ghi `~/.arise/.env` chỉ khi người dùng gọi. Port runtime theo phạm vi (abort theo runtime sở hữu session) chuyển sang P9. Bước tiếp: P9 (Observability) bằng subagent mới.

Coverage package: sàn cố định core 80 / sdk 90 / khác 60; ngoại lệ P6 `cli` 44.2 và `dashboard` 57.4. Diff coverage không đổi.

## Chi tiết từng phase đã làm

### P0. Lưới an toàn (`0748298`)

- Lỗi test cũ do thư mục `dist/` cũ (gitignored) chứa test đã biên dịch; đã xoá, thêm `bunfig.toml` `[test] pathIgnorePatterns = ["**/dist/**", "**/node_modules/**"]`.
- `scripts/sdk-api.ts` (`bun run sdk:api`, `--update`) và `scripts/sdk-api.snapshot.d.ts`: snapshot API công khai của SDK.
- `scripts/fitness.ts`: metric kiến trúc (in ra bởi `scripts/rules.ts`).
- `tests/characterization/` (flow, recovery, triggers): snapshot hành vi dựng trên server Engine với fake ports; chuẩn hoá id và thời gian.
- Hành vi ghi nhận: watch start chỉ dedupe khi quest đầu còn chạy; agent treo để lại guard timer.
- Toolchain: Bun 1.4.4.

### P1. Persistence (`0e94a27`)

- `packages/core/src/store/`: Kysely (`kysely` 0.29), `db.ts`, `schema.ts`, `uow.ts` (`withTx`), 15 repository, `reserved-keys.ts`, store aggregate; xoá `store.ts` cũ. Mọi SQL chỉ nằm trong `store/`.
- Migration mới: `quest_links`, `quest_labels`, `step_state`, `step_outputs`; chuyển `intake.parent` sang links; fact điều khiển sang `step_state` (hàng `@quest` cho phạm vi quest); `plan.text`, `pr.*` sang `step_outputs`; rebuild `quests` với `repo_id` nullable, bỏ cột chết.
- `FactsRepo.set` từ chối key dành riêng. `repos.must(null)` ném lỗi "quest has no repository" (đến P4 mới hỗ trợ quest không repo).
- rules.ts fail khi `prepare` ngoài store, `as never` trong store, key điều khiển trong facts.
- Thay đổi hành vi: không sửa counter qua panel facts được nữa.

### PQ. Cổng chất lượng (`872a414`)

- 13 rule Biome nhóm 1 ở mức error, `exactOptionalPropertyTypes` (trừ dashboard), tên file kebab-case.
- Ratchet: `biome.ratchet.json`, `scripts/{ratchet.ts, ratchet-core.ts, metric-defs.ts, external-metrics.ts, lexer.ts, quality-baseline.json, phase.json}`; `bun run quality:update` chỉ hạ baseline.
- `knip.json` (0 phát hiện), `scripts/coverage.ts` + `coverage-baseline.json`, `scripts/diff-coverage.ts`, `scripts/test-rules.ts` (mỗi test có expect, mỗi file core/sdk có test, ngoại lệ trong `test-exempt.json`), commit-msg hook (Conventional Commits), `stryker.config.json` (`bun run mutation`, chỉ báo cáo), `bun run audit` (zod 3.25 có advisory GHSA-mrhx-c7xc-m3w5, nâng zod 4 để sau), CI workflow.
- `bun run check` = lint, format, typecheck, ratchet, knip, sdk:api, test:coverage, coverage, coverage:diff, build.
- Metric còn nợ theo phase: `as unknown as` (P3), git symbols core/sdk (P4), `.catch(() => undefined)` (P5), test thiếu core/sdk (P4), noReExportAll/noBarrelFile/noExportedImports (P3), noProcessEnv (P8).

### P2. Máy trạng thái (`a60feec`)

- `packages/core/src/fsm/`: `types.ts`, `transition.ts` (bảng thuần), `apply.ts` (`StepMachine`, `life.machine`), `quest.ts` (trạng thái quest suy ra), `errors.ts`; test bảng phủ mọi cặp (state, event).
- State: pending, ready, running, succeeded, failed, retry_wait, paused, waiting, needs_human, skipped, cancelled. Effect là dữ liệu (project, counter, clearCounters, setPause, pauseClock, timeline, rerun, dropPoll, notify, block, route).
- `step_state.state`, bảng `step_transitions`; rules.ts cấm ghi trạng thái điều khiển ngoài `fsm/` và `store/`.
- Signal: `decide`, `message`, `resume`, `stop`; alias v1 (approve/accept → decide; answer → decide choice answer; feedback/steer/reply → message; reject → stop). Route `POST /api/quests/:id/signal`.
- Outcome `changes` → `revise` (YAML `on.changes`, script `outcome: "changes"` vẫn đọc được; API vẫn trả key `changes`).
- `Pipeline` → `QuestExecutor` (`packages/core/src/quest-executor.ts`).
- Thay đổi hành vi: agent crash hoặc thiếu agent → step `failed` và quest block `error: <message>`; plan và intake nhận `message` khi đang chờ trả lời như câu trả lời; `skipped:` không còn được đọc.
- Hoãn: approval gate vẫn `waiting` (P3); `EventMatched` waiting → ready (P6); `decide reject` tại gate (P3); chưa có producer `needs_input` (P5); chưa có API/dashboard cho `step_transitions` (P8).

### P3. SDK v2 — parent accept

Chi tiết: [phase-3/progress.md](phase-3/progress.md). Không apply patch lần nữa. Then cron/webhook qua ActionRegistry; ChannelRegistry; StepContext chỉ đọc + `use(cap)`; kernel resolve `with:` một lần (kể cả core agent/script); manifest then không chạy protocol cron `state`/`start`; `phase.json` P3. Cầu v1 (`IntegrationSet`, `Ports.notifier`, `Module.setup`) xóa ở P4 theo plan, không hoãn P11. `defineProbe` ở P6.

### P4. Microkernel — Xong; parent accept

Chi tiết: [phase-4/progress.md](phase-4/progress.md). Quest chạy không repo (scratch dir `~/.arise/workspaces/<id>/`, `workspace.keep`); git nằm trong `packages/builtins/src/git/` sau `RepoPort` nội bộ; SDK không còn port git/notifier và `Module.setup`; labels + `limits.byLabel`; event `quest.blocked|restarted|completed`; cầu v1 (`IntegrationSet`, `IntegrationHost`, `config.integrations`, `Ports.notifier`) đã xóa; `phase.json` = P4; metric P4 đều 0; 1170 tests; snapshot characterization chỉ đổi tên 13 dòng timeline.

### P5. Agent runtime trung lập — Xong

Chi tiết: [phase-5/progress.md](phase-5/progress.md). Kernel chỉ `AgentRuntime` + `RuntimeRegistry` (đã xóa `RuntimePort.runAgent` và cầu adapt). OpenCode ACL trong `runtime-opencode/` yield live event. Daemon `runtime: llm` đọc `llm.providers` (OpenAI-compatible, env name không phải secret). Tools là map `{ bash: false }` + deprecation mảng. Promise: `ignoreFailure`/`fallbackValue` với sink thật; fitness bắt cả `(param) => { void param; }`; `catch-undefined`/`use-await` = 0. 1220 tests; characterization không đổi. Check/denylist/diff --check PASS. Đã commit `1935d1d`.

## Phần hoãn đang mở

- P3: parent đã review và accept; người dùng đã xác nhận commit và tiếp tục P4.
- P4: parent đã review độc lập (check, denylist, diff --check PASS, 1170 tests) và accept; commit `refactor(core): run quests without a repository and move git into builtins`. Bước tiếp: subagent mới cho P5.
- P5: parent đã review độc lập (check, denylist, diff --check PASS, 1220 tests) và accept qua 3 pass; bước tiếp: subagent mới cho P6. Producer `needs_input` qua event `NeedsInput`.
- P6: parent đã accept sau review các luồng production và gates độc lập. Postgres không làm ở P6. Biểu thức CEL và schema cấu hình thuộc Phase C kế tiếp.
- P7: parent accept. Ngoài phạm vi và để sau: nhóm step inline cho `map` (dùng `pipeline.call`), fail-fast cho `map`, trường form riêng cho `map`/`on.cancel` ở dashboard (P8).
- P8: xong theo review (xem phase-8/progress.md). Còn lại: dashboard exactOptionalPropertyTypes, form dashboard cho `map`/`on.cancel`. Port runtime theo phạm vi đã làm ở P9 (`agent_sessions`, `core/runtime/sessions.ts`).
- P9: parent accept (xem phase-9/progress.md). Mở: seam telemetry ở core thay vì port sdk, ngữ cảnh log qua AsyncLocalStorage, metric trong bộ nhớ, abort giữa lượt của runtime `llm`/`acp`, `run_id` hai nghĩa.
- P10: parent accept cả follow-up quan sát 1 đến 3; mở: `quest.completed` thiếu pipeline/labels, API không lộ `step_outputs`, ví dụ `examples/arise` không boot được trong QuestService thật, đánh thức ngay khi nhả semaphore (xem phase-10/progress.md).
- P11 follow-up (2026-11-22): đã sửa shutdown DB-close hazard (quiesce có thứ tự), hint `pack publish` có subdir, bỏ modeline schema khỏi `examples/packs`, hai warning comma operator; chi tiết ở phase-11/progress.md. Parent accept, commit `01b13c4` (đã push). Republish: ba pack lên `1.0.1`, `Fbin243/arise-packs` tag `v1.0.1` (commit `9525b58`), fresh install từ GitHub, `pack verify` và `pack test` pass.
- Nâng zod 4 để xử lý advisory GHSA-mrhx-c7xc-m3w5; kiểm tra lại bằng bun run audit.
- Denylist: máy có file pattern; `bun run denylist` quét full tree (không ghi pattern).

## Nhật ký quyết định

- 2026-11-22 (P11): Người dùng duyệt option A: thêm duy nhất seam core generic `guardrailFile` để server resolve guardrail theo namespace/layer, giữ fallback repo/home hiện tại khi không có resolver. Không đổi SDK hoặc thêm extension point. Ngoại lệ done-when P11 ghi trong plan; remote sample publication vẫn MỞ.
- 2026-11-22 (P11): Người dùng chọn public repo mẫu `Fbin243/arise-packs` (topic `arise-pack`), một pack mỗi subdirectory, tag chung `v1.0.0`. Parent publish sau accept P11; worker chỉ chuẩn bị local, không ghi remote.

- 2026-11-21: Người dùng chọn phương án A cho PC bước 8: `wait.with.triggers` dùng chung Trigger engine; `wait.resolve` có binding/token/cursor bền vững theo lượt chờ, fail ưu tiên trong cùng batch. Không thêm extension point; không chọn phương án giữ `until/failOn` và sửa giảm yêu cầu.

| Ngày            | Quyết định                                                                                                                                                                                                                                                                                                                                                            |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11         | Mô hình khái niệm v2: 6 điểm mở rộng Watcher, Webhook, Action, Runtime, Guardrail, Channel; cấu hình Agent, Pipeline, Trigger, Cron, Skill, MCP, Event schema; dữ liệu Quest, Facts, Outputs, Labels, step_state, quest_links.                                                                                                                                        |
| 2026-11         | Bỏ Workspace khỏi điểm mở rộng; `repo_id` nullable, quest không repo dùng thư mục `~/.arise/workspaces/<quest-id>/` khi có agent step.                                                                                                                                                                                                                                |
| 2026-11         | Bot → Agent; Engine → QuestService; Pipeline class → QuestExecutor; QuestOps → StepContext nhỏ + capability; Host → AriseClient; Notifier → Channel; Integration bỏ, thay bằng Pack + điểm mở rộng.                                                                                                                                                                   |
| 2026-11         | Điểm mở rộng Step đổi tên thành Action (`uses:` + `with:`); Step là node của pipeline trong core.                                                                                                                                                                                                                                                                     |
| 2026-11         | YAML chỉ là cấu hình: giá trị tính từ dữ liệu thì phải là script; biểu thức chỉ ở `if`/`when`/`until`. (Phase C)                                                                                                                                                                                                                                                      |
| 2026-11         | Thêm Phase Q (cổng chất lượng, ratchet) và Phase C (định dạng YAML).                                                                                                                                                                                                                                                                                                  |
| 2026-11         | Quy trình: mỗi phase một subagent, session chính review rồi commit; plan và tiến độ nằm trong `docs/refactor/`.                                                                                                                                                                                                                                                       |
| 2026-11-20      | Chấp thuận ngoại lệ P3 hẹp cho `noBarrelFile`: chỉ exact public entrypoint paths trong `package.json.exports`. SDK entrypoints được miễn `noReExportAll` theo plan; package khác vẫn export tên tường minh. Không miễn glob index hay internal barrel, không tăng baseline. Lý do: public API tường minh bắt buộc trong P3 vẫn bị Biome nhận là barrel.               |
| 2026-11 (P4)    | Ngoại lệ hẹp cho metric git-symbols: `migrations.ts`, `store/migrations/*` và `registry/normalize.ts` (SQL/normalizer lịch sử của v1, có test). Builtin `repo` là nhóm nội bộ, không phải điểm mở rộng; service nền của builtin (`Builtin.service`) nằm ngoài SDK.                                                                                                    |
| 2026-11-20      | Bỏ fitness "Core ≤ 30 file" (không khả thi, core > 100 file); giữ giới hạn 250 dòng/file. Pipeline `general` giữ đúng plan: scratch dir bị xóa khi quest xong trừ khi `workspace.keep: true`.                                                                                                                                                                         |
| 2026-11-20      | Coverage package: bỏ ratchet high-water. Sàn cố định core 80 / sdk 90 / khác 60. Chỉ `cli` 44.2 và `dashboard` 57.4 giữ ngoại lệ P6 trong `coverage-baseline.json`; không tự tăng khi coverage thật cao hơn. Diff coverage không đổi (90 core+sdk / 70 khác). Quality-baseline lint/architecture vẫn chỉ được giảm.                                                   |
| 2026-11-21 (P7) | Biểu thức chỉ ở `when` (step, và `when` của luật `on.<outcome>`) và `if` (Trigger). `until` của step `wait` không được khôi phục (theo quyết định A của PC); plan.md Phase 7 bước 4 và các dòng liệt kê `if/when/until` đã sửa, `EXPR_FIELDS` bỏ `until`. `pipeline.call` là action core, `map`/`when`/`on.cancel` là field schema pipeline, không thêm điểm mở rộng. |

| 2026-11-22 (P10) | Người dùng chọn sửa quan sát 1 đến 3 của P10 trước P11 (id step có `-` trong biểu thức, event khai báo bằng file, chặn semaphore không tính retry); các quan sát khác hoãn. Chi tiết và bằng chứng ở `phase-10/progress.md` mục Follow-up. |

## Câu hỏi mở

- Không còn câu hỏi thiết kế mở cho PC bước 8: người dùng đã chọn A, implementation/evidence tại `phase-c/progress.md`; chờ parent review độc lập.

## Kiểm chứng bản bàn giao (P6)

- Vòng sửa 6 blocker: `bun run check` PASS (1285 test). Denylist và `git diff --check`: xem `phase-6/progress.md`.
- `phase.json` = P6.
- Chi tiết: [phase-6/progress.md](phase-6/progress.md). Chưa commit/push.
