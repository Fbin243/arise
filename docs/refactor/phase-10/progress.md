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

Các đường dẫn trong bảng là lịch sử tại checkpoint P10. P11 đã chuyển cả ba ví dụ sang `examples/packs/<name>/` và test sang `tests/packs-*.test.ts`, không giữ standalone duplicate; support-triage vẫn giữ thiết kế guardrail `beforeAgent` gắn ở agent như mô tả dưới đây.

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
- **Concurrency theo model + `map.maxParallel`:** `maxParallel: 4` lớn hơn semaphore model (2) nên chính semaphore là ràng buộc; chủ đề thứ 3, 4 bị chặn và xếp hàng bằng timer ngắn, không tính retry (sau follow-up; trước đó ví dụ phải nâng `recovery.retry`).

## Quan sát cho parent (không sửa, ngoài phạm vi P10, không bị use case ép)

1. **(Đã sửa, xem Follow-up)** **Id step có dấu gạch ngang không dùng được trong biểu thức:** `steps.approve-reply.state` bị đọc là phép trừ (`arithmetic (-) is not allowed`). Ví dụ dùng id camelCase. Có thể cần ghi vào `docs/config.md` hoặc cho phép `steps["…"]`.
2. **(Đã sửa, xem Follow-up)** **Event schema khai báo bằng file (`events/<name>.yaml`) không được bus áp dụng:** `registry/validate-steps.ts` chấp nhận tên đó trong `when` của Trigger, nhưng `ConfigRuntime.validateEvent` chỉ tra `ModuleSet` nên `bus.emit("foo.bar")` ném `undeclared event` (đã tái hiện với một cây tối thiểu có `events/foo.bar.yaml`). Hệ quả: `examples/arise` (`stripe.py` phát `stripe.payment.failed`, trigger `zendesk.ticket.created`) sẽ lỗi lúc chạy thật. Đường sửa là ở server (`validateEvent` tra `registries.events` và áp schema), không phải core.
3. **(Đã sửa, xem Follow-up)** **Chặn semaphore được tính là lỗi tạm thời:** `runOne` trả `retry` với `semaphore <key>`, nên mỗi lần bị chặn tiêu hao ngân sách `recovery.retry.max` và chờ `backoffSec`; tranh chấp kéo dài có thể làm quest `needs_human`. Ví dụ research nâng `max: 8` và `backoffSec: [1, 5, 15]` để chạy gọn.
4. **`quest.completed` chỉ mang `{ quest }`:** Trigger không lọc được theo pipeline hay nhãn bằng `if`. Ví dụ dùng `filter` script đọc quest qua `GET /api/quests/:id` (`ARISE_API_URL` hoặc `ARISE_PORT`) để lọc theo pipeline và bổ sung dữ liệu. Làm giàu payload là đổi core nên không làm.
5. **API không lộ `step_outputs`:** pipeline `research` ghi `steps.research.outputs.items` vào fact `summaries` bằng `facts.set` để script filter đọc được qua API.
6. `examples/arise` không khởi động được trong `QuestService` thật (`pipeline docs-review step accuracy: unknown agent "reviewer"`); `validateTree` chỉ kiểm cấu trúc nên không bắt được. Không đụng vì không thuộc P10.

## Follow-up sau accept (2026-11-22): sửa quan sát 1 đến 3 trước P11

Người dùng chọn sửa quan sát 1, 2, 3; các quan sát 4 đến 6 (`quest.completed` thiếu pipeline/labels, API không lộ `step_outputs`, `examples/arise` thiếu agent `reviewer`) vẫn hoãn. Đánh số giữa tóm tắt giao việc và tài liệu có thể khác nhau; tiêu đề trong mục "Quan sát" ở trên là bản chuẩn.

### 1. Id step có dấu gạch ngang trong biểu thức

- Đã xác minh: `parseExpr` đã chấp nhận `steps["approve-reply"].state` (chỉ số phải là literal, allow-list không đổi). `steps.approve-reply.state` vẫn bị đọc là phép trừ và vẫn bị từ chối.
- Sửa (`core/src/expr/expr.ts`): khi lỗi là phép `-` giữa các đường field có gốc hợp lệ, thông báo thêm gợi ý dạng ngoặc, ví dụ `steps["approve-reply"].state`; nhiều dấu gạch (`steps.a-b-c.outputs.next-step`) ghép đúng. Phép trừ thật (`event.n - 1`) không có gợi ý và vẫn bị từ chối; không nới allow-list.
- Test: `expr.test.ts` (đánh giá dương `steps["approve-reply"].state`, `outputs["next-step"]`, gợi ý, offset, không gợi ý cho phép trừ thật); `registry/validate-tree.test.ts` (`when` trong file pipeline báo đúng dòng 3 kèm dạng ngoặc; dạng ngoặc hợp lệ). Tài liệu: `docs/config.md` mục Templates and expressions.

