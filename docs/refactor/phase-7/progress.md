# Phase 7: Điều khiển luồng

## Trạng thái

Xong; parent accept 2026-11-21 (check PASS 1440 tests, 15 snapshots không đổi, denylist/diff --check sạch). Commit `refactor(core): add when map pipeline.call and structured cancellation`, chưa push. `scripts/phase.json` = P7 (không có metric nào đến hạn ở P7). Không gọi LLM hay provider thật; bằng chứng end-to-end là pipeline xác định không agent.

## Đã giao (theo plan, không thêm phạm vi)

| Bước plan                      | Cách làm                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. `when:`                     | PC đã có `Step.when` + `skippedByWhen` + `skip` qua FSM + v1 `onlyOnLoop` → `when` ở normalizer. P7 bổ sung: ngữ cảnh `event`/`eventName` (sự kiện cuối cùng làm một `wait` của quest hoàn tất, mark `@quest last_event` ghi trong cùng transaction với resolution), test v2 từ chối `onlyOnLoop`. `defaults/` và `packages/builtins/assets` không còn `onlyOnLoop` (`code-quest` dùng `when: "input.given == true"`). |
| 2. `map:`                      | Field `map: { over, maxParallel (1..64, mặc định 4), as (mặc định item) }` trên step. `engine/map-run.ts`. Bền vững: danh sách và kết quả từng phần tử lưu trong mark `map` của `step_state`; retry/restart chỉ chạy lại phần tử chưa xong; phần tử `pipeline.call` giữ child. Gộp thành `outputs.items` (mảng theo thứ tự) và `count`.                                                                                |
| 3. `pipeline.call`             | Core action `pipeline.call` (`actions/call.ts`, `engine/calls.ts`). Child được tạo cùng link `call:<step>:<token>` trong một transaction; step `waiting`; child xong → job `quest.child_done` đánh thức cha; outputs trả về `{ questId, steps, result }`. Intake chuyển sang `route` + `dispatch` (`pipeline.call`).                                                                                                   |
| 4. Biểu thức chỉ ở `when`/`if` | Theo quyết định A của PC: không `until`. Sửa plan.md (các dòng nhắc `until` của wait ở Phase C và P7), `EXPR_FIELDS` còn `if`/`when`.                                                                                                                                                                                                                                                                                  |
| 5. Hủy có cấu trúc             | Chuyển trạng thái sang `failed`/`cancelled` hoặc redo (`restart`/`loop`/`rewind`/`goto`) của một step → dừng các child còn chạy của step đó (job `quest.stop`) và quên mark `call`/`map`. Dừng cha → `life.terminate` hủy các step đang chạy/chờ → cascade xuống con. `on.cancel` ở cấp pipeline: các step bù trừ chạy từ job `quest.cancelled` sau khi con đã dừng.                                                   |

### Thay đổi file chính

- Schema: `registry/schemas/pipeline.ts` (`map`, `on.cancel`, `PipelineDef.onCancel`), `registry/action-options.ts` (`pipeline.call`), `registry/validate-flow.ts` (kiểm tra map/call/compensation, chu trình call), `registry/validate*.ts`, `registry/json-schemas.ts` (loại `pipeline.call` khỏi `then` của event; `EXPR_FIELDS` bỏ `until`), `schemas/pipelines.schema.json` sinh lại.
- FSM/persistence: `fsm/transition.ts` (`forgetsChildren`), `fsm/apply.ts`, `fsm/children.ts`, `store/links.ts` (`callChildren`, `callChildrenOf`, `callParents`, `callKind`), `store/step-state.ts` (`clearMarks`), `lifecycle.ts` (`QuestExtra.link`, wake cha và job `quest.cancelled` khi complete/terminate). Không cần migration mới: `quest_links.kind` là chuỗi tự do và PK đã gồm `kind`.
- Engine: `engine/calls.ts`, `engine/map-run.ts`, `engine/compensate.ts`, `engine/flow-jobs.ts`, `engine/run-action.ts` (tách `runOne`), `engine/kernel-cap.ts` (`calls`), `quest-executor.ts` (`compensate`, `compensates`), `recovery/guard.ts` (`budget: false` cho bù trừ), `jobs/kinds.ts` (`quest.child_done`, `quest.stop`, `quest.cancelled`).
- Server: `engine-jobs.ts` (3 handler), `engine.ts` (`stop` hoãn dispose khi có bù trừ), `engine-exec.ts`/`engine-quest.ts` (truyền `link`).
- Builtin intake: bỏ sự kiện `intake.dispatch`, service và `dispatchQuest`; `intake.route` trả `pipeline,title,prompt,facts`; asset `intake.yaml` có step `dispatch`.
- Ví dụ: `examples/arise/pipelines/{research,research-topic,call-review}.yaml`, `examples/arise/scripts/list-topics.py`.
- Tài liệu: `docs/config.md` mục "Flow control", `docs/scripts.md`, `docs/recovery.md`, `docs/plan.md` (intake).

