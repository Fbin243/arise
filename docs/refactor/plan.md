# Kế hoạch refactor arise thành framework điều phối agent tổng quát

> Branch: `refactor/core-kernel`. Tiến độ: `docs/refactor/progress.md`. Quy trình: `docs/refactor/README.md`.
> Tài liệu liên quan: `docs/refactor/review.md` (đánh giá ban đầu, không phải code sau refactor).
> Ràng buộc giữ nguyên trong suốt quá trình: chạy trên Bun, chỉ nghe loopback, một file SQLite, không chạy TypeScript của người dùng, không comment trong source, migration chỉ thêm vào (append-only), layering do `scripts/rules.ts` kiểm tra, `bun run check` phải xanh ở mọi commit.

---

## 0. Tổng quan

### 0.1 Mục tiêu cuối

1. **Core là một microkernel**: chỉ chứa domain model, máy trạng thái, durability, event, registry, policy framework, human-in-the-loop, time trigger, bộ step tối thiểu và read model. Không có OpenCode, GitHub, Telegram. Git chỉ còn được dùng khi quest gắn với một repo, và nằm sau một lớp riêng.
2. **SDK v2 ổn định**: step dùng capability thay cho `StepContext` 30 thành viên; một registry step duy nhất; output có kiểu; step khai báo qua manifest (không cần TypeScript).
3. **Đúng 6 điểm mở rộng có hợp đồng rõ ràng** (Watcher, Webhook, Action, Runtime, Guardrail, Channel) cùng một bộ khái niệm cấu hình gọn (Agent, Pipeline, Trigger, Cron, Skill, MCP, Event schema). Xem mục **Mô hình khái niệm v2** ngay dưới.
4. **Thêm use case mới không phải sửa `packages/core` hay `packages/sdk`**. Được kiểm chứng bằng 3 use case mẫu ở Phase 10, và được đóng gói, chia sẻ qua **Pack** ở Phase 11.

### 0.2 Nguyên tắc thực hiện

| Nguyên tắc                                        | Áp dụng thế nào                                                                                                                              |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Strangler Fig**                                 | Dựng đường mới bên cạnh đường cũ, chuyển dần từng chức năng, xóa đường cũ khi không còn ai dùng                                              |
| **Branch by Abstraction**                         | Đưa một interface vào trước, cho code cũ cài interface đó, rồi thay cài đặt mà không đổi chỗ gọi                                             |
| **Parallel Change (expand → migrate → contract)** | Áp dụng cho DB và SDK: thêm cột/bảng/API mới, chuyển dữ liệu và chỗ gọi, rồi mới ngừng dùng cái cũ (cột cũ vẫn giữ vì migration append-only) |
| **Fitness function** (Evolutionary Architecture)  | Mỗi ranh giới kiến trúc mới đều có một kiểm tra tự động trong `rules.ts` hoặc test, để không bị thoái lui                                    |
| **Mỗi phase release được**                        | Không có "big bang". Kết thúc mỗi phase, daemon vẫn chạy được với cấu hình YAML hiện có                                                      |

### 0.3 Thứ tự và phụ thuộc

```mermaid
flowchart LR
  P0["P0 Lưới an toàn"] --> P1["P1 Persistence"]
  P1 --> PQ["PQ Cổng chất lượng"]
  PQ --> P2["P2 Máy trạng thái"]
  P2 --> P3["P3 SDK v2 + capability"]
  P3 --> P4["P4 Microkernel: tách git"]
  P3 --> P5["P5 Agent runtime trung lập"]
  P2 --> P6["P6 Durable execution + event"]
  P3 --> PC["PC Định dạng cấu hình YAML"]
  P6 --> PC
  PC --> P7["P7 Điều khiển luồng"]
  P4 --> P7
  P1 --> P8["P8 Application layer + server"]
  P3 --> P8
  P6 --> P9["P9 Observability"]
  P4 --> P10["P10 Kiểm chứng 3 use case"]
  P5 --> P10
  P7 --> P10
  P8 --> P10
  PC --> P11
  P10 --> P11["P11 Pack: chia sẻ qua git"]
```

- **Đường găng (critical path):** P0 → P1 → PQ → P2 → P3 → P4 → P7 → P10 (PC chen giữa P3/P6 và P7). PQ chỉ bật các rule rẻ ngay; các rule đắt được siết dần theo bảng ratchet ở PQ, mỗi phase sau phải giữ hoặc siết thêm. Hai phase P3 và P4 là nơi đổi **hợp đồng** (SDK, YAML), nên phải làm cùng một đợt.
- **Song song được:** P8 bắt đầu ngay sau P1 (chỉ đụng server). P5 chạy song song với P4. P6 chạy song song với P3–P4.

```mermaid
gantt
  title Lộ trình đề xuất (tuần, 1 người toàn thời gian)
  dateFormat  X
  axisFormat  %s
  section Nền tảng
  P0 Lưới an toàn           :p0, 0, 1
  P1 Persistence            :p1, after p0, 2
  PQ Cổng chất lượng        :pq, after p1, 1
  P2 Máy trạng thái         :p2, after pq, 2
  section Hợp đồng
  P3 SDK v2 + capability    :p3, after p2, 3
  P4 Microkernel tách git   :p4, after p3, 2
  P5 Agent runtime          :p5, after p3, 2
  section Hạ tầng
  P6 Durable + event        :p6, after p2, 3
  P8 Application layer      :p8, after p1, 3
  section Mở rộng
  PC Định dạng YAML         :pc, after p4, 2
  P7 Điều khiển luồng       :p7, after pc, 2
  P9 Observability          :p9, after p6, 1
  P10 Kiểm chứng            :p10, after p7, 1
  P11 Pack                  :p11, after p10, 3
```

Tổng cộng khoảng **20–23 tuần** cho một người (tính cả P11), hoặc **11–13 tuần** cho hai người chạy song song hai nhánh "hợp đồng" và "hạ tầng".

---

## Mô hình khái niệm v2 (đã chốt)

Đây là "từ điển" mà mọi phase phía dưới phải tuân theo. Code, YAML, API, dashboard, CLI và tài liệu dùng đúng các tên này.

### Nguyên tắc đặt tên

1. Tên nói đúng việc nó làm, bằng từ người dùng hiểu, không cần đọc code.
2. Tránh từ chung chung: `Source`, `Provider`, `Sink`, `Hook`, `Host`, `Engine`, `Manager`, `Handler`, `Ops`, `Service` (trừ application service), `Check`, `Probe`.
3. Không có hai tên gần giống nhau cho hai thứ khác nhau (ví dụ `Hook` và `Webhook`, class `Engine` và thư mục `core/engine/`).
4. Không mượn thuật ngữ của hệ khác nếu người dùng arise phải học thêm mới hiểu.
5. Một từ chỉ có một nghĩa trong toàn hệ thống.
6. Chỉ đổi tên những gì gây hiểu nhầm. Tên đang tốt thì giữ.

### Bức tranh tổng thể

```mermaid
flowchart LR
  subgraph EXT["6 điểm mở rộng (logic mới, viết bằng script hoặc plugin)"]
    W["Watcher"]
    WH["Webhook (parser)"]
    ST["Action"]
    RT["Runtime"]
    GR["Guardrail"]
    CH["Channel"]
  end
  subgraph CFG["Cấu hình (chỉ khai báo)"]
    AG["Agent"]
    PL["Pipeline"]
    TR["Trigger"]
    CR["Cron"]
    SK["Skill"]
    MCP["MCP"]
    ES["Event schema"]
  end
  subgraph DATA["Dữ liệu lúc chạy (không chia sẻ)"]
    Q["Quest"]
    F["Facts"]
    O["Outputs"]
    L["Labels"]
    SS["step_state (nội bộ)"]
  end
  PACK["Pack"] --> EXT
  PACK --> CFG
  W -->|event| TR
  WH -->|event| TR
  CR -->|then| ST
  TR -->|then| ST
  ST -->|"uses: pipeline.start"| Q
  PL --> ST
  ST -->|"uses: agent"| AG
  AG --> RT
  GR -.->|bọc quanh| ST
  Q --> CH
  CH -->|decide / message| Q
```

### 6 điểm mở rộng

Đây là **những chỗ duy nhất** người dùng thêm được logic mới. Mỗi điểm có một hợp đồng ổn định, viết được bằng script (theo script protocol, không cần TypeScript) hoặc bằng plugin TypeScript trong builtin. Tất cả đóng gói được vào Pack.

| Điểm mở rộng  | Làm gì                                                                                                                      | Ví dụ                                                              | Thay cho cái gì hiện nay                                                                      |
| ------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| **Watcher**   | Theo dõi một thứ bên ngoài theo chu kỳ và phát event khi có thay đổi                                                        | giá cổ phiếu, ticket mới, CI xong, file thay đổi                   | `Probe`, `wait.poll`, `polls.ensure`, poll của script trả `wait`, thư mục `watchers/` kiểu cũ |
| **Webhook**   | Nhận HTTP từ bên ngoài, xác thực chữ ký, chuyển thành event                                                                 | GitHub, Stripe, Zendesk, Linear                                    | `WebhookProvider` của integration, route cứng `/webhooks/github`                              |
| **Action**    | Một việc làm được tái sử dụng: step trong pipeline gọi nó qua `uses:`, `then:` của Trigger/Cron/Webhook/Watcher cũng gọi nó | `seo.score`, `sql.run`, `k8s.rollout`, `slack.send`                | `kind` tĩnh, `StepKind` + `StepDefinition`, action riêng của Cron và Webhook                  |
| **Runtime**   | Phần mềm thực sự chạy agent                                                                                                 | `opencode`, `claude-code`, `codex`, `llm` (gọi API thẳng)          | `RuntimePort` gắn cứng OpenCode                                                               |
| **Guardrail** | Chặn, cho qua hoặc sửa input trước/sau agent và step                                                                        | chặn đọc `.env`, che PII, ngân sách theo team, ép định dạng output | Logic rải trong `QuestOps.agent()`, `checkBudget`                                             |
| **Channel**   | Gửi thông báo cho người và nhận quyết định của họ                                                                           | Slack, Discord, email, Telegram                                    | `NotifierPort`, `NOTIFY_KINDS`, notifier script, step `notify`                                |

**Watcher**

- Gồm hai phần: **định nghĩa** (`watchers/<id>.yaml` + script: theo dõi cái gì, tham số, event phát ra, chu kỳ mặc định) và **watch đang chạy** (một instance với tham số cụ thể, tạo từ YAML, CLI hoặc do agent tạo; có hạn dùng; có thể gắn với một quest).
- Script nhận stdin `{ protocol, params, state }`, in ra `{ events: [...], state }`. `state` được lưu giữa các lần chạy, nên watcher tự biết "cái gì là mới".
- Step `wait` không tự poll nữa. Khi cần chờ một thứ bên ngoài, kernel tạo một watch gắn với quest, rồi step đợi event qua subscription. Watch tự dừng khi step rời trạng thái `waiting`.

```yaml
id: zendesk.ticket-updated
description: Phát event khi ticket đổi trạng thái
params: { ticket: { type: string } }
emits: [zendesk.ticket.updated]
every: 2m
run: scripts/zendesk-watch.py
```

**Webhook**

- Cấu hình route vẫn như hiện nay (`webhooks/<id>.yaml`: secret, chữ ký, coalesce, rate limit).
- Phần **mở rộng được** là **parser**: xác thực chữ ký theo kiểu riêng và chuyển payload thành danh sách event. Viết bằng script hoặc plugin. Parser GitHub chuyển vào pack/builtin `github`, không còn route riêng trong server.
- Phần "làm gì với event" không nằm trong webhook nữa mà là `then:` (Trigger, xem dưới).

**Action**

- Phân biệt rõ hai khái niệm (giống GitHub Actions):
  - **Step** là một nút trong pipeline, thuộc core, **không** phải điểm mở rộng: có `id`, `needs`, `stage`, `when`, `on`, `retry`, `timeoutMin`, `idleMin`, trạng thái trong `step_state`, output trong `step_outputs`.
  - **Action** là phần logic tái sử dụng mà step gọi tới bằng `uses:`. Đây là điểm mở rộng.
- YAML đổi từ `kind:` + field phẳng sang `uses: <action>` + `with:`. `with:` được validate bằng schema riêng của từng action.
- **Cùng một danh mục action** được dùng ở cả step của pipeline lẫn `then:` của Trigger, Cron, Webhook, Watcher. Không còn `CronActionSchema` và `WebhookActionSchema` riêng.

```yaml
steps:
  - id: plan
    uses: agent
    with: { agent: planner, prompt: "{{facts.request}}" }
  - id: score
    uses: seo.score
    needs: [plan]
    with: { url: "{{steps.plan.outputs.url}}" }
```

- Action có sẵn trong core: `agent`, `script`, `wait`, `approval`, `pipeline.start`, `pipeline.call` (P7), `event.emit`, `channel.send`. Kind `shell` gộp vào `script`. Kind `notify` cũ thành `channel.send`.

**Runtime**

- Hợp đồng `AgentRuntime` (P5): `start(req) → AsyncIterable<AgentEvent>`, `abort`, khai báo khả năng (structured output, tool, MCP, hội thoại).
- Runtime ngoài viết bằng ACP (Agent Client Protocol) qua stdio, khai báo trong `runtimes/<id>.yaml`. Không cần adapter TypeScript.
- Agent chọn runtime bằng `runtime: opencode` (mặc định).

**Guardrail**

- Chạy tại các điểm cố định: `beforeAgent`, `afterAgent`, `beforeStep`, `afterStep`.
- Chỉ được làm ba việc: **cho qua**, **chặn** (kèm lý do, step thành `fail` hoặc `needs_human`), **sửa input** (prompt, options). `afterAgent` được yêu cầu chạy lại (retry) khi output sai định dạng.
- Không được gọi agent khác, không được phát event, không được đổi trạng thái quest. Như vậy guardrail không thể trở thành "workflow ẩn".
- Khai báo trong `guardrails/<id>.yaml` + script, gắn ở cấp agent, pipeline hoặc toàn cục.
- Các chính sách có sẵn của core (budget, fallback model, ghi chi phí) cũng chạy theo cùng chuỗi này nhưng nằm trong core.

**Channel**

- Hai chiều: **gửi** (`send(message)`) và **nhận** quyết định (nút Approve trên Slack thành signal `decide` gửi về quest).
- `kind` của thông báo là chuỗi tự do có namespace, không còn danh sách `NOTIFY_KINDS` cố định.
- Khai báo trong `channels/<id>.yaml` (lệnh hoặc plugin + cấu hình). Pipeline, agent, cron chọn channel bằng `deliver: [slack-team]`.
- Telegram trở thành một channel cộng với một client gọi HTTP API của daemon. Không còn `Host` rộng có hình dạng Telegram.

**Không phải điểm mở rộng:** Workspace. Thư mục làm việc do core quyết định theo quy tắc ở mục "Repo và thư mục làm việc" dưới. Không có `WorkspaceProvider` cho người dùng cắm vào.

### Cấu hình (chỉ khai báo, chia sẻ được qua Pack)

| Khái niệm        | File                                                 | Ghi chú                                                                                                                                                 |
| ---------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Agent**        | `agents/<id>.yaml` + `.md`                           | Đổi tên từ **Bot**. Gồm `role`, `model`, `runtime`, `prompt`, `permissions`, `skills`, `mcps`, `fallbackModels`. Từ "bot" chỉ còn dùng cho Telegram bot |
| **Pipeline**     | `pipelines/<id>.yaml`                                | Giữ tên. Danh sách step + `limits` + `inputs`                                                                                                           |
| **Trigger**      | `triggers/<id>.yaml` hoặc viết tại chỗ trong `then:` | "Khi có event X (thỏa điều kiện) thì làm Y". Xem dưới                                                                                                   |
| **Cron**         | `cron/<id>.yaml`                                     | Giữ tên, tách riêng với Watcher. Chạy theo giờ, có `then:`                                                                                              |
| **Skill**        | `skills/<id>/SKILL.md`                               | Giữ tên                                                                                                                                                 |
| **MCP**          | `mcps/<id>.yaml`                                     | Giữ tên                                                                                                                                                 |
| **Event schema** | `events/<name>.schema.json`                          | Khai báo dạng dữ liệu của event, dùng để validate                                                                                                       |

`tools/` (bật tắt tool của OpenCode) không còn là khái niệm riêng mà thành tùy chọn của runtime: `runtimeOptions.opencode.tools`.

**Trigger**

Trigger là **một bộ máy duy nhất trong core** nối event với hành động. Nó gộp: `filter`, `transform`, `actions` của webhook; `action` của cron; phần so khớp `until`/`react` của step `wait`.

```yaml
id: vip-ticket
when: [zendesk.ticket.created, email.received]
if: event.data.priority == "high"
filter: scripts/enrich.py
dedupeKey: "{{event.data.id}}"
debounce: 30s
rateLimit: 20/m
concurrency: 1
then:
  uses: pipeline.start
  with:
    pipeline: acme/triage:ticket-triage
    facts: { ticket: "{{event.data.id}}" }
    labels: { team: support }
```

