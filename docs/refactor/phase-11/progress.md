# Phase 11: Pack

## Trạng thái

**Local: parent accept (2026-11-22)** — parent check độc lập PASS 1776 tests, 0 fail, 15 snapshots không đổi, ratchet P11, SDK API không đổi, diff core+sdk 98.7%; denylist và `git diff --check` sạch. Remote publish/fresh install GitHub: đạt (xem mục Remote publication). Shutdown hazard (đóng DB khi dispatcher chạy) hoãn, cần quyết định riêng. Lịch sử worker: HEAD `02a61d4`, không commit/push. WIP của worker trước được tiếp quản, không reset/stash hoặc reimplement. Người dùng đã duyệt seam core guardrail generic (option A, 2026-11-22) và chọn repo mẫu `https://github.com/Fbin243/arise-packs`. Không đổi SDK hoặc sửa remote. Tiêu chí publication/fresh install thật từ GitHub vẫn MỞ cho parent sau accept.

## Blocker và hiện trạng (đọc từ source, trước khi sửa)

| #   | Hiện trạng (file)                                                                                                                                                                                                      | Hệ quả cho P11                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 1   | `core/registry/load.ts`: `Source = builtin \| user \| project`; `Entry` không có origin; mọi layer đọc theo tên file; `standardLayers(home, project, defaults, integrationLayers)` đã có chỗ chèn giữa builtin và user | Lớp pack đặt ở server: id đầy đủ, alias ngắn, origin là phần bổ sung của server (`Entry & { origin }`), không đổi core |
| 2   | `core/registry/validate*.ts`, `quest-create.ts`: tham chiếu pipeline/agent/skill/mcp/channel dùng `Map.get(id)`; agent có `aliases`; `applyAgentOverrides` dựng Map mới                                                | Alias ngắn: agent qua `aliases`; các kind khác qua `Map` con chỉ đổi `get/has` (iteration vẫn chỉ id đầy đủ)           |
| 3   | `core/actions/registry.ts`: `ActionRegistry.register(def)` công khai, `loadActionManifests(layers)`, `ACTION_ID` không cho `owner/pack:`                                                                               | Action của pack đăng ký bằng `register` với id đầy đủ và alias ngắn không trùng                                        |
| 4   | `core/script/protocol.ts#scriptDirs(entryPath, home)`: script resolve theo thư mục của entry; `server/app/trigger-run.ts` gọi `scriptDirs(undefined, home)`                                                            | Phải sửa ở server: trigger `filter` của pack chạy script trong pack                                                    |
| 5   | `core/exec/guardrails.ts#find`: chỉ tìm `guardrails/<id>.yaml` ở `<repo>/.arise` và `home`, id `^[a-zA-Z0-9][a-zA-Z0-9._-]*$`                                                                                          | Guardrail trong pack không tới được từ core. Xem "Khoảng trống hợp đồng"                                               |
| 6   | `core/registry/schemas/config.ts`: `ConfigSchema` strict, không có khóa `packs`; `validateTree` đọc `config.yaml` bằng schema này                                                                                      | Cấu hình `packs:` cần xử lý ở server (tách khỏi `config.yaml` trước khi core parse). Xem "Khoảng trống hợp đồng"       |
| 7   | `core/registry/load.ts#layerVersion`: nhận `arise-pack.yaml` chỉ khi `arise === 2` (số nguyên), plan dùng `arise: ">=2.0 <3"`                                                                                          | Server luôn truyền `version: 2` tường minh cho layer của pack; `pack validate` dựng cây kiểm tra có `config.yaml` v2   |

## Khoảng trống hợp đồng (lịch sử trước quyết định option A)

### #5 — Guardrail của pack không thể resolve qua hợp đồng executor hiện tại

