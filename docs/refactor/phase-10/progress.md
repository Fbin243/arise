# Phase 10: Kiểm chứng 3 use case không phải code

## Trạng thái

Xong; parent accept (check độc lập PASS 1610 test, denylist và `git diff --check` sạch), commit và push. `scripts/phase.json` = P10.

Tiêu chí của plan: cả ba use case chạy end-to-end **không có diff nào trong `packages/core` hay `packages/sdk`**. Kết quả: `git diff --stat HEAD -- packages/core packages/sdk` rỗng. Snapshot SDK API không đổi, 15 snapshot characterization không đổi.

Hai lỗi thật được use case lộ ra, đều nằm ở lớp đúng (server, adapters), không cần đổi hợp đồng core/sdk, nên không phải chạy lại cả ba theo nghĩa "đổi hợp đồng"; cả ba vẫn chạy lại sau khi sửa (xem Bằng chứng).

## Đã giao

Dữ liệu cấu hình và script chung (không dự án cụ thể, không secret) nằm dưới `examples/`, mỗi thư mục là một cây `~/.arise/` đầy đủ kèm `README.md`:

| Use case                | Thư mục                    | Test end-to-end                         |
| ----------------------- | -------------------------- | --------------------------------------- |
| Phân loại ticket hỗ trợ | `examples/support-triage/` | `tests/examples-support-triage.test.ts` |
| Báo cáo dữ liệu định kỳ | `examples/data-report/`    | `tests/examples-data-report.test.ts`    |
| Nghiên cứu nhiều agent  | `examples/research/`       | `tests/examples-research.test.ts`       |

Hạ tầng test dùng chung: `tests/examples-support.ts` (`bootExample`: sao chép ví dụ vào home tạm, dựng `QuestService` đúng trình tự boot của daemon `loadRepos → reloadAll → registerDeclaredRuntimes → reconcileIntegrations → recover`, Hono app trên `Bun.serve` cổng 0, script runner thật, fake runtime registry), `tests/acp-research-agent.ts` (tiến trình ACP giả qua stdio, chỉ ở ranh giới runtime).

### 1. Support triage

Webhook `helpdesk` (`verify: hmac-sha256`, `parser: scripts/helpdesk-parser.py`) → event `custom.helpdesk.ticket.created` → Trigger (`if: "!('spam' in event.tags)"`, `dedupeKey`, `then: pipeline.start` không repo, `labels`) → pipeline `ticket-triage`: `agent` `runtime: llm` với `outputs` có kiểu → `when` rẽ nhánh theo `steps.classify.outputs.priority` → nhánh thường `channel.send`, nhánh `high` `approval` rồi `channel.send`. Guardrail `mask-pii` (`beforeAgent`, `modify`) gắn ở agent `triager`. Channel `slack` là script gửi message kèm nút; `value` của nút là nguyên một signal `decide`, test "bấm nút" bằng cách POST giá trị đó tới `/api/quests/:id/signal` (cổng HTTP thật).

Test (4 case chạy thật + 1 case validate cấu trúc): ticket thường được phân loại trên prompt đã che email và số điện thoại (fake llm nhận `[email]`, `[phone]`, không nhận giá trị gốc; fact giữ nguyên bản gốc), tự trả lời, nhánh approval `skipped`; ticket `high` đẩy tin lên "Slack" với hai nút `approve`/`reject`, bấm Approve làm quest hoàn tất và gửi reply; ticket tag `spam` bị `if` loại, ticket trùng id chỉ tạo một quest (Trigger `dedupeKey`, event không đặt `key` nên bus không dedupe thay), chữ ký sai trả 401; bấm Reject không gửi reply và quest không hoàn tất.

### 2. Data report

Cron `daily at 07:30` (`then: pipeline.start`, facts `regions`) → pipeline `sales-report`: action khai báo bằng file `report.fetch` (`actions/report.fetch.yaml` + `scripts/report-fetch.py`, JSON Schema cho `with`/`outputs`, `parallelSafe`) chạy qua `map` (`over: facts.regions`, `maxParallel: 2`) → `agent` `runtime: llm` tổng hợp → `channel.send` với `deliver: [email]` (script gọi API mail HTTP).

Test chạy ba lần theo lịch (đặt `Date.now` đúng bằng `runAt` của job `cron:daily-report` cộng 1s, mỗi lần dùng dữ liệu ngày khác): ba quest `sales-report` không repo, ba run cron `success`, ba email, kết quả `map` có `count: 3` đúng thứ tự, nguồn dữ liệu giả đo được độ song song đỉnh bằng 2, prompt của agent chứa tổng từng vùng, không có job `failed`.

