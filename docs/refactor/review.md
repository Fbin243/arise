# Arise: Đánh giá kiến trúc và đề xuất refactor

> Phạm vi: toàn bộ monorepo gốc repo (khoảng 436 file được track, khoảng 40k dòng không tính `examples/`).
> Góc nhìn: arise được xem như một **framework điều phối agent (agent orchestrator)**, không chỉ là một công cụ tự động hóa việc viết code.
> Ngày đánh giá: 19/11/2026.

---

## Mục lục

1. [Tóm tắt](#1-tóm-tắt)
2. [Arise là gì: các khái niệm chính](#2-arise-là-gì-các-khái-niệm-chính)
3. [Công nghệ sử dụng](#3-công-nghệ-sử-dụng)
4. [Kiến trúc hiện tại](#4-kiến-trúc-hiện-tại)
5. [Cách hệ thống được cài đặt: các luồng chính](#5-cách-hệ-thống-được-cài-đặt-các-luồng-chính)
6. [Chất lượng source code](#6-chất-lượng-source-code)
7. [Đánh giá khả năng mở rộng theo tiêu chí agent orchestrator](#7-đánh-giá-khả-năng-mở-rộng-theo-tiêu-chí-agent-orchestrator)
8. [Các thành phần vi phạm hoặc kém chất lượng](#8-các-thành-phần-vi-phạm-hoặc-kém-chất-lượng)
9. [Đề xuất refactor](#9-đề-xuất-refactor)
10. [Kiến trúc mục tiêu](#10-kiến-trúc-mục-tiêu)
11. [Lộ trình chuyển đổi](#11-lộ-trình-chuyển-đổi)
12. [Phụ lục](#12-phụ-lục)

---

## 1. Tóm tắt

**Arise** là một daemon chạy cục bộ (chỉ lắng nghe trên loopback). Nó điều phối các coding agent (hiện chỉ hỗ trợ **OpenCode**) đi qua các **pipeline** viết bằng YAML. Mỗi đơn vị công việc là một **Quest**. Quest chạy qua các **step** (agent, shell, script, approval, wait, notify và các step do integration cung cấp như `github.merge` hay `code.plan`). Trạng thái được lưu trong SQLite. Daemon cung cấp HTTP API, dashboard React, CLI, MCP server và các integration có sẵn (GitHub, Telegram, Code, Intake).

| Hạng mục                                                     | Điểm (1–5) | Nhận xét ngắn                                                                                                            |
| ------------------------------------------------------------ | ---------- | ------------------------------------------------------------------------------------------------------------------------ |
| Kỷ luật codebase (lint, layering, quy tắc)                   | **4.5**    | Rất chặt: `scripts/rules.ts` chặn comment, kiểm tra layering, chặn từ domain trong core, giới hạn 400 dòng mỗi file      |
| Mô hình hóa domain                                           | **3**      | Có đủ khái niệm (Quest, Step, Bot, Event, Fact, Cron, Watch, Webhook) nhưng quest đang bị gắn cứng với git worktree      |
| Tách lớp (ports and adapters)                                | **3.5**    | Có các port rõ ràng, nhưng các port đó vẫn mang hình dạng git và OpenCode                                                |
| Mức độ "generic" của core                                    | **2**      | Tên gọi đã sạch, nhưng ngữ nghĩa vẫn chứa git, branch, push, rebase, commit, diff, `intake.parent`                       |
| Máy trạng thái (state machine) của quest và step             | **2**      | Trạng thái nằm rải rác ở `status`, tiền tố trong chuỗi `detail` và hàng chục fact key "ma thuật"                         |
| Khả năng scale (tải, số quest, số daemon)                    | **2**      | Mọi thứ chạy trong một process, một SQLite, polling định kỳ, fan-out O(N) mỗi khi có event, không có lease               |
| Khả năng mở rộng cho người dùng (plugin, runtime, step kind) | **2.5**    | Integration chỉ là built-in, step kind là một bản ghi tĩnh, schema step là một kiểu phẳng gộp mọi trường                 |
| Xử lý lỗi và quan sát hệ thống                               | **3**      | Có tầng recovery tốt (classify, backoff, watchdog, doctor), nhưng nhiều chỗ nuốt lỗi bằng `.catch(() => undefined)`      |
| Test                                                         | **3**      | 88 file test, có fake và harness. Khi chạy trên máy hiện tại có 72 test lỗi do dependency cài đặt chưa đồng bộ (xem 6.4) |

**Kết luận chính:** arise là một **coding-agent pipeline runner** được viết rất có kỷ luật, nhưng **chưa phải là một agent orchestrator tổng quát**. Ba nút thắt lớn nhất:

1. **Quest đang đồng nghĩa với repo + branch + worktree.** Core không thể điều phối một tác vụ không có git.
2. **God objects**: `server/engine.ts` (`Engine`), `core/engine/context.ts` (`QuestOps`), `core/pipeline.ts` (`Pipeline`).
3. **Trạng thái ngầm và hạ tầng chỉ chạy trên một process**: không có FSM tường minh, không có job queue bền vững, event bus đồng bộ chạy in-memory.

Đề xuất cốt lõi: tách **Kernel** (quest, step, FSM, scheduler, event log) ra khỏi **Workspace / VCS capability** (đưa thành plugin), chuẩn hóa **Step Kind Registry** bằng discriminated schema, thay `QuestOps` bằng các **capability** nhỏ được inject, và thêm **durable job queue có lease** để tiến tới scale nhiều worker.

---

## 2. Arise là gì: các khái niệm chính

```mermaid
mindmap
  root((arise))
    Quest
      Pipeline YAML
      Steps
        agent
        shell
        script
        approval
        wait
        notify
        integration kinds
      Facts kv
      Display status derived
    Bot
      role/model/prompt
      access read-only / worktree-write
      skills / tools / mcps
      fallbackModels
    Automation
      Cron jobs
      Watches + Probes
      Webhooks
      Notifiers scripts
    Integration built-in
      github
      telegram
      code
      intake
    Recovery
      timeout / idle guard
      error classifier
      retry backoff
      quota pause
      watchdog / doctor
```

| Khái niệm                  | Ý nghĩa                                                                                                                         | Nơi lưu / định nghĩa                               |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| **Quest**                  | Một đơn vị công việc chạy qua một pipeline                                                                                      | bảng `quests`, `core/lifecycle.ts`                 |
| **Pipeline**               | DAG các step (YAML), có `on.fail / on.changes / on.timeout` để tạo vòng lặp                                                     | `core/registry/schemas.ts`, `defaults/`, `.arise/` |
| **Step kind**              | Loại step: core (`agent`, `shell`, `script`, `approval`, `wait`, `notify`) hoặc namespaced (`github.merge`, `code.verify`, ...) | `core/engine/kinds.ts`, `packages/builtins/*`      |
| **Outcome**                | `success                                                                                                                        | fail                                               | changes | wait | halt`(cộng thêm`timeout | retry | pause`) | `sdk/integration.ts`, `core/engine/settle.ts` |
| **Bot**                    | Định nghĩa agent: model, prompt, quyền truy cập, skill, tool, mcp                                                               | registry YAML                                      |
| **Fact**                   | Bảng key-value gắn với quest, dùng làm bộ nhớ và cờ điều khiển                                                                  | bảng `quest_facts`                                 |
| **Event**                  | Event bền vững, idempotent theo cặp `(name, key)`, validate bằng schema                                                         | bảng `events`, `core/bus.ts`                       |
| **Cron / Watch / Webhook** | Các nguồn kích hoạt tự động                                                                                                     | `core/cron`, `core/watch`, `server/webhook-*`      |
| **Script protocol**        | Giao thức để người dùng mở rộng bằng mọi ngôn ngữ: nhận JSON qua stdin, trả JSON hoặc text qua stdout, exit 75 nghĩa là retry   | `core/script/protocol.ts`, `docs/scripts.md`       |
| **Integration**            | Gói built-in khai báo steps, probes, events, webhooks, ports, `setup(host)`                                                     | `sdk/integration.ts`, `packages/builtins`          |

Trạng thái hiển thị (lane: `needs_you / working / waiting / ready / cleared`) **được tính ra khi đọc** (`core/derive.ts`) và không bao giờ được lưu. Đây là một quyết định thiết kế tốt.

---

## 3. Công nghệ sử dụng

| Lớp                            | Công nghệ                                              | Ghi chú                                                      |
| ------------------------------ | ------------------------------------------------------ | ------------------------------------------------------------ |
| Runtime, package manager, test | **Bun** (`bun:sqlite`, `Bun.serve`, `bun:test`)        | Chạy thẳng từ `src`, không có bước build (trừ dashboard)     |
| Ngôn ngữ                       | TypeScript strict                                      | Cấm `any`, `!`, `enum`, default export, nested ternary       |
| Validate                       | **zod**                                                | Cho schema registry, option của step, config của integration |
| HTTP                           | **Hono**                                               | API, `/hooks/:id`, SSE `/events`                             |
| Lưu trữ                        | **SQLite** (WAL, FK)                                   | Một file, migration append-only (`core/migrations.ts`)       |
| Log                            | **pino** + `FileLog`                                   |                                                              |
| Agent runtime                  | **OpenCode SDK** (`adapters/runtime-opencode.ts`)      | Runtime duy nhất được hỗ trợ                                 |
| VCS                            | `git` CLI qua `execa` (`adapters/workspace-git.ts`)    |                                                              |
| GitHub                         | Octokit (`builtins/github`)                            |                                                              |
| Chat                           | grammy (Telegram, `builtins/telegram`)                 |                                                              |
| UI                             | React, Vite, Tailwind v4 (`packages/dashboard`)        |                                                              |
| Lint / format                  | **Biome** + `scripts/rules.ts` + `scripts/denylist.ts` |                                                              |
| Đóng gói                       | Dockerfile, docker-compose, cloudflare quick tunnel    |                                                              |

---

## 4. Kiến trúc hiện tại

### 4.1 Sơ đồ package và layering

```mermaid
flowchart TB
  subgraph Clients["Clients (chỉ qua HTTP)"]
    CLI["@arise/cli"]
    MCP["@arise/mcp"]
    DASH["@arise/dashboard<br/>React + Vite"]
  end

  subgraph Daemon["@arise/server (composition root)"]
    HTTP["http.ts (Hono)<br/>routes-*"]
    ENG["Engine (server/engine.ts)<br/>431 dòng"]
    HOST["host.ts / integration-host.ts"]
    WH["webhook-router / process / state"]
    CRONX["cron-exec / watch-exec"]
    CDC["cdc / activity (SSE)"]
    DAEMON["daemon.ts"]
  end

  subgraph Builtins["@arise/builtins"]
    GH["github"]
    TG["telegram"]
    CODE["code"]
    INT["intake"]
  end

  subgraph Adapters["@arise/adapters"]
    RT["runtime-opencode"]
    WS["workspace-git"]
    SH["shell-runner / script-runner"]
    NT["notifier"]
    GHT["github-token ⚠"]
  end

  subgraph Core["@arise/core"]
    PIPE["Pipeline"]
    QO["QuestOps (context.ts)"]
    KINDS["KINDS + kind-registry"]
    DISP["Dispatcher"]
    BUS["EventBus"]
    STORE["Store + Lifecycle (SQLite)"]
    CRON["CronService"]
    WATCH["WatchService"]
    REC["recovery/*"]
    REG["registry/*"]
  end

  SDK["@arise/sdk<br/>ports, integration, host"]

  CLI & MCP & DASH -->|HTTP| HTTP
  HTTP --> ENG
  DAEMON --> ENG & HOST & Adapters & Builtins
  ENG --> Core
  HOST --> ENG
  Builtins --> SDK
  Adapters --> Core
  Adapters --> SDK
  Core --> SDK
```

Quy tắc layering được ghi trong `AGENTS.md` và được kiểm tra bằng `scripts/rules.ts`:
`sdk` ← `core` ← `adapters` ; `sdk` ← `builtins` ; `server` → tất cả ; `cli` và `mcp` chỉ đi qua HTTP.

### 4.2 Sơ đồ thành phần runtime trong daemon

```mermaid
flowchart LR
  subgraph Triggers
    U["User / CLI / Dashboard"]
    W["Webhook /hooks/:id"]
    C["CronService (timer)"]
    WA["WatchService (tick 5s)"]
    TGB["Telegram bot"]
  end

  U & TGB --> ENG["Engine"]
  W --> WR["webhook-router"] --> ENG
  C --> CX["cron-exec"] --> ENG
  WA --> WX["watch-exec"] --> BUS

  ENG -->|"per repo"| RR["RepoRuntime<br/>{config, pipeline, dispatcher, set}"]
  RR --> D["Dispatcher<br/>(queue in-memory, tick 2s)"]
  D --> P["Pipeline.run / loop"]
  P --> Q["QuestOps"]
  Q --> K["StepKind.run()"]
  K --> PORTS["Ports: runtime / workspace / shell / script / notifier"]
  P --> ST["Settle (outcome → status)"]
  ST --> S[("SQLite")]
  Q --> BUS["EventBus (sync)"]
  BUS --> S
  BUS -- "'*' listener" --> AW["Engine.advanceWaiting()<br/>duyệt MỌI quest đang wait"]
  AW --> P
```

### 4.3 Mô hình dữ liệu (rút gọn)

```mermaid
erDiagram
  REPOS ||--o{ QUESTS : has
  QUESTS ||--o{ STEPS : runs
  QUESTS ||--o{ QUEST_FACTS : stores
  QUESTS ||--o{ COSTS : records
  EVENTS }o--|| QUESTS : "optional quest_id"
  EVENTS ||--o{ DELIVERIES : "webhook deliveries"
  WATCH_INSTANCES }o--|| REPOS : on

  QUESTS {
    text id
    text repo_id
    text pipeline
    text branch "arise/<id> - git"
    text worktree "git"
    int pushed "git"
    text session_id "OpenCode"
    text status
  }
  STEPS {
    text quest_id
    text step_id
    text status
    text detail "chứa tiền tố điều khiển: skipped:, ..."
  }
  QUEST_FACTS {
    text quest_id
    text key "retry.*, resume.*, quota.*, wait.*, loops.*, session.*, hint, intake.parent"
    text value
  }
```

Các cột `branch`, `worktree`, `pushed` và `session_id` cho thấy **schema lưu trữ của core đang mang khái niệm VCS và runtime**.

---

## 5. Cách hệ thống được cài đặt: các luồng chính

### 5.1 Khởi động daemon (`server/daemon.ts`)

```mermaid
sequenceDiagram
  autonumber
  participant D as daemon.ts
  participant ENV as process.env / ~/.arise/.env
  participant P as Ports (global)
  participant E as Engine
  participant H as Host
  participant I as Integrations
  participant T as Timers

  D->>ENV: đọc .env, set GITHUB_TOKEN, sinh ARISE_WEBHOOK_SECRET (ghi ngược .env)
  D->>P: tạo runtime OpenCode, workspace git, shell, notifier (log+integration+script)
  D->>E: new Engine(store, ports, baseConfig) (engineRef vòng tròn)
  E->>E: load config + registries cho mỗi repo (home, repo, defaults, assets)
  D->>H: createHost(engine)
  D->>I: integration.setup(host) (telegram, github, ...)
  D->>T: start cron, watches, dispatcher tick, watchdog, tunnel
  D->>D: Bun.serve(Hono app)
```

### 5.2 Vòng đời của một quest

```mermaid
sequenceDiagram
  autonumber
  participant API as HTTP / Telegram
  participant E as Engine
  participant DSP as Dispatcher(repo)
  participant PL as Pipeline(repo)
  participant WS as WorkspacePort(git)
  participant K as StepKind
  participant RT as RuntimePort(OpenCode)
  participant DB as Store

  API->>E: createQuest(repo, pipeline, input)
  E->>DB: insert quest (branch arise/<id>)
  E->>DSP: enqueue(id)
  DSP->>PL: run(id, fresh)
  PL->>WS: create(repo, branch, base)  (luôn luôn)
  loop mỗi lần loop()
    PL->>PL: ready steps (DAG)
    PL->>K: run(ctx)
    K->>RT: runAgent(prompt, session, binding)
    RT-->>K: result + cost
    K->>WS: commitAll() (nếu worktree-write)
    K-->>PL: Outcome
    PL->>DB: settle → status/detail/facts
  end
  PL->>DB: life.complete()
```

### 5.3 Step `wait` và luồng event

```mermaid
sequenceDiagram
  participant SRC as Webhook / Probe / Script
  participant BUS as EventBus
  participant DB as SQLite
  participant E as Engine
  participant PL as Pipeline
  participant W as wait-step

  SRC->>BUS: emit(name, key, payload)
  BUS->>DB: addEvent (unique name,key)
  BUS->>E: listener '*'
  E->>E: advanceWaiting(): for q in ALL waiting quests (tuần tự)
  E->>PL: advance(q)
  PL->>W: evaluate()
  W->>DB: busEvents(names, since=0)  (quét toàn bộ lịch sử)
  W-->>PL: wait | success | fail
```

### 5.4 Máy trạng thái thực tế (đang ngầm định)

Không có định nghĩa FSM nào trong code. Sơ đồ dưới đây được **suy ra** từ `pipeline.ts`, `settle.ts`, `dispatcher.ts` và các fact key:

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running: dispatcher.start
  running --> waiting: outcome=wait
  waiting --> running: event / poll / signal
  running --> blocked: ops.block() / lỗi
  running --> paused: fact pause / quota.*
  paused --> queued: tick 2s (raw SQL)
  running --> running: on.fail/changes goto (loops.*)
  running --> awaiting_human: approval / needsHuman
  awaiting_human --> running: signal approve/answer/feedback
  running --> done: finishIfDone
  running --> failed: halt / budget
  blocked --> running: resume (cần step resume:true)
  done --> [*]
  failed --> [*]
```

Mỗi mũi tên ở trên được cài đặt ở một nơi khác nhau, bằng một cơ chế khác nhau: cột `status`, tiền tố trong `detail`, fact key, hoặc map in-memory.

---

## 6. Chất lượng source code

### 6.1 Điểm mạnh

1. **Quy tắc được ép bằng tool, không chỉ dựa vào review.** `scripts/rules.ts` kiểm tra không có comment, kiểm tra layering, chặn từ domain trong core và giới hạn 400 dòng mỗi file. Biome cấm `any`, `!`, `enum`, default export. Pre-commit có thêm denylist. Rất hiếm repo làm được đến mức này.
2. **Ports and adapters**: `sdk/ports.ts` định nghĩa `RuntimePort`, `WorkspacePort`, `ShellPort`, `NotifierPort`, `ScriptPort`. Core test được bằng `core/fakes.ts`.
3. **Mọi đầu vào đều qua zod**: registry YAML, option của step, config của integration, payload của event.
4. **Event idempotent** nhờ ràng buộc unique `(name, key)`. Webhook có verify chữ ký, coalesce và rate limit.
5. **Script protocol độc lập ngôn ngữ**: người dùng mở rộng hành vi mà không cần chạy code TS của họ trong daemon. Đây là ranh giới an toàn tốt.
6. **Recovery được thiết kế nghiêm túc**: `recovery/classify` (phân loại lỗi), `policy` (backoff), `guard` (timeout/idle), quota pause, `continue` sau khi restart, watchdog và doctor.
7. **Trạng thái hiển thị được tính khi đọc**, tránh drift giữa giá trị lưu và giá trị hiển thị.
8. **Migration append-only**.
9. File nhỏ, tên rõ ràng, module tách theo tính năng (`cron/`, `watch/`, `recovery/`, `registry/`).

### 6.2 Điểm yếu (tóm tắt, chi tiết ở mục 8)

| #   | Vấn đề                          | Ví dụ                                                                                                                              |
| --- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | God object / god class          | `Engine` (431 dòng, vượt giới hạn 400), `QuestOps` (371), `Pipeline` (356)                                                         |
| Q2  | SQL thô nằm rải rác ngoài Store | `lifecycle.ts`, `dispatcher.tick()`, `host.ts` (`questIdsOf`, CDC)                                                                 |
| Q3  | Ép kiểu yếu                     | `as never` trong Store, `def as unknown as Integration` trong `defineIntegration`, kiểm tra zod schema bằng duck typing            |
| Q4  | Nuốt lỗi                        | `void this.start(id).catch(() => undefined)`, `watchActivity(...).catch(() => undefined)`, lỗi của listener trong bus chỉ được đếm |
| Q5  | Trạng thái ngầm định            | tiền tố `"skipped:"` trong `detail`, khoảng 10 họ fact key mang ý nghĩa điều khiển                                                 |
| Q6  | Side effect toàn cục            | `daemon.ts` sửa `process.env` và ghi ngược vào `~/.arise/.env`; locale mặc định là `"vi"` được hard-code                           |
| Q7  | Trường public có thể bị gán lại | `bus.validate`, `engine.baseConfig`, `engine.repoAddedHook`                                                                        |
| Q8  | Phụ thuộc vòng                  | `engineRef` trong daemon, Host được tạo sau Engine nhưng Engine lại cần notifier từ integration                                    |
| Q9  | Tên gọi theo chủ đề game        | `re_arise`, `penalty_zone`, `cleared`: dễ thương nhưng khó hiểu với người mới                                                      |

### 6.3 Số liệu

```mermaid
xychart-beta
  title "Top file lớn nhất (dòng)"
  x-axis ["server/engine","cli/client","tg/telegram","core/context","dash/apiTypes","core/pipeline","cli/main","watch/records","cron/service","registry/schemas"]
  y-axis "lines" 0 --> 450
  bar [431,400,381,371,366,356,331,326,320,309]
```

Nhiều file nằm sát ngưỡng 400 dòng. Điều này thường có nghĩa là file đã bị **cắt cơ học** để lọt qua giới hạn, chứ chưa được tách theo trách nhiệm. Ví dụ: `context.ts` đã tách ra `sdk-context.ts`, `binding.ts`, `watch-hint.ts`, nhưng `QuestOps` vẫn ôm khoảng 15 trách nhiệm.

### 6.4 Trạng thái kiểm tra khi đánh giá

Kết quả chạy trên máy hiện tại:

- `bun test`: **280 pass / 72 fail / 37 errors** (352 test, 88 file).
- `bun run typecheck`: lỗi ở `@arise/mcp` (không tìm thấy type library `bun`).
- `bun run lint`: `biome: command not found`.

Nguyên nhân gần như chắc chắn là **môi trường**: `node_modules` đã cũ (chứa `eslint`, thiếu `grammy` và `biome`, một module transitive đòi `better-sqlite3`). Chưa nên kết luận code đang hỏng. Tuy vậy, điều này cho thấy hai việc nên làm:

- Thêm bước `bun install --frozen-lockfile` vào `bun run check` hoặc vào doctor.
- Không nên để các test của builtin phụ thuộc vào package runtime thật (`grammy`). Nên tách test khỏi transport.

---

## 7. Đánh giá khả năng mở rộng theo tiêu chí agent orchestrator

Một agent orchestrator tổng quát (các framework cùng loại như Temporal kết hợp agent, LangGraph, CrewAI, OpenHands orchestrator, Prefect) thường được đánh giá theo các tiêu chí sau:

| #   | Tiêu chí                                 | Kỳ vọng                                                                     | Arise hiện tại                                                                                                                             | Mức |
| --- | ---------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --- |
| C1  | **Không phụ thuộc runtime agent**        | Nhiều runtime (OpenCode, Claude Code, Codex, gọi LLM trực tiếp, HTTP agent) | Chỉ có `RuntimePort`, và port này được thiết kế theo OpenCode (`sessionId`, `binding.mcps`, `activityAt`). Adapter còn tự gọi `git status` | 🟠  |
| C2  | **Không phụ thuộc workspace**            | Quest có thể không cần workspace, hoặc dùng FS tạm, container, git          | `Pipeline.run` **luôn** tạo git worktree. `WorkspacePort` = git                                                                            | 🔴  |
| C3  | **Workflow model rõ ràng**               | DAG, điều kiện, vòng lặp, sub-workflow, fan-out/fan-in, timeout             | Có DAG, loop (`goto`), song song (chỉ khi mọi step `parallelSafe`). Không có `when`, sub-pipeline hay map/fan-out                          | 🟠  |
| C4  | **State machine tường minh và bền vững** | Mỗi transition đều được ghi lại và có thể replay                            | Trạng thái ngầm (status + detail + facts + map in-memory)                                                                                  | 🔴  |
| C5  | **Durable execution**                    | Khôi phục sau crash mà không mất intent                                     | Có `recover()` và `continue`, nhưng `guidance`/`continuing` của Dispatcher và tập `advancing`/`dirty` trong Pipeline chỉ nằm trong RAM     | 🟠  |
| C6  | **Scale ngang**                          | Nhiều worker, lease/heartbeat, queue bền vững                               | Một daemon, queue in-memory, giới hạn concurrency theo repo chứ không có giới hạn toàn cục, polling 2s/5s                                  | 🔴  |
| C7  | **Event-driven hiệu quả**                | Index theo correlation key, chỉ đánh thức đúng subscriber                   | Mỗi event chạy `advanceWaiting()` qua **mọi** quest đang chờ, và `wait-step` quét event từ `since=0`                                       | 🔴  |
| C8  | **Plugin / extension model**             | Đăng ký step kind, trigger, runtime, tool một cách động, có versioning      | Integration chỉ built-in, `KINDS` là record tĩnh, `StepSchema` phẳng, tồn tại song song `StepKind` (core) và `StepDefinition` (sdk)        | 🟠  |
| C9  | **Agent primitives**                     | Memory, conversation, tool call, structured output, handoff giữa agent      | Agent step = prompt → text → regex `verdict`. Session reuse dựa trên fact `session.<name>`. Không có structured output schema              | 🟠  |
| C10 | **Human-in-the-loop**                    | Signal có kiểu, timeout, escalation                                         | Có approve/answer/feedback/accept/steer và remind. Tốt, nhưng signal được xử lý đặc biệt theo `kind==='approval'`                          | 🟢  |
| C11 | **Quan sát hệ thống**                    | Trace theo quest/step, metrics, cost                                        | Có costs, activity SSE, logs, insights. Chưa có trace span hay correlation id thống nhất                                                   | 🟠  |
| C12 | **Guardrails / budget**                  | Chi phí, thời gian, số vòng lặp, kill switch                                | `checkBudget` (cost theo quest/ngày, phút, fix loops, stop file). Tốt                                                                      | 🟢  |
| C13 | **Bảo mật / multi-tenant**               | Auth, phân quyền, sandbox                                                   | Theo thiết kế chỉ dùng loopback + kiểm tra origin, không sandbox. Hợp lý cho công cụ cá nhân nhưng là giới hạn nếu muốn thành framework    | 🟠  |
| C14 | **Testability**                          | Fake cho mọi port, test xác định                                            | Có `fakes.ts` và `tests/harness.ts`. Tốt, nhưng test builtin vẫn cần package thật                                                          | 🟢  |

```mermaid
quadrantChart
  title Mức độ quan trọng với framework và mức độ hiện tại
  x-axis "Hiện tại yếu" --> "Hiện tại mạnh"
  y-axis "Ít quan trọng" --> "Rất quan trọng"
  quadrant-1 "Giữ & phát huy"
  quadrant-2 "Ưu tiên refactor"
  quadrant-3 "Theo dõi"
  quadrant-4 "Đủ tốt"
  "C2 Workspace-agnostic": [0.12, 0.92]
  "C4 FSM tường minh": [0.18, 0.88]
  "C7 Event routing": [0.15, 0.78]
  "C6 Scale ngang": [0.15, 0.62]
  "C8 Plugin model": [0.35, 0.85]
  "C1 Runtime-agnostic": [0.35, 0.9]
  "C9 Agent primitives": [0.4, 0.7]
  "C5 Durable": [0.5, 0.8]
  "C10 HITL": [0.75, 0.6]
  "C12 Budget": [0.8, 0.55]
  "C14 Test": [0.7, 0.5]
  "C13 Security": [0.3, 0.35]
```

---

## 8. Các thành phần vi phạm hoặc kém chất lượng

### 8.1 Vi phạm nguyên tắc "core generic" (vi phạm tinh thần của `AGENTS.md`)

`AGENTS.md` yêu cầu: _"Core stays generic: no GitHub, VCS, PR, merge, plan, verify… words in `packages/core/src`"_. `rules.ts` chỉ kiểm tra **từ ngữ**, không kiểm tra **ngữ nghĩa**. Vì vậy các khái niệm VCS vẫn lọt vào dưới các tên trung tính hơn:

| Vị trí                                | Nội dung rò rỉ                                                                    |
| ------------------------------------- | --------------------------------------------------------------------------------- |
| `core/pipeline.ts` `run()`            | luôn gọi `ports.workspace.create(repo, branch, baseBranch)`                       |
| `core/lifecycle.ts`                   | tạo branch `arise/<id>`, cờ `pushed`, `markPushed`, đổi slug branch khi `rename`  |
| `core/engine/context.ts` (`QuestOps`) | `rebaseAndPush()`, `useRepo` (switch), render đặc biệt cho `{{diff}}`             |
| `core/engine/kinds.ts` (agent)        | `commitAll()` sau khi bot `worktree-write` chạy                                   |
| `core/engine/wait-step.ts` (react)    | `commitAll()` + `rebaseAndPush()`, schema `react.push`                            |
| `core/registry/schemas.ts`            | `access: read-only                                                                | worktree-write`, `ReactSchema.push`, `commit` |
| `core/store.ts`                       | `childQuestIds` truy vấn fact `intake.parent`, một khái niệm của builtin `intake` |
| `core/worktree-switch.ts`             | toàn bộ file                                                                      |
| `sdk/ports.ts` `WorkspacePort`        | `create(repo, branch, base)`, `rebase`, `push`, `headSha`, `commitsAhead`         |
| `sdk/integration.ts` `StepContext`    | `commit()`, `diff()`, `rebaseAndPush()`, `baseBranch`                             |
| `adapters/github-token.ts`            | domain GitHub nằm trong adapters thay vì trong builtin `github`                   |
| `adapters/runtime-opencode.ts`        | runtime adapter tự gọi `git status --porcelain`                                   |
| `server/http.ts`                      | alias `/webhooks/github` cứng trong router                                        |

**Hệ quả:** không thể chạy một quest kiểu "nghiên cứu web rồi gửi email", "triage ticket" hay "chạy notebook" mà không tạo git worktree. Framework vì vậy chỉ là một **coding pipeline**.

### 8.2 `Engine` (server/engine.ts): god class

```mermaid
flowchart LR
  E((Engine))
  E --- A[Load config/registry đa tầng]
  E --- B[Quản lý RepoRuntime map]
  E --- C[Tạo quest]
  E --- D[Signals: approve/answer/feedback/accept/reply/steer]
  E --- F[Stop / interrupt]
  E --- G[Worktrees / switchWorktree]
  E --- H[reArise / recover]
  E --- I[Event fan-out advanceWaiting]
  E --- J[Views / read models]
  E --- K[Hook state, notifier results]
  E --- L[Cron + Watch service ownership]
```

Có ít nhất 11 trách nhiệm, file dài 431 dòng (vượt quy tắc 400). HTTP routes gọi thẳng vào Engine, không qua tầng application service hay DTO.

### 8.3 `QuestOps` (core/engine/context.ts): service locator kiêm god object

`QuestOps` vừa là facade đọc trạng thái (quest, dir, facts, vars), vừa là **side-effect hub** (agent, emit, notify, block, rebaseAndPush), vừa là **policy** (budget, guard, fallback model khi gặp quota, logic reuse session), vừa là **template engine** (`render`). Mọi step kind đều nhận toàn bộ đối tượng này nên có thể làm mọi thứ. Vi phạm ISP (Interface Segregation) và khó test riêng từng phần.

`StepContext` của SDK (khoảng 30 thành viên) lặp lại vấn đề này ở bề mặt public, và **là API công khai** nên mọi thay đổi sẽ break integration.

### 8.4 Máy trạng thái ngầm và "magic fact keys"

| Họ key / cơ chế                        | Mục đích                                    | Vấn đề                                          |
| -------------------------------------- | ------------------------------------------- | ----------------------------------------------- |
| `detail` bắt đầu bằng `"skipped:"`     | đánh dấu step bị bỏ qua (`with.onlyOnLoop`) | Logic được mã hóa trong chuỗi                   |
| `retry.*`, `resume.*`, `quota.*`       | bộ đếm                                      | Không có schema, dễ trùng tên                   |
| `PAUSE_KEY`                            | tạm dừng                                    | Dispatcher quét bằng SQL thô mỗi 2s             |
| `wait.<id>.since`, `wait.<id>.handled` | con trỏ cho step wait                       | Đáng ra phải là trạng thái của step             |
| `loops.*`                              | đếm vòng lặp                                |                                                 |
| `session.<name>`                       | reuse session của agent                     | Khái niệm của runtime nằm trong facts của quest |
| `hint`                                 | gợi ý hiển thị                              |                                                 |
| `intake.parent`                        | quan hệ cha/con                             | Domain của builtin, nhưng core lại truy vấn     |
| `rerun`                                | chạy lại                                    |                                                 |

Facts đang bị dùng lẫn cho ba việc: (a) dữ liệu nghiệp vụ của người dùng, (b) trạng thái điều khiển của engine, (c) dữ liệu riêng của integration. Không có namespace bắt buộc và không có schema.

### 8.5 Schema step phẳng (`core/registry/schemas.ts`)

`StepSchema` là **một object gộp mọi trường của mọi kind**: `bot, prompt, commit, verdict, emit, resume, skills, tools, mcps, watchers (legacy), until, failOn, poll, react, run, args, env, timeoutSec, timeoutMin, idleMin, maxWaitMin, remindMin, retry, every, with, on`. Hệ quả:

- YAML sai (ví dụ step `shell` có `prompt`) vẫn qua validate.
- Integration không thể khai báo field top-level riêng mà phải nhét vào `with: record<unknown>`.
- Thêm kind mới thì phải sửa schema của core.

### 8.6 Hai abstraction song song cho step

```mermaid
flowchart LR
  subgraph core
    SK["StepKind {id, parallelSafe, run(RunContext), signal?}"]
    KINDS["KINDS (record tĩnh)"]
  end
  subgraph sdk
    SD["StepDefinition (defineStep + zod)"]
  end
  SD -->|"kind-registry adapt + sdk-context.ts"| SK
  KINDS --> SK
```

Core kinds không dùng SDK nên không "dogfood" API public, và hai API này sẽ dần lệch nhau.

### 8.7 Hiệu năng và scale

| Điểm nghẽn                                 | Vị trí                                         | Độ phức tạp                                       |
| ------------------------------------------ | ---------------------------------------------- | ------------------------------------------------- |
| Fan-out event đến mọi quest đang chờ       | `Engine.advanceWaiting` (`bus.on('*')`)        | O(#waiting) mỗi event, chạy tuần tự               |
| Step wait quét event từ đầu lịch sử        | `wait-step.ts` `store.busEvents(names, 0)`     | O(#events lịch sử) mỗi lần evaluate               |
| Wait kiểu script chạy lại mỗi lần có event | wait-step + advanceWaiting                     | Spawn process theo O(#events × #waiting)          |
| Polling                                    | dispatcher tick 2s, watch tick 5s, cron        | Độ trễ và CPU khi idle                            |
| Concurrency theo repo                      | `Dispatcher.maxConcurrent`                     | Không có giới hạn toàn cục hay theo runtime/model |
| Trạng thái in-memory                       | `guidance`, `continuing`, `advancing`, `dirty` | Mất khi crash và không thể chạy nhiều worker      |
| Một SQLite + bus đồng bộ                   | `core/bus.ts`, `store.ts`                      | Listener chậm sẽ chặn emitter                     |

### 8.8 Composition root và cấu hình

- `daemon.ts` **sửa `process.env`** và **ghi secret vào `~/.arise/.env`**. Đây là side effect khó test và có rủi ro khi chạy nhiều instance.
- Ports được tạo **một lần cho toàn cục**. Không thể dùng runtime hay notifier khác nhau theo repo, bot hoặc quest. Override từ integration chỉ đọc từ base config.
- `engineRef` tạo phụ thuộc vòng: Engine cần notifier, notifier cần integration, integration cần Host, Host cần Engine.
- Locale mặc định `"vi"` được hard-code.

### 8.9 Host interface của SDK quá rộng

`Host` (cho integration) bao gồm `quest, status, show, logs, act, say, worktrees, switchWorktree, stopAll, emit, onEvent, onQuestChange, questList, accounts, locale, ...`. Interface này được thiết kế theo nhu cầu của **Telegram bot**. `questList` trả về **toàn bộ facts của mọi quest**. `onQuestChange` dùng SQL thô thông qua CDC.

### 8.10 Xử lý lỗi

- `void promise.catch(() => undefined)` xuất hiện ở dispatcher và runtime adapter, mâu thuẫn với quy tắc "Handle every promise" trong `AGENTS.md` (đã handle về mặt kỹ thuật, nhưng thông tin lỗi bị mất).
- Lỗi của listener trong EventBus chỉ được tăng counter.
- Mọi exception trong step đều trở thành `ops.block()`, không phân biệt lỗi hạ tầng (nên retry) với lỗi logic (nên fail).

---

## 9. Đề xuất refactor

Nguyên tắc: **giữ những gì đang tốt** (script protocol, zod, layering, derived status, append-only migrations, recovery), **tách những gì bị gộp**, và **làm tường minh những gì đang ngầm định**.

### R1. Tách Kernel khỏi Workspace: "Workspace là một capability, không phải tiền đề"

**Mục tiêu:** quest có thể có 0 hoặc n "resource" (git worktree, thư mục tạm, container, không có gì).

```ts
export interface WorkspaceProvider {
  readonly id: string;
  provision(req: { questId: string; spec: unknown }): Promise<WorkspaceHandle>;
  release(handle: WorkspaceHandle): Promise<void>;
}

export interface WorkspaceHandle {
  readonly providerId: string;
  readonly path: string;
  readonly meta: Readonly<Record<string, string>>;
}
```

- Pipeline YAML khai báo `workspace: { provider: git.worktree, base: main }` hoặc bỏ qua hoàn toàn.
- Toàn bộ `commit`, `diff`, `rebase`, `push`, `branch`, `pushed`, `worktree-switch` chuyển sang **builtin `git`** dưới dạng step kind (`git.commit`, `git.push`, `git.rebase`) và hook (`afterAgent: git.commitAll`).
- `access: read-only | worktree-write` đổi thành **capability** chung: `fs: none | read | write`.
- `Lifecycle` không tự tạo tên branch nữa. Provider `git` lưu `branch` vào `resource.meta`.
- Bảng `quests` giữ nguyên các cột cũ (append-only), nhưng thêm bảng `quest_resources(quest_id, provider, path, meta_json)`.
- Mở rộng `rules.ts`: cấm import hoặc gọi các method `commit|rebase|push|branch` trong core (kiểm tra AST hoặc ký hiệu, không chỉ từ ngữ).

### R2. FSM tường minh cho Quest và Step

```mermaid
stateDiagram-v2
  direction LR
  state Step {
    [*] --> pending
    pending --> ready: deps done & when=true
    pending --> skipped: when=false
    ready --> running: lease acquired
    running --> succeeded: outcome success
    running --> failed: outcome fail (no rule)
    running --> waiting: outcome wait
    running --> retrying: retryable error
    retrying --> ready: backoff elapsed
    waiting --> ready: subscription matched / poll / timeout
    running --> suspended: needs human / quota / pause
    suspended --> ready: signal / resume
    succeeded --> pending: loop reset (goto)
    failed --> pending: loop reset (goto)
  }
```

- Bảng transition khai báo một lần (`core/fsm/step.ts`), dạng `transition(state, event) → {state, effects[]}`, viết thành **pure function** để test bằng bảng.
- Thêm bảng append-only `step_transitions(quest_id, step_id, from, to, cause, at)` để audit và replay.
- Các field `wait_cursor`, `attempt`, `loop_count`, `pause_until` trở thành **cột hoặc trạng thái có kiểu của step** thay cho fact key.
- `facts` chỉ còn dành cho dữ liệu người dùng và integration, **bắt buộc có namespace** (`user.*`, `<integration>.*`). Engine không đọc facts để điều khiển luồng.
- Thay `detail: "skipped:..."` bằng `status = skipped` và `reason`.

### R3. Tách `Engine` (server) thành các application service

```mermaid
flowchart TB
  HTTP["HTTP routes / MCP / Host"] --> QS["QuestService<br/>create/stop/rename/list"]
  HTTP --> SS["SignalService<br/>approve/answer/feedback/steer"]
  HTTP --> RS["RegistryService<br/>load/reload/validate layers"]
  HTTP --> AS["AutomationService<br/>cron/watch/webhook"]
  HTTP --> VS["QueryService (read models)"]
  QS & SS --> K["Kernel (Scheduler + Runner)"]
  RS --> RC["RepoContextProvider"]
  AS --> K
  VS --> RM[("Read models / views")]
```

- Mỗi service dài dưới 200 dòng, nhận dependency qua constructor và không có field public có thể gán lại.
- Route nhận DTO đã được validate bằng zod (`@hono/zod-validator` hoặc schema chung với `dashboard/apiTypes.ts`). Nên **sinh `apiTypes.ts` từ schema** thay vì viết tay 366 dòng.
- Bỏ `engineRef`: dùng **two-phase init** (`build()` rồi `wire()`) hoặc một Event/Notification hub để integration đăng ký vào sau khi khởi tạo.

### R4. Thay `QuestOps` / `StepContext` bằng các capability nhỏ

```ts
export interface StepRuntime<TOptions> {
  readonly options: TOptions;
  readonly quest: QuestView;
  readonly signal: AbortSignal;
  readonly facts: FactsCap;
  readonly events: EventsCap;
  readonly log: LogCap;
  use<C>(cap: CapabilityKey<C>): C;
}
```

- Capability chuẩn: `agents` (chạy bot), `shell`, `script`, `notify`, `template`, `workspace` (có thể null), `budget`.
- Integration **khai báo** capability nó cần (`requires: [agents, git.workspace]`), và kernel kiểm tra khi load.
- `git` builtin export capability `GitCap { commit, diff, rebase, push }`. Step `github.open-pr` chỉ cần `use(GitCap)`.
- Policy (fallback model khi quota, budget, session reuse) chuyển thành **middleware quanh `agents.run`** thay vì nằm trong `QuestOps.agent()`:

```mermaid
flowchart LR
  call["agents.run(req)"] --> M1["BudgetGuard"] --> M2["SessionPolicy"] --> M3["ModelFallback (quota)"] --> M4["CostRecorder"] --> M5["ActivityTap"] --> RT["AgentRuntime adapter"]
```

### R5. Một Step Kind Registry duy nhất với discriminated schema

- Core kinds (`agent`, `shell`, `script`, `approval`, `wait`, `notify`) được viết lại bằng **chính `defineStep` của SDK**. Xóa `StepKind` của core và bỏ `sdk-context.ts` làm adapter.
- Schema pipeline được **lắp ráp động**:

```ts
const StepSchema = z.discriminatedUnion(
  "kind",
  registry.kinds.map((k) => CommonStepFields.extend({ kind: z.literal(k.id), ...k.options.shape })),
);
```

- `CommonStepFields` chỉ gồm `id, needs, when, on, retry, timeout, limits`.
- Thêm `when:` (biểu thức trên facts/outputs), `map:` (fan-out), và `pipeline:` (sub-pipeline, gọi một step kind `pipeline.call`). Đây là những thứ thiếu nhiều nhất so với các orchestrator khác.
- Step có **output có kiểu** (`outputs: zod`) thay cho regex `verdict` trên text.

### R6. Event routing có index (bỏ fan-out O(N))

```mermaid
sequenceDiagram
  participant SRC as Source
  participant BUS as EventLog
  participant SUB as Subscriptions (index)
  participant SCH as Scheduler

  SRC->>BUS: append(event)
  BUS->>SUB: match(name, correlation key)
  SUB-->>SCH: wake(questId, stepId) chỉ các step khớp
  SCH->>SCH: enqueue job (dedupe)
```

- Khi bắt đầu chờ, step `wait` **đăng ký subscription** `(event_name, match_expr, quest_id, step_id, cursor)` vào bảng `subscriptions`.
- Bus append event xong chỉ tra subscription theo `event_name` (có index) rồi lọc predicate. Cursor là `event_id` cuối đã xử lý, nên **không quét lại từ 0**.
- Lỗi của listener được đẩy vào dead-letter, log có cấu trúc và cập nhật metric thay vì chỉ tăng counter.

### R7. Durable job queue có lease, chuẩn bị cho nhiều worker

```mermaid
flowchart LR
  subgraph Control["Control plane"]
    API["API / Triggers"] --> JQ[("jobs table<br/>id, kind, quest, step, run_at, lease_until, attempts")]
  end
  subgraph Workers["Worker pool (1..n)"]
    W1["Worker"] & W2["Worker"] --> JQ
  end
  W1 & W2 --> RT["Runtime adapters"]
  JQ --> TL[("step_transitions")]
```

- Thay các map in-memory `advancing/dirty/guidance/continuing` và tick 2s bằng bảng `jobs` (`SELECT ... WHERE run_at<=now AND lease_until<now ... UPDATE lease`).
- Retry, backoff, pause hay quota đều chỉ là **đặt `run_at`**. Timer chỉ còn một vòng lặp "ngủ đến job gần nhất".
- Concurrency limit có nhiều chiều: toàn cục, theo repo/project, theo runtime, theo model (token bucket).
- Vẫn giữ SQLite cho chế độ local. Tách `StorePort` (`QuestRepo`, `StepRepo`, `EventLog`, `JobQueue`, `FactStore`) để có thể thay bằng Postgres khi cần.

### R8. Abstraction runtime agent đa nhà cung cấp

```ts
export interface AgentRuntime {
  readonly id: string;
  capabilities(): RuntimeCaps;
  start(req: AgentRequest): AgentRun;
}

export interface AgentRun {
  readonly events: AsyncIterable<AgentEvent>;
  result(): Promise<AgentResult>;
  send?(msg: string): Promise<void>;
  abort(): Promise<void>;
}
```

- `AgentEvent` gồm `text | tool_call | tool_result | cost | needs_input | error`, thống nhất cho activity, transcript và cost.
- Runtime được chọn theo bot (`bot.runtime: opencode | claude-code | http | llm`). Ports trở thành **registry của runtime**, không còn là một biến toàn cục.
- Adapter không được tự gọi `git`. Thông tin "đã thay đổi file hay chưa" thuộc về capability của workspace.

### R9. Store / Repository pattern sạch

- Mọi SQL chỉ nằm trong `packages/core/src/store/*Repo.ts`. Thêm vào `rules.ts`: cấm `db.prepare` ngoài thư mục `store/`.
- Bỏ `as never`, dùng row mapper có zod hoặc type guard.
- Bỏ `childQuestIds('intake.parent')`. Thêm quan hệ generic `quest_links(parent_id, child_id, kind)`.

### R10. Composition root, cấu hình và Host

- `daemon.ts` chỉ **đọc** env thông qua một `Secrets` port. Việc sinh secret lần đầu chuyển sang lệnh `arise setup`.
- Ports được resolve theo scope: `global → project → pipeline → bot`.
- `Host` tách thành các interface nhỏ: `QuestQueries`, `QuestCommands`, `EventSubscriptions`, `WorkspaceAdmin` (chỉ có khi đã cài builtin `git`). Integration khai báo phần nào nó cần.
- Bỏ alias `/webhooks/github` trong `http.ts`; builtin `github` tự đăng ký route alias qua `webhooks`.
- Chuyển `adapters/github-token.ts` sang `builtins/github`.

### R11. Xử lý lỗi có kiểu

```ts
export type StepError =
  | { kind: "transient"; cause: string; retryAfterMs?: number }
  | { kind: "quota"; resetAt?: number }
  | { kind: "needs_input"; question: string }
  | { kind: "config"; message: string }
  | { kind: "fatal"; message: string };
```

- `recovery/classify` trả về `StepError`, và FSM (R2) ánh xạ nó sang transition. Không còn quy tắc "mọi lỗi → block".
- Cấm `.catch(() => undefined)` bằng `rules.ts`. Thay bằng helper `background(task, log)` có log và metric.

### R12. Quan sát hệ thống

- Mọi log và activity mang `quest_id`, `step_id`, `attempt`, `run_id`.
- Xuất OpenTelemetry span (tùy chọn) cho `step.run`, `agent.run`, `script.exec`.
- Dashboard đọc từ `step_transitions` để vẽ timeline.

### Bảng ánh xạ vấn đề và giải pháp

| Vấn đề                     | Giải pháp  | Ưu tiên | Công sức |
| -------------------------- | ---------- | ------- | -------- |
| 8.1 VCS trong core         | R1, R4, R9 | P0      | L        |
| 8.4 State ngầm             | R2, R7     | P0      | L        |
| 8.7 Fan-out / scan         | R6         | P0      | M        |
| 8.2 Engine god class       | R3         | P1      | M        |
| 8.3 QuestOps / StepContext | R4         | P1      | L        |
| 8.5 Schema phẳng           | R5         | P1      | M        |
| 8.6 Hai abstraction step   | R5         | P1      | M        |
| C1 Runtime đơn nhất        | R8         | P1      | M        |
| 8.8 Composition root       | R10        | P2      | S        |
| 8.9 Host rộng              | R10        | P2      | S        |
| 8.10 Lỗi                   | R11        | P2      | S        |
| Q2/Q3 SQL thô, cast        | R9         | P2      | S        |
| Quan sát                   | R12        | P3      | M        |

---

## 10. Kiến trúc mục tiêu

### 10.1 Sơ đồ package mục tiêu

```mermaid
flowchart TB
  subgraph Clients
    CLI["cli"] & MCP["mcp"] & DASH["dashboard"]
  end

  subgraph Server["server (composition root mỏng)"]
    API["HTTP API (DTO zod)"]
    APP["Application services<br/>Quest / Signal / Registry / Automation / Query"]
  end

  subgraph Kernel["core = kernel (generic)"]
    FSM["FSM Quest/Step (pure)"]
    SCHED["Scheduler + JobQueue (lease)"]
    RUN["StepRunner + Capability container"]
    EVT["EventLog + Subscriptions"]
    REGK["KindRegistry (discriminated schema)"]
    POL["Policies: budget, retry, fallback (middleware)"]
    STOREP["Store ports (repos)"]
  end

  subgraph SDK["sdk (public API)"]
    DEF["defineStep / defineIntegration / defineRuntime / defineWorkspace"]
    CAPS["Capability keys & types"]
  end

  subgraph Plugins["builtins (đều dùng SDK)"]
    COREK["core-kinds: agent, shell, script, approval, wait, notify, pipeline.call"]
    GIT["git: workspace provider + git.* kinds + GitCap"]
    GH["github"]
    TG["telegram"]
    CODE["code"]
    INTK["intake"]
  end

  subgraph Adapters
    OC["runtime: opencode"]
    CC["runtime: claude-code / http / llm"]
    SQL["store: sqlite (pg optional)"]
    SHR["shell / script runner"]
  end

  Clients -->|HTTP| API --> APP --> Kernel
  Kernel --> SDK
  Plugins --> SDK
  Adapters --> SDK
  Server --> Plugins & Adapters
  GH -->|requires| GIT
  CODE -->|requires| GIT
```

Điểm khác biệt chính so với hiện tại:

1. Core chỉ còn **kernel**: không chứa git, branch hay tên của bất kỳ runtime nào.
2. **Mọi step kind**, kể cả các kind core, đều được định nghĩa bằng SDK.
3. `git` trở thành một **plugin** cung cấp workspace provider và capability. `github` và `code` khai báo phụ thuộc vào nó.
4. Runtime, workspace và store đều là **registry**, không phải singleton.

### 10.2 Luồng thực thi mục tiêu

```mermaid
sequenceDiagram
  autonumber
  participant API as QuestService
  participant K as Kernel
  participant JQ as JobQueue
  participant W as Worker
  participant FSM as FSM
  participant KR as KindRegistry
  participant CAP as Capabilities
  participant EL as EventLog

  API->>K: createQuest(pipeline, input, resources?)
  K->>FSM: init → steps pending
  K->>JQ: enqueue(advance quest)
  W->>JQ: lease job
  W->>FSM: ready steps (deps, when)
  W->>KR: kind(step.kind).run(ctx with caps)
  KR->>CAP: agents.run / git.commit / notify ...
  CAP-->>KR: typed output | StepError
  KR-->>W: Outcome
  W->>FSM: transition(state, outcome) → effects
  FSM-->>W: new state + effects (enqueue, subscribe, notify)
  W->>EL: append step_transition
  W->>JQ: schedule next (run_at)
  Note over EL,JQ: Event mới → Subscriptions → chỉ wake đúng step
```

### 10.3 Mô hình dữ liệu mục tiêu (phần bổ sung, vẫn append-only)

```mermaid
erDiagram
  QUESTS ||--o{ QUEST_RESOURCES : uses
  QUESTS ||--o{ STEP_STATE : has
  STEP_STATE ||--o{ STEP_TRANSITIONS : logs
  QUESTS ||--o{ QUEST_LINKS : parent
  QUESTS ||--o{ JOBS : schedules
  EVENTS ||--o{ SUBSCRIPTIONS : matches
  QUESTS ||--o{ QUEST_FACTS : "namespaced user/integration data"

  QUEST_RESOURCES { text quest_id text provider text path text meta_json }
  STEP_STATE { text quest_id text step_id text state int attempt int loop_count int wait_cursor int run_at text output_json }
  STEP_TRANSITIONS { int id text quest_id text step_id text from text to text cause int at }
  QUEST_LINKS { text parent_id text child_id text kind }
  JOBS { text id text kind text quest_id text step_id int run_at int lease_until text owner int attempts }
  SUBSCRIPTIONS { text quest_id text step_id text event_name text match_json int cursor }
```

### 10.4 So sánh trước và sau

| Khía cạnh        | Hiện tại                                    | Mục tiêu                                                 |
| ---------------- | ------------------------------------------- | -------------------------------------------------------- |
| Đơn vị công việc | Quest = repo + branch + worktree            | Quest + 0..n resource                                    |
| Step kind        | `KINDS` tĩnh + `StepDefinition` của SDK     | Một registry duy nhất qua SDK                            |
| Schema step      | Một object phẳng                            | Discriminated union lắp ráp động                         |
| Trạng thái       | status + detail + magic facts + RAM         | FSM tường minh + `step_state` + `step_transitions`       |
| Điều phối        | Dispatcher in-memory, tick 2s               | JobQueue có lease, ngủ đến `run_at`                      |
| Event            | fan-out O(N), quét từ 0                     | Subscription index + cursor                              |
| Agent runtime    | OpenCode singleton                          | Registry runtime, chọn theo bot, event stream thống nhất |
| Policy           | Nằm trong `QuestOps.agent()`                | Middleware chain                                         |
| Context cho step | `QuestOps` / `StepContext` khoảng 30 member | Capability container khai báo trước                      |
| Server           | `Engine` 431 dòng                           | Năm application service + kernel                         |
| Lỗi              | catch → block / nuốt lỗi                    | `StepError` có kiểu → transition FSM                     |

---

## 11. Lộ trình chuyển đổi

Mỗi bước đều phải giữ `bun run check` xanh. Migration chỉ thêm mới, các cột cũ giữ nguyên nhưng không còn dùng.

```mermaid
gantt
  dateFormat  YYYY-MM-DD
  title Lộ trình refactor (ước lượng, 1 dev)
  section Nền móng
  Đồng bộ môi trường + check CI (install frozen)      :a0, 2026-11-23, 2d
  R9 Store repos + cấm SQL ngoài store               :a1, after a0, 5d
  R11 StepError + bỏ nuốt lỗi                        :a2, after a0, 3d
  section Kernel
  R2 FSM pure + step_state + transitions             :b1, after a1, 10d
  R6 Subscriptions + cursor                          :b2, after b1, 5d
  R7 JobQueue + lease, bỏ tick/RAM state             :b3, after b2, 8d
  section Mở rộng
  R5 KindRegistry duy nhất + discriminated schema    :c1, after b1, 7d
  R4 Capabilities + policy middleware                :c2, after c1, 10d
  R1 Tách git thành builtin + quest_resources        :c3, after c2, 10d
  R8 AgentRuntime registry + event stream            :c4, after c2, 7d
  section Server
  R3 Tách Engine thành services + DTO zod            :d1, after b3, 6d
  R10 Composition root, Host nhỏ, secrets            :d2, after d1, 4d
  R12 Trace/metrics                                  :d3, after d2, 4d
```

**Chiến lược strangler fig** cho các phần nguy hiểm nhất:

1. **R2 (FSM):** bắt đầu bằng cách viết FSM dưới dạng pure function **song song** với `settle.ts`, chạy ở chế độ "shadow" để so sánh kết quả trong test. Khi khớp 100% thì chuyển `settle.ts` sang gọi FSM.
2. **R1 (git):** thêm `WorkspaceProvider` với provider mặc định là `git.worktree`. Pipeline không khai báo `workspace` sẽ ngầm dùng git để giữ tương thích ngược. Sau đó chuyển dần `commitAll`/`rebaseAndPush` thành hook và step của builtin `git`. Cuối cùng mới đổi mặc định thành "không có workspace" (cờ trong config v5).
3. **R5 (schema):** chấp nhận cả schema cũ (phẳng) và schema mới, với warning deprecate cho các field không thuộc kind. Sau đó viết một codemod `arise migrate pipelines` để chuyển YAML.
4. **R4 (capabilities):** cài đặt `StepContext` cũ như một **lớp tương thích** dựng trên các capability, để không làm vỡ integration hiện có.

**Bổ sung cho `scripts/rules.ts`** để giữ kỷ luật sau khi refactor:

- Cấm `db.prepare` / `.query(` ngoài `core/src/store/`.
- Cấm `.catch(() => undefined)`.
- Cấm import từ `node:child_process` hoặc `execa` trong `core/`.
- Danh sách ký hiệu cấm trong core: `commitAll`, `rebase`, `push`, `branch`, `worktree`, `session_id`.
- Giới hạn số thành viên public của interface trong `sdk/` (ví dụ tối đa 12) để chống god interface.

---

## 12. Phụ lục

### 12.1 Danh sách file cần ưu tiên đọc hoặc sửa

| File                                        | Lý do                                                 |
| ------------------------------------------- | ----------------------------------------------------- |
| `packages/server/src/engine.ts`             | God class, vượt 400 dòng                              |
| `packages/core/src/engine/context.ts`       | `QuestOps`                                            |
| `packages/core/src/pipeline.ts`             | Luôn tạo worktree, logic skip qua chuỗi               |
| `packages/core/src/engine/settle.ts`        | FSM ngầm                                              |
| `packages/core/src/engine/wait-step.ts`     | Quét từ 0, git trong react                            |
| `packages/core/src/engine/kinds.ts`         | Agent commit git                                      |
| `packages/core/src/registry/schemas.ts`     | Schema phẳng                                          |
| `packages/core/src/lifecycle.ts`            | Branch/pushed, SQL thô                                |
| `packages/core/src/store.ts`                | `as never`, `intake.parent`                           |
| `packages/core/src/dispatcher.ts`           | Queue in-memory, tick, nuốt lỗi                       |
| `packages/core/src/bus.ts`                  | `validate` mutable, nuốt lỗi listener                 |
| `packages/sdk/src/ports.ts`                 | `WorkspacePort` hình git, `RuntimePort` hình OpenCode |
| `packages/sdk/src/integration.ts`           | `StepContext` rộng, `as unknown as`                   |
| `packages/server/src/daemon.ts`             | Sửa `process.env`, `engineRef`                        |
| `packages/server/src/host.ts`               | Host rộng, SQL thô                                    |
| `packages/adapters/src/github-token.ts`     | Domain sai package                                    |
| `packages/adapters/src/runtime-opencode.ts` | Gọi `git status`, nuốt lỗi stream                     |

### 12.2 Những điều nên giữ nguyên

- Script protocol (stdin/stdout JSON, exit 75).
- Event idempotent `(name, key)`.
- Derived display status.
- Append-only migrations.
- Bộ quy tắc `rules.ts` và denylist (chỉ cần mở rộng thêm).
- Non-goal "không chạy TS của người dùng trong daemon". Plugin mới nên đi qua script protocol hoặc qua builtin.

### 12.3 Thuật ngữ

| Thuật ngữ     | Nghĩa trong tài liệu                                                               |
| ------------- | ---------------------------------------------------------------------------------- |
| Kernel        | Phần core generic: FSM, scheduler, event log, registry                             |
| Capability    | Một dịch vụ nhỏ có kiểu được inject vào step (agents, git, notify, ...)            |
| Lease         | Quyền xử lý một job trong một khoảng thời gian, giúp nhiều worker không chạy trùng |
| Subscription  | Đăng ký của một step wait với một loại event, có cursor                            |
| Strangler fig | Thay thế dần hệ thống cũ bằng hệ thống mới chạy song song                          |