- Bằng chứng production: tạo temporary local git remote chứa pack `acme/guarded@1.0.0`, manifest export `guardrails: [allow]`, file `guardrails/allow.yaml`, hai pipeline tham chiếu lần lượt `acme/guarded:allow` và `allow`. Cài bằng `PackManager.inspectAdd` → `confirm`, khởi động `QuestService`, `reloadAll()` trả `[]`, chạy bằng `commands.start` → `dispatcher.idle`.
- Kết quả thực tế: pipeline full id có `completed: 0`, step `fail`, detail `invalid guardrail id acme/guarded:allow`; pipeline short id có `completed: 0`, step `fail`, detail `unknown guardrail allow`.
- `packages/core/src/exec/guardrails.ts:30-41`: `find` từ chối `/` và `:`, chỉ dùng `existsSync` trong `<repo>/.arise/guardrails` và `<home>/guardrails`. Không đọc registry, layer, pack lock hay injected resolver. Script adapter chỉ được gọi sau `find`, nên không thể giải quyết bằng wrapper của `ScriptPort`.
- `packages/core/src/exec/executor-deps.ts:13-33`, `exec/deps.ts:29-48`: không có guardrail resolver/registry. `core/exec/run-action.ts:82-84` gọi guardrail trực tiếp trước và sau action, nên bọc action ở server cũng không thay được lookup. Server đang truyền `home` thật ở `packages/server/src/app/executors.ts:43`.
- Server-only alternatives đã loại: sửa global home hoặc repo path làm sai đường runtime khác; copy/symlink guardrail vào user config và rewrite id thành tên tổng hợp làm lẫn pack/user ownership, namespace và override/disable/remove lifecycle. Không triển khai các hack này.
- Quyết định cần parent: cho phép seam generic tối thiểu trong core để resolve guardrail theo registry/path (fallback giữ user/project hiện tại), cùng test namespace/precedence/script root, hoặc điều chỉnh phạm vi đã duyệt. SDK có thể vẫn không đổi. Chưa có quyền sửa core nên worker DỪNG; không tự bỏ guardrail khỏi pack hay đánh dấu P11 xong.
- Reproduction đầy đủ: [guardrail-repro.md](guardrail-repro.md).

### #6 — ConfigSchema strict

- WIP có xử lý server `withoutPacks` và validation riêng, chưa cần thay core để đọc config runtime.
- Targeted suites `resolve.test.ts` + `config-check.test.ts`: 13 pass, 0 fail, 59 expects. Có test production config `packs.acme/hello.config.queue: vip` chạy action và lưu output, test disable/config không hợp lệ.
- Đây chỉ là bằng chứng hẹp; chưa khẳng định mọi đường validate/API đã đúng.

## Nhật ký làm việc

- Cài `semver`, `ajv` (dependencies) và `@types/semver` (dev) cho `packages/server`.

## Checkpoint bị chặn quota

- Worker Sonnet `ses_dfe66c09fffegf7n3yxhm50nYy` dừng vì Anthropic transient rate limit, `retry-after=3822s`. Không tự lặp retry hay đổi model khi chưa có lựa chọn của người dùng.
- Working tree có triển khai dở ở `server/src/packs/`, route/API, CLI, dashboard, builtin manifest và `examples/packs/`; một số ví dụ/test P10 đang chuyển vị trí. Giữ toàn bộ staged, unstaged và untracked; không xóa hay khôi phục cơ học.
- Chưa có báo cáo hoàn thành hoặc kết quả full gates của P11; parent chưa accept, chưa commit/push. HEAD vẫn `02a61d4`.
- Nếu đổi worker: đọc lịch sử worker cũ để lấy handoff thực tế, kiểm tra delta hiện có và hoàn thành phần còn thiếu theo plan, không triển khai lại từ đầu. Các khoảng trống hợp đồng ở trên vẫn cần bằng chứng và review, không suy ra đã giải quyết.
- Đích publish repo pack mẫu vẫn chờ người dùng; không tạo repo hay publish từ xa.

## Checkpoint worker tiếp quản trước khi được duyệt seam (lịch sử, 2026-11-22)