- `when`: một hoặc nhiều tên event, kể cả event của arise (`quest.completed`, `quest.blocked`).
- `if`: một biểu thức boolean chỉ đọc field (CEL giới hạn, Phase C). `filter`: script được bỏ qua event hoặc trả về input đã chỉnh.
- `then`: đúng một step trong danh mục step (thường là `pipeline.start`, `agent`, `channel.send`, `event.emit`).
- Core bảo đảm: chống trùng theo `dedupeKey`, xác nhận đã xử lý, chạy lại sau khi daemon khởi động lại, giới hạn tốc độ.
- Viết tại chỗ trong Webhook, Watcher, Cron (`then:`) thì core tự sinh một trigger ẩn. Viết riêng trong `triggers/` khi cần nhiều nguồn event hoặc phản ứng với event của arise.
- Trigger **không phải điểm mở rộng**: muốn tùy biến thì dùng `if`, `filter` hoặc viết một Action mới.

### Dữ liệu lúc chạy (không chia sẻ)

| Khái niệm     | Là gì                                                                                                | Ai ghi                                         | Thay cho                                                                                  |
| ------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------- |
| **Quest**     | Một lần chạy pipeline với input cụ thể. Có thể gắn repo hoặc không                                   | Trigger, Cron, CLI, API, step `pipeline.start` | Giữ tên. Không còn bắt buộc repo                                                          |
| **Facts**     | Dữ liệu người dùng hoặc trigger biết về quest (ticket id, URL, yêu cầu)                              | Người tạo quest, step `facts.set`              | Giữ tên, nhưng **chỉ** chứa dữ liệu nghiệp vụ                                             |
| **Outputs**   | Kết quả có kiểu của từng step, đọc bằng `{{steps.<id>.outputs.<field>}}`                             | Step                                           | Fact kiểu `plan.text`, `pr.number`                                                        |
| **Labels**    | Nhãn key-value để lọc, nhóm, đặt giới hạn đồng thời và ngân sách (`project: arise`, `team: support`) | Người tạo quest, trigger                       | Không có. Thay cho ý tưởng "project tenant"                                               |
| `step_state`  | Trạng thái điều khiển nội bộ: attempt, loop, `waiting_since`, `paused_until`, `session_id`           | Chỉ FSM                                        | Fact `retry.*`, `resume.*`, `quota.*`, `pause`, `loops.*`, `wait.*`, `session.*`, `rerun` |
| `quest_links` | Quan hệ cha con giữa quest                                                                           | Action `pipeline.call`, `pipeline.start`       | Fact `intake.parent`                                                                      |

Không dùng từ "memory" cho facts, vì "memory" trong thế giới agent có nghĩa khác (trí nhớ dài hạn của agent).

### Repo và thư mục làm việc

Không có khái niệm Workspace cho người dùng cấu hình. Quy tắc cố định trong core:

| Quest                                  | Thư mục làm việc                                                         | Thao tác git                                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Có `repo`                              | git worktree trên branch `arise/<id>` (như hiện nay)                     | `commit`, `push`, `rebase`, `{{diff}}` hoạt động                                                |
| Không có `repo`, có step `agent`       | thư mục thường `~/.arise/workspaces/<quest-id>/`, dọn khi quest kết thúc | Bỏ qua (step tự commit thì no-op). Action bắt buộc git như `repo.push` báo lỗi cấu hình rõ ràng |
| Không có `repo`, không có step `agent` | không tạo thư mục                                                        | không có                                                                                        |

Khái niệm **Repo** giữ nguyên. Chỉ thay đổi: `quests.repo_id` cho phép null, và mọi chỗ đang giả định luôn có repo phải kiểm tra trước.

### Phần cố định trong core (không mở rộng)

Quest; luật điều khiển step (`needs`, `on.fail` / `on.revise` / `on.timeout`, `goto`, `retry`); Outcome (`success`, `fail`, `revise`, `wait`, `halt`); Facts, Outputs, Labels; trạng thái hiển thị suy ra lúc đọc và lane; recovery, guard, budget (ngưỡng cấu hình được); migration; event bus và idempotency; Trigger engine; script protocol; signal `decide` và `message`.

### Đóng gói: Pack

**Pack** chứa mọi thứ chia sẻ được: điểm mở rộng (watchers, webhook parsers, steps, runtimes, guardrails, channels) và cấu hình (agents, pipelines, triggers, cron, skills, mcps, event schemas). Phần lớn pack chỉ có cấu hình. Id có namespace (`acme/writer`). Chi tiết ở Phase 11.

Khái niệm **Integration** bị bỏ. Nó được thay bằng Pack (đóng gói) cộng các điểm mở rộng (logic). Builtin TypeScript (`code`, `github`, `intake`, `telegram`) đăng ký từng phần qua `defineAction`, `defineWatcher`, `defineWebhookParser`, `defineChannel`, `defineRuntime`, `defineGuardrail`. `ports` override và `defaultPipeline` bị bỏ (`defaultPipeline` thành cấu hình `config.yaml`).

### Bảng đổi tên

| Hiện nay                                                                     | Mới                                                                                                             | Phase   |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------- |
| Bot, `bots/`, `bot:`, `BotSchema`                                            | **Agent**, `agents/`, `agent:`, `AgentSchema`                                                                   | P3      |
| `kind:` + field phẳng                                                        | `uses:` + `with:`                                                                                               | P3      |
| `access: read-only \| worktree-write`                                        | `permissions: { workspace: read \| write }`                                                                     | P3      |
| Outcome `changes`, `on.changes`                                              | `revise`, `on.revise`                                                                                           | P2      |
| Signal `approve`, `reject`, `answer`, `feedback`, `accept`, `reply`, `steer` | `decide { choice, note? }` và `message { text }`                                                                | P2      |
| Event `penalty_zone`, `re_arise`, `cleared`                                  | `quest.blocked`, `quest.restarted`, `quest.completed`                                                           | P4      |
| `NOTIFY_KINDS` cố định, `NotifierPort`, notifier script                      | **Channel**, kind tự do có namespace                                                                            | P3      |
| Probe, `wait.poll`, `polls.ensure`                                           | **Watcher** (watch gắn với quest)                                                                               | P6      |
| `StepSchema.watchers`, thư mục `watchers/` nạp như cron                      | xóa                                                                                                             | P3      |
| Integration, `defineIntegration`                                             | Pack + `define*` cho từng điểm mở rộng                                                                          | P3, P11 |
| class `Engine` (server)                                                      | `QuestService`                                                                                                  | P8      |
| class `Pipeline` (`core/pipeline.ts`)                                        | `QuestExecutor`                                                                                                 | P2      |
| `QuestOps`                                                                   | `StepContext` (bản mới dựa trên capability)                                                                     | P3      |
| `Host` (SDK)                                                                 | `AriseClient`                                                                                                   | P8      |
| `kinds/` (kind manifest dự kiến)                                             | `actions/`                                                                                                      | P3      |
| Kind / step type (`StepKind`, `StepDefinition`, `defineStep`)                | **Action** (`ActionDefinition`, `defineAction`, `ActionRegistry`); **Step** chỉ còn nghĩa là nút trong pipeline | P3      |
| Middleware/hook người dùng                                                   | **Guardrail**                                                                                                   | P3      |
| Project (tenant) dự kiến                                                     | **Labels**                                                                                                      | P4      |

**Giữ nguyên:** Quest, Pipeline, Step, Skill, MCP, Webhook, Watcher, Cron, Facts, Repo, Outcome `success`/`fail`/`wait`/`halt`, lane, tên `arise`, tên package `@arise/sdk`.

### Thứ tự ưu tiên điểm mở rộng

**Runtime → Action → Channel → Webhook parser → Guardrail.** Watcher chủ yếu là dọn dẹp (gộp probe và poll), không cần làm mới từ đầu.

---

## Phase 0. Lưới an toàn

**Mục tiêu:** có thể refactor mạnh tay mà biết ngay khi làm hỏng hành vi.

### Các bước

1. **Sửa môi trường.** Xóa `node_modules` cũ, chạy `bun install` lại để có biome và grammy. Xác định nguồn của lỗi `better-sqlite3` (dependency bắc cầu) và loại nó ra. Sửa `packages/mcp/tsconfig.json` cho có `types: ["bun"]`. Kết quả: `bun run check` xanh trên `main`.
2. **Viết characterization test** (golden master) cho các luồng chính, dùng `tests/harness.ts` và các fake trong `core/fakes.ts`:
   - Quest chạy qua `agent → shell → approval → notify`, đi hết đến `done`.
   - Loop `on.fail goto` có `maxLoops`.
   - `wait` + `react` khi nhận event.
   - Retry, pause vì quota, resume sau khi restart.
   - Cron và watch kích hoạt quest.

   Mỗi test ghi lại **chuỗi trạng thái của step và các event phát ra** thành snapshot. Từ đây về sau, mọi phase đều phải giữ snapshot không đổi, trừ khi chủ động cập nhật.
3. **Snapshot hợp đồng SDK.** Sinh `.d.ts` của `packages/sdk` bằng `tsc --emitDeclarationOnly`, lưu vào `scripts/sdk-api.snapshot.d.ts`, và thêm một script so sánh vào `bun run check`. Mọi thay đổi SDK sau này đều hiện rõ trong diff.
4. **Thêm fitness function** vào `scripts/rules.ts` ở chế độ "chỉ báo cáo" (chưa làm fail), để đo mức nợ ban đầu:
   - Đếm số symbol git trong `packages/core` và `packages/sdk` (`commitAll`, `rebase`, `worktree`, `branch`, `push`, `diff`).
   - Đếm số lần dùng `as never` và `as unknown as`.
   - Đếm số chỗ `.catch(() => undefined)`.
   - Đếm số chỗ gọi `db.prepare` nằm ngoài thư mục store.

### Pattern và công cụ

| Thứ dùng                                  | Loại                                 | Vì sao                                                                                                               |
| ----------------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| **Characterization test / Golden Master** | Kỹ thuật kiểm thử (Michael Feathers) | Code hiện tại là bản đặc tả duy nhất. Chụp lại hành vi trước khi sửa thì refactor mới an toàn                        |
| **Fitness function**                      | Evolutionary Architecture            | Biến các ranh giới kiến trúc thành kiểm tra tự động. Ban đầu chỉ đo, sau mỗi phase thì siết thành điều kiện bắt buộc |
| **API snapshot**                          | Kiểm soát hợp đồng                   | SDK là thứ khó đổi nhất. Snapshot giúp mọi thay đổi đều là chủ đích                                                  |
| `bun:test` với `toMatchSnapshot`          | Thư viện có sẵn                      | Không thêm dependency                                                                                                |

**Xong khi:** `bun run check` xanh. Có ≥ 6 characterization test. Có báo cáo số liệu nợ ban đầu.

---

## Phase 1. Persistence: Repository và Unit of Work

**Mục tiêu:** gom toàn bộ SQL về một chỗ, bỏ `as never`, có transaction rõ ràng. Đây là nền cho FSM (P2) và outbox (P6).

### Hiện trạng

SQL thô đang nằm rải ở `core/store.ts`, `core/lifecycle.ts`, `core/dispatcher.ts` (`tick`) và `server/host.ts` (`questIdsOf`, CDC). Kết quả trả về được ép kiểu bằng `as never`.

### Các bước

1. Tạo thư mục `packages/core/src/store/` gồm:
   - `db.ts`: mở `bun:sqlite`, bật WAL và foreign key, tạo instance `Kysely<Schema>`.
   - `schema.ts`: interface `Schema` mô tả các bảng hiện có (viết tay, khớp với `migrations.ts`).
   - `quests.ts`, `steps.ts`, `facts.ts`, `events.ts`, `deliveries.ts`, `repos.ts`: mỗi file là một repository có kiểu.
   - `uow.ts`: `withTx(fn)`, mọi thao tác ghi có nhiều bảng đều đi qua đây.
2. `migrations.ts` **giữ nguyên** và vẫn chạy bằng code hiện tại. Kysely chỉ dùng làm query builder, không dùng hệ thống migration của nó.
3. Chuyển dần từng nhóm method của `Store` sang repository (Branch by Abstraction): `Store` tạm thời chuyển tiếp lời gọi sang repository, sau đó xóa.
4. Chuyển phần SQL trong `lifecycle.ts`, `dispatcher.tick` và `host.ts` vào repository.
5. **Migration mới (expand), tách facts thành 3 loại dữ liệu** (xem "Dữ liệu lúc chạy" ở Mô hình khái niệm v2):
   - `quest_links(parent_id, child_id, kind)` thay cho fact `intake.parent`. Builtin intake ghi vào bảng này. Hàm `childQuestIds` đọc từ đây.
   - `step_state(quest_id, step_id, attempts, loops, waiting_since, paused_until, session_id, data_json)` chứa trạng thái điều khiển. Ở P1 chỉ tạo bảng và chuyển dữ liệu từ các fact `retry.*`, `resume.*`, `quota.*`, `pause`, `loops.*`, `wait.<id>.*`, `session.*`, `rerun`. Code đọc/ghi qua repository `StepStateRepo`. P2 giao toàn quyền ghi cho FSM.
   - `step_outputs(quest_id, step_id, attempt, json)` cho output của step. Ở P1 chỉ là nơi lưu, chuyển dữ liệu từ fact `plan.text`, `pr.number`, `pr.repo`. Template `{{facts.plan.text}}` cũ vẫn đọc được qua một lớp tương thích.
   - `quest_labels(quest_id, key, value)` có index theo `(key, value)`.
   - `quests.repo_id` cho phép null. SQLite không sửa được ràng buộc `NOT NULL` tại chỗ, nên viết một migration mới theo cách "tạo bảng mới, chép dữ liệu, đổi tên" (vẫn là append-only vì chỉ thêm migration). Repository trả `repoId: string | null`, mọi chỗ gọi `mustRepo` phải xử lý trường hợp null (sửa thật ở P4).
   - Sau bước này, `quest_facts` chỉ còn chứa dữ liệu nghiệp vụ.
6. Siết fitness function: không còn `db.prepare` nằm ngoài `core/src/store/`, không còn `as never` trong store, không còn ghi khóa điều khiển vào `quest_facts`.

### Pattern và công cụ

| Thứ dùng                         | Loại                 | Vì sao                                                                                                                                                                                        |
| -------------------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Repository**                   | Design pattern (DDD) | Mỗi aggregate có một chỗ truy cập dữ liệu duy nhất, có kiểu. Lifecycle và dispatcher không cần biết SQL                                                                                       |
| **Unit of Work**                 | Design pattern       | Đổi trạng thái và ghi event phải nằm cùng một transaction. Đây là điều kiện bắt buộc của outbox ở P6                                                                                          |
| **Kysely** + `kysely-bun-sqlite` | Thư viện             | Query builder có kiểu, nhẹ, không ép cách viết schema, không có engine riêng. Giữ được migration append-only tự viết. Chọn Kysely thay Drizzle vì không phải viết lại schema theo DSL của ORM |
| **Parallel Change**              | Kỹ thuật migration   | Thêm `quest_links`, `step_state`, `step_outputs`, `quest_labels` mà không xóa gì, đúng quy tắc append-only                                                                                    |
| **Tách dữ liệu theo vòng đời**   | Data modeling        | Dữ liệu nghiệp vụ (facts), kết quả (outputs), nhãn (labels) và trạng thái máy (step_state) có người ghi khác nhau, nên nằm ở bảng khác nhau                                                   |

**Không dùng:** Prisma (có engine và hệ migration riêng, xung đột với append-only), TypeORM (dựa vào decorator).

**Xong khi:** `Store` cũ đã bị xóa. Không còn `intake.parent` trong core. `quest_facts` chỉ chứa dữ liệu nghiệp vụ. Characterization test không đổi.

---

## Phase Q. Cổng chất lượng: lint, type, kiến trúc, test

**Mục tiêu:** biến các tiêu chí chất lượng thành rule máy kiểm tra, chạy trong `bun run check`, pre-commit và CI. Không dựa vào review bằng mắt. Rule rẻ bật ngay; rule đắt bật theo kiểu **ratchet**: chỉ được giảm số vi phạm, không được tăng, và chuyển sang bắt buộc khi phase tương ứng xong.

_Làm ngay sau P1 (lúc store đã gọn), trước P2. Khoảng 1–1,5 tuần (gồm viết bù test cho core)._

### Hiện trạng

- Biome đã bật `recommended` và một số rule tốt: `noExplicitAny`, `noNonNullAssertion`, `noDefaultExport`, `noEnum`, `noNestedTernary`, `noFloatingPromises`, `noMisusedPromises`, `noExcessiveCognitiveComplexity` (25), `useImportType`, `noConsole` (trừ cli, scripts).
- `tsconfig` đã `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUnused*`, `noImplicitOverride`.
- `scripts/rules.ts`: không comment, layering, không từ domain trong core, giới hạn 400 dòng. `scripts/fitness.ts` (P0) đo số liệu nhưng chỉ báo cáo.
- **Chưa có:** kiểm tra switch đủ case, vòng import, shadow, test `.only`, `exactOptionalPropertyTypes`, export/file/dependency thừa, ngưỡng coverage, kiểm tra kiến trúc ở mục 12 dưới dạng bắt buộc, cơ chế ratchet.

Số vi phạm đo được (Biome 2.6.8, trước P1):