### 2. Event khai báo bằng file

- Phát hiện khác với ghi chú ban đầu: `events/*.yaml` **không** nằm trong `Registries` (không có `registries.events`, schema `EventSchemaFile` không có `enabled`) và không ai nạp nó lúc chạy; `eventKnown`/`KindSets.events` cũng chỉ biết event của module nên `event.emit` và `wait` trigger trỏ tới event khai báo bằng file cũng bị validate tĩnh từ chối.
- Sửa: `core/src/registry/event-files.ts` (`loadEventDecls(layers)`: tên file là tên event, lớp sau thắng theo thứ tự builtin, module, user, project; file sai hoặc `id` lệch tên bị bỏ qua, `arise validate` vẫn báo; `eventPayloadProblem`). `ActionRegistry` nạp theo cùng `layers` với action manifest, có `eventDecl(name)` và đưa tên vào `sets().events` (validate tĩnh). Server `ConfigRuntime.validateEvent`: tiền tố của kernel (`quest.` `arise.` `hook.` `cron.` `watch.`) không đổi; `custom.*` tự do trừ khi có file khai báo thì áp schema; event của module vẫn đứng trước; sau đó là khai báo bằng file; còn lại vẫn là `undeclared event`.
- **Vòng sửa sau review của parent (precedence theo lớp):** bản đầu tìm trong `baseActions` trước rồi tới các project nên schema của project bị bỏ qua và event cùng tên giữa các project phụ thuộc thứ tự chèn. Nay `EventBus.emit` nhận thêm `repoId` nội bộ của core (không đổi SDK; `repoScope(repoId)` bỏ qua `null`/`undefined`) và truyền cho validator. Nơi phát có ngữ cảnh project truyền `repoId`: `eventsCap` của step (gồm `event.emit` và event của script), `runWatcher`, `then` (`then-caps`), webhook của project (`Resolved.repo`) và watch gắn quest. Khai báo áp dụng: (a) emit có `repoId` của một project đã nạp dùng `ActionRegistry.eventDecl` của chính project đó (builtin, module, user, project; project thắng user), không bao giờ nhìn project khác, tên không khai báo ở đó là `undeclared event`; (b) emit không có project (webhook/cron/watch cấp base, integration, test) dùng khai báo của base; (c) tên chỉ có ở project: chấp nhận nếu mọi project khai báo cùng schema (so sánh sâu), nếu khác nhau thì trả lỗi tường minh `<name> is declared differently by projects a, b; ...` (tên project sắp xếp, không phụ thuộc thứ tự chèn). Lựa chọn (c) là quyết định an toàn mặc định, không tạo hợp đồng event mới; phương án khác nếu parent muốn: bắt buộc khai báo ở lớp user, hoặc chấp nhận schema của project đầu tiên (không chọn vì phụ thuộc thứ tự).
- `examples/arise/events/stripe.payment.failed.yaml` thêm mới (`stripe.py` phát event này nhưng trước đó chưa có khai báo); `zendesk.ticket.created` đã có. `key` của file event vẫn chưa được bus dùng để dedupe (như trước, chưa có đường nối; không đổi phạm vi).
- Test: `registry/event-files.test.ts`; `server/src/app/config-runtime.test.ts` (hai test) dựng cây thật (`events/foo.bar.yaml` ở user layer, `.arise/events/proj.only.yaml` ở một project): emit hợp lệ được nhận, payload sai bị từ chối, `custom.*` tự do vẫn nhận, event chưa khai báo vẫn bị từ chối, validate tĩnh cho `event.emit`/`wait` trigger không còn báo lỗi. Test đỏ khi bỏ bản sửa. Test thứ hai (vòng precedence): user `foo.bar` cần `id:string`, project A ghi đè cần `n:number`, project B không ghi đè; `dup.x` khai báo khác nhau ở A và B; tám quest thật chạy `event.emit` (không agent/LLM) ở hai project, hợp lệ theo schema của chính project và sai theo schema của project/lớp khác; kèm emit toàn cục (base), có `repoId`, project-only một khai báo, và xung đột `dup.x`. `core/src/bus.test.ts` kiểm tra `repoId` tới validator.

### 3. Chặn semaphore không tính vào `recovery.retry`