## Quyết định thiết kế

Người dùng xác nhận giữ nguyên (2026-11-21): `map` cho nhóm step qua `pipeline.call`, `map.over` là đường dẫn có dấu chấm, `map` bị từ chối trên `agent`/`wait`/`wait.resolve`/`approval`, lỗi phần tử chạy hết rồi mới fail (không fail-fast).

1. **`until` không được khôi phục.** Plan Phase 7 bước 4 nhắc `until` của wait, mâu thuẫn quyết định A. Đã sửa plan.md; điều kiện wait là `if`/`match` của Trigger có scope. Ghi vào bảng nhật ký quyết định ở `progress.md`.
2. **`map.over` là đường dẫn có dấu chấm** (kiểu `steps.topics.outputs.items`), không phải template hay biểu thức, để không mở rộng danh sách field nhận template/expr của PC. Kiểm tra lúc nạp: nếu trỏ `steps.<id>.` thì step đó phải nằm trong `needs` (bắc cầu).
3. **"Một nhóm step" cho `map` = pipeline con.** Mỗi phần tử một child quest qua `pipeline.call` (Composite theo plan: pipeline con cũng là một step). Không hỗ trợ nhóm step inline. `map` bị từ chối trên `wait`, `wait.resolve`, `approval`, `agent` (các phần tử dùng chung hội thoại agent); muốn agent theo phần tử thì gọi một pipeline có agent.
4. **`maxParallel` giới hạn số phần tử đang chạy, tính cả child chưa xong.** Mỗi "làn" chạy tuần tự các phần tử đồng bộ và dừng khi gặp phần tử `wait` (child chạy). Step chỉ được xét sau khi mọi phần tử xong; có lỗi thì step `fail` với danh sách phần tử lỗi (không fail-fast). Phần tử chạy song song chỉ khi action `parallelSafe`.
5. **Danh tính child nằm ở link, không ở bộ nhớ:** `kind = call:<step>:<token>[:<slot>]`, token sinh và lưu trong mark của step trước khi gọi `startPipeline`; child + link tạo trong cùng transaction của `createQuest`. Restart/retry nhận lại child thay vì tạo trùng. Độ sâu `call` tối đa 8; chu trình gọi nhau bị bắt lúc nạp registry.
6. **Đánh thức cha bằng job bền:** `Lifecycle.complete/terminate` enqueue `quest.child_done` (dedupe theo cha) trong cùng transaction. Handler thử lại sau 1 giây khi dispatcher đang chạy quest cha, để không mất đánh thức khi step còn `running`.
7. **Thời gian chờ child tính vào `limits.maxMinutes` của cha** (đồng hành với cách `wait` hiện tại). Pipeline `intake` không có bước nào sau `dispatch`, nên không bị `bail` sau khi con xong.
8. **`on.cancel` ở cấp pipeline** (mảng step `id, uses, with, timeout`), không phải trên step. Chạy tuần tự sau khi các con đã dừng (chờ tối đa 60 giây), một lần cho mỗi lần hủy (mark `@quest compensated`), bỏ qua ngân sách thời gian, không cho `wait`/`approval`/`pipeline.call`, không bù trừ quest đã completed. Một step bù trừ lỗi được ghi `compensation` và không chặn các bước sau; step bị gián đoạn bởi crash có thể chạy lại (cần idempotent). Engine hoãn dọn thư mục scratch đến sau bù trừ.
9. **`on.<outcome>.when` vẫn là biểu thức** (PC đã thêm); plan.md bước 4 nay nêu rõ cùng cơ chế với `when` của step.
10. **Dừng `pipeline.start` không lan xuống.** Chỉ link `call:*` có cấu trúc; link `spawn` vẫn độc lập.

## Hành vi thay đổi so với trước P7

- Intake: quest intake giữ trạng thái chờ đến khi quest con xong (trước đây hoàn tất ngay khi route). Dừng intake dừng quest con. Link cha–con của intake là `call:dispatch:<token>` thay vì `spawn`; không còn sự kiện `intake.dispatch` và `intake_dispatched` trên timeline.
- Mọi quest `terminate` nay enqueue một job `quest.cancelled` (không làm gì nếu pipeline không có `on.cancel`).
- `pipeline.call` trước đây bị validator từ chối với "nested sub-pipelines"; nay là action hợp lệ ở step (vẫn không dùng được trong `then` của trigger/cron/webhook).
- Snapshot `tests/characterization`: **không đổi** (15 snapshot pass không cập nhật).