| Rule                                          | Vi phạm | Rule                                     | Vi phạm |
| --------------------------------------------- | ------- | ---------------------------------------- | ------- |
| `useExhaustiveSwitchCases`                    | 0       | `noReExportAll`                          | 89      |
| `noImportCycles`                              | 0       | `noProcessEnv`                           | 48      |
| `noFocusedTests` / `noSkippedTests`           | 1 / 0   | `useAwait`                               | 66      |
| `noShadow`                                    | 2       | `useMaxParams` (4)                       | 34      |
| `noEvolvingTypes`                             | 1       | `noExcessiveLinesPerFunction` (50)       | 62      |
| `noUseless*` (catch, return, undefined, else) | ~7      | `useFilenamingConvention`                | 10      |
| tsc `exactOptionalPropertyTypes`              | ~30     | tsc `noPropertyAccessFromIndexSignature` | ~460    |

### Nhóm 1: bật ngay, sửa hết trong phase này

| Rule                                                                                        | Công cụ | Vì sao đáng                                                                                                                                   |
| ------------------------------------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `nursery/useExhaustiveSwitchCases`                                                          | Biome   | Thêm outcome, state, signal mới (P2, P3) thì mọi `switch` thiếu case báo lỗi ngay. Cụ thể hoá rule "handle every switch case" trong AGENTS.md |
| `suspicious/noImportCycles`                                                                 | Biome   | Giữ module tách bạch khi chia `Engine`, `QuestOps`. Đang 0, chỉ cần giữ                                                                       |
| `suspicious/noFocusedTests`, `noSkippedTests`                                               | Biome   | Một `.only` quên xoá làm CI chỉ chạy một test mà vẫn xanh                                                                                     |
| `suspicious/noShadow`, `noEvolvingTypes`                                                    | Biome   | Lỗi khó thấy khi đọc; số vi phạm rất ít                                                                                                       |
| `complexity/noUselessCatch`, `noUselessReturn`, `noUselessUndefined`, `style/noUselessElse` | Biome   | Code gọn hơn, sửa tự động được                                                                                                                |
| `style/useThrowOnlyError`, `suspicious/useErrorMessage`                                     | Biome   | Nền cho `StepError` có kiểu ở P2. Ném chuỗi hoặc `Error()` rỗng làm mất thông tin khi recovery phân loại lỗi                                  |
| `exactOptionalPropertyTypes`                                                                | tsc     | Phân biệt "không có field" với "field = undefined". Quan trọng cho DTO, YAML đã normalize và patch từng phần (`QuestPatch`, cấu hình)         |
| `correctness/noUnusedFunctionParameters`                                                    | Biome   | Lộ ra tham số thừa sau mỗi lần tách hàm                                                                                                       |

### Nhóm 2: siết dần theo phase (ratchet)

| Rule                                        | Ngưỡng     | Bắt buộc từ                                 | Phạm vi, ngoại lệ                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------- | ---------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `performance/noReExportAll`, `noBarrelFile` | 0          | P3                                          | SDK public entrypoints (`index.ts`, `plugin.ts`, `ports.ts`, `protocol.ts`) được miễn cả hai rule. Các entrypoint package khác chỉ được miễn `noBarrelFile`, chỉ tại đúng path được khai báo trong `package.json.exports`; vẫn phải export tên tường minh, không `export *`. Không miễn internal barrel hay glob `**/index.ts`. |
| `style/noExportedImports`                   | 0          | P3                                          |                                                                                                                                                                                                                                                                                                                                 |
| `noPropertyAccessFromIndexSignature` (tsc)  | 0          | P3 cho core + sdk, P8 cho server + adapters | Buộc phân biệt map động với object có schema; khớp với việc bỏ facts làm nơi chứa control state                                                                                                                                                                                                                                 |
| `suspicious/useAwait`                       | 0          | P5                                          | Cùng lúc với bỏ `.catch(() => undefined)`                                                                                                                                                                                                                                                                                       |
| `style/noProcessEnv`                        | 0          | P8                                          | Chỉ cho phép ở `server/src/boot/` và `cli`. Mọi nơi khác nhận cấu hình qua tham số / `SecretsPort`                                                                                                                                                                                                                              |
| `complexity/useMaxParams`                   | 4          | P3 (core, sdk), P8 (server)                 | Quá 4 tham số thì dùng object có kiểu                                                                                                                                                                                                                                                                                           |
| `complexity/noExcessiveLinesPerFunction`    | 80         | P8                                          |                                                                                                                                                                                                                                                                                                                                 |
| `noExcessiveCognitiveComplexity`            | 25 → 15    | P8                                          |                                                                                                                                                                                                                                                                                                                                 |
| Giới hạn dòng mỗi file (`rules.ts`)         | 500        | P4 (core), P8 (server)                      | Người dùng duyệt nâng lên 500 dòng; như mục 12                                                                                                                                                                                                                                                                                  |
| `style/useFilenamingConvention`             | kebab-case | Bất kỳ lúc nào (sửa tự động, đổi 10 file)   | Trừ component React trong dashboard                                                                                                                                                                                                                                                                                             |

**Không bật** (nhiễu cao, lợi ích thấp với codebase này): `useExplicitType` (~1100 vi phạm, TypeScript đã suy luận tốt; chỉ cần kiểu tường minh cho export công khai của sdk, đã có snapshot API lo), `noMagicNumbers` (~930), `useNamingConvention` (~360, phần lớn là tên cột SQL và field JSON bên ngoài), `noForEach`, `noIncrementDecrement`.

### Nhóm 3: kiểm tra ngoài linter

| Kiểm tra                                   | Công cụ                                                                                                               | Ngưỡng                                                                                                                                              | Vì sao                                                                                                                                   |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Export, file, dependency thừa              | **knip** (`bun x knip`)                                                                                               | 0, có file cấu hình `knip.json` cho entry của từng package                                                                                          | Refactor nhiều phase để lại code chết; knip bắt export không ai dùng và dependency không còn import (như `eslint` trong node_modules cũ) |
| Coverage                                   | `bun test --coverage` + script so ngưỡng                                                                              | core ≥ 80% dòng, sdk ≥ 90%, các package khác ≥ 60%. `cli` 44.2 và `dashboard` 57.4 là ngoại lệ cố định từ P6; không ratchet tăng theo coverage thật | Core là kernel; coverage tổng không được biến thành high-water mark. Code mới vẫn bị `diff coverage` bắt                                 |
| **Diff coverage**                          | `scripts/diff-coverage.ts`: đọc lcov, so với `git diff` từ `merge-base main`                                          | Dòng thêm/sửa: ≥ 90% cho core và sdk, ≥ 70% cho phần còn lại                                                                                        | Coverage tổng không bắt được PR thêm code mới không test; diff coverage thì bắt được                                                     |
| **Mỗi file nguồn có test đi kèm**          | `rules.ts`: mỗi `core/src/**/*.ts`, `sdk/src/**/*.ts` phải có `*.test.ts` cùng tên (cạnh file hoặc trong `__tests__`) | Bắt buộc với file mới; file cũ đi theo ratchet về 0 ở P4                                                                                            | Tránh module chỉ được chạm gián tiếp qua test tích hợp                                                                                   |
| **Mỗi test có ít nhất một `expect`**       | `rules.ts` quét các khối `test(`/`it(`                                                                                | 0                                                                                                                                                   | Test rỗng vẫn làm tăng coverage mà không kiểm tra gì                                                                                     |
| Test chuyển trạng thái FSM                 | test bảng (P2)                                                                                                        | Mỗi cặp (state, event) trong bảng có ít nhất một test                                                                                               | Bảng transition là hợp đồng; coverage dòng không đủ chứng minh                                                                           |
| Contract test                              | test chung cho mọi implementation của một port                                                                        | Bắt buộc cho `AgentRuntime` (P5), `Channel`, `StorePort` (P6), script protocol                                                                      | Thêm adapter mới chỉ cần chạy bộ test có sẵn                                                                                             |
| **Sửa bug kèm test tái hiện**              | Quy ước trong AGENTS.md; hook `commit-msg` in cảnh báo khi commit `fix:` không đụng file `*.test.ts`                  | Cảnh báo, không chặn                                                                                                                                | Bug đã sửa không quay lại                                                                                                                |
| **Characterization snapshot đổi có lý do** | Snapshot trong `tests/characterization/` đổi thì PR phải có mục "Behaviour change" trong mô tả                        | Review                                                                                                                                              | Snapshot là lưới an toàn của refactor; đổi ngầm là mất lưới                                                                              |
| **Mutation testing**                       | StrykerJS (command runner gọi `bun test`) chạy hằng tuần trên `core`                                                  | Báo cáo mutation score, không chặn PR; đặt ngưỡng sau P2 khi core ổn định                                                                           | Đo test có thật sự kiểm tra kết quả hay không, thứ coverage không đo được                                                                |
| Snapshot API của SDK                       | `bun run sdk:api` (P0)                                                                                                | Bắt buộc từ P3; đổi API phải `--update` và ghi vào changelog                                                                                        | Hợp đồng plugin không đổi ngầm                                                                                                           |
| Kiến trúc                                  | `scripts/rules.ts` + `scripts/fitness.ts`                                                                             | Theo bảng mục 12                                                                                                                                    | Rule riêng của dự án, linter không biết                                                                                                  |
| Denylist                                   | `bun run denylist`                                                                                                    | 0                                                                                                                                                   | Đã có                                                                                                                                    |
| Dependency an toàn                         | `bun audit` (hoặc `osv-scanner`)                                                                                      | Không có lỗ hổng mức high trong dependency runtime                                                                                                  | Daemon chạy với quyền người dùng                                                                                                         |
| Commit message                             | Conventional Commits (kiểm tra bằng script nhỏ trong hook `commit-msg`)                                               | Bắt buộc                                                                                                                                            | Changelog tự sinh, khớp thứ tự PR ở mục 15                                                                                               |

### Cơ chế ratchet

1. `scripts/fitness.ts` đọc file `scripts/quality-baseline.json`: số vi phạm hiện tại của từng metric, theo package.
2. Mỗi lần chạy, so số mới với baseline:
   - Tăng: build **fail**, in ra file và dòng mới vi phạm.
   - Giảm: in gợi ý chạy `bun run quality:update` để hạ baseline (không tự hạ, để thay đổi baseline luôn hiện trong diff của PR).
   - Metric đã đến phase bắt buộc: baseline phải là 0.
3. Rule Biome ở nhóm 2 chưa tới hạn chạy bằng một cấu hình phụ `biome.ratchet.json` (`extends` cấu hình chính) và đếm qua `biome lint --reporter=json`; tới hạn thì chuyển vào `biome.json` ở mức `error`.
4. Baseline có ghi phase bắt buộc của từng metric, để `fitness.ts` biết khi nào phải bằng 0 (dựa vào file `scripts/phase.json` được cập nhật ở PR cuối của mỗi phase).

### Pipeline kiểm tra

```mermaid
flowchart LR
  subgraph hook["pre-commit (nhanh, trên file đã stage)"]
    D1["denylist"] --> L1["biome check"] --> T1["typecheck"]
  end
  subgraph msg["commit-msg"]
    CM["conventional commit"]
  end
  subgraph check["bun run check / CI"]
    L2["biome lint + format"] --> T2["typecheck (exactOptionalPropertyTypes…)"]
    T2 --> R["rules.ts + fitness ratchet"]
    R --> K["knip"]
    K --> A["sdk:api snapshot"]
    A --> TS["bun test --coverage + ngưỡng + diff coverage"]
    TS --> B["build dashboard"]
  end
  subgraph ci["chỉ CI"]
    AU["bun audit"]
    DL["denylist (ARISE_DENYLIST)"]
    MU["mutation test (hằng tuần)"]
  end
  hook --> msg --> check --> ci
```

### Các bước

1. Bật toàn bộ nhóm 1 trong `biome.json` và `tsconfig.base.json`, sửa hết vi phạm. PR riêng cho `exactOptionalPropertyTypes` vì đụng nhiều package.
2. Viết `scripts/quality-baseline.json`, `scripts/phase.json`, mở rộng `fitness.ts` thành ratchet; thêm `bun run quality:update`.
3. Thêm `biome.ratchet.json` cho nhóm 2, đưa số đếm vào baseline.
4. Thêm knip (`knip.json` khai báo entry: `packages/*/src/index.ts`, `cli` main, `server` daemon, `scripts/*.ts`, test), dọn hết export và dependency thừa.
5. Thêm script coverage `scripts/coverage.ts`: đọc output `bun test --coverage --coverage-reporter=lcov`, so ngưỡng cố định theo package (core 80, sdk 90, khác 60). Không ghi high-water mark. `cli` và `dashboard` giữ sàn ngoại lệ P6.
6. Thêm `scripts/diff-coverage.ts` (dùng chung parser lcov với bước 5), chạy trong `check` khi có `main` để so và luôn chạy trong CI.
7. Thêm vào `rules.ts`: mỗi file nguồn của core và sdk có test đi kèm (danh sách ngoại lệ: file chỉ chứa type, `index.ts`, ghi trong `scripts/test-exempt.json`), mỗi test có ít nhất một `expect`. Số file cũ thiếu test đưa vào baseline.
8. Viết thêm test cho các file core còn thiếu, ưu tiên file sẽ bị P2 sửa (settle, pipeline, recovery) để có lưới trước khi viết lại.
9. Thử StrykerJS với Bun trên một thư mục nhỏ của core; nếu chạy được thì thêm job CI hằng tuần, nếu không thì ghi lại và để sang sau P2.
10. Thêm hook `commit-msg` kiểm tra Conventional Commits và cảnh báo `fix:` không có test; thêm `bun audit` vào CI.
11. Cập nhật `check` theo sơ đồ trên, cập nhật AGENTS.md (mục Commands và Hard rules: "không tăng số vi phạm trong quality baseline", "code mới phải có test, diff coverage đạt ngưỡng", "sửa bug kèm test tái hiện").
12. Mỗi phase sau: PR cuối của phase hạ baseline các metric của phase đó về 0 và chuyển rule sang bắt buộc.

### Pattern và công cụ

| Thứ dùng                                                         | Loại                         | Vì sao                                                                                     |
| ---------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------ |
| **Ratchet** (baseline chỉ giảm)                                  | Kỹ thuật quản lý nợ kỹ thuật | Bật được rule đắt ngay hôm nay mà không phải sửa 400 chỗ một lúc; nợ không tăng thêm       |
| **Fitness function**                                             | Evolutionary architecture    | Kiến trúc mục tiêu được bảo vệ bằng test, không bằng tài liệu                              |
| **Biome**, **knip**, **tsc**, `bun test --coverage`, `bun audit` | Công cụ                      | Đều chạy trên Bun, nhanh, không cần thêm ESLint                                            |
| **Contract test**                                                | Test pattern                 | Mọi adapter của một port hành xử giống nhau                                                |
| **Diff coverage**, **mutation testing** (StrykerJS)              | Kỹ thuật đo chất lượng test  | Diff coverage bắt code mới thiếu test; mutation testing đo test có kiểm tra thật hay không |
| **Conventional Commits**                                         | Quy ước                      | Lịch sử đọc được, changelog tự sinh                                                        |

**Xong khi:** nhóm 1 bật ở mức `error` và 0 vi phạm; ratchet chạy trong `check`, CI fail khi số vi phạm tăng; knip 0; ngưỡng coverage và diff coverage được đo và khóa; rule "mỗi file có test" và "mỗi test có expect" chạy trong `check`; AGENTS.md cập nhật; mỗi phase P2–P11 có dòng "metric phải về 0" tương ứng trong baseline.

---

## Phase 2. Máy trạng thái tường minh

**Mục tiêu:** toàn bộ việc chuyển trạng thái của step và quest nằm trong một bảng chuyển trạng thái, viết bằng hàm thuần, test được, vẽ được.

### Hiện trạng

Trạng thái đang nằm ở ba nơi cùng lúc: cột `status`, tiền tố chuỗi trong `detail` (`"skipped:"`), và các fact `retry.*`, `quota.*`, `wait.<id>.since`, `pause`. Logic phân tán trong `pipeline.ts`, `settle.ts`, `dispatcher.ts` và `recovery/*`.

### Thiết kế đích

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> skipped: điều kiện when sai / không được kích hoạt
  pending --> ready: các step phụ thuộc đã xong
  ready --> running: Start
  running --> succeeded: Outcome(success)
  running --> failed: Outcome(fail) và hết retry
  running --> retry_wait: StepError(transient) hoặc exit 75
  running --> paused: StepError(quota)
  running --> waiting: Outcome(wait)
  running --> needs_human: StepError(needs_input) hoặc approval
  retry_wait --> ready: Timer(run_at)
  paused --> ready: Timer(resume_at) hoặc Signal(resume)
  waiting --> ready: Event khớp subscription
  waiting --> failed: Timer(timeout)
  needs_human --> ready: Signal(decide | message)
  needs_human --> failed: Signal(decide reject)
  succeeded --> pending: Loop(goto) reset step phụ thuộc
  failed --> pending: Loop(on.fail goto)
  running --> cancelled: Signal(stop)
  succeeded --> [*]
  failed --> [*]
  skipped --> [*]
  cancelled --> [*]