### 3. Research

Watcher `research.feed` (script giữ `state.seen`, `then: pipeline.start research`) → `research` (`map` trên `facts.topics` với `pipeline.call research-topic`, `maxParallel: 4`) → mỗi con `research-topic`: `researcher` (runtime ACP khai báo ở `runtimes/research-agent.yaml`) rồi `editor` (llm, `outputs` có kiểu); không repo, agent chạy trong `~/.arise/workspaces/<quest>/`. `limits.semaphores.model: { research-agent/deep: 2 }` giới hạn đồng thời theo model. Trigger `triggers/synthesize.yaml` (`when: quest.completed`, `filter: scripts/research-completed.py`) nối quest `research` đã xong sang pipeline `synthesis`.

Test (3 lần poll, `skewedClock` đẩy đồng hồ tới `runAt` của job `watch.run`): poll 1 có 4 mục → 1 quest `research`, 4 quest con, 1 quest `synthesis`; tiến trình ACP ghi log nên đo được đỉnh đồng thời bằng 2 (đã đổi giới hạn thành 3 để chứng minh test đỏ, rồi đổi lại), cwd của cả 4 lượt nằm dưới `<home>/workspaces/`, thư mục tạm bị dọn khi quest xong; synthesis nhận summaries của cả 4 chủ đề và bản tin được giao qua channel `local`; poll 2 thêm một mục → đúng một quest research và một synthesis mới (không đụng tới chủ đề cũ); poll 3 không có gì mới → không quest mới; không job `failed`.

## Hai lỗi lộ ra và cách sửa (không đụng core/sdk)

| #   | Lỗi (tái hiện bằng use case)                                                                                                                                                                                                                                                                                 | Lớp                                                                        | Sửa                                                                                                                                                                                                                                | Test hồi quy                                                                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 1   | `then: pipeline.start` của Trigger/Cron/Webhook/Watcher luôn ném `pipeline.start needs a repository` khi nguồn không gắn repo, và bỏ rơi `labels` (action truyền `labels`, cap của `then` không nhận). Trigger tới `pipeline.start` không repo (đúng use case 1 và 2) chỉ retry rồi nằm ở `jobs.last_error`. | `server/src/app/then-caps.ts`                                              | `start` gọi `commands.start(request.repo ?? run.repo?.id ?? null, …)` và chuyển `labels` khi không rỗng                                                                                                                            | `then-caps.test.ts` "pipeline.start from then runs repo-less and keeps labels"; ba e2e                                     |
| 2   | Runtime ACP khai báo có `env: [KEY]` thì tiến trình con chỉ nhận đúng các biến được nêu, không có `PATH`, nên `Bun.spawn` không tìm thấy command trần (`Executable not found in $PATH: "research-agent"`; tái hiện độc lập bằng script 3 dòng).                                                              | `adapters/src/runtime-acp.ts`, `server/src/boot/{runtime-setup,daemon}.ts` | `AcpRuntimeSpec.inherited` (tuỳ chọn); khi có, env của tiến trình = môi trường daemon cộng các biến khai báo (giống script runner). Daemon truyền `() => infra.env.inherited()`. Không có `inherited` thì hành vi cũ (tương thích) | `runtime-acp.test.ts` hai case (có và không có `inherited`); e2e research dùng đường production `registerDeclaredRuntimes` |

Cả hai là sửa hành vi có chủ ý, đã ghi vào `docs/config.md` / `docs/scripts.md`.

## Quyết định thiết kế trong ví dụ

- **Python và môi trường không có `python3`.** Tiền lệ có sẵn: `examples/arise/scripts/*.py` chỉ được kiểm cấu trúc (`validateTree`), không chạy; test chạy script thật dùng bun shebang. Ba e2e chạy script Python thật qua `createScriptRunner`; khi `Bun.which("python3") === null` chúng được bỏ qua (`describe.skipIf`) thay vì đổi hành vi, còn kiểm cấu trúc (`validateTree`) vẫn chạy ở mọi môi trường. CI `ubuntu-latest` có `python3`. Kết quả luôn xác định, không phụ thuộc mạng.
- **Nút Slack → `decide`.** Channel YAML có trường `receive` trong schema nhưng chưa có đường nối nào biến nó thành `Channel.receive()` (chỉ builtin TypeScript như Telegram có). Ví dụ dùng đường công khai sẵn có: script gửi đặt nguyên signal `decide` vào `value` của nút; một relay mỏng của người dùng chuyển giá trị đó tới `POST /api/quests/:id/signal`. Test mô phỏng đúng relay đó.
- **Tên event.** Parser phát event `custom.*` vì bus chỉ nhận `custom.`/`quest.`/`arise.`/`hook.`/`cron.`/`watch.` hoặc event do module khai báo (xem "Quan sát" 2).
- **Fake chỉ ở ranh giới runtime/transport:** `createLlmRuntime({ complete, completeObject })` cho `llm`; tiến trình stdio ACP giả cho `research-agent`; Slack, email, nguồn dữ liệu và feed là server HTTP cục bộ ghi lại request. Không gọi LLM hay dịch vụ trả phí; webhook đi qua HTTP thật tới `createApp`.
- **Concurrency theo model + `map.maxParallel`:** `maxParallel: 4` lớn hơn semaphore model (2) nên chính semaphore là ràng buộc; chủ đề thứ 3, 4 bị chặn rồi retry theo `recovery.retry.backoffSec: [1, 5, 15]` của ví dụ.