## Bằng chứng

- Test mới: `store/links.test.ts`, `store/step-state.test.ts`, `fsm/children.test.ts`, `fsm/transition.test.ts` (`forgetsChildren`), `actions/call.test.ts`, `engine/calls.test.ts` (9, gồm restart nhận lại child ở trạng thái waiting và running, redo dừng child, cascade hủy + bù trừ một lần, bù trừ khi hết ngân sách thời gian, không bù trừ quest đã xong), `engine/map-run.test.ts` (7, gồm bounded parallel bằng probe, fail sau khi chạy hết, resume chỉ phần tử chưa xong, danh sách rỗng, `over` không phải list, `maxParallel` với child thật và cascade hủy), `engine/flow-jobs.test.ts`, `engine/compensate.test.ts`, `engine/step-expr.test.ts` (event), `registry/validate-flow.test.ts`, `registry/schemas/pipeline.test.ts`, `registry/json-schemas.test.ts`, examples golden trong `registry/registry.test.ts`.
- E2E xác định không agent: `tests/flow-control.test.ts` (script-free: `facts.set`, `pipeline.call` + `map` maxParallel 2 trên 3 chủ đề, child dùng `wait` + Trigger scoped, `channel.send`, `event.emit` ở `on.cancel`). Test 1: 2 child chạy, đóng Engine rồi `boot()` + `recover()` trên cùng DB file (không tạo trùng), phát event cho alpha → child thứ 3 khởi động, phát beta/gamma → quest cha completed, `outputs.count = 3`, step `when` sai bị `skipped`. Test 2: `engine.stop` → cả 2 child bị terminate, step `undo` succeeded, đúng một event `custom.fan.cancelled`.
- `tests/intake.test.ts` cập nhật: intake gọi child qua `pipeline.call`, quest cha cleared khi con xong, outputs `route`/`dispatch`.
- Fake runtime chỉ dùng ở ranh giới runtime (test intake); không provider thật.

## Gates (lần chạy cuối, sau `bun run format`)

- `bun run check` PASS: 1440 test, 0 fail, 15 snapshot (không đổi), 5154 expect; SDK API unchanged; 15 schema JSON up to date; ratchet phase P7 (`cognitive-complexity-15` core giữ 10 sau khi tách `lowerTiming`; `index-signature-access` builtins 34 → 29 do xóa service intake, đã hạ baseline bằng `quality:update`, không tăng số nào); knip sạch.
- Coverage: core 98.4% (sàn 80), sdk 99.3% (sàn 90), server 81.5%, builtins 74.8%, adapters 84.9%, mcp 82.9%, cli 45.7%, dashboard 57.2% (giữ ngoại lệ cũ, không nâng sàn). Diff coverage: core+sdk 98.4% (>= 90), khác 88.9% (>= 70).
- `bun run denylist`: clean (7 pattern, full tree). `git diff --check`: sạch.
- Trước khi vào gates có hai lần `check` đỏ đã sửa: cognitive complexity `lowerStep` 10 → 11 (tách `lowerTiming`), knip báo export thừa `MapDoc` (xóa). Một test `map-run` giả định sai trạng thái cổng approval (`needs_human`, không phải `waiting`); đã sửa test, code không đổi.

## Hoãn / ghi chú mở

- Nhóm step inline cho `map` và fail-fast: không làm (người dùng chọn giữ thiết kế hiện tại). Nếu cần tiết kiệm token có thể thêm tuỳ chọn opt-in `failFast` sau, ngoài plan.
- Dashboard form chưa có trường riêng cho `map`/`on.cancel` (YAML thô + JSON Schema đã bao phủ; dashboard thuộc P8).
- Cảnh báo cấu hình: pipeline có `pipeline.call` rồi còn step phía sau có thể bị `bail` theo `maxMinutes` của cha sau khi con xong nếu con chạy lâu; chỉnh `limits.maxMinutes` trên cha.
- `step_transitions` cho các step bù trừ xuất hiện trong danh sách step quest dưới dạng hàng ngoài định nghĩa; hiển thị đẹp thuộc P8.

## Bước tiếp theo

Parent review độc lập: đọc `engine/calls.ts`, `engine/map-run.ts`, `fsm/children.ts`, `engine/flow-jobs.ts`, `lifecycle.ts`; chạy `bun run check`. Sau đó P8 (Application layer), không bắt đầu trong phase này.