```

### Các bước

1. `core/fsm/types.ts`: `StepState` (union của các trạng thái trên), `StepEvent` (`Start`, `Outcome`, `Error`, `Timer`, `Signal`, `EventMatched`, `Loop`, `Cancel`), `Effect` (`ScheduleJob`, `EmitEvent`, `Notify`, `ResetSteps`, `RunStep`, `RecordCost`).
2. `core/fsm/transition.ts`: `transition(state, event, ctx) → { state, effects }`. Hàm thuần, không I/O, `switch` phủ đủ mọi nhánh (lint bắt nhánh thiếu).
3. `core/fsm/quest.ts`: trạng thái quest suy ra từ tập trạng thái step cộng với cờ do người dùng đặt (`paused`, `stopped`).
4. **Migration (expand):** thêm cột `state` vào bảng `step_state` (tạo ở P1). Thêm bảng `step_transitions(id, quest_id, step_id, from, to, event, at)`. Chỉ FSM được ghi `step_state`.
5. `core/fsm/apply.ts` (imperative shell): đọc trạng thái, gọi `transition`, ghi trạng thái mới và một dòng `step_transitions` trong cùng một transaction (UoW ở P1), sau đó thực thi các effect.
6. Đổi `settle.ts`, phần `loop/finishIfDone` trong `pipeline.ts` và `recovery/*` sang gọi `apply`. Bỏ tiền tố `"skipped:"` trong `detail`.
7. **Signal thành command, chỉ còn 4 loại:**
   - `decide { choice, note? }`: thay cho `approve`, `reject`, `accept`, `answer` (chọn một phương án).
   - `message { text }`: thay cho `feedback`, `reply`, `steer` (gửi thêm lời nhắn cho agent đang làm).
   - `resume`, `stop`: điều khiển vòng đời.
     Mỗi loại có schema zod. Action tự quyết định `choice` hợp lệ (`approval` nhận `approve | reject`, câu hỏi nhiều lựa chọn nhận id của lựa chọn). Bỏ nhánh đặc biệt `kind === 'approval'` trong `Pipeline.signal`. API và CLI cũ ánh xạ sang 4 signal mới trong một lớp tương thích.
8. **Đổi outcome `changes` thành `revise`** (và `on.changes` thành `on.revise`). Normalizer YAML v1 tự đổi.
9. **Lỗi có kiểu:** `recovery/classify.ts` trả về `StepError = Transient | Quota | NeedsInput | Config | Fatal`. FSM quyết định trạng thái tiếp theo từ đó, thay cho quy tắc "mọi exception đều thành `block`".
10. **Đổi tên class `Pipeline`** (`core/pipeline.ts`) thành `QuestExecutor`. Class này là bộ máy chạy quest, không phải định nghĩa pipeline (`PipelineSchema`), nên tên cũ dễ nhầm.
11. Test dạng bảng (table-driven): với mỗi cặp (trạng thái, event), kiểm tra trạng thái kết quả và danh sách effect.

### Pattern và công cụ

| Thứ dùng                                            | Loại                       | Vì sao                                                                                                                                                     |
| --------------------------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Finite State Machine với bảng chuyển trạng thái** | Design pattern             | Một nơi duy nhất định nghĩa hành vi. Test được theo bảng, sinh lại được sơ đồ, không còn trạng thái ẩn                                                     |
| **Functional Core, Imperative Shell**               | Kiến trúc (Gary Bernhardt) | `transition` thuần nên test nhanh và tất định. Mọi I/O dồn về `apply`                                                                                      |
| **Effect as data** (giống Elm, Redux-saga)          | Design pattern             | FSM trả về mô tả việc cần làm thay vì tự làm. Nhờ vậy effect có thể ghi vào outbox ở P6 mà không phải sửa FSM                                              |
| **Event sourcing một phần**                         | System design              | Chỉ log chuyển trạng thái (`step_transitions`). Có audit, timeline cho dashboard và replay để debug, nhưng không phải dựng lại toàn bộ trạng thái từ event |
| **Command**                                         | Design pattern             | Signal có kiểu, được validate, đi qua cùng một đường với các event khác                                                                                    |
| **Result / lỗi có kiểu**                            | Design pattern             | Thay cho exception dùng làm điều khiển luồng. Chỉ cần một union tự viết, không cần thêm neverthrow                                                         |

**Không dùng XState:** FSM ở đây nhỏ và cần lưu xuống SQLite theo cách riêng. Một `switch` phủ đủ nhánh dễ kiểm soát hơn và không thêm runtime. Có thể dùng Stately editor chỉ để vẽ và rà soát mô hình.

**Xong khi:** trạng thái điều khiển chỉ nằm trong `step_state` và chỉ FSM ghi. Signal chỉ còn `decide`, `message`, `resume`, `stop`. `settle.ts` chỉ còn là lớp mỏng gọi FSM. Có bảng test phủ mọi cặp chuyển trạng thái hợp lệ.

---

## Phase 3. SDK v2: Action, capability, output có kiểu, các điểm mở rộng

**Mục tiêu:** thay đổi hợp đồng công khai **một lần duy nhất**, theo đúng Mô hình khái niệm v2, để các use case sau này không cần đổi thêm.

### Hiện trạng

- `StepContext` (SDK) và `QuestOps` (core) mỗi cái khoảng 30 thành viên, gồm cả các thao tác git.
- Có hai abstraction cho step: `StepKind` trong core và `StepDefinition` trong SDK, nối với nhau bằng một adapter.
- `KINDS` là một record tĩnh.
- `StepSchema` là một object phẳng chứa mọi field của mọi kind, còn sót `watchers` kiểu cũ.
- `CronActionSchema` và `WebhookActionSchema` là hai danh mục hành động riêng, không dùng chung với step.
- `defineIntegration` gom mọi thứ (step, probe, event, webhook, ports, setup) vào một object và xóa kiểu bằng `as unknown as`.
- Thông báo đi qua `NotifierPort` với danh sách `NOTIFY_KINDS` cố định.

### Thiết kế đích

```mermaid
classDiagram
  class ActionDefinition~O, Out~ {
    id: string
    options: ZodType~O~
    outputs: ZodType~Out~
    requires: Capability[]
    parallelSafe: boolean
    run(ctx: StepContext~O~) Promise~StepResult~Out~~
    signal?(ctx, Signal) Promise~StepResult~
  }
  class StepContext~O~ {
    with: O
    quest: QuestView
    facts: Record~string, unknown~
    steps: OutputsView
    use(cap) CapabilityImpl
    signal: AbortSignal
  }
  class Capabilities {
    agents: AgentsCap
    events: EventsCap
    human: HumanCap
    channels: ChannelsCap
    scripts: ScriptsCap
    repo: RepoCap
  }
  class ActionRegistry {
    register(def)
    get(id)
    schema() ZodDiscriminatedUnion
  }
  class Extensions {
    defineAction()
    defineWatcher()
    defineWebhookParser()
    defineRuntime()
    defineGuardrail()
    defineChannel()
  }
  ActionDefinition --> StepContext
  StepContext --> Capabilities
  ActionRegistry o-- ActionDefinition
  Extensions ..> ActionDefinition
```

`StepContext` ở đây là **tên mới của `QuestOps`**, nhưng nhỏ: chỉ có dữ liệu đọc và `use(cap)`. Mọi khả năng khác lấy qua capability đã khai báo trong `requires`.

### Các bước

1. **Capability trong `packages/sdk/src/caps/`:**
   - `agents`: `run({ agent, prompt, outputs?, conversation? })` trả về kết quả có kiểu, cùng một conversation handle opaque.
   - `events`: `emit`, `subscribe(match)`.
   - `human`: `ask(question, choices)` → chờ signal `decide`; `approve(summary)`.
   - `channels`: `send({ kind, text, actions?, deliver? })`. `kind` là chuỗi tự do có namespace, thay cho `NOTIFY_KINDS`.
   - `scripts`: chạy script theo script protocol.
   - `repo`: `commit`, `diff`, `rebase`, `push`, `headSha`. Chỉ có khi quest gắn repo (P4). Action khai báo `requires: [repo]` thì kernel từ chối chạy trên quest không có repo, báo lỗi cấu hình.
2. **`defineAction({ id, options, outputs, requires, run })`:** kernel kiểm tra `requires` lúc load. Thiếu capability thì báo lỗi cấu hình, không phải lỗi lúc chạy.
3. **Một `ActionRegistry` duy nhất.** Viết lại các kind của core thành action bằng chính `defineAction` (dogfooding): `agent`, `script` (gộp `shell`), `wait`, `approval`, `channel.send` (thay `notify`), `event.emit`, `pipeline.start`, `facts.set`. Xóa `StepKind`, `KINDS` và adapter trong `kind-registry.ts`.
4. **YAML step: `kind:` → `uses:` + `with:`.** Schema ghép từ registry: `z.discriminatedUnion("uses", registry.all().map(s => base.extend({ uses: z.literal(s.id), with: s.options })))`. `base` gồm `id`, `needs`, `stage`, `when`, `on` (`fail`, `revise`, `timeout`), `retry`, `timeoutMin`, `idleMin`, `maxWaitMin`, `remindMin`.
   - **Tương thích ngược:** normalizer chuyển YAML v1 sang v2: `kind: agent` + `bot`, `prompt` → `uses: agent` + `with: { agent, prompt }`; `kind: shell` → `uses: script`; `kind: notify` → `uses: channel.send`; `on.changes` → `on.revise`. Có cảnh báo deprecation và lệnh `arise migrate-config` để tự viết lại file.
   - Xóa `StepSchema.watchers` và việc nạp thư mục `watchers/` kiểu cũ thành cron (`registry/load.ts`, `legacyWatcher`). Normalizer báo lỗi kèm hướng dẫn chuyển sang Watcher mới (P6).
5. **`then:` dùng chung danh mục step.** Thay `CronActionSchema` và `WebhookActionSchema` bằng một `ThenSchema = StepCall` (một step gọi từ registry, không có `needs`). Normalizer chuyển `action: { kind: pipeline }` → `then: { uses: pipeline.start }`, `action: { kind: agent }` → `then: { uses: agent }`, `action: { kind: script }` → `then: { uses: script }`, webhook `actions: [{ emit }]` → `then: { uses: event.emit }`.
6. **Bot → Agent.** `bots/` → `agents/`, `bot:` → `agent:`, `BotSchema` → `AgentSchema`, `access: read-only | worktree-write` → `permissions: { workspace: read | write }`. Agent có thêm `runtime` (P5). `tools` chuyển thành `runtimeOptions.opencode.tools`. Parallel change: v2 vẫn đọc `bots/` và `bot:` kèm cảnh báo, `arise migrate-config` đổi tên thư mục và field. Dashboard, API, CLI đổi chữ hiển thị.
7. **Outputs có kiểu:** step khai báo `outputs` bằng zod. Kernel ghi vào `step_outputs` (bảng tạo ở P1). Template và `when` (P7) đọc `steps.<id>.outputs.<field>`.
   - Step `agent` nhận `outputs:` (JSON Schema trong YAML) để thay cho regex `verdict`. Runtime nào hỗ trợ structured output (P5) thì dùng trực tiếp. Runtime nào không hỗ trợ thì dùng một bước parse với lỗi có kiểu.
8. **Action khai báo bằng file (không cần TypeScript):** `actions/<ns>.<name>.yaml` gồm `options` (JSON Schema), `outputs` (JSON Schema), `requires`, `run` (lệnh theo script protocol). Kernel chuyển file này thành `ActionDefinition`. Người dùng thêm action mà không phải sửa repo arise, vẫn đúng non-goal "không chạy TS của người dùng".
9. **Chuỗi chính sách quanh agent và step (nền cho Guardrail).** Tách `QuestOps.agent()` thành chuỗi `BudgetGuard → ConversationPolicy → ModelFallback → [guardrail người dùng] → CostRecorder → ActivityTap → runtime`. Mỗi mắt xích là một file riêng, có test riêng.
   - **Guardrail người dùng:** `guardrails/<id>.yaml` + script, chạy ở `beforeAgent`, `afterAgent`, `beforeStep`, `afterStep`. Script trả `{ decision: allow | block | modify | retry, reason?, input? }`. Kernel từ chối mọi kết quả khác. Gắn ở cấp agent (`guardrails: [no-secrets]`), pipeline, hoặc toàn cục trong `config.yaml`.
10. **Channel thay Notifier.** Hợp đồng `Channel { id, send(message), receive?(): AsyncIterable<Signal> }`. Notifier script hiện có chạy qua một adapter channel. `deliver:` trên agent, pipeline, cron, trigger chọn channel theo id. Bỏ `NOTIFY_KINDS`.
11. **Bỏ `defineIntegration`.** Builtin TypeScript đăng ký từng phần qua `defineAction`, `defineWatcher`, `defineWebhookParser`, `defineChannel`, `defineRuntime`, `defineGuardrail`, mỗi hàm có generic thật, không `as unknown as`. Một builtin là một module export danh sách định nghĩa đó cộng thư mục asset (đúng định dạng pack ở P11). Bỏ `ports` override (không builtin nào dùng). `defaultPipeline` thành `config.yaml`. Integration v1 chạy qua adapter cho đến hết P4, sau đó xóa.
12. **Xóa `QuestOps` cũ.** Phần còn lại phân về capability hoặc `fsm/apply`. Tên `StepContext` dành cho context mới.
13. **Chia SDK theo đối tượng dùng** bằng `exports` subpath trong `packages/sdk/package.json`:
    - `@arise/sdk/plugin`: `defineAction` và các `define*` khác, capability, `OutcomeKind`, `AriseClient` (interface plugin gọi ngược về daemon, tên mới của `Host`, tách hẹp ở P8).
    - `@arise/sdk/ports`: `AgentRuntime`, `ScriptRunner`, `Secrets`, `StorePort` (SPI cho người viết adapter).
    - `@arise/sdk/protocol`: script protocol (`script.ts`), chữ ký webhook (`signature.ts`), định dạng I/O của Watcher, Guardrail, Channel script.
14. **Bỏ `export * from "@arise/sdk"`** trong `packages/core/src/index.ts`. Core chỉ export API của chính nó, liệt kê từng tên. Adapter import port trực tiếp từ `@arise/sdk/ports` thay vì từ `@arise/core` (hiện `shell-runner.ts`, `workspace-git.ts`, `script-runner.ts`, `runtime-opencode.ts`, `accounts-opencode.ts`, `mcp-attach.ts` đều lấy kiểu port qua core).
15. **Đưa kiểu đặc thù Telegram ra khỏi SDK:** `accounts.ts`, `worktrees.ts` và phần riêng của Telegram trong `questions.ts` chuyển sang `builtins/telegram`. Phần câu hỏi chung giữ lại trong capability `human`. `notify-format.ts` chuyển vào channel.
16. **README cho `packages/sdk`:** đây là hợp đồng mở rộng (plugin API + SPI + protocol), không phải client SDK gọi HTTP API và không liên quan `@opencode-ai/sdk`. Ghi chính sách version theo `apiVersion`, và liệt kê 6 điểm mở rộng.

### Pattern và công cụ

| Thứ dùng                                                                             | Loại                       | Vì sao                                                                                                                 |
| ------------------------------------------------------------------------------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **Object-capability / Interface Segregation**                                        | Design principle           | Step chỉ nhận đúng thứ nó khai báo. Thêm capability mới không làm phình interface chung. Kernel biết trước step cần gì |
| **Plugin + Registry**                                                                | Design pattern             | Một cơ chế đăng ký duy nhất cho mọi step, của core lẫn builtin lẫn pack                                                |
| **Dogfooding**                                                                       | Nguyên tắc thiết kế API    | Action của core viết bằng SDK công khai thì SDK chắc chắn đủ dùng                                                      |
| **Discriminated union ghép động** (zod)                                              | Kỹ thuật                   | Bắt lỗi YAML theo từng step, thông báo lỗi rõ hơn, không còn object phẳng                                              |
| **Một danh mục hành động** (giống GitHub Actions `uses:` + `with:`)                  | Thiết kế ngôn ngữ cấu hình | Pipeline, cron, webhook, trigger dùng chung một cách gọi. Học một lần, dùng mọi nơi                                    |
| **Chain of Responsibility / Middleware** (giống Hono và Koa)                         | Design pattern             | Mỗi chính sách quanh agent là một đơn vị độc lập. Guardrail người dùng là một mắt xích trong cùng chuỗi                |
| **Policy as decision** (allow/block/modify, giống OPA, Kubernetes admission webhook) | System design              | Guardrail chỉ ra quyết định, không làm việc. Không thành workflow ẩn                                                   |
| **Adapter (v1 → v2)** + **Tolerant Reader**                                          | Design pattern             | Chuyển đổi hợp đồng mà không làm gãy cấu hình và builtin đang dùng                                                     |
| **Declarative extension (file khai báo + tiến trình ngoài)**                         | Kiến trúc mở rộng          | Giống GitHub Actions và Kubernetes CRD: mở rộng bằng khai báo cộng tiến trình bên ngoài, không nạp code vào daemon     |
| **zod** (đã có) + `z.toJSONSchema`                                                   | Thư viện                   | Một nguồn schema cho validate, sinh JSON Schema cho editor YAML và cho file step                                       |
| **API / SPI separation** + **subpath exports**                                       | Nguyên tắc thiết kế plugin | Người viết plugin và người viết adapter chỉ thấy phần của mình                                                         |
| **Explicit public API** (không `export *` ở ranh giới package)                       | Best practice              | Mọi thứ lộ ra ngoài đều là chủ đích. Adapter phụ thuộc vào hợp đồng, không phụ thuộc vào engine                        |

**Xong khi:** `QuestOps` cũ, `StepKind`, `KINDS`, `defineIntegration`, `NOTIFY_KINDS`, `CronActionSchema`, `WebhookActionSchema` và `StepSchema.watchers` đã bị xóa. Action của core viết bằng `defineAction`. YAML dùng `uses:` + `with:` và `agents/`. Snapshot SDK mới được duyệt và gắn `apiVersion: 2`. Có ví dụ file action, guardrail và channel trong `examples/`. SDK có 3 subpath, không còn file đặc thù Telegram. Core không còn `export *` từ SDK, adapter không import kiểu port từ `@arise/core`.

---

## Phase 4. Microkernel: repo không còn bắt buộc, git ra khỏi core

**Mục tiêu:** quest chạy được khi không có repo. Mọi thao tác git nằm trong một module riêng và chỉ được dùng khi quest gắn repo. Không có Workspace là điểm mở rộng (xem "Repo và thư mục làm việc" ở Mô hình khái niệm v2).

### Các bước

1. **Quy tắc thư mục làm việc trong core** (`core/workdir.ts`, một hàm thuần quyết định, phần I/O nằm ở adapter):
   - Quest có `repo`: git worktree trên branch `arise/<id>` như hiện nay.
   - Quest không có `repo` nhưng pipeline có step `agent`: thư mục `~/.arise/workspaces/<quest-id>/`, xóa khi quest kết thúc (giữ lại nếu `config.workspace.keep: true`).
   - Không có step `agent`: không tạo thư mục.
2. **Sửa mọi chỗ giả định luôn có repo:**
   - `pipeline.ts:120-122` (`store.mustRepo(q.repo_id)` và `ports.workspace.create`) → gọi quy tắc ở bước 1.
   - `QuestOps.rebaseAndPush`, đoạn `commitAll` trong step `agent` và trong `react` của `wait-step.ts` → đi qua capability `repo`, no-op khi không có repo.
   - Template `{{diff}}` → `{{repo.diff}}`, rỗng khi không có repo.
   - Dispatcher, lane, dashboard, CLI hiển thị được quest không có repo.
3. **Tạo `packages/builtins/src/git/`** (module nội bộ, không phải điểm mở rộng):
   - Cài đặt worktree (chuyển từ `adapters/workspace-git.ts`), đặt tên branch `arise/<id>`, cờ `pushed`, đổi slug (lấy từ `lifecycle.ts`), `worktree-switch.ts`.
   - Cài đặt capability `repo`: `commit`, `diff`, `rebase`, `push`, `headSha`.
   - Action `repo.commit`, `repo.push`, `repo.rebase`, khai báo `requires: [repo]`.
   - Mắt xích `repo.autoCommit` sau `agents.run` khi agent có `permissions.workspace: write` và quest có repo. Thay cho đoạn commit đang nằm cứng trong step `agent` và `wait.react`.
4. **`WorkspacePort` hình dạng git** rút khỏi SDK. Core chỉ gọi một port nội bộ `RepoPort` do server nối vào module git. Không công khai cho pack.
5. **Builtin `code` và `github`:** khai báo `requires: [repo]`, dùng capability `repo` thay cho các method trên `StepContext` cũ. Chuyển `adapters/github-token.ts` vào `builtins/github`.
6. **Runtime adapter:** bỏ lệnh `git status --porcelain` trong `runtime-opencode.ts`. Việc kiểm tra thay đổi là của module git.
7. **Labels thay cho tenant:** không thêm khái niệm project. Quest có `labels` (bảng `quest_labels` từ P1). Giới hạn đồng thời và ngân sách đặt theo label (`limits.byLabel.team.support.maxConcurrent`). Quest có repo tự có label `repo: <slug>` để giữ hành vi `maxConcurrent` theo repo hiện nay.
8. **Đổi tên event trung tính:** `penalty_zone` → `quest.blocked`, `re_arise` → `quest.restarted`, `cleared` → `quest.completed`. Tên mang chủ đề game chỉ giữ ở tầng hiển thị (dashboard, telegram).
9. **Siết fitness function:** cấm symbol git (`git`, `worktree`, `branch`, `rebase`, `push`, `commit`) trong `packages/core` và `packages/sdk`, chuyển từ "báo cáo" sang "fail".

### Pattern và công cụ

| Thứ dùng                                     | Loại                 | Vì sao                                                                                                       |
| -------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Microkernel (plugin architecture)**        | Kiến trúc            | Kernel nhỏ, ổn định. Domain (git, github, code, intake, telegram) nằm ngoài kernel                           |
| **Hexagonal (ports and adapters), làm đúng** | Kiến trúc            | Core chỉ biết "quest có repo hay không", không biết git làm thế nào                                          |
| **Null Object**                              | Design pattern       | Capability `repo` trên quest không có repo là bản no-op hoặc báo lỗi rõ ràng, không rải `if (repo)` khắp nơi |
| **Decorator / middleware**                   | Design pattern       | Auto-commit là thứ bọc thêm quanh agent, không phải một phần của agent                                       |
| **Convention over configuration**            | Nguyên tắc thiết kế  | Thư mục làm việc suy ra từ quest, người dùng không phải cấu hình workspace                                   |
| **Normalizer + lệnh migrate-config**         | Kỹ thuật tương thích | Người dùng không phải tự sửa YAML                                                                            |

**Xong khi:** một pipeline không có repo chạy từ đầu đến cuối (có step `agent` ghi file vào thư mục tạm). `rules.ts` fail nếu core hoặc SDK nhắc đến git. Characterization test của luồng code (có repo) không đổi.

---

## Phase 5. Agent runtime trung lập

**Mục tiêu:** OpenCode chỉ là một trong nhiều runtime. Kernel không biết event của OpenCode trông thế nào.

### Các bước

1. **Port `AgentRuntime` trong SDK:**

   ```
   id, capabilities: { structuredOutput, tools, mcp, conversation, abort }
   start(req) → AsyncIterable<AgentEvent>
   abort(runId)
   ```

   `AgentEvent = Text | ToolCall | ToolResult | Cost | NeedsInput | Error | Done`.
2. **`RuntimeRegistry`:** agent khai báo `runtime: opencode` (mặc định). Model tách thành `provider/model`. Fallback model là một mắt xích trong chuỗi chính sách (đã có từ P3), không nằm trong runtime. Tùy chọn riêng của từng runtime đặt trong `runtimeOptions.<runtime>` (ví dụ `tools` của OpenCode).
3. **Viết lại `adapters/runtime-opencode.ts`** thành anti-corruption layer: gộp `activity-map.ts` và `transcript-opencode.ts` vào, chuyển mọi event của OpenCode sang `AgentEvent`. Bỏ các chỗ `.catch(() => undefined)` và thay bằng event `Error`.
4. **Runtime thứ hai `adapters/runtime-llm.ts`** dùng Vercel AI SDK: `streamText` cho bot hội thoại, `generateObject` với zod cho step có `output`. Phù hợp cho bot chỉ cần suy luận hoặc phân loại (`intake.route`, review, verdict), không cần workspace.
5. **Runtime khai báo bằng file qua ACP:** adapter `runtime-acp` duy nhất. Người dùng thêm `runtimes/<id>.yaml` (`command`, `args`, `env`, khả năng hỗ trợ) để cắm `claude-code`, `codex` hay agent tự viết, không cần TypeScript. Đây là cách chính để mở rộng Runtime trong pack.
6. _(Tùy chọn)_ Runtime dùng Claude Agent SDK, để kiểm tra lại rằng port đủ cho một agent có tool và có quyền ghi file.
7. **Contract test dùng chung:** một bộ test chạy với mọi `AgentRuntime` (giống TCK), dùng fake server cho từng runtime.

### Pattern và công cụ

| Thứ dùng                          | Loại                | Vì sao                                                                                                                  |
| --------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **Anti-corruption layer**         | DDD                 | Mô hình của OpenCode không lọt vào kernel. Đổi phiên bản OpenCode chỉ ảnh hưởng một adapter                             |
| **Adapter + Registry**            | Design pattern      | Thêm runtime là thêm một adapter, không sửa kernel                                                                      |
| **Async iterator / stream**       | Mô hình lập trình   | Tự nhiên cho output dạng luồng. Cấp dữ liệu trực tiếp cho live feed của dashboard và Telegram                           |
| **Capability negotiation**        | System design       | Kernel biết runtime nào hỗ trợ structured output hay MCP. Lúc load cấu hình sẽ báo lỗi nếu bot đòi thứ runtime không có |
| **Consumer-driven contract test** | Kỹ thuật kiểm thử   | Bảo đảm mọi runtime cư xử giống nhau từ góc nhìn của kernel                                                             |
| **Vercel AI SDK (`ai`)**          | Thư viện            | Nhiều provider, streaming, structured output bằng zod. Thay được regex verdict một cách chắc chắn                       |
| **Claude Agent SDK**              | Thư viện (tùy chọn) | Runtime thứ hai có tool thật, dùng để thử độ trung lập của port                                                         |

**Không dùng làm nền:** LangChain, LangGraph.js, Mastra. Chúng có mô hình graph và workflow riêng, chồng lên pipeline YAML của arise. Chỉ tham khảo ý tưởng checkpointer và interrupt.

**Xong khi:** một agent `runtime: llm` chạy được trong pipeline không có repo. Một runtime khai báo trong `runtimes/` qua ACP chạy được qua cùng bộ contract test. Kernel không còn import kiểu nào của OpenCode, kể cả gián tiếp.

---

## Phase 6. Durable execution, event, Trigger và Watcher

**Mục tiêu:** không mất việc khi crash, không còn vòng quét định kỳ, xử lý event theo độ phức tạp O(số subscription khớp) thay cho O(số quest đang chờ). Mọi đường "event → hành động" đi qua một Trigger engine duy nhất. Mọi việc theo dõi định kỳ là Watcher. Vẫn chỉ dùng SQLite.

### Hiện trạng

- `dispatcher.tick` chạy mỗi 2 giây, `WatchService` mỗi 5 giây, cộng thêm cron.
- Hàng đợi, `guidance` và `continuing` nằm trong RAM nên mất khi crash.
- Mỗi event làm `Engine.advanceWaiting` duyệt **mọi** quest đang chờ.
- `wait-step` gọi `busEvents(names, 0)`, tức là quét từ đầu lịch sử.
- `EventBus` chạy đồng bộ và nuốt lỗi của listener.
- Có 4 cơ chế "theo dõi định kỳ" khác nhau: watch instance (`core/watch/`), probe của integration (`wait.poll`, `runProbe` ở `wait-step.ts:37`), poll tạm khi script trả `wait` (`script-step.ts:101`, `polls.ensure`), và thư mục `watchers/` kiểu cũ nạp như cron.
- Có 3 chỗ tự viết logic "event khớp thì làm gì": `filter`/`transform`/`actions` của webhook, `action` của cron, `until`/`react` của step `wait`. Mỗi chỗ có cách lọc, chống trùng và giới hạn tốc độ riêng (`coalesce`, `rateLimitPerMin`, `concurrency`).

### Thiết kế đích

```mermaid
sequenceDiagram
  participant C as Command / FSM apply
  participant DB as SQLite (1 transaction)
  participant W as Worker loop
  participant S as Subscription index
  participant H as Handler (step / notifier)
  C->>DB: cập nhật state + insert step_transitions + insert outbox + insert jobs
  W->>DB: claim job (lease_until = now + 30s) ORDER BY run_at
  W->>H: chạy job
  H-->>W: kết quả / StepError
  W->>DB: hoàn tất job hoặc đặt run_at mới (backoff)
  W->>DB: đọc outbox chưa phát
  W->>S: tra subscription theo (event name, correlation key)
  S-->>W: danh sách (quest, step) khớp
  W->>DB: insert job EventMatched cho từng step khớp, đánh dấu outbox đã phát
```

### Các bước

1. **Bảng `jobs(id, kind, payload, run_at, lease_owner, lease_until, attempts, dedupe_key)`** cùng `core/jobs/worker.ts`: claim theo lease, retry bằng backoff, dedupe theo khóa. Effect `ScheduleJob` của FSM ghi vào đây.
2. **Thay các tick:** retry, pause hay timeout chỉ là job có `run_at`. Cron và watch tự đặt job cho lần chạy kế tiếp. Xóa `dispatcher.tick` và các `setInterval`.
3. **Hàng đợi bền:** `guidance` và `continuing` chuyển thành dữ liệu trong `state_data` hoặc job. Không còn trạng thái quan trọng nằm trong RAM.
4. **Transactional outbox:** `bus.emit` ghi vào bảng `events` (đóng vai outbox) cùng transaction với thay đổi trạng thái. Worker phát event sau khi commit. Lỗi của handler thành job retry, không bị nuốt.
5. **Bảng `subscriptions(quest_id, step_id, event_name, correlation_key, match_expr, cursor)`:** step `wait` đăng ký khi vào trạng thái `waiting` và hủy khi rời đi. Worker tra theo `(event_name, correlation_key)` có index. Mỗi subscription có cursor riêng, không quét lại từ 0.
6. **Giới hạn đồng thời nhiều chiều:** semaphore có khóa, lưu ở DB: `global`, `label` (ví dụ `repo`, `team`), `agent`, `model`, `runtime`. Cấu hình trong `config.yaml`. Thay cho `maxConcurrent` theo repo (giữ được nhờ label `repo` tự gán ở P4).
7. **Trigger engine** (`core/triggers/`):
   - Bảng `triggers(id, source, when_json, if_expr, filter, dedupe_key, debounce_ms, rate_limit, concurrency, then_json)` sinh từ `triggers/*.yaml` và từ `then:` viết tại chỗ trong Webhook, Watcher, Cron (trigger ẩn, id dạng `webhook:<id>`, `cron:<id>`, `watcher:<id>`).
   - Bảng `trigger_runs(trigger_id, event_id, dedupe_key, status, at)` có unique `(trigger_id, dedupe_key)`: chống trùng, xác nhận đã xử lý, và cho phép chạy lại các event chưa xử lý sau khi daemon khởi động lại.
   - Luồng: event được commit vào outbox → worker tra trigger theo tên event (có index) → `if` (CEL, P7; trước P7 dùng bộ so khớp hiện có của webhook `filter`) → `filter` script (bỏ qua hoặc chỉnh input) → debounce, rate limit, concurrency (dùng semaphore ở bước 6) → tạo job chạy step trong `then:`.
   - Webhook: `filter`, `transform`, `actions`, `coalesce`, `rateLimitPerMin` chuyển thành trigger ẩn. Normalizer giữ tương thích YAML cũ (`coalesce.key` → `dedupeKey` + `debounce`).
   - Cron: `action` thành `then:`. Cron chỉ còn lo lịch chạy và đặt job.
   - Event của arise (`quest.completed`, `quest.blocked`, `quest.restarted`) cũng đi qua outbox, nên trigger dùng được để nối pipeline với nhau.
8. **Watcher thống nhất** (`core/watch/` giữ lại, mở rộng):
   - Định nghĩa `watchers/<id>.yaml` (`params`, `emits`, `every`, `run`) hoặc `defineWatcher` trong builtin. Script nhận `{ protocol, params, state }`, trả `{ events, state }`. `state` lưu trong `watch_instances.state` (đã có).
   - Watch instance tạo từ YAML (`instances:`), CLI, API, hoặc do agent tạo (đã có `origin: agent`). Có `expiresAt`, `questId` (đã có trong `WatchInstance`).
   - Mỗi lần chạy là một job có `run_at` (bỏ `setInterval` 5 giây).
   - **Gộp probe:** `defineProbe` và `ProbeDefinition` của SDK thành `defineWatcher`. Probe của github (CI xong, PR merge) thành watcher phát event `github.checks.completed`, `github.pr.merged`.
   - **Gộp poll của step `wait`:** `wait.poll` bị bỏ. Step `wait` khai báo `until: { event, if }` và tùy chọn `watch: { uses: <watcher>, with: {...} }`. Khi vào `waiting`, kernel tạo watch instance gắn `questId` và một subscription. Khi rời `waiting`, kernel dừng watch. `polls.ensure` trong `script-step.ts` và phần xóa poll trong `recovery/controls.ts` dùng cùng cơ chế này.
   - Xóa `StepSchema.watchers`, loader `legacyWatcher`. Normalizer báo lỗi kèm hướng dẫn.
9. **`StorePort`:** đưa interface của các repository ra sau một port, để sau này có thể dùng Postgres. **Chưa làm** cài đặt Postgres.

```mermaid
flowchart LR
  WH["Webhook parser"] --> OB[("events / outbox")]
  WA["Watcher (job theo every)"] --> OB
  CR["Cron (job theo lịch)"] -->|then| JOB
  AR["Event của arise: quest.*"] --> OB
  OB --> TE["Trigger engine: when → if → filter → dedupe / debounce / rate / concurrency"]
  OB --> SUB["Subscriptions của step wait"]
  TE --> JOB[("jobs")]
  SUB --> JOB
  JOB --> STEP["Action trong then: hoặc step đang chờ"]
```

### Pattern và công cụ

| Thứ dùng                                                                    | Loại                      | Vì sao                                                                                                                   |
| --------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **Durable execution** (mô hình của Temporal, DBOS)                          | System design             | Ý định chạy được ghi xuống DB trước khi thực hiện, nên crash xong vẫn chạy tiếp đúng chỗ                                 |
| **Transactional Outbox**                                                    | Pattern hệ phân tán       | Event và thay đổi trạng thái không bao giờ lệch nhau. Xử lý ít nhất một lần                                              |
| **Lease / visibility timeout**                                              | System design (giống SQS) | Job của worker chết sẽ được worker khác nhận lại. Mở đường chạy nhiều worker sau này                                     |
| **Idempotent consumer** + `dedupe_key`                                      | Pattern                   | Đi kèm bắt buộc với "ít nhất một lần": xử lý lặp lại không gây tác dụng phụ                                              |
| **Publish–Subscribe với correlation key** (Enterprise Integration Patterns) | Pattern                   | Định tuyến event tới đúng step đang chờ, không phải duyệt hết                                                            |
| **Saga / Process Manager**                                                  | Pattern                   | Đặt tên đúng cho quest kéo dài qua nhiều webhook. `on.cancel` để chạy hành động bù trừ                                   |
| **Bulkhead** (semaphore theo khóa)                                          | Pattern chịu lỗi          | Một bot hay một model bị nghẽn không kéo cả hệ thống                                                                     |
| **Exponential backoff + jitter**                                            | Pattern chịu lỗi          | Đã có ý tưởng ở `recovery/policy.ts`, giờ gắn vào `run_at` của job                                                       |
| **Event-Condition-Action (ECA rule)**                                       | Mô hình xử lý sự kiện     | Trigger là đúng một luật ECA. Một engine thay cho 3 bản tự viết, nên dedupe, rate limit, replay chỉ viết và test một lần |
| **Polling consumer với state** (EIP)                                        | Pattern                   | Watcher giữ `state` giữa các lần chạy, tự biết đâu là thay đổi mới, phát event thay vì tự hành động                      |
| **Debounce / throttle / idempotency key**                                   | Kỹ thuật                  | Gom các webhook dồn dập, giới hạn chi phí agent, chống chạy trùng                                                        |

**Không dùng:** Temporal, Restate, Inngest, DBOS (cần server riêng hoặc Postgres, trái với định hướng loopback + SQLite). BullMQ và Redis (thêm hạ tầng không cần thiết). Bảng `jobs` tự viết khoảng 150–200 dòng.

**Xong khi:** không còn `setInterval` trong core. Không còn `defineProbe`, `wait.poll`, `polls.ensure`, `CronActionSchema`, `WebhookActionSchema`. Webhook, Cron và Watcher đều kích hoạt hành động qua Trigger engine. Benchmark với 1.000 quest đang chờ và 100 event/giây cho độ trễ p95 dưới 50 ms. Test "kill -9 giữa lúc chạy" vẫn hoàn tất quest.

---

## Phase C. Định dạng cấu hình YAML cho từng khái niệm

**Mục tiêu:** mỗi khái niệm (Agent, Pipeline, Action, Trigger, Cron, Webhook, Watcher, Channel, Runtime, Guardrail, Event schema, MCP) có một định dạng YAML rõ ràng, validate chặt và có JSON Schema cho editor. **YAML chỉ là cấu hình: khai báo và nối dây. Mọi logic tính toán nằm trong script** (hoặc trong builtin/pack viết bằng TypeScript).

_Cần P3 (ActionRegistry, `uses`/`with`) và P6 (bảng Trigger, Watcher). Bước 1, 3, 4 (đặc tả, template, biểu thức) có thể làm cùng P3._

### Hiện trạng

- Schema nằm chung trong `core/registry/schemas.ts`. `StepSchema` là một union phẳng chứa field của mọi loại step. Không có JSON Schema cho editor; lỗi không chỉ ra dòng nào trong file.
- Template (`core/engine/template.ts`) chỉ có tra đường dẫn và fallback `{{a|b}}`. Đây là mức đúng, cần giữ.
- Đã có những chỗ logic lọt vào YAML hoặc bị giấu sau YAML:

| Chỗ                                         | Vấn đề                                        | Đi đâu                                             |
| ------------------------------------------- | --------------------------------------------- | -------------------------------------------------- |
| Agent step `verdict` (regex trên output)    | Regex là logic phân tích                      | `outputs` có schema; agent trả về JSON theo schema |
| `with.onlyOnLoop` + chuỗi `skipped:`        | Luồng điều khiển ẩn                           | `when:` (một biểu thức boolean)                    |
| Webhook `transform` + `payloadMap`          | Biến đổi payload                              | `parser:` là script; `with:` chỉ còn tra đường dẫn |
| Step `wait` có `until` / `failOn` / `react` | Một trigger thu nhỏ nằm trong step            | Trigger + step `wait`/`approval`                   |
| `{{diff}}`                                  | Biến đặc biệt gọi git ngầm                    | Output của action `repo.diff`                      |
| Kế hoạch cũ ở P7: "CEL cho mọi nơi"         | Có nguy cơ biến YAML thành ngôn ngữ lập trình | Chỉ cho CEL ở `if`/`when`, chỉ đọc field           |

### Ranh giới YAML và script

**Quy tắc một câu:** _giá trị nào được tính ra từ dữ liệu thì thuộc về script._

| YAML được phép                                                                                               | YAML không được phép (chuyển sang script)                 |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `id`, `description`, `enabled`, `labels`                                                                     | Vòng lặp, biến, gán giá trị                               |
| Tham chiếu tới id khác: `agent`, `pipeline`, `uses`, `runtime`, `channel`                                    | Nối chuỗi, cắt chuỗi, regex trích xuất, phép tính         |
| Schema của `params` / `with` / `outputs` (tập con JSON Schema)                                               | Biến đổi hoặc map payload, dựng dedupe key phức tạp       |
| Thời gian và giới hạn: `every`, `schedule`, `timeout`, `rateLimit`, `debounce`, `concurrency`, `maxLoops`    | Giữ state, so sánh với lần trước, phát hiện thay đổi      |
| Đường dẫn script: `run:`, `parser:`, `filter:`                                                               | Gọi HTTP, phân trang, xác thực OAuth                      |
| Tên env và secret (không có giá trị)                                                                         | Biểu thức sinh ra giá trị (ternary, hàm)                  |
| Template chỉ tra đường dẫn: `{{ event.customer }}`, `{{ steps.plan.outputs.text }}`, fallback `{{ a \| b }}` | Code nội tuyến (`run: \|` nhiều dòng, shebang)            |
| `match:` so sánh bằng trên field                                                                             |                                                           |
| `if:` / `when:` là **một** biểu thức boolean chỉ đọc field                                                   |                                                           |
| Chữ ký chuẩn: `verify: { hmac-sha256: … }`                                                                   | Chữ ký tùy biến (dùng parser script hoặc parser của pack) |

### Quy ước chung

- **Thư mục là loại, tên file là id.** Không có header `kind:` / `apiVersion:` trên từng file. Field `id` không bắt buộc; nếu có thì phải trùng tên file.
- Phiên bản định dạng khai báo một lần: `configVersion: 2` trong `config.yaml`, hoặc `arise:` trong `arise-pack.yaml`.
- Key viết camelCase như hiện nay. Đường dẫn script tính từ gốc của `.arise/`, `~/.arise/` hoặc gốc pack.
- Mọi object là `strict`: key lạ bị từ chối, để logic không lén vào qua field tự đặt.
- Field duy nhất nhận biểu thức là `if`, `when`. Field duy nhất nhận template là các giá trị bên trong `with:`, `prompt`, `facts`, `labels` và `message`.

### Định dạng từng khái niệm

**Agent** (`agents/reviewer.yaml`, prompt trong `agents/reviewer.md`):

```yaml
description: Review code thay đổi
runtime: opencode
model: anthropic/claude-sonnet-5-5
fallbackModels: [openai/gpt-5]
permissions: { workspace: read }
skills: [code-review]
mcps: [github]
runtimeOptions:
  opencode: { tools: { bash: false } }
```

**Pipeline** (`pipelines/release.yaml`):

```yaml
description: Phát hành bản mới
limits: { maxLoops: 3, maxMinutes: 120, maxCostUsd: 5 }
steps:
  - id: plan
    uses: agent
    with: { agent: planner, prompt: "{{ quest.prompt }}" }
  - id: build
    needs: [plan]
    uses: script
    with: { run: scripts/build.sh }
    timeout: 20m
    retry: { max: 2, backoff: 30s }
  - id: review
    needs: [build]
    uses: agent
    with: { agent: reviewer }
    on: { revise: { goto: plan } }
  - id: approve
    needs: [review]
    when: "labels.env == 'prod'"
    uses: approval
    with: { channel: slack, message: "Duyệt {{ quest.title }}?" }
```

**Action khai báo bằng file** (`actions/acme.seo-score.yaml`):

```yaml
description: Chấm điểm SEO một URL
run: scripts/seo-score.py
with:
  type: object
  required: [url]
  properties: { url: { type: string } }
outputs:
  type: object
  properties: { score: { type: number }, issues: { type: array } }
timeout: 2m
parallelSafe: true
permissions: { network: [pagespeedonline.googleapis.com] }
```

**Trigger** (`triggers/vip-ticket.yaml`):

```yaml
when: [zendesk.ticket.created]
if: "event.priority == 'urgent' && 'vip' in event.tags"
filter: scripts/skip-duplicates.py
dedupeKey: "{{ event.id }}"
debounce: 30s
rateLimit: 20/min
concurrency: 2
then:
  uses: pipeline.start
  with: { pipeline: ticket-triage, facts: { ticket: "{{ event.id }}" }, labels: { team: support } }
```

**Cron** (`cron/daily-digest.yaml`):

```yaml
schedule: "0 8 * * 1-5"
timezone: Asia/Ho_Chi_Minh
catchUp: false
concurrency: skip
then:
  uses: pipeline.start
  with: { pipeline: digest }
```

**Webhook** (`webhooks/stripe.yaml`):

```yaml
verify: { hmac-sha256: { secret: STRIPE_WEBHOOK_SECRET, header: Stripe-Signature } }
parser: scripts/stripe.py
coalesce: { key: "{{ event.customer }}", window: 60s }
rateLimit: 120/min
then:
  - when: stripe.payment.failed
    uses: pipeline.start
    with: { pipeline: dunning, facts: { customer: "{{ event.customer }}" } }
```

Parser script nhận stdin `{ headers, body }`, trả `{ deliveryId, events: [{ name, key, payload }] }`. Pack có thể cung cấp parser dựng sẵn: `parser: github`.

**Watcher** (`watchers/acme.http-status.yaml`):

```yaml
description: Báo khi URL đổi mã trạng thái
run: scripts/http-status.py
params:
  type: object
  required: [url]
  properties: { url: { type: string } }
every: 1m
expires: 7d
emits: [acme.http.status-changed]
```

Script nhận stdin `{ params, state }`, trả `{ events, state }`. So sánh với lần trước, phát hiện thay đổi đều làm trong script.

**Channel** (`channels/slack.yaml`):

```yaml
send: scripts/slack-send.py
receive: webhooks/slack-actions
env: [SLACK_BOT_TOKEN]
defaults: { channel: "#ops" }
```

**Runtime** (`runtimes/my-agent.yaml`):

```yaml
protocol: acp
command: my-agent
args: [--acp]
env: [MY_AGENT_KEY]
```

**Guardrail** (`guardrails/redact-pii.yaml`):

```yaml
on: [beforeAgent]
run: scripts/redact.py
appliesTo: { labels: { team: support } }
```

Script chỉ được trả `allow`, `block` (kèm lý do), `modify` (input mới) hoặc `retry`.

**Event schema** (`events/zendesk.ticket.created.yaml`): một JSON Schema của payload, cộng `key` (đường dẫn tới field làm khóa idempotency, ví dụ `id`).

**MCP** (`mcps/github.yaml`) và **Skill** (`skills/<id>/SKILL.md`): giữ định dạng hiện tại.

### Các bước

1. **Đặc tả:** viết `docs/config.md` gồm quy tắc ranh giới ở trên, quy ước chung và một ví dụ cho mỗi khái niệm. AGENTS.md thêm hard rule: "YAML chỉ là cấu hình; giá trị tính từ dữ liệu phải ở script".
2. **Schema theo khái niệm:** tách `core/registry/schemas.ts` thành `core/registry/schemas/<khái-niệm>.ts`, mỗi file một zod schema `.strict()`. Schema của step ghép động theo `uses` (discriminated union lấy từ ActionRegistry, P3).
3. **Template bị giới hạn:** cú pháp chỉ gồm đường dẫn có dấu chấm và fallback `|`. Lúc nạp file, mọi template được parse một lần; cú pháp lạ (toán tử, gọi hàm, filter kiểu Jinja) bị từ chối với lỗi chỉ ra file và dòng.
4. **Biểu thức bị giới hạn:** một interface `Expr` bọc thư viện CEL. Sau khi parse, duyệt AST và chỉ cho phép: đọc field, literal, `== != < <= > >=`, `in`, `&& || !`, `has()`. Từ chối mọi lời gọi hàm khác, macro (`map`, `filter`, `exists`), phép tính, nối chuỗi. Chỉ dùng được ở `if`, `when`. Có giới hạn độ dài và độ sâu.
5. **JSON Schema cho editor:** `bun run config:schema` sinh `schemas/<khái-niệm>.schema.json` từ zod (`zod/v4` `toJSONSchema`, đã có trong zod 3.25). `arise init` và `arise pack init` thêm modeline `# yaml-language-server: $schema=…`. Dashboard dùng cùng schema cho trình sửa file.
6. **Lỗi có vị trí:** parse YAML bằng thư viện `yaml` (đang dùng) với `LineCounter`, gắn dòng và cột vào lỗi zod. `arise config validate [path]` và API `/api/registry/validate` trả cùng định dạng lỗi.
7. **Schema cho action khai báo bằng file:** `with` và `outputs` là JSON Schema trong YAML, validate bằng `ajv` lúc chạy; lúc nạp kiểm tra chính schema đó hợp lệ.
8. **Chuyển logic ra khỏi YAML hiện có** (theo bảng ở mục Hiện trạng): bỏ `verdict` (thay bằng `outputs`), `onlyOnLoop` (thay bằng `when`), `transform`/`payloadMap` (thay bằng `parser` + `with`), `until`/`failOn`/`react` của `wait` (thay bằng Trigger), `{{diff}}` (thay bằng `repo.diff`). Normalizer v1→v2 và `arise migrate-config` (P3) chuyển tự động những gì chuyển được; phần còn lại báo rõ cho người dùng.
9. **Viết lại `defaults/`, `builtins/*/assets` và `examples/`** theo định dạng mới. Mỗi khái niệm có ít nhất một file mẫu trong `examples/` và một golden test validate nó.
10. **Fitness check cho schema:** một test duyệt toàn bộ zod schema và khẳng định: chỉ field được đánh dấu `expr` nhận biểu thức; chỉ field được đánh dấu `template` nhận template; `run`, `parser`, `filter`, `send` chỉ nhận đường dẫn tới file (từ chối chuỗi nhiều dòng và shebang); mọi object đều strict.

### Hợp đồng wait + Trigger (chốt 2026-11-21)

- `wait.with.triggers` chứa các khai báo Trigger dùng chung schema và engine với Trigger độc lập; `watch` vẫn khởi động Watcher có scope quest. Không giữ bộ máy match riêng hay các field `until`, `failOn`, `react` trên cấu hình wait v2.
- Action `wait.resolve` nhận `{ outcome: success|fail }`, chỉ dùng được từ Trigger gắn một lượt chờ cụ thể. Đây là Action trong điểm mở rộng hiện có, không phải điểm mở rộng mới; không được chọn quest đích qua synthetic context của `then`.
- Khi vào wait, render binding một lần rồi lưu binding, event cursor và attempt token cùng trạng thái chờ trong transaction. Trigger engine match và tạo durable resolution job; job kiểm tra token và trạng thái waiting trước khi lưu event/output và chuyển FSM. Retry, duplicate và token cũ không được hoàn tất nhầm lượt chờ.
- Khi cùng lô sự kiện có cả kết quả success và fail, ưu tiên fail để giữ hành vi hiện tại. Rời wait, stop hoặc loop phải dọn binding và Watcher; restart tiếp tục binding/token/cursor cũ, không reset mốc hay tạo bản trùng.
- Normalizer và migrate-config đổi `until`/`failOn` thành Trigger gọi `wait.resolve`; `react` chỉ tự đổi khi bảo toàn được hành vi, trường hợp khác phải báo hướng dẫn migration cụ thể. Kiểm thử correlation, success/fail priority, duplicate, stale attempt, restart ở ranh giới enqueue/FSM và cleanup trước khi chấp nhận snapshot.

### Pattern và công cụ

| Thứ dùng                                                                    | Loại       | Vì sao                                                                                    |
| --------------------------------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------- |
| **Configuration as data** (không phải code)                                 | Nguyên tắc | Cấu hình đọc được, diff được, validate được. Logic nằm ở nơi có test và debugger          |
| **Least power** (W3C)                                                       | Nguyên tắc | Dùng ngôn ngữ yếu nhất đủ cho việc: template chỉ tra đường dẫn, biểu thức chỉ trả boolean |
| **Schema-first** + JSON Schema                                              | Kỹ thuật   | Một nguồn cho validate, autocomplete trong editor và tài liệu                             |
| **Allow-list trên AST**                                                     | Kỹ thuật   | Giới hạn CEL ở mức an toàn, không thể dần dần thành ngôn ngữ lập trình                    |
| `zod/v4` `toJSONSchema`, `yaml` (`LineCounter`), `ajv`, thư viện CEL có AST | Thư viện   | Đã có sẵn hoặc là chuẩn phổ biến                                                          |
| `yaml-language-server` modeline                                             | Công cụ    | Autocomplete và báo lỗi ngay trong VS Code / editor khác                                  |

**Không làm:** template kiểu Jinja/Handlebars có filter và vòng lặp; biểu thức sinh giá trị; `transform` nội tuyến; header `kind`/`apiVersion` trên từng file.

**Xong khi:** mọi file trong `defaults/`, `builtins/*/assets`, `examples/` validate với `configVersion: 2`; JSON Schema được sinh cho mọi khái niệm; fitness check schema ở bước 10 chạy trong `bun run check`; không còn `verdict`, `onlyOnLoop`, `transform`, `payloadMap`, `react`, `{{diff}}` ngoài normalizer v1.

---

## Phase 7. Điều khiển luồng

**Mục tiêu:** đủ biểu đạt cho các use case khác nhau mà không cần TypeScript của người dùng.

### Các bước

1. **`when:`** trên mọi step: biểu thức CEL, đọc được `facts`, `labels`, `steps.<id>.outputs`, `quest`, `event`. Đánh giá false thì step chuyển sang `skipped` qua FSM. Thay cho `with.onlyOnLoop`.
2. **`map:`** (fan-out/fan-in): chạy một step hoặc một nhóm step cho từng phần tử của một danh sách, có `maxParallel`. Gộp outputs thành mảng.
3. **`pipeline.call`:** gọi pipeline con và chờ kết quả. Quest con nối với quest cha qua `quest_links`, outputs của con trả về cho cha. Khác `pipeline.start` (tạo quest mới rồi đi tiếp, không chờ). Builtin `intake` chuyển sang dùng hai step này.
4. **Biểu thức chỉ ở `when` và `if`:** `when` của step (field `when` của luật `on.<outcome>` dùng cùng cơ chế), `if` của Trigger. Điều kiện của step `wait` là `if`/`match` của Trigger có scope (quyết định A của Phase C), không có `until`. Dùng `Expr` bị giới hạn của Phase C (một biểu thức boolean, chỉ đọc field). `match:` so sánh bằng vẫn giữ và được ưu tiên khi đủ dùng. Không dùng biểu thức ở bất kỳ field nào khác.
5. **Hủy có cấu trúc:** hủy quest cha thì hủy quest con. `on.cancel` chạy các step bù trừ.

### Pattern và công cụ

| Thứ dùng                                                                                                              | Loại              | Vì sao                                                                                                                          |
| --------------------------------------------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **CEL** (Common Expression Language) qua `cel-js` hoặc `@marcbachmann/cel-js`, giới hạn bằng allow-list AST (Phase C) | Thư viện / chuẩn  | Ngôn ngữ biểu thức an toàn, không có side effect, không cần `eval`. Chỉ dùng tập con boolean, không để thành ngôn ngữ lập trình |
| **Composite**                                                                                                         | Design pattern    | Pipeline con cũng là một step. Quest cha và con dùng chung cơ chế                                                               |
| **Scatter–Gather** (EIP)                                                                                              | Pattern           | Mô hình của `map`: chia việc, chạy song song có giới hạn, gom kết quả                                                           |
| **Structured concurrency**                                                                                            | Mô hình lập trình | Cha hủy thì con hủy, không còn tiến trình mồ côi                                                                                |

Cần đánh giá hai thư viện CEL về độ phủ đặc tả và khả năng chạy trên Bun trước khi chọn. Nếu cả hai chưa đạt, `filtrex` là phương án dự phòng (đơn giản hơn nhưng không phải chuẩn).

**Xong khi:** sửa `defaults/` và `builtins/*/assets` để dùng `when` thay cho `onlyOnLoop`. Có ví dụ `map` và `pipeline.call` trong `examples/`.

---

## Phase 8. Application layer và server

**Mục tiêu:** `server/engine.ts` (431 dòng) không còn là god class. API, dashboard, CLI và MCP dùng chung một nguồn kiểu.

_Có thể bắt đầu ngay sau P1, chạy song song với nhánh hợp đồng._

### Các bước

1. **Tách `Engine`** thành các application service trong `packages/server/src/app/`:
   - `QuestCommands`: tạo, signal, stop, rename, restart (`reArise`).
   - `QuestQueries`: view, lane, danh sách, insight. Chỉ đọc, dựa trên `derive.ts`.
   - `ConfigRuntime`: nạp cấu hình và registry (layer builtin < pack < user < project), reload.
   - `AutomationService`: cron, watcher, webhook, trigger.
   - `RecoveryService`: recover, watchdog, doctor.
     Phần điều phối còn lại đổi tên thành **`QuestService`** (facade mỏng gọi các service trên), để không trùng tên với thư mục `core/engine/`. Thư mục `core/engine/` đổi thành `core/exec/`.
     Chia `packages/server/src` thành `boot/` (composition root, daemon), `app/` (application service), `http/` (Hono route, SSE), `infra/` (tunnel, log file, watchdog).
2. **Composition root:** viết lại `daemon.ts` theo hai bước khởi tạo (dựng toàn bộ đối tượng trước, nối liên kết sau). Bỏ `engineRef` vòng tròn. Không ghi vào `process.env` và `~/.arise/.env` lúc chạy. Bí mật đi qua `SecretsPort`. Bỏ mặc định `locale: "vi"` cứng.
3. **Port theo phạm vi:** runtime, channel, guardrail được resolve theo agent, pipeline và label, không còn singleton toàn cục.
4. **`Host` → `AriseClient`, tách hẹp:** `QuestControl` (tạo, `decide`, `message`, stop), `QuestReader` (view, list, logs), `EventEmitter` (`emit`, `onEvent`), `ChangeFeed`. Phần riêng của Telegram (`worktrees`, `switchWorktree`, `accounts`) chuyển vào builtin telegram và gọi HTTP API. Plugin khai báo cần phần nào (giống `requires` của step).
5. **Telegram thành channel + client:** phần gửi tin và nút bấm là một Channel (P3). Phần lệnh chat (`/status`, `/new`, ...) là client gọi HTTP API qua `hc<AppType>()`, giống CLI. Không còn chạy bên trong daemon với quyền truy cập trực tiếp vào store.
6. **HTTP:** mỗi route dùng `@hono/zod-validator` để validate input. Export kiểu `AppType`. Dashboard, CLI, MCP và Telegram dùng `hc<AppType>()` thay cho `apiTypes.ts` (366 dòng) và `cli/client.ts` (400 dòng). Route `/webhooks/github` bị xóa: mọi webhook đi qua `/hooks/:id`, parser GitHub do builtin github cung cấp. Route signal cũ (`approve`, `answer`, `feedback`, `accept`, `reply`, `steer`) thành `POST /quests/:id/decide` và `POST /quests/:id/message`, route cũ giữ một thời gian làm alias.
7. _(Tùy chọn)_ `@hono/zod-openapi` để sinh `docs/api.md` từ code.
8. **CDC:** `ChangeBroadcaster` đọc từ `step_transitions` (P2) thay cho SQL thô trong `host.ts`.

### Pattern và công cụ

| Thứ dùng                                                 | Loại                      | Vì sao                                                                                                           |
| -------------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Application Service** (Hexagonal / Clean Architecture) | Kiến trúc                 | Mỗi use case có một chỗ. HTTP, CLI, MCP và Telegram chỉ là adapter gọi vào                                       |
| **CQRS mức nhẹ**                                         | Kiến trúc                 | Tách ghi và đọc. Phía đọc tối ưu riêng (projection, lane), phía ghi đi qua FSM                                   |
| **Composition Root** + **khởi tạo hai bước**             | DI pattern (Mark Seemann) | Một chỗ duy nhất nối dependency, không có biến toàn cục, không có tham chiếu vòng                                |
| **Interface Segregation**                                | SOLID                     | `Host` hiện có hình dạng của Telegram. Interface hẹp giúp integration khác không phụ thuộc vào thứ nó không dùng |
| **Hono RPC (`hc`)** + **`@hono/zod-validator`**          | Thư viện (đã dùng Hono)   | Một nguồn kiểu cho server và mọi client. Bỏ khoảng 750 dòng viết tay. Kiểu lệch thì typecheck bắt được           |
| **Change Data Capture từ transition log**                | System design             | Dashboard có timeline và SSE mà không cần quét lại bảng                                                          |

**Không dùng:** NestJS, InversifyJS, tsyringe. Chúng dựa vào decorator và `reflect-metadata`, không hợp phong cách hàm thuần của repo. DI thủ công ở composition root là đủ.

**Xong khi:** không còn class `Engine` và `Host`. Không còn file nào trong `server` vượt 500 dòng. Không còn `apiTypes.ts` viết tay. Không còn ghi `process.env` lúc chạy. Telegram chạy được như một client tách rời.

---

## Phase 9. Observability

### Các bước

1. **pino child logger** gắn `labels`, `quest_id`, `step_id`, `attempt`, `run_id`, `job_id` vào mọi dòng log.
2. **Span OpenTelemetry** (`@opentelemetry/api`) quanh `job.run`, `step.run`, `agent.run`, `script.exec`. Mặc định không có exporter. Người dùng bật OTLP qua cấu hình.
3. **Metric:** độ sâu hàng đợi, độ trễ job, số lần retry theo `StepError`, số lần trigger bị dedupe hoặc rate limit, số lần guardrail chặn, chi phí theo agent, model và label. Xuất qua `/api/metrics`.
4. **Timeline** của quest trên dashboard lấy từ `step_transitions`.

| Thứ dùng                                  | Vì sao                                                                  |
| ----------------------------------------- | ----------------------------------------------------------------------- |
| **Structured logging với correlation ID** | Gần như miễn phí vì pino đã có sẵn. Lọc được toàn bộ log của một quest  |
| **OpenTelemetry API**                     | Chuẩn chung. Chỉ phụ thuộc vào package API, không làm nặng chế độ local |
| **RED metrics** (Rate, Errors, Duration)  | Đủ để theo dõi sức khỏe hàng đợi và runtime                             |

---

## Phase 10. Kiểm chứng: 3 use case không phải code

**Mục tiêu:** chứng minh kernel đã đủ ổn định. **Tiêu chí: hoàn thành cả ba mà không có diff nào trong `packages/core` hay `packages/sdk`.**

| Use case                    | Dùng những gì                                                                                                                                                                                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Phân loại ticket hỗ trợ** | Webhook (parser viết bằng script) → Trigger (`if` CEL, `dedupeKey`) → pipeline không có repo: `agent` với `runtime: llm`, có `outputs` → `when` rẽ nhánh → `approval` qua Channel Slack (nút bấm thành `decide`) → `channel.send`. Guardrail che PII trước khi gọi agent |
| **Báo cáo dữ liệu định kỳ** | Cron `then: pipeline.start` → Action khai báo bằng file viết bằng Python (`actions/report.fetch.yaml`) → `map` → `agent` tổng hợp → `channel.send` email                                                                                                                 |
| **Nghiên cứu nhiều agent**  | `pipeline.call` gọi các pipeline con, `map` theo chủ đề, giới hạn đồng thời theo model, agent chạy trong thư mục tạm (không repo), một runtime khai báo qua ACP. Watcher theo dõi nguồn tin, Trigger nối `quest.completed` của pipeline con sang pipeline tổng hợp       |

Đặt trong `examples/`, mỗi cái có một test end-to-end dùng fake runtime.

Nếu use case nào buộc phải sửa core hay SDK, ghi lại lý do, sửa hợp đồng, rồi **chạy lại cả ba**.

---

## Phase 11. Pack: đóng gói, chia sẻ và cài đặt qua git

**Mục tiêu:** người dùng tự build phần mở rộng, publish lên GitHub, người khác cài về bằng một lệnh. Vẫn giữ nguyên non-goal "không nạp TypeScript của người dùng vào daemon".

### Hiện trạng

- Đã có nền tốt: mọi thứ người dùng định nghĩa đều là file (YAML, Markdown, script). Có 3 lớp resolve theo id `builtin < user (~/.arise) < project (.arise)`. Dashboard và API validate từng file, file lỗi không làm sập daemon.
- Chỉ có `arise skills import <path>`: chép thư mục `SKILL.md` từ máy, không có nguồn từ xa.
- **Chưa có:** đơn vị đóng gói, manifest, namespace cho id (trùng id thì cái sau đè cái trước), version, cài từ git, lockfile, phụ thuộc giữa các gói, kiểm tra tương thích với `apiVersion`, cấu hình riêng cho từng gói, khai báo quyền hay secret, cơ chế tìm kiếm.

### Khái niệm "Pack"

Một **pack** là một git repo (hoặc một thư mục con trong repo) có file `arise-pack.yaml` ở gốc, cấu trúc thư mục giống hệt `~/.arise/`:

```
acme-triage/
├── arise-pack.yaml
├── README.md
├── agents/      triage.yaml, triage.md       (Agent, P3)
├── pipelines/   ticket-triage.yaml
├── triggers/    ticket-created.yaml          (Trigger, P6)
├── cron/        daily-digest.yaml
├── actions/     zendesk.fetch.yaml           (Action khai báo bằng file, P3)
├── watchers/    zendesk.ticket-closed.yaml   (Watcher, P6)
├── webhooks/    zendesk.yaml                 (route + parser)
├── channels/    slack.yaml                   (Channel, P3)
├── runtimes/    my-agent.yaml                (Runtime qua ACP, P5)
├── guardrails/  redact-pii.yaml              (Guardrail, P3)
├── events/      ticket.created.schema.json
├── skills/  mcps/
├── scripts/     fetch.py, classify.sh
└── tests/       fixtures + kịch bản chạy với fake runtime
```

```yaml
id: acme/triage
version: 1.4.0
arise: ">=2.0 <3"
description: Phân loại ticket hỗ trợ
requires:
  packs: { "acme/zendesk-kit": "^2.1" }
  env: [ZENDESK_TOKEN]
  bins: [python3]
