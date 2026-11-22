# Phase C: YAML configuration

## Trạng thái

Xong; parent accept 2026-11-21. Parent chạy độc lập `bun run check` PASS 1398 tests, 0 fail, 15 snapshots, 4989 expects (diff core+sdk 98.4%), denylist và `git diff --check` sạch; review renderer typed Then (`renderTyped` cho mọi action khi có event view, cron giữ string vars, `payloadMap` do normalizer chuyển). Commit `refactor(config): adopt per-concept yaml v2 and shared wait triggers`, chưa push.

Parent review độc lập trước khi commit.

## Handoff parent review tại checkpoint trước repair

- Session Grok `ses_e0658dbafffemdBhsh3HUC2zul` đã bị hủy. Người dùng yêu cầu subagent mới GPT-6.1 Sol medium; tiếp quản toàn bộ working tree, không làm lại Phase C.
- Parent đã chạy độc lập `bun run check`: PASS 1366 tests, 0 fail, 15 snapshots, 4790 expects; denylist và `git diff --check` sạch. Đây là checkpoint trước các sửa lỗi bên dưới, không phải acceptance.
- Blocker 1: `registry/validate-steps.ts` bỏ toàn bộ kiểm tra action options khi bất kỳ giá trị nào chứa template. Reproduction: agent có `prompt: "{{ quest.prompt }}"` và `typo: true` trả không lỗi từ `checkAction`, dù schema báo key lạ. Cần kiểm tra cấu trúc tĩnh và chỉ trì hoãn giá trị template; kiểm tra cả các lời gọi `then`.
- Blocker 2: `server/registry-validate.ts` dựng `ActionRegistry` không truyền layers. Cần kiểm chứng và sửa CLI/API validate với action manifest thực ở user/project, Ajv schema/options và diagnostic có vị trí, thay vì báo action không tồn tại hoặc HTTP 500.
- Blocker 3: PC bước 8 yêu cầu thay mini-trigger `wait.until/failOn/react` bằng Trigger, nhưng WIP vẫn giữ `until/failOn` event refs của P6. Chưa được phép tự hoãn; nếu thiếu quyết định thiết kế, trình bày mâu thuẫn và phương án cụ thể cho parent trước khi đổi contract.
- Snapshot đổi `react` thành fix step và `on.fail.goto` là thay đổi kiến trúc có chủ ý; parent chỉ chấp thuận về nguyên tắc, còn phụ thuộc giải quyết blocker 3.
- Tiếp theo: sửa các blocker bằng test hồi quy trong suite hiện có, chạy targeted tests rồi full gates khi luồng hoàn chỉnh; cập nhật tiến độ và bàn giao parent review. Không commit/push, không sang P7, không gọi LLM thật.

## Gates (session này)

- Checkpoint parent trước repair: `bun run check` PASS (1366 tests, 0 fail, 15 snapshots).
- Worker mới, gates cuối sau repair typed Then (2026-11-21): `bun run format` + `bun run check` PASS (1398 tests, 0 fail, 15 snapshots, 4989 expects); SDK API unchanged; 15 generated schemas up to date; P6 ratchet unchanged, mọi metric đến hạn = 0.
- `bun run denylist` clean (7 pattern, full tree)
- `git diff --check` sạch
- Diff coverage vs merge-base `main`: core+sdk 98.4% (>= 90), other 88.4% (>= 70)
- Coverage: core 98.3% (floor 80), sdk 99.3% (floor 90), server 81.2%, others floor 60; cli 45.7% (legacy 44.2 → effective 43.9), dashboard 57.2% (legacy 57.4 → effective 57.1)

## Production wiring

- `POST /api/registry/validate`, `POST /api/registry/init`, `GET /api/registry/schemas[/:concept]`
- CLI: `arise config validate [path]`, `arise init`, `arise migrate-config` in unsupported
- Dashboard: JSON Schema per concept; form/raw YAML v2
- `docs/config.md` + AGENTS hard rule YAML-only-data
- `configVersion: 2` defaults, builtin assets, examples; golden `validateTree`
- Ajv on file-declared action `with`/`outputs`; CEL allowlist; template parse-on-load
- Fitness: `bun run config:schema --check` in `check`

## Characterization

Snapshot `tests/characterization/flow.test.ts` đổi có chủ ý: `wait.react` → scoped Trigger gọi `wait.resolve fail`, explicit fix step + `on.fail { goto }` (quyết định A). Parent review snapshot cuối trước acceptance.

## Ranh giới / không làm

- Không Pack / `arise pack init` (P11)
- Không điểm mở rộng thứ 7
- Wait v2 không còn `until`/`failOn`/`react`; legacy chỉ đi qua normalizer. Matcher duy nhất là Trigger engine; CEL dùng ở các predicate đã khai báo.
- YAML logic cấm (`verdict`, `onlyOnLoop`, `transform`, `payloadMap`, `react`, `{{diff}}`) chỉ còn normalizer v1