- Đọc source để kiểm tra blocker trước khi hoàn thiện CLI. Xác nhận #5 là contract gap thật và dừng theo brief. Không thay bất kỳ source/test/baseline nào; không đụng `phase-3/wip.patch`.
- `PATH="/Users/lap15223/.bun/bin:$PATH" bun test packages/server/src/packs/resolve.test.ts packages/server/src/packs/config-check.test.ts`: PASS, 13 tests, 59 expects, 0 fail; không chạy snapshot suite.
- Reproduction production guardrail: xác nhận cả hai lỗi ở trên, không gọi LLM/provider hay thực thi script.
- `PATH="/Users/lap15223/.bun/bin:$PATH" bun run check`: FAIL tại lint, `packages/cli/src/pack-command.ts:64:33` (`noShadow`: tham số `text` của `parseJsonObject` che helper `text` dòng 72). Hai warning comma operator ở core runtime sessions test là ngoài phạm vi, không sửa. Các stage format/typecheck/ratchet/knip/sdk/schema/coverage/build chưa được full gate chạy vì lint fail.
- `PATH="/Users/lap15223/.bun/bin:$PATH" bun run denylist`: PASS, không in pattern.
- `git diff --check`: PASS.
- Không có diff core/sdk, SDK snapshot hoặc quality baseline; `scripts/phase.json` vẫn `P10`. Không claim full-suite count, snapshot, coverage hoặc baseline P11 đã đạt.
- `examples/packs/README.md` đã có intended publish command; không chạy. Chưa review đầy đủ việc chuyển examples P10, CLI/dashboard, trust/dependency/install/lock coverage; toàn bộ WIP vẫn cần review và gates sau khi parent quyết định gap.
- Bước tiếp: parent quyết định seam guardrail/phạm vi; sau đó worker tiếp tục WIP hiện tại (không reimplement/reset), sửa CLI lint và các lỗi phát hiện bằng targeted tests, kiểm tra tất cả đường production theo P11 rồi mới full gates và nâng phase. Không mở P12.

## Tiếp tục sau quyết định option A (2026-11-22)

### Quyết định và ranh giới

- Người dùng duyệt thêm đúng một seam core `guardrailFile?: (questId, id) => string | undefined` trong `EngineDeps`/`QuestExecutorDeps`, dùng trong `exec/guardrails.ts`. Không có resolver: giữ nguyên regex/thứ tự repo → home/lỗi. Có resolver: namespace đi qua server lookup trước regex legacy; script vẫn dùng đường definition thật. Core tests bên cạnh `guardrails.ts`.
- Ngoại lệ done-when đã ghi vào `docs/refactor/plan.md`, quyết định ghi ở progress tổng. SDK và SDK snapshot không đổi. Không thêm extension point hoặc đưa logic pack vào core.
- Parent đã tạo empty public repo `https://github.com/Fbin243/arise-packs`, topic `arise-pack`. `examples/packs/` là root monorepo có ba thư mục pack; refs `github:Fbin243/arise-packs/<pack>@v1.0.0`. Worker không truy cập/ghi remote. Parent sẽ publish tag chung `v1.0.0` sau accept và kiểm tra fresh install thật.

### Luồng đã nối và các sửa bổ sung