permissions:
  network: [api.zendesk.com]
  workspace: none # none | read | write
  repo: false # cần quest có repo hay không
  secrets: [ZENDESK_TOKEN]
config:
  type: object
  properties:
    queue: { type: string, default: support }
exports:
  pipelines: [ticket-triage]
  agents: [triage]
  actions: [zendesk.fetch]
  watchers: [zendesk.ticket-closed]
```

### Các bước

1. **Lớp resolve mới:** `builtin < pack < user < project`. Nguồn của mỗi entry ghi rõ `pack:acme/triage@1.4.0`. Người dùng vẫn override được mọi thứ của pack bằng file cùng id trong `~/.arise` hoặc `.arise`.
2. **Namespace cho id:** entry của pack có id đầy đủ `acme/triage:ticket-triage`. Pipeline tham chiếu action (`uses:`), agent, pipeline con bằng id đầy đủ, hoặc bằng tên ngắn nếu không trùng. Action, Watcher, Channel dùng tiền tố namespace (`zendesk.fetch`).
3. **`PackSource` port** ở server (không ở core): `github:owner/repo[/subdir]@ref`, `git+https://…`, đường dẫn cục bộ, tarball URL. Cài vào `~/.arise/packs/<id>/<version>/` hoặc `<project>/.arise/packs/`.
4. **Lockfile** `~/.arise/packs.lock` và `<project>/.arise/packs.lock`: id, version, commit SHA đã resolve, hash nội dung. Cài lại luôn ra đúng bản đã khóa. Lockfile của project được commit vào repo của project, nên cả team dùng chung một bộ pack.
5. **Resolve phụ thuộc** theo semver, có kiểm tra `arise:` với `apiVersion` của daemon. Xung đột phiên bản thì báo lỗi rõ ràng, không tự chọn.
6. **Cấu hình theo pack** trong `config.yaml`: `packs.acme/triage: { enabled: true, config: { queue: vip } }`, được validate bằng JSON Schema trong manifest.
7. **Trust model:**
   - Lúc cài, CLI và dashboard hiển thị toàn bộ script, quyền, secret, binary mà pack cần. Người dùng phải xác nhận.
   - Luôn khóa theo commit SHA. `arise pack update` hiển thị diff của script và manifest trước khi chấp nhận.
   - Secret không bao giờ nằm trong pack. Pack chỉ khai báo tên, người dùng cấp giá trị qua `SecretsPort`.
   - Ghi rõ trong tài liệu: script của pack chạy với quyền của người dùng, không có sandbox (đúng non-goal hiện tại). Sau này có thể thêm xác minh chữ ký (sigstore/gitsign) và chạy script trong container.