## Quality coverage (quyết định 2026-11-20)

Bỏ high-water ratchet. Sàn cố định. `quality:update` không còn gọi `coverage.ts --update`. `--update` trên coverage exit 1.

## Repair — GPT-6.1 Sol

Không commit/push, không thay snapshot, không apply patch cũ, không làm P7.

### Blocker 1 — static options + template

- `registry/options-validation.ts` kiểm tra schema thật, giữ required/key lạ/literal/nested structure; chỉ hoãn lỗi ở leaf template chưa resolve. Không thay schema hoặc bịa giá trị mẫu để parse.
- Exact placeholder có thể thành number/boolean/object/array; string có prefix/suffix vẫn phải là string. Zod union và Ajv anyOf/oneOf giữ lỗi literal của từng lựa chọn.
- `KindSets.actionOptions`/`watcherOptions` có chế độ load-time riêng; mặc định vẫn validate đầy đủ khi chạy. Pipeline và mọi `then` (cron/webhook/trigger/watcher) đều nối vào cùng đường.
- `RegistryError.problems` giữ contract string cũ; thêm `diagnostics` và message có file/line/col. API định vị tới field `with`, kể cả nested watch và từng webhook then.
- Regression trong suites `validate-steps`, `validate`, `modules/set`, `registry-api`; file helper mới có test riêng theo hard rule. Test `engine/run-action` hiện có nay nạp cùng ActionRegistry để chứng minh typed template pass load nhưng missing numeric output vẫn fail trước dispatch.

### Blocker 2 — layered manifests

- API validate, snapshot và test-entry dùng ActionRegistry với layers giống runtime: builtin → user → project.
- Schema khai báo file và runtime dùng cùng Ajv strictness. Lỗi compile/capability/id được chuyển thành ConceptFileError có vị trí, API trả report không phải HTTP 500.
- API regression: user/project override cùng id, options kiểu khác nhau, extra key cạnh template, literal sai kiểu, JSON Schema không hợp lệ, unknown capability. `validateFile`/`validateTree` vẫn là structural validators; endpoint daemon ghép semantic/layered validation và CLI gọi endpoint đó.
- Test pipeline local dùng script runner thật tìm ra lỗi mới `scripts/scripts/echo.ts`. `resolveRun` nay tìm path từ registry root cho path có `/`, giữ bare script names/legacy fallback. Regression protocol + pipeline v2 thật (manifest → typed output → facts), không gọi agent/provider.

### Blocker 3 — lịch sử câu hỏi thiết kế trước khi người dùng duyệt A

Bằng chứng:

- Plan `plan.md:159`, `:236`, `:1116` yêu cầu shared Trigger engine và bỏ `until/failOn/react`, không chỉ đổi tên field.
- P6 đã accept durable subscription + cursor + `event.matched` (phase-6/progress.md:19); hiện `actions/wait.ts:45-57` vẫn tự match/fail/complete, `kernel-cap.ts:68-79` giữ wait cursor/subscription.
- Trigger hiện là global event → action (`triggers/engine.ts:46-77`), không có waiting-attempt binding. `server/then-run.ts:48-85` tạo synthetic quest context; `facts.set` trong then chỉ ghi bag cục bộ, không thể hoàn tất một waiting step có thật. Không có action hiện tại để resolve step đó. Chỉ đổi YAML hoặc emit event khác sẽ không hoàn thành yêu cầu "một bộ máy".
- Plan đồng thời nhắc boolean `until` ở `:946`, `:955`, nhưng step 8 lại bỏ wait.until; không có YAML mẫu wait+Trigger hay contract resolution/migration tương ứng. Vì vậy chưa được chọn API thay người dùng.

**Đề nghị A (khuyến nghị, cần parent chốt public contract trước):**

- `wait.with.triggers` nhận inline Trigger declarations (`when`, `match`/`if`, `then`), cùng schema/engine Trigger hiện có; giữ `watch` để khởi động watcher có scope quest.
- Core action mới `wait.resolve` nhận `{ outcome: success|fail }`, chỉ khả dụng trong trigger gắn waiting attempt. Đây là action trong extension point sẵn có, không phải extension point thứ 7. Không dùng generic then synthetic quest làm target.
- Khi vào wait: render binding một lần từ quest/step vars, lưu scoped trigger + event cursor + attempt token atomically với waiting state. Trigger engine duy nhất match event rồi enqueue resolution job có target/token. Resolution kiểm tra step còn waiting và token đúng, lưu event/output, dùng FSM; duplicate/stale/retry idempotent. Khi rời wait/stop/loop thì deactivate binding và watch; restart đọc binding/token/cursor cũ, không reset mốc và không tạo trigger trùng.
- Normalizer: `until` → inline Trigger với `wait.resolve success`; `failOn` → inline Trigger với `wait.resolve fail`; `react` không tự đổi nếu không bảo toàn được thứ tự/loop, báo migration actionable. Phải chốt fail-vs-success priority khi cùng batch trước khi đổi characterization.
- Cần regression: event sai correlation không resolve, success/fail, duplicate, stale attempt sau goto, restart trước/sau enqueue và trước/sau FSM apply; watcher cleanup. Không đổi snapshot trước khi contract được duyệt.