- Server lookup guardrail: full/short id, lỗi ambiguity rõ ràng, enabled/integrity từ catalog, user/project override, file `.yaml`/`.yml`, origin. Test production install → full/short guardrail → execute và user override block; không copy definition vào user config.
- Registry/action full ids gọi thực tế, không chỉ đổi tên catalog. Sửa pack override builtin defaults và user/project override full ids. Test agent full id qua fake runtime, child pipeline full id qua jobs/dispatcher và action script full id lưu outputs.
- Builtin manifests `arise/code`, `arise/github`, `arise/intake`; TS vẫn là individual define contributions. Full action alias builtin giữ module config/owner. `packs` settings cấu hình và tắt cả TS contributions + assets; catalog vẫn hiện builtin disabled để bật lại. `modules` cũ vẫn đọc được; `packs` có ưu tiên.
- Install/inspect không execute. Sửa activate để rehash staging trước khi đặt bất kỳ version nào; preflight từ chối nội dung khác của immutable version trước khi ghi lock. Test staging injection không activate. Confirmation kiểm tra TTL. Trust review bao gồm inline shell commands và literal secret YAML ngắn.
- Dependencies có semver/transitive/sources/conflicts/cycles; thêm regression upgrade root không được phá requirement của pack đã cài.
- CLI `pack init/validate/test/add/restore/remove/list/update/outdated/verify/publish/search/config`; sửa shadowing trong parser, giữ trust prompt từ chối mặc định, HTTP cho mọi operation ngoài init.
- Dashboard Packs: catalog/config/enable/update và trust review + diff trước confirm, shortcut `g u`. Không bỏ tab Integrations cũ ngoài phạm vi.
- Cả ba pack samples đã chuyển từ standalone sang `examples/packs/` và `tests/packs-*.test.ts`, không giữ duplicate. Test fresh installation dùng đúng GitHub source syntax nhưng map GitHub base tới temporary local git remote; scripts/local HTTP thật, agent/runtime fake hoặc ACP stand-in, không provider trả phí.
- User docs: `docs/packs.md`, config/setup/scripts/API/plan; publish commands cho repo thật ở `examples/packs/README.md`, chưa chạy.
- Final scope audit: sửa project watcher catalog/lookup, channel alias dispatch theo quest thay vì last-loaded project, và pack script config chọn theo quest correlation hoặc repo cwd thay vì pack đầu tiên cùng đường dẫn. Regression dùng hai scope thật với local scripts; ambiguity channel không rơi về user definition sai scope. User override được lưu một canonical entry + aliases (không duplicate cron/trigger/notifier iteration); agent aliases đi qua `Agent.aliases` vì core `agentOf` dựng alias map từ values.
- Builtin TypeScript watcher/parser full ids resolve qua server `BuiltinReferences` (subclass của `ModuleSet`), kể cả option validation; không sửa core/module contract. Archive từ chối `.git` (kể cả nested/case-insensitive) để không đưa metadata ngoài content hash vào install tree. CLI chuyển relative local source sang absolute path tại caller trước HTTP, không nhầm daemon home.
- CLI local exception: chỉ `pack init` scaffold filesystem không cần daemon. Validate/test/publish gửi local path qua HTTP tới daemon để không import core/server implementation vào CLI. Publish chỉ validate + tạo local git tag, không push. Các local tags trong unit test chỉ thuộc temporary git repos.

### Kiểm chứng