8. **CLI:**
   - `arise pack init` (tạo khung), `arise pack validate`, `arise pack test` (chạy kịch bản trong `tests/` bằng fake runtime).
   - `arise pack add <source>`, `remove`, `list`, `update`, `outdated`, `verify` (so hash với lockfile).
   - `arise pack publish` chỉ là validate + tạo git tag `v<version>`. Không cần server registry riêng.
9. **Tìm kiếm (discovery):** GitHub topic `arise-pack`, cộng với một repo index dạng JSON (giống Homebrew tap hay Claude Code plugin marketplace) mà `arise pack search` đọc. Ai cũng có thể dựng index riêng cho team.
10. **Dashboard:** tab Packs gồm danh sách, cấu hình, bật/tắt, cập nhật, cảnh báo quyền.
11. **Builtin cũng là pack:** khái niệm Integration đã bỏ ở P3. `code`, `github`, `intake` trở thành pack cài sẵn (`arise/code`, `arise/github`, `arise/intake`): YAML (agents, pipelines, triggers, webhooks) theo đúng định dạng pack, phần TypeScript (action, webhook parser, watcher) đăng ký qua `defineAction`/`defineWebhookParser`/`defineWatcher` và vẫn nằm trong repo. `telegram` không còn là pack mà là Channel + client (P8). Về lâu dài, phần nào viết lại được bằng file khai báo + script thì chuyển thành pack thuần.