**Đề nghị B:** parent xin phê duyệt sửa plan, giữ selector `until/failOn` P6 và ghi rõ đó là durable subscriptions; bỏ riêng `react`. Đây là thay đổi plan có chủ ý, không phải completion step 8 hiện tại.

Đây là đề xuất tại checkpoint 1377 tests; đã được thay bằng quyết định A và phần triển khai bên dưới. Không hoãn sang P7.

## Quyết định người dùng — 2026-11-21

- Người dùng chọn A: hoàn thiện theo plan với `wait.with.triggers` và `wait.resolve`, shared Trigger engine, binding/token/cursor durable, ưu tiên fail trong cùng batch. Không chọn B; không thêm extension point.
- Parent đã chạy độc lập checkpoint repair: `bun run check` PASS 1377 tests, 0 fail, 15 snapshots, 4864 expects; SDK API unchanged; diff coverage 98.5%/87.4%; denylist sạch. Đây chưa phải acceptance cho wait contract mới.
- Tiếp theo: cùng worker GPT-6.1 Sol medium triển khai contract đã chốt trong plan, thêm regression lifecycle/migration/restart/cleanup, rồi chạy gates và bàn giao parent. Không commit/push/P7.

## Triển khai contract A — GPT-6.1 Sol, 2026-11-21

- `wait.with.triggers` dùng cùng fields và refinement với Trigger độc lập (`registry/schemas/trigger.ts`). Có regression chứng minh `match` + `if` không được cùng xuất hiện; không dùng `.omit()` vì bản zod/v4 đang cài làm mất refinement khi omit.
- `actions/wait.ts` chỉ trả outcome chờ, không còn match event hoặc đọc `until/failOn/react`. Core action `wait.resolve` chỉ nhận `outcome: success|fail`; step, cron và Trigger không có binding bị từ chối, không có `questId`/`stepId` do cấu hình chọn.
- `engine/settle.ts` lưu waiting state cùng binding/cursor/token và scoped Trigger rows trong transaction. Migration append-only `m21-wait-bindings.ts`; SQL chỉ trong store. `triggers.replaceAll` giữ scoped rows khi daemon reload.
- Event → outbox → Trigger engine chung → `trigger.run` → `wait.resolve` candidate → durable `wait.resolve` job → token/state check → outputs + FSM + route continuation trong transaction. Queue ưu tiên xử lý các due jobs khác trước resolution; pending scoped resolution triggers hoãn bằng successor job, không tiêu hao retry khi chỉ đang đợi batch hoặc quest park.
- Trong cùng batch, fail thắng success; cùng outcome chọn event có rowid sớm nhất. Không thêm matcher thứ hai hoặc extension point mới.
- FSM dọn binding/scoped Trigger/Watcher/job khi rời wait; stop nhận `waiting → cancelled`. Loop giữ input/checkpoint đã resolve trong state cho lần chạy tiếp; recovery dùng token/cursor có sẵn, không re-render binding. Watcher bị thiếu sau crash giữa bind/ensure được tạo lại từ binding lưu sẵn; watch parameters được cập nhật khi bind một lượt mới.
- Wait thụ động có `maxWait` được đặt durable `quest.advance` timer cùng transaction binding; hết hạn không cần thêm event hoặc scan định kỳ. Rời wait dọn timer theo token. Regression fake-clock dùng Engine thật.
- Scoped `then` chọn registry/repo từ quest của binding, không từ field repo của event. Watcher YAML và module đều có đường thực thi quest-scoped.
- Normalizer đổi `until`/`failOn` thành scoped Trigger gọi `wait.resolve`; `react`, unknown selector fields, thiếu until hợp lệ hoặc điều kiện legacy không thể chuyển tương đương trả Unsupported actionable. Không bỏ qua failure selector.
- JSON Schema/editor cấm `wait.resolve` ngoài scoped Trigger; giữ strict nested options và diagnostics có line/col đến `with.triggers.<index>.then.with`. Builtin pipeline, ví dụ `wait-event.yaml`, docs config/plan/scripts và generated schemas đã cập nhật. Không Pack/P7.
- Bổ sung tra path nested cho facts/outputs trong template và alias `facts.<key>`: pipeline thực chứng minh correlation `facts.ticket.key` được chụp một lần, sửa facts sau binding không đổi điều kiện đang chờ.
- Biome: thêm đúng `registry/normalize-with.ts` vào exception `noThenProperty` hiện có cho các file sở hữu cấu hình `then` (trước đây logic ở normalizer lớn). Không inline ignore, không mở glob, không tăng quality baseline.