- Nguyên nhân: `runOne` trả `retry` `semaphore <key>`, `settle` đổi thành lỗi `transient` nên mỗi lần chờ tăng `retry` counter, chờ `backoffSec` và ghi timeline.
- Sửa: kết quả hành động có trường nội bộ `contended` (không đổi SDK; `ActionStepResult` trong `fsm/types.ts`), đặt bởi `runOne` khi `enterNamed` bị chặn (agent, model, runtime) và bởi `runMap` khi không phần tử nào chạy được (phần tử đang chạy giữ nguyên hold). `settle` đổi thành `StepError` mới `contended`. FSM: `running` đi `retry_wait` với pause `retry` đánh dấu `queued`, một job bền `quest.timer` sau `CONTENTION_RETRY_MS` (1s), không đổi counter, không timeline, không metric/log retry; `waiting` giữ `waiting`. Ngân sách retry đã cạn không ảnh hưởng. Không `setInterval`, không vòng bận; chờ nối tiếp qua job bền nên sống qua restart. `continue.ts` không ghi event `resumed` cho pause `queued`.
- Chưa làm (hoãn): đánh thức ngay khi hold được nhả (hiện chờ tối đa 1s mỗi vòng); cần bảng người chờ (migration) nên để sau.
- Test: `exec/map-run.test.ts` mô tả "semaphore contention" (step map và step agent thường bị giữ ngoài, 5 vòng lớn hơn `retry.max`, counter `retry` bằng 0, timer ngắn, không `retry`/`resumed`, quest không needs_human, nhả hold rồi hoàn tất; lỗi tạm thời thật vẫn tính counter); `fsm/transition.test.ts`; `recovery/continue.test.ts`. Hai test contention đỏ khi `settle` bỏ phân biệt `contended`.
- `examples/research/config.yaml`: bỏ `recovery.retry` (`max: 8`, `backoffSec`); peak đồng thời theo model vẫn bằng 2; `tests/examples-research.test.ts` thêm khẳng định không có timeline `retry`/`resumed` (đỏ với mã cũ: quest chờ `retry 1/3 in 27s`). Docs: `docs/recovery.md`, `docs/plan.md`, `docs/api.md` (`pause.queued`).

### Flake `tests/flow-control.test.ts` (phát hiện ở full check của parent)

Test "stops every child and runs the compensation step" thỉnh thoảng đỏ (`undo` còn `pending`); đã tái hiện ở HEAD sạch (stash toàn bộ thay đổi: 2/12 lần đỏ), nên không do follow-up này. Nguyên nhân: `onQuestCancelled` thấy con còn đang dừng thì xếp lại chính nó `RETRY_MS = 1000` sau (đúng thiết kế production), còn test chỉ chạy 3 lần `settle` (tick đồng hồ thật, khoảng 200 ms) nên tuỳ thời điểm job chưa đến hạn. Sửa ở test, không tăng timeout: sau mỗi `settle` đẩy đồng hồ job qua hạn xếp lại (`worker.tick(Date.now() + 2 * CANCEL_RETRY_MS)`, cách các test khác như `pump` dùng). Sau sửa 30/30 lần xanh. Không có thay đổi production.

### Gates của follow-up

- Parent accept sau review production và chạy độc lập `bun run check` PASS: 1624 test, 0 fail, 15 snapshot không đổi, 5720 expect; `sdk api: unchanged`; ratchet phase P10 mọi metric bằng 0, không nâng baseline; knip sạch; coverage core 98.6 / sdk 99.3 / server 85.9 / adapters 85.3; diff coverage core+sdk 98.7%, khác 82.5%. Ba file `tests/examples-*.test.ts` xanh (9 test). `scripts/phase.json` vẫn P10. `bun run denylist` clean (7 pattern, full tree), `git diff --check` sạch. Commit: `fix(core): validate scoped events and queue semaphore contention`. Hai warning lint comma operator trong `runtime/sessions.test.ts` có sẵn, không chặn check; build chỉ cảnh báo chunk lớn.

## Gates

Lần chạy cuối sau `bun run format`:

- `bun run check` PASS: 1610 test, 0 fail, 15 snapshot không đổi, 5583 expect; `sdk api: unchanged`; 15 schema cập nhật; ratchet phase P10 mọi metric bằng 0, không nâng baseline; knip sạch; coverage core 98.5 / sdk 99.3 / server 85.8 / adapters 85.3; diff coverage core+sdk 98.6% (không có thay đổi), khác 82.4%.
- Ba file e2e chạy lặp ba lần liên tiếp: xanh mỗi lần; test đặt timeout 40s (`E2E_TIMEOUT_MS`) vì mỗi lần chạy script Python mất vài chục ms.

Số liệu trên là của lần chạy cuối, sau mọi thay đổi code, test, timeout và tài liệu. `bun run denylist` clean (7 pattern, full tree), `git diff --check` sạch, `git diff --stat HEAD -- packages/core packages/sdk` rỗng.

## Bước tiếp theo

P10 và follow-up 1–3 đã được parent accept. Subagent mới tiếp tục P11 theo plan; chỉ chuẩn bị repo mẫu local cho tới khi người dùng chọn đích publish GitHub. Quan sát 4–6 và đánh thức semaphore tức thì vẫn hoãn.