## Quan sát cho parent (không sửa, ngoài phạm vi P10, không bị use case ép)

1. **Id step có dấu gạch ngang không dùng được trong biểu thức:** `steps.approve-reply.state` bị đọc là phép trừ (`arithmetic (-) is not allowed`). Ví dụ dùng id camelCase. Có thể cần ghi vào `docs/config.md` hoặc cho phép `steps["…"]`.
2. **Event schema khai báo bằng file (`events/<name>.yaml`) không được bus áp dụng:** `registry/validate-steps.ts` chấp nhận tên đó trong `when` của Trigger, nhưng `ConfigRuntime.validateEvent` chỉ tra `ModuleSet` nên `bus.emit("foo.bar")` ném `undeclared event` (đã tái hiện với một cây tối thiểu có `events/foo.bar.yaml`). Hệ quả: `examples/arise` (`stripe.py` phát `stripe.payment.failed`, trigger `zendesk.ticket.created`) sẽ lỗi lúc chạy thật. Đường sửa là ở server (`validateEvent` tra `registries.events` và áp schema), không phải core.
3. **Chặn semaphore được tính là lỗi tạm thời:** `runOne` trả `retry` với `semaphore <key>`, nên mỗi lần bị chặn tiêu hao ngân sách `recovery.retry.max` và chờ `backoffSec`; tranh chấp kéo dài có thể làm quest `needs_human`. Ví dụ research nâng `max: 8` và `backoffSec: [1, 5, 15]` để chạy gọn.
4. **`quest.completed` chỉ mang `{ quest }`:** Trigger không lọc được theo pipeline hay nhãn bằng `if`. Ví dụ dùng `filter` script đọc quest qua `GET /api/quests/:id` (`ARISE_API_URL` hoặc `ARISE_PORT`) để lọc theo pipeline và bổ sung dữ liệu. Làm giàu payload là đổi core nên không làm.
5. **API không lộ `step_outputs`:** pipeline `research` ghi `steps.research.outputs.items` vào fact `summaries` bằng `facts.set` để script filter đọc được qua API.
6. `examples/arise` không khởi động được trong `QuestService` thật (`pipeline docs-review step accuracy: unknown agent "reviewer"`); `validateTree` chỉ kiểm cấu trúc nên không bắt được. Không đụng vì không thuộc P10.

## Gates

Lần chạy cuối sau `bun run format`:

- `bun run check` PASS: 1610 test, 0 fail, 15 snapshot không đổi, 5583 expect; `sdk api: unchanged`; 15 schema cập nhật; ratchet phase P10 mọi metric bằng 0, không nâng baseline; knip sạch; coverage core 98.5 / sdk 99.3 / server 85.8 / adapters 85.3; diff coverage core+sdk 98.6% (không có thay đổi), khác 82.4%.
- Ba file e2e chạy lặp ba lần liên tiếp: xanh mỗi lần; test đặt timeout 40s (`E2E_TIMEOUT_MS`) vì mỗi lần chạy script Python mất vài chục ms.

Số liệu trên là của lần chạy cuối, sau mọi thay đổi code, test, timeout và tài liệu. `bun run denylist` clean (7 pattern, full tree), `git diff --check` sạch, `git diff --stat HEAD -- packages/core packages/sdk` rỗng.

## Bước tiếp theo

Parent review production flow: `then-caps.ts`, `runtime-acp.ts` (+ nối `inherited` ở daemon), ba cây ví dụ và test; quyết định có sửa các quan sát 1 đến 3 ở P11 hay trước đó. Không bắt đầu P11 trong phase này.
