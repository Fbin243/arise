# Tiến độ refactor

Nhánh: `refactor/core-kernel`. Quy trình: `docs/refactor/README.md`. Kế hoạch: `docs/refactor/plan.md`.

## Tổng quan

| Phase | Tên                                                | Trạng thái                       | Commit                                        |
| ----- | -------------------------------------------------- | -------------------------------- | --------------------------------------------- |
| P0    | Lưới an toàn                                       | Xong                             | `0748298`                                     |
| P1    | Persistence: Repository và Unit of Work            | Xong                             | `0e94a27`                                     |
| PQ    | Cổng chất lượng                                    | Xong                             | `872a414`                                     |
| P2    | Máy trạng thái tường minh                          | Xong                             | `a60feec`                                     |
| P3    | SDK v2: Action, capability, output có kiểu         | Dừng giữa chừng; chưa đạt checks | Chưa commit code; WIP tại `phase-3/wip.patch` |
| P4    | Microkernel: repo không bắt buộc, git ra khỏi core | Chưa làm                         |                                               |
| P5    | Agent runtime trung lập                            | Chưa làm                         |                                               |
| P6    | Durable execution, event, Trigger và Watcher       | Chưa làm                         |                                               |
| PC    | Định dạng cấu hình YAML                            | Chưa làm                         |                                               |
| P7    | Điều khiển luồng                                   | Chưa làm                         |                                               |
| P8    | Application layer và server                        | Chưa làm                         |                                               |
| P9    | Observability                                      | Chưa làm                         |                                               |
| P10   | Kiểm chứng 3 use case không phải code              | Chưa làm                         |                                               |
| P11   | Pack                                               | Chưa làm                         |                                               |

Thứ tự phụ thuộc: P0 → P1 → PQ → P2 → P3 → P4 → P5 → P6 → PC → P7 → P8 → P9 → P10 → P11 (xem flowchart trong `plan.md` mục 0).

## Bước tiếp theo

Tiếp tục **Phase 3**, không bắt đầu Phase 4. Đọc `docs/refactor/phase-3/progress.md` và khôi phục patch theo hướng dẫn. Code đang chạy là P2 (`a60feec`); WIP P3 được lưu riêng, không phụ thuộc stash local hay lịch sử chat.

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

### P3. SDK v2 — dừng giữa chừng

Subagent bị huỷ hai lần. Typecheck khi còn WIP báo 698 lỗi TS; không có báo cáo hoàn thành. Chi tiết: [phase-3/progress.md](phase-3/progress.md). Patch đầy đủ gồm file mới và rename: `phase-3/wip.patch` (99 file, 2576 dòng thêm, 1863 dòng xoá).

## Phần hoãn đang mở

- P3: checklist còn thiếu trong `phase-3/progress.md`; hoàn thiện trước P4.
- P4: quest không repo; git khỏi core/SDK; test còn thiếu theo ratchet.
- P5: producer needs_input, runtime contract, promise bị nuốt.
- P6: EventMatched và durable subscriptions/cursor.
- P8: API/dashboard step_transitions, noProcessEnv, dashboard exactOptionalPropertyTypes.
- Nâng zod 4 để xử lý advisory GHSA-mrhx-c7xc-m3w5; kiểm tra lại bằng bun run audit.
- Denylist cá nhân chưa có: kiểm tra gần nhất chỉ scan forbidden paths, không phải pattern bí mật.

## Nhật ký quyết định

| Ngày    | Quyết định                                                                                                                                                                                                                     |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-11 | Mô hình khái niệm v2: 6 điểm mở rộng Watcher, Webhook, Action, Runtime, Guardrail, Channel; cấu hình Agent, Pipeline, Trigger, Cron, Skill, MCP, Event schema; dữ liệu Quest, Facts, Outputs, Labels, step_state, quest_links. |
| 2026-11 | Bỏ Workspace khỏi điểm mở rộng; `repo_id` nullable, quest không repo dùng thư mục `~/.arise/workspaces/<quest-id>/` khi có agent step.                                                                                         |
| 2026-11 | Bot → Agent; Engine → QuestService; Pipeline class → QuestExecutor; QuestOps → StepContext nhỏ + capability; Host → AriseClient; Notifier → Channel; Integration bỏ, thay bằng Pack + điểm mở rộng.                            |
| 2026-11 | Điểm mở rộng Step đổi tên thành Action (`uses:` + `with:`); Step là node của pipeline trong core.                                                                                                                              |
| 2026-11 | YAML chỉ là cấu hình: giá trị tính từ dữ liệu thì phải là script; biểu thức chỉ ở `if`/`when`/`until`. (Phase C)                                                                                                               |
| 2026-11 | Thêm Phase Q (cổng chất lượng, ratchet) và Phase C (định dạng YAML).                                                                                                                                                           |
| 2026-11 | Quy trình: mỗi phase một subagent, session chính review rồi commit; plan và tiến độ nằm trong `docs/refactor/`.                                                                                                                |

## Câu hỏi mở

- Chưa có.

## Kiểm chứng bản bàn giao

- `bun run check`: PASS trên code P2 cùng tài liệu bàn giao; **không phải** kết quả cho WIP P3.
- `bun run denylist`: PASS forbidden paths; máy không có denylist cá nhân nên chưa kiểm pattern riêng.
- `git apply --check docs/refactor/phase-3/wip.patch`: PASS trước commit bàn giao.
- WIP P3 giữ riêng, không nhập vào code runtime và không đánh dấu hoàn thành.