- Targeted suites sau các sửa: `bun test packages/server/src/packs packages/server/src/http/routes-packs.test.ts packages/cli/src/pack-command.test.ts packages/dashboard/src/packs-text.test.ts tests/packs-tooling.test.ts tests/packs-install.test.ts tests/packs-support-triage.test.ts tests/packs-data-report.test.ts tests/packs-research.test.ts`: **143 pass, 0 fail, 568 expects**, 25 files, 63.94s. Bao gồm cả ba pack E2E và scenarios fake runtime.
- Core seam + registry/manager regressions: targeted run **29 pass, 0 fail, 140 expects**, 4 files, 36.28s (trước các regression trust/dependency bổ sung).
- Typecheck PASS; ratchet tại P10 mọi metric 0; knip PASS (giữ hint `.css` cũ). Quality baseline không sửa.
- `bunx biome format --write` đã chạy trên 117 touched docs/code files trước full gate.
- Full gate lần đầu PASS: **1772 pass, 0 fail, 15 snapshots, 6251 expects**, 357 files; core+sdk diff coverage 98.7%, khác 87.6%. SDK API unchanged, 15 schema files current, ratchet mọi metric 0. Sau final scope audit đã chạy targeted scope/channel/watch suites + cả ba pack E2E: **46 pass, 0 fail, 250 expects**, 8 files, 30.46s.
- `scripts/phase.json` nâng P11 sau khi local requirements và due metrics đạt; final full gate PASS tại P11.
- Full gate P11 sau scope fixes PASS: **1774 pass, 0 fail, 15 snapshots, 6269 expects**, 357 files; core+sdk diff coverage 98.7%, khác 87.6%; mọi coverage package trên sàn. SDK/schema/ratchet/build PASS.
- **Final command** `PATH="/Users/lap15223/.bun/bin:$PATH" bun run check`: **PASS**, **1779 pass, 0 fail, 15 snapshots không đổi, 6280 expects**, 357 files, test phase 168.92s. Lint/format/typecheck/ratchet P11/knip/SDK API/config schema/coverage/diff coverage/build đều PASS. Không còn source delta sau command này; chỉ cập nhật handoff docs.
- Diff coverage (merge-base `1ed5f5e2` với main): core+sdk **98.7%** (9061 changed lines); packages khác **87.7%** (9314 changed lines). Coverage core 98.6%, sdk 99.3%, server 89.9%, dashboard 58.8%, cli 66.3%; tất cả package trên sàn cố định.
- `bun run denylist`: PASS, full tree; `git diff --check`: PASS. Touched docs/code đã được format. Giữ nguyên warning comma operator core sessions tests, knip `.css` hint và Vite chunk-size warning ngoài phạm vi.
- SDK API snapshot, SDK source và quality baseline: không đổi. Core chỉ bốn file thuộc seam đã duyệt: `deps.ts` +1 type line, `executor-deps.ts` +1 type line, `guardrails.ts` +5 lines resolver branch, `guardrails.test.ts` +50 lines regression. Mọi ratchet metric đến P11 vẫn **0 → 0**; không tăng baseline hoặc đổi characterization snapshot.
- HTTP API thêm `/api/packs` routes (catalog/trust/install/update/config/verify/discovery/tools), không thay SDK contract. Không có quyết định thiết kế/contract gap mới còn chặn local; remote verification vẫn mở như bên dưới.

### Còn mở

- Parent review production flows và core exception, sau đó commit/push nếu accept. Không mở P12.
- Parent publish local monorepo root sang `Fbin243/arise-packs`, tạo/push tag repository-wide `v1.0.0` sau validate/test ba pack, rồi kiểm tra máy/home mới cài bằng source GitHub thật. Không được đánh dấu tiêu chí remote hoàn tất từ local fixture.

## Parent review follow-up: support-triage (2026-11-22)

- Parent independently chạy check PASS 1779 tests/15 snapshots và accept core seam/security path; yêu cầu đúng hai sửa, không mở scope khác.
- Khôi phục thiết kế P10 trong pack: export `guardrails: [mask-pii]`, attach full id `arise-examples/support-triage:mask-pii` vào `triager`; `on: [beforeAgent]`, script trả `allow` hoặc `modify` cho prompt. Xóa action `pii.mask` và step `mask`; prompt classify render trực tiếp từ facts, facts raw giữ nguyên.
- Test install → execute dùng script thật/fake LLM ghi nhận đúng một guardrail call từ đường installed pack, input `point: beforeAgent` còn email raw, output `decision: modify` chứa đúng prompt masked mà fake runtime nhận. Khẳng định không có step `mask`, giữ regression routine/high-priority approval/reject/spam/dedupe/signature. Validation của standalone test được thay bằng validate installed pack qua HTTP; pack scenario suites cũng validate/test sample.
- Xóa standalone `examples/support-triage/` và `tests/examples-support-triage.test.ts` như hai use case còn lại; xóa helper validation không còn caller. Docs config/packs/sample README cập nhật đường dẫn và guardrail thật; P10 progress giữ lịch sử kèm note relocation.
- Targeted: `PATH="/Users/lap15223/.bun/bin:$PATH" bun test tests/packs-support-triage.test.ts packages/server/src/packs/tools.test.ts tests/packs-install.test.ts` **PASS: 15 tests, 0 fail, 101 expects**, 3 files, 31.76s.
- Final follow-up `PATH="/Users/lap15223/.bun/bin:$PATH" bun run check`: **PASS — 1774 tests, 0 fail, 15 snapshots không đổi, 6254 expects**, 356 files, 178.51s. Giảm 5 tests do bỏ standalone suite trùng (4 scenarios đã có trong pack suite; validation được gộp vào installed-pack regression). Ratchet P11 mọi metric 0, SDK API unchanged, 15 schemas current, coverage/build PASS; diff core+sdk 98.7%, khác 87.7%.
- Format, `bun run denylist`, `git diff --check`: PASS. Không sửa core/SDK/API/baseline hoặc remote trong follow-up; chờ parent review lại hai sửa này.