### Bằng chứng

- Pipeline thực tối giản, không agent: event sai correlation không resolve; event đúng đi qua shared Trigger + jobs tới FSM và outputs; render-once dù facts thay đổi sau bind.
- Hai event success/fail trong một transaction → fail, chạy repair step local rồi đợi token mới; duplicate event và stale queued jobs không lặp repair hoặc hoàn tất token mới.
- Watcher YAML chạy bằng script runner thật → event → resolution; cả completion và stop dọn binding/watch/jobs.
- `engine-crash.test.ts`: SIGKILL/reopen DB trước enqueue, sau enqueue, trước FSM apply (candidate đã lưu) và sau FSM apply nhưng trước job completion; giữ token/cursor khi còn waiting và chỉ có một `outcome:success`.
- Core tests: rollback binding/cursor/Trigger cùng waiting state, recovery giữ binding, pending batch hoãn, retry sau apply no-op, failure/rowid priority; benchmark 1000 waiting quests + 100 events vẫn đạt p95 < 50 ms.
- Không gọi LLM/provider thật. Fake runtime chỉ ở boundary các tests runtime/characterization có sẵn; pipeline hồi quy mới không gọi agent.

### Characterization và fixture có chủ ý

- Chỉ hai snapshot wait trong `flow.test.ts.snap` đổi: reaction thành explicit fix step/on.fail (quyết định A), và bỏ pending/running giả để re-scan event; event không match không còn đánh thức step. Success vẫn cleared; failure không có route vẫn needs_human kèm payload.
- Hai fixture `code-quest` từng dựa vào timestamp refresh của event cũ nay phát một observation mới thật sau repair, giữ nguyên các assertion không merge khi review yêu cầu thay đổi và retry sau denial. Cursor mới không đọc lại event id cũ; không đổi bus/provider dedupe keys hay tự tái phát event theo attempt.

### Gates và bước tiếp theo

- Gates cuối: `bun run format` và `bun run check` PASS 1394 tests, 0 fail, 15 snapshots, 4976 expects; SDK API unchanged; 15 schemas up to date; diff core+sdk 98.4%, others 88.5%. Bao gồm context restriction trong JSON Schema và durable timeout. Không tăng quality baseline; P6 metrics đến hạn vẫn 0.
- `bun run denylist` (7 patterns, full tree) và `git diff --check`: sạch tại handoff.
- Không còn quyết định thiết kế mở trong contract A. Parent cần review production flow, migration/config compatibility, snapshot/fixture changes và chạy gates độc lập trước commit. Chưa đánh dấu Phase C accepted; không commit/push/P7.

## Repair cuối theo parent — typed Then options

- Parent đã review lifecycle/migration/snapshots và chạy độc lập checkpoint 1394 tests xanh. Blocker còn lại là `then-run.ts` stringify toàn bộ action options, chỉ giữ type riêng cho `event.emit.payload`.
- Regression trước sửa: targeted command cho 4 case mới trả 3 fail / 1 pass. Custom action nhận string thay vì number/boolean/object/array; `pipeline.start.facts` mất native values; Engine Trigger → manifest không dispatch được payload hợp lệ.
- Sửa duy nhất đường prepare: mọi action dùng `renderTyped` một lần trên toàn bộ `with` khi có event view; bỏ special-case event.emit. Không có view thì giữ renderer/vars string của cron như cũ. Không thay schema, gate hay thêm abstraction.
- `then-run.test.ts`: exact native/nested types, mixed interpolation vẫn string, legacy `payload.*`/bare aliases/headers/repo, toàn object `pipeline.start.facts`, cron string vars; inserted literal `{{...}}` không render lần hai. Missing numeric và mixed numeric vẫn bị schema từ chối trước dispatch.
- `automation.test.ts`: Engine thật → shared Trigger → custom manifest → script runner thật ghi params typed/nested; literal markers giữ nguyên. Hai event invalid/missing numeric đều fail và file chỉ có một lần gọi hợp lệ. Không agent/paid LLM.
- Targeted suites PASS 32 tests. Gates cuối: format/full check PASS **1398 tests, 0 fail, 15 snapshots, 4989 expects**; SDK unchanged, 15 schemas current, quality baseline không tăng; diff coverage **98.4%/88.4%**. Không sửa snapshot hoặc schema trong vòng repair này.
- Tiếp theo: parent review phần renderer/test cuối và kiểm tra độc lập trước acceptance/commit. Không commit/push/P7.