### 6 điểm mở rộng trong một pack (không cần TypeScript)

| Điểm mở rộng         | File trong pack                                                                                 | Cách chạy                                                                                                       | Ví dụ                                                  |
| -------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| **Watcher**          | `watchers/<id>.yaml` + script                                                                   | Script nhận stdin `{ params, state }`, trả `{ events, state }`. Core lo lịch chạy, hết hạn, lưu state           | `zendesk.ticket-closed`, `http.status`, `rss.new-item` |
| **Webhook** (parser) | `webhooks/<id>.yaml`, `parser: scripts/parse.py`                                                | Script nhận header + body, trả `{ deliveryId, events }`. Core lo route, chữ ký HMAC chuẩn, coalesce, rate limit | Zendesk, Stripe, GitLab                                |
| **Action**           | `actions/<id>.yaml` khai báo `with` schema (JSON Schema), `outputs` schema, `run: scripts/x.py` | Theo script protocol, trả outcome + outputs                                                                     | `seo.score`, `sql.run`, `k8s.rollout`                  |
| **Runtime**          | `runtimes/<id>.yaml` khai báo lệnh nói **ACP** qua stdio                                        | Adapter `runtime-acp` duy nhất trong arise                                                                      | Agent nội bộ, Gemini CLI, Codex                        |
| **Guardrail**        | `guardrails/<id>.yaml` gắn vào `beforeAgent`/`afterAgent`/`afterStep` + script                  | Chỉ được trả `allow`, `block`, `modify` input, hoặc `retry`                                                     | Chặn đọc `.env`, che PII, giới hạn ngân sách theo team |
| **Channel**          | `channels/<id>.yaml` + script `send` và (tuỳ chọn) webhook nhận phản hồi                        | Gửi tin; nút bấm quay lại thành `decide` / `message`                                                            | Slack, Discord, email                                  |