## Parent review follow-up: test robustness (2026-11-22, Standard, không Jira)

- Parent full check có 4 failures dưới load ~15: ba default-timeout 5s ở dependency/dispatcher integration và một closed-database cascade do teardown đóng store khi test body/dispatch còn chạy. Scope lần này chỉ test + dedicated test support + báo cáo; không sửa production.
- `resolve.test.ts`/`deps.test.ts` build immutable remote catalog một lần trong `beforeAll`, cache repo content giống nhau, từng case vẫn có home/project/lock/staging/manager riêng. Snapshot dùng `git init` + một `fast-import` cho toàn bộ commits/tags + `reset` (3 processes/repo, thay 1 + 4 × số commit); case không tạo lại repo. Các remotes chỉ được đọc sau setup.
- Registry-only cases dùng copy riêng của home đã install thật một lần trong `beforeAll`; fresh-install case vẫn fetch thật và dependency/dispatcher integration không mock source port. Không share writable installed tree, config, lock hoặc database. Regression kiểm tra cùng source realpath/seed lock nhưng khác home/manager và ghi config độc lập.
- Các case git/script/dispatcher E2E đặt rõ `E2E_TIMEOUT_MS = 40_000` theo `tests/examples-support.ts:137`; không tăng global timeout, không thay budget unit/synchronous builtin checks. Bỏ 40 lượt sleep cố định; settle bằng drain dispatcher/job/outbox và kiểm tra không còn due jobs.
- Test-owned teardown theo dõi cả body Promise (kể cả Bun timeout), stop automation/cancel quests, await body/jobs/tất cả dispatchers/cron/watch/hooks, rồi mới đóng store. Lỗi cleanup được gom và throw, không swallow. Regression dùng barrier kiểm tra abort → script/body settled trong khi store còn mở → store closed.
- Final five independent sequential runs của đúng hai file: **25 pass, 0 fail, 96 expects mỗi run**, **21.41 / 15.59 / 16.31 / 15.91 / 18.74s**. Per-case JUnit max **1.864s** (project scope), không rerun/retry case lỗi. Run đầu cũng overlap helper tests. Trước seeded copies có thêm 5 runs PASS nhưng case max còn 4.103s; không dùng chúng thay final verification. Logs/XML `final-repeat-*` và original snapshots ở `/private/var/folders/2f/fl21gyts7t1_4qf3p_b4221m0000gn/T/opencode/arise-p11-test-evidence-nztk3box/`.
- **Production hazard xác nhận, KHÔNG sửa:** diagnostic barrier gọi `QuestService.close()` khi dispatcher busy, rồi release script → exit 1, `RangeError: Cannot use a closed database`, stack `semaphores.release → holds.leave → Dispatcher.drop → dispatcher.ts:157`. `quest-service.ts:186-189` đóng store sync; `boot/daemon.ts:245-254` gọi cùng path không await jobs/dispatchers. Cần parent quyết định riêng async shutdown (stop admission/producers, abort/drain work, rồi close DB); test cleanup không biến lỗi này thành hành vi đúng. Script tái hiện tại evidence directory `shutdown-repro.ts`.
- Báo cáo Standard theo đúng scope test integration: `unit-test-review.md`. Skill không có knowledge pack TypeScript/arise; không suy diễn từ Go hoặc query Jira. Current branch/HEAD giữ nguyên `refactor/core-kernel` / `02a61d4`.
- Typecheck và 2 helper regressions PASS; verification dưới concurrent full-check load và final gates đang chạy. Không commit/push/remote.

