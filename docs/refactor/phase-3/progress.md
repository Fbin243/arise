# Phase 3: SDK v2 — live checkpoint

## Trạng thái

- **Parent đã review và accept implementation trên working tree.** Người dùng đã xác nhận commit và tiếp tục P4 trên `refactor/core-kernel` (base P2 `a60feec`).
- **Không** apply lại `wip.patch`.
- `scripts/phase.json` = **P3**. Metric `zeroAtP3` đo được 0.
- Tests: **1005 pass**, 0 fail, 15 snapshots (characterization không đổi chủ đích).
- `bun run check` PASS cả subagent và parent độc lập trên bản cuối: 1005 tests, 0 fail, 15 snapshots. `bun run denylist` PASS (full tree); `git diff --check` PASS.
- Parent duyệt snapshot SDK v2; characterization không đổi. Diff coverage core+SDK 98.0%, package khác 89.8%. Mọi metric zeroAtP3 bằng 0; baseline không tăng.

## Review đã đóng

- Then `use(cap)` bắt `requires` như pipeline `step-context`. `wait` / `approval` không chạy từ then. Repo/human/kernel.polls không no-op giả thành công.
- `caps.channels.send` đi qua `ChannelRegistry`, giữ `kind` / `title` / `actions` / `deliver`.
- Channel `receive` chỉ route khi Signal có `quest` khớp quest thật. Rebuild `replace` registry (cùng identity), xóa channel đã tắt/xóa. Consume abort khi rebuild/close; lỗi receive ghi `engine.channelReceive`. Iterator bị block của bên thứ ba không preempt được với `receive()` hiện tại — không claim loop đã chết; signal sau abort không route.
- Kernel resolve `with:` (nested + full-value typed, kể cả `{{diff}}`) một lần trước `beforeStep` / parse / signal. Core agent/script/notify/approval/pipeline.start không render lại field `with` đã resolve. Text sinh ra `see {{title}}` giữ nguyên trên prompt/args/shell/commit. `ctx.input.commit` vẫn render đúng một lần. Wait match/poll dùng `with` đã resolve; reaction prompt chỉ nội suy `event.*`.
- Then script: `uses: script` giữ protocol cron (`job/state/now/repo`, text deliver→silent, JSON `state`/`start`). Manifest và `caps.scripts` lồng trả output nguyên, không mutate cron hay start quest.
- `repo.rebaseAndPush` từ then fail unavailable trước mọi git.
- `noThenProperty` bật lại; tắt hẹp đúng file schema/`then:` object, không nới barrel/re-export.

## P4 sẽ xóa (cầu v1, đúng plan)

- Tên `IntegrationSet` / `IntegrationHost` / `config.integrations` (loader nội bộ).
- `Ports.notifier` và compose notifier.
- `Module.setup` lifecycle (cầu v1; pack là P11, xóa cầu vẫn P4).

`defineProbe` / probe github: **P6**.

## Không làm

- Không bắt đầu P4.
- Không commit/push.

## Bước tiếp theo

- Người dùng đã xác nhận commit `refactor(core): introduce sdk v2 actions and capabilities` không có mã ticket; sau commit giao P4 cho subagent mới theo README. Không push.