Cấu hình (Agent, Pipeline, Trigger, Cron, Skill, MCP, Event schema) chỉ là file khai báo, chép nguyên vào pack. Tool cho agent đi qua MCP (`mcps/`).

### Pattern và công cụ

| Thứ dùng                                                            | Loại                                                                                                                 | Vì sao                                                                                                  |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| **Package manager phi tập trung dựa trên git**                      | System design (giống Go modules, GitHub Actions `uses: owner/repo@v1`, Homebrew tap, Claude Code plugin marketplace) | Không cần dựng và vận hành registry. GitHub đã lo hosting, version (tag), review (PR), tìm kiếm (topic) |
| **Manifest + semver + lockfile**                                    | Pattern của mọi package manager                                                                                      | Cài lại ra đúng bản, có kiểm tra tương thích, nâng cấp có kiểm soát                                     |
| **Content addressing** (commit SHA + hash)                          | System design                                                                                                        | Chống việc tag bị đổi sau khi đã cài, phát hiện file bị sửa cục bộ                                      |
| **Namespace**                                                       | Kỹ thuật                                                                                                             | Hai pack khác nhau không đè id của nhau                                                                 |
| **Out-of-process plugin** qua giao thức (script protocol, ACP, MCP) | Kiến trúc mở rộng                                                                                                    | Giữ non-goal "không nạp code của người dùng", không phụ thuộc ngôn ngữ, pack hỏng không làm sập daemon  |
| **Declared permissions**                                            | Mô hình bảo mật (giống quyền của extension trình duyệt)                                                              | Người dùng biết pack làm gì trước khi cài. Là nền cho việc thực thi quyền sau này                       |
| `semver` (npm), `isomorphic-git` hoặc lệnh `git` hệ thống           | Thư viện                                                                                                             | Resolve version và tải repo. Dùng lệnh `git` có sẵn là đơn giản nhất                                    |
| **Agent Client Protocol**                                           | Chuẩn mở                                                                                                             | Một adapter thay cho N adapter runtime                                                                  |

**Không làm:** registry server riêng, publish lên npm, cho phép pack chứa TypeScript được daemon nạp vào.

**Ngoại lệ được người dùng duyệt 2026-11-22 (option A):** P11 được thêm đúng một seam generic hẹp `guardrailFile?: (questId, id) => string | undefined` trong core executor dependencies. Resolver do server cung cấp để tìm guardrail theo namespace/layer và giữ đường script của definition; khi không có resolver, core giữ nguyên regex, thứ tự repo/home và lỗi hiện tại. Lý do: lookup filesystem đóng trong core không thể tới guardrail của pack bằng hợp đồng cũ. Không đổi SDK, không thêm extension point, không mở rộng core sang quản lý pack.

**Xong khi:** 3 use case của P10 được đóng gói thành 3 pack trên repo GitHub mẫu `Fbin243/arise-packs` (người dùng chọn 2026-11-22, topic `arise-pack`). Một máy mới cài được bằng `arise pack add github:Fbin243/arise-packs/<pack>@v1.0.0`, chạy được ngay sau khi cấp secret, và không có diff trong `packages/sdk`; diff `packages/core` chỉ gồm seam guardrail generic đã duyệt ở trên và test liên quan. Parent publish và kiểm tra fresh install thật sau accept P11 local; worker không tự push hoặc tag remote để đóng tiêu chí này.

---

## 12. Fitness function cuối cùng (`scripts/rules.ts`)

Các kiểm tra dưới đây chạy qua cơ chế ratchet của Phase Q: trước phase ghi ở cột phải, số vi phạm chỉ được giảm; từ phase đó trở đi phải bằng 0.

| Kiểm tra                                                                                                                                                                | Thời điểm bật thành bắt buộc                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Không có `db.prepare` ngoài `core/src/store/`                                                                                                                           | P1                                                    |
| Không có `as never` / `as unknown as` trong `core` và `sdk`                                                                                                             | P1 (store), P3 (toàn bộ)                              |
| `quest_facts` không chứa key điều khiển (`retry.`, `resume.`, `quota.`, `pause`, `loops.`, `wait.`, `session.`, `hint`, `rerun`); trạng thái này nằm trong `step_state` | P2                                                    |
| Không còn chuỗi `skipped:` / tiền tố trong `detail` để điều khiển luồng                                                                                                 | P2                                                    |
| Không còn tên signal cũ (`approve`, `answer`, `feedback`, `accept`, `reply`, `steer`) ngoài lớp tương thích                                                             | P2                                                    |
| Snapshot API của SDK khớp                                                                                                                                               | P0 (báo cáo), P3 (bắt buộc)                           |
| Không có symbol git trong `core` và `sdk`                                                                                                                               | P4                                                    |
| Không có `.catch(() => undefined)`                                                                                                                                      | P5                                                    |
| Không có `setInterval` trong `core`                                                                                                                                     | P6                                                    |
| Mỗi file core ≤ 500 dòng (bỏ giới hạn 30 file)                                                                                                                          | P4                                                    |
| Server: mỗi file ≤ 500 dòng                                                                                                                                             | P8                                                    |
| Không có `export *` từ package khác trong `index.ts` của core                                                                                                           | P3                                                    |
| Adapter không import kiểu port từ `@arise/core` (chỉ từ `@arise/sdk/ports`)                                                                                             | P3                                                    |
| SDK không chứa tên đặc thù của một builtin (`telegram`, `worktree`, `account`)                                                                                          | P3 (`worktree` cùng với P4)                           |
| Không còn `defineIntegration`, `defineProbe`, `CronActionSchema`, `WebhookActionSchema`, `NotifierPort`, `NOTIFY_KINDS`                                                 | P3 (Integration, Notifier), P6 (Probe, action schema) |
| Không còn `bot:` / `bots/` / `BotSchema` ngoài normalizer v1 (trừ Telegram bot)                                                                                         | P3                                                    |
| Không còn `StepSchema.watchers` và thư mục `watchers/` kiểu cũ (cron)                                                                                                   | P3                                                    |
| Không còn tên event `penalty_zone`, `re_arise`, `cleared`                                                                                                               | P4                                                    |
| Không có `setInterval`/poll riêng ngoài Watcher và jobs worker                                                                                                          | P6                                                    |
| Chỉ `if`/`when` nhận biểu thức, chỉ field đánh dấu `template` nhận template, `run`/`parser`/`filter`/`send` chỉ nhận đường dẫn, mọi object strict                       | PC                                                    |
| Không còn `verdict`, `onlyOnLoop`, `transform`, `payloadMap`, `react`, `{{diff}}` ngoài normalizer v1                                                                   | PC                                                    |
| Core không có `Engine`, `QuestOps`, class `Pipeline`; SDK không có `Host`                                                                                               | P2 (Pipeline), P3 (QuestOps), P8 (Engine, Host)       |

---

## 13. Kiến trúc trước và sau

### Trước

```mermaid
flowchart TB
  subgraph server
    ENG["Engine (god class, 431 dòng)"]
    HTTP["http.ts + routes-*"]
    HOST["Host (rộng, hình dạng Telegram)"]
  end
  subgraph core
    PIPE["Pipeline (luôn tạo git worktree)"]
    QOPS["QuestOps (~30 thành viên, có git)"]
    KINDS["KINDS tĩnh (agent tự commit)"]
    LIFE["Lifecycle (branch, push, SQL thô)"]
    DISP["Dispatcher (tick 2s, RAM)"]
    BUS["EventBus đồng bộ"]
    STORE["Store (as never)"]
  end
  subgraph adapters
    OC["runtime-opencode (+ git status)"]
    WG["workspace-git"]
    GT["github-token"]
  end
  HTTP --> ENG
  ENG --> PIPE
  ENG --> DISP
  ENG --> BUS
  PIPE --> QOPS
  QOPS --> KINDS
  PIPE --> LIFE
  LIFE --> STORE
  DISP --> STORE
  HOST --> STORE
  BUS -->|"advanceWaiting: duyệt mọi quest"| ENG
  QOPS --> OC
  PIPE --> WG
```

### Sau

```mermaid
flowchart TB
  subgraph clients["Adapter vào: HTTP (Hono RPC), CLI, MCP, Telegram client"]
  end
  subgraph app["server/app: application service"]
    QS["QuestService (thay Engine)"]
    QQ["QuestQueries"]
    CR["ConfigRuntime (resolve builtin < pack < user < project)"]
    AU["AutomationService"]
    PK["PackService + PackSource"]
  end
  subgraph kernel["core: microkernel"]
    QE["QuestExecutor + fsm transition()"]
    JOBS["jobs worker (lease, run_at)"]
    TRG["Trigger engine (when / if / filter / then)"]
    WAT["Watcher scheduler"]
    EV["outbox + subscriptions"]
    REG["ActionRegistry + schema ghép"]
    POL["policy chain + Guardrail"]
    WD["workdir (repo worktree | thư mục thường | không có)"]
    ST["store/ (Kysely, UoW, step_state, step_outputs, quest_links, quest_labels)"]
  end
  subgraph sdk["@arise/sdk v2: /plugin /ports /protocol"]
    CAP["StepContext nhỏ + capabilities"]
    PORTS["AgentRuntime, Channel, Secrets, StorePort"]
    DEF["defineAction / defineWatcher / defineWebhookParser / defineChannel / defineRuntime / defineGuardrail"]
    AC["AriseClient"]
  end
  subgraph plugins["builtins + adapters"]
    GIT["git (module nội bộ, capability repo, step repo.*)"]
    GH["pack arise/github"]
    CODE["pack arise/code"]
    TGC["Telegram channel"]
    RTO["runtime-opencode"]
    RTA["runtime-acp"]
    RTL["runtime-llm"]
  end
  subgraph user["Pack đã cài + ~/.arise + .arise: YAML, script"]
  end
  clients --> app
  app --> kernel
  kernel --> sdk
  plugins --> sdk
  user -.-> CR
  CR --> REG
  TRG --> QE
  WAT --> EV
  EV --> TRG
  QE --> POL
  QE --> WD
  QE --> ST
  QE --> JOBS
```

---

## 14. Rủi ro và cách giảm

| Rủi ro                                                                                                   | Mức        | Cách giảm                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P3 và P4 làm gãy YAML và integration đang dùng                                                           | Cao        | Normalizer v1→v2, lệnh `arise migrate-config`, adapter integration v1 cho đến hết P4, characterization test                                             |
| Dữ liệu cũ trong DB không khớp FSM mới                                                                   | Trung bình | Migration dữ liệu dịch fact cũ sang `state`/`state_data`. Thử trên bản sao DB thật trước                                                                |
| Hành vi đổi thứ tự xử lý sau khi bỏ tick                                                                 | Trung bình | Snapshot chuỗi transition ở P0. Chạy song song đường cũ và mới (shadow mode) trong P6 rồi so sánh                                                       |
| YAML dần thành ngôn ngữ lập trình (người dùng xin thêm hàm, toán tử)                                     | Trung bình | Hard rule trong AGENTS.md, allow-list AST, fitness check schema; yêu cầu mới trả lời bằng script hoặc action                                            |
| Thư viện CEL chưa đủ trưởng thành                                                                        | Thấp       | Đánh giá trước. Có `filtrex` dự phòng. Biểu thức nằm sau một interface `Expr`                                                                           |
| Đổi tên Bot → Agent, `kind` → `uses`, signal → `decide`/`message` làm gãy YAML, script, client đang dùng | Cao        | Parallel change: v2 đọc được cả tên cũ kèm cảnh báo deprecation trong 1 phiên bản; `arise migrate-config` viết lại file; HTTP giữ route alias cũ đến P8 |
| Tách Telegram thành Channel + client làm mất tính năng (worktree, account, grill)                        | Trung bình | Liệt kê tính năng hiện có thành checklist trước P8; tính năng nào cần API thì thêm vào `AriseClient` trước khi xoá `Host`                               |
| `quests.repo_id` nullable làm lộ chỗ code ngầm giả định có repo                                          | Trung bình | Fitness check symbol git ở P4; test quest không repo cho từng step core; git op trả lỗi rõ ràng thay vì crash                                           |
| Gộp Probe, `wait.poll`, `polls.ensure` vào Watcher đổi thời điểm chạy                                    | Trung bình | Snapshot hành vi ở P0, so sánh shadow mode ở P6                                                                                                         |
| Phạm vi phình to                                                                                         | Cao        | Mỗi phase có điều kiện "xong" rõ ràng. Mọi ý tưởng ngoài kế hoạch đưa vào backlog, không chen vào phase đang làm                                        |

## 15. Thứ tự PR gợi ý cho P0 đến P4

Thứ tự merge theo phase (P0 → P4); số thứ tự trong danh sách chỉ để tham chiếu.

1. `chore: fix toolchain and mcp types` (P0)
2. `test: characterization snapshots for core flows` (P0)
3. `chore(rules): report-only architecture metrics and sdk api snapshot` (P0)
4. `refactor(core): introduce kysely repositories and unit of work` (P1)
5. `refactor(core): move lifecycle, dispatcher and host sql into store` (P1)
6. `feat(core): quest_links and sys fact namespace` (P1)
   6a. `chore(lint): enable exhaustive switch, import cycles, focused tests, error rules` (PQ)
   6b. `chore(ts): exactOptionalPropertyTypes` (PQ)
   6c. `chore(quality): ratchet baseline, knip, coverage thresholds, commit-msg hook` (PQ)
   6d. `test(quality): diff coverage, test-per-file and expect rules` (PQ)
   6e. `test(core): fill missing unit tests before fsm rewrite` (PQ)
7. `feat(core): step state machine as pure transition table` (P2)
8. `refactor(core): settle, recovery and signals through fsm apply` (P2)
9. `feat(sdk): capabilities and defineAction` (P3)
10. `refactor(core): core kinds as actions on defineAction, single action registry` (P3)
11. `feat(core): discriminated step schema with v1 normalizer` (P3)
12. `refactor(core): agent policies as middleware, remove QuestOps` (P3)
13. `refactor(core): rename Pipeline class to QuestExecutor` (P2)
14. `refactor(core): outcome changes to revise, signals decide and message with aliases` (P2)
15. `feat(core): step uses/with schema and unified then` (P3)
16. `refactor: rename bot to agent with v1 normalizer and migrate-config` (P3)
17. `feat(core): step outputs with schema` (P3)
18. `feat(sdk): channel replaces notifier, guardrail hook points` (P3)
19. `refactor(sdk): drop defineIntegration, split subpaths plugin/ports/protocol` (P3)
20. `refactor(core): nullable repo_id and workdir rules` (P4)
21. `refactor: move git into builtins git module, remove WorkspacePort from sdk` (P4)
22. `refactor(core): neutral quest event names` (P4)
