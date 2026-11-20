# Tiến độ refactor

Nhánh: `refactor/core-kernel`. Quy trình: `docs/refactor/README.md`. Kế hoạch: `docs/refactor/plan.md`.

## Tổng quan

| Phase | Tên                                                | Trạng thái          | Commit                                                      |
| ----- | -------------------------------------------------- | ------------------- | ----------------------------------------------------------- |
| P0    | Lưới an toàn                                       | Xong                | `0748298`                                                   |
| P1    | Persistence: Repository và Unit of Work            | Xong                | `0e94a27`                                                   |
| PQ    | Cổng chất lượng                                    | Xong                | `872a414`                                                   |
| P2    | Máy trạng thái tường minh                          | Xong                | `a60feec`                                                   |
| P3    | SDK v2: Action, capability, output có kiểu         | Xong; parent accept | `refactor(core): introduce sdk v2 actions and capabilities` |
| P4    | Microkernel: repo không bắt buộc, git ra khỏi core | Chưa làm            |                                                             |
| P5    | Agent runtime trung lập                            | Chưa làm            |                                                             |
| P6    | Durable execution, event, Trigger và Watcher       | Chưa làm            |                                                             |
| PC    | Định dạng cấu hình YAML                            | Chưa làm            |                                                             |
| P7    | Điều khiển luồng                                   | Chưa làm            |                                                             |
| P8    | Application layer và server                        | Chưa làm            |                                                             |
| P9    | Observability                                      | Chưa làm            |                                                             |
| P10   | Kiểm chứng 3 use case không phải code              | Chưa làm            |                                                             |
| P11   | Pack                                               | Chưa làm            |                                                             |

Thứ tự phụ thuộc: P0 → P1 → PQ → P2 → P3 → P4 → P5 → P6 → PC → P7 → P8 → P9 → P10 → P11 (xem flowchart trong `plan.md` mục 0).

## Bước tiếp theo

Người dùng đã xác nhận commit P3 bằng `refactor(core): introduce sdk v2 actions and capabilities` (nhánh không có mã ticket) và tiếp tục P4. Sau commit, giao P4 cho subagent mới: đọc mục P4 trong plan, hỗ trợ quest không repo, chuyển git khỏi core/SDK, xóa cầu v1 và xử lý metric P4. Không push. `phase.json` = P3. Chi tiết: `docs/refactor/phase-3/progress.md`.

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

## Phần hoãn đang mở

- P3: parent đã review và accept; người dùng đã xác nhận commit và tiếp tục P4.
- P4: quest không repo; git khỏi core/SDK; test còn thiếu theo ratchet.
- P5: producer needs_input, runtime contract, promise bị nuốt.
- P6: EventMatched và durable subscriptions/cursor.
- P8: API/dashboard step_transitions, noProcessEnv, dashboard exactOptionalPropertyTypes.
- Nâng zod 4 để xử lý advisory GHSA-mrhx-c7xc-m3w5; kiểm tra lại bằng bun run audit.
- Denylist: máy có file pattern; `bun run denylist` quét full tree (không ghi pattern).

## Nhật ký quyết định

| Ngày       | Quyết định                                                                                                                                                                                                                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11    | Mô hình khái niệm v2: 6 điểm mở rộng Watcher, Webhook, Action, Runtime, Guardrail, Channel; cấu hình Agent, Pipeline, Trigger, Cron, Skill, MCP, Event schema; dữ liệu Quest, Facts, Outputs, Labels, step_state, quest_links.                                                                                                                          |
| 2026-11    | Bỏ Workspace khỏi điểm mở rộng; `repo_id` nullable, quest không repo dùng thư mục `~/.arise/workspaces/<quest-id>/` khi có agent step.                                                                                                                                                                                                                  |
| 2026-11    | Bot → Agent; Engine → QuestService; Pipeline class → QuestExecutor; QuestOps → StepContext nhỏ + capability; Host → AriseClient; Notifier → Channel; Integration bỏ, thay bằng Pack + điểm mở rộng.                                                                                                                                                     |
| 2026-11    | Điểm mở rộng Step đổi tên thành Action (`uses:` + `with:`); Step là node của pipeline trong core.                                                                                                                                                                                                                                                       |
| 2026-11    | YAML chỉ là cấu hình: giá trị tính từ dữ liệu thì phải là script; biểu thức chỉ ở `if`/`when`/`until`. (Phase C)                                                                                                                                                                                                                                        |
| 2026-11    | Thêm Phase Q (cổng chất lượng, ratchet) và Phase C (định dạng YAML).                                                                                                                                                                                                                                                                                    |
| 2026-11    | Quy trình: mỗi phase một subagent, session chính review rồi commit; plan và tiến độ nằm trong `docs/refactor/`.                                                                                                                                                                                                                                         |
| 2026-11-20 | Chấp thuận ngoại lệ P3 hẹp cho `noBarrelFile`: chỉ exact public entrypoint paths trong `package.json.exports`. SDK entrypoints được miễn `noReExportAll` theo plan; package khác vẫn export tên tường minh. Không miễn glob index hay internal barrel, không tăng baseline. Lý do: public API tường minh bắt buộc trong P3 vẫn bị Biome nhận là barrel. |

## Câu hỏi mở

- Chưa có.

## Kiểm chứng bản bàn giao

- Tests: 1005 pass / 0 fail / 15 snapshots (characterization không đổi chủ đích).
- `bun run check` PASS cả subagent và kiểm tra độc lập của parent trên bản cuối: lint, format, typecheck, ratchet, knip, SDK API, coverage và build. `bun run denylist` PASS (full tree); `git diff --check` PASS. Diff coverage core+SDK 98.0%, package khác 89.8%.
- `phase.json` = P3. `zeroAtP3` đo được 0.
- Parent đã accept P3 sau các vòng review capability, channel lifecycle, template data-flow và script protocol. Snapshot SDK v2 được duyệt; 15 characterization snapshots không đổi. Chưa commit/push.