## Remote publication (parent, 2026-11-22)

- Copy `examples/packs/.` vào root của `https://github.com/Fbin243/arise-packs`. README của repo mẫu thay mục nội bộ "Publish (not done yet)" bằng "Install" và "Publish a new version" (cùng nội dung ở `examples/packs/README.md`).
- Daemon tạm (`ARISE_HOME` riêng, port 7791, tunnel tắt): `arise pack validate` ba pack ok (research cảnh báo đúng: binary `research-agent` không có trên PATH, pack ghi vào workspace); `arise pack test` pass 4/4 scenario. Commit `73e788e feat: publish sample packs`, `arise pack publish support-triage` tạo tag chung `v1.0.0`, push `main` và `v1.0.0`.
- Fresh home (`ARISE_HOME` rỗng, daemon port 7792): `arise pack add github:Fbin243/arise-packs/<pack>@v1.0.0 --yes` cho cả ba pack hiển thị trust (scripts, permissions, secrets, binaries, cảnh báo không sandbox) rồi cài; `packs.lock` ghi source, commit `73e788e…`, hash sha256. `arise pack verify` ok cả ba; `arise pack test` trên thư mục đã cài pass 4/4 scenario (fake runtime, không LLM trả phí).
- Tiêu chí done-when P11 về repo GitHub mẫu và fresh install: **đạt**.
- Quan sát nhỏ, không chặn: gợi ý cuối của `pack publish` in `github:<owner>/<repo>@v1.0.0` thiếu subdir pack; modeline `$schema=../../../schemas/...` trong YAML pack không còn đúng khi pack nằm ở repo khác (chỉ ảnh hưởng gợi ý editor).

## Follow-up fixes (2026-11-22, sau accept)

Bốn sửa nhỏ, không commit/push, không đụng remote `Fbin243/arise-packs`.

1. **Shutdown đóng DB khi đang chạy (đã sửa).** Nguyên nhân: `daemon.stop()` gọi `QuestService.close()` đồng bộ (đóng store) mà không dừng/chờ pump timer, `worker.tick()` không được theo dõi, dispatcher, cron/watch và webhook ticks còn chạy. Khi semaphore release muộn, `semaphores.release → holds.leave → Dispatcher.drop` gọi vào DB đã đóng: `RangeError: Cannot use a closed database`.
   - `AutomationService.quiesce(graceMs)`: đặt cờ closing (`pump`/`arm`/`startTimers` thành no-op), dừng interval, huỷ channel consume, `hooks.close()`, rồi chờ có giới hạn (ba vòng) các tick đã theo dõi, webhook ticks (`HookState.drain`), `worker.idle`, `cron.idle`, `watches.idle` và `dispatcher.idle` của mọi runtime. Trả `true` khi drain xong, `false` khi hết grace.
   - `QuestService.quiesce`, `shutdown(graceMs)` (quiesce rồi `close` nếu drain xong), `close()` idempotent. `SHUTDOWN_GRACE_MS = 10_000`. `pumpEngine` trả promise tick để theo dõi, lỗi tick được log thay vì unhandled.
   - `daemon.stop()`: dừng cron/watchdog/cdc/tunnel/modules, dừng HTTP, `quiesce()`, rồi `runtime.close()`, chỉ đóng store khi đã drain; hết grace thì log cảnh báo và để DB mở đến khi process thoát (tránh chính lỗi trên).
   - Giới hạn đã biết: không đổi core, nên `close()` cứng khi còn việc đang chạy vẫn có thể làm callback muộn của core ném lỗi; mọi đường production dùng `quiesce/shutdown`. Core không đổi cho mục này.
   - Test (`packages/server/src/app/quest-service.test.ts`): "shutdown waits for a busy dispatcher before closing the store and tolerates late callbacks", "shutdown that outlives its grace period leaves the store open for the late release", "shutdown lets an in-flight job finish and stops pumping new ones". Script port giả, không agent/LLM; xác nhận cả ba fail khi `quiesce` trả ngay (hành vi cũ) và pass với bản sửa.
2. **`pack publish` hint thiếu subdir (đã sửa).** `publishPack` dùng `git rev-parse --show-prefix`: in `github:<owner>/<repo>/<subdir>@vX` (subdir tương đối với root repo), không có subdir khi pack ở root. Test trong `packages/server/src/packs/publish.test.ts`.
3. **Modeline `$schema=../../../schemas/...` trong pack (đã sửa).** Lựa chọn: bỏ modeline khỏi YAML của `examples/packs/**` (19 file). `arise pack init` vốn không sinh modeline (guard test thêm vào `pack-command.test.ts`). Lý do: đường dẫn tương đối chỉ đúng trong repo arise, không đúng cho pack đã cài hoặc đứng riêng; URL tuyệt đối sẽ đưa vào một host/phiên bản schema cố định chưa tồn tại. `arise init` vẫn sinh modeline và copy `schemas/` cạnh cây config của home/project, nên `examples/arise` và `defaults` giữ nguyên. Không có check schema/fitness nào đòi modeline cho pack (schema generation không đổi, không nới check); guard mới trong `tests/packs-tooling.test.ts` bảo đảm sample pack không có modeline. `docs/config.md` cập nhật. **Nội dung `examples/packs` đổi, cần parent republish `Fbin243/arise-packs` (tag mới sau khi bump version nếu muốn, vì tag `v1.0.0` là immutable).**
4. **Hai warning `noCommaOperator` (đã sửa)** trong `packages/core/src/runtime/sessions.test.ts` bằng thân hàm khối; chỉ file test của core, không đổi production core.

Kiểm chứng follow-up: `bun run check` PASS — 1781 pass, 0 fail, 15 snapshots không đổi, 6291 expects, 357 files; lint không còn warning (0 warnings, 0 errors), ratchet mọi metric 0, SDK API unchanged, 15 schemas current, coverage trên sàn, diff coverage core+sdk 98.7% / khác 87.7%, build PASS. `bun run denylist` clean, `git diff --check` sạch, `bunx biome format --write docs/refactor` không đổi gì. Core chỉ đổi `runtime/sessions.test.ts`; SDK, baseline, migrations không đổi.

Parent accept follow-up (2026-11-22): check độc lập PASS (1781 pass, 0 fail, 15 snapshots), denylist và `git diff --check` sạch; commit `01b13c4 fix(server): drain in-flight work before closing the store on shutdown` đã push.

## Republish 1.0.1 (parent, 2026-11-22)

Người dùng chọn bump `1.0.1`. Ba pack trong `examples/packs` lên `1.0.1` (lockstep), README/docs/tests cập nhật. `Fbin243/arise-packs` commit `9525b58` "fix: drop repo-relative schema modelines and release 1.0.1": `pack validate` ok ×3, `pack test` 4/4 pass, `arise pack publish support-triage` tạo tag `v1.0.1` (hint in đúng `github:<owner>/<repo>/support-triage@v1.0.1`), push `main` + `v1.0.1`; `v1.0.0` giữ nguyên. Home trống: `arise pack add github:Fbin243/arise-packs/<pack>@v1.0.1 --yes` cài cả 3, `packs.lock` pin commit `9525b58` version `1.0.1`, `pack verify` ok ×3, `pack test` trên thư mục đã cài 4/4 pass, không còn modeline trong pack đã cài.
