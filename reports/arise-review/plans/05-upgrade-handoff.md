# Plan 05 — bàn giao tiến độ

Ngày: 2026-11-30. Người dùng yêu cầu lưu và push tiến độ để agent khác tiếp tục; không yêu cầu triển khai lên installation thật.

## Điểm bắt đầu

- Nhánh để tiếp tục: `plan/05-upgrade-progress`.
- Baseline trước plan 05: `dc5488264af91c6e3e07f439e274311233b9b481` từ `plan/integration`, PR #80.
- Product checkpoint: `233f3805ae427d94a6f7d3c8583e6118cbaa7a4a`.
- [Kế hoạch và quyết định đã chốt](05-upgrade.md).
- [Bản nháp chưa hoàn thành](05-upgrade-wip.patch).
- Plan 06 đã hoãn, lưu riêng trên nhánh `plan/06-agent-surface`; không tự triển khai cùng công việc này.

Nhánh này có code đã commit và patch giữ nguyên code đang dở. Patch chưa được đưa vào product source của nhánh checkpoint, chưa được xác nhận lint/typecheck/test. Không hiểu việc lưu patch là chấp thuận code hoặc tính năng sẵn sàng sử dụng.

## Năm commit triển khai đã lưu

1. `19a7e16`: endpoint định danh phiên bản và kiểm signed upgrade manifest.
2. `f5b5b51`: hiển thị current daemon version trong dashboard settings/app shell.
3. `4bb7690`: release catalog, compatibility preflight, check/inspect API.
4. `5d387c5`: cancellable maintenance barrier, home lock, thống nhất shutdown budget.
5. `233f380`: durable journal, whole-home snapshot, atomic swap và rollback worker.

Đây là các khối triển khai, không phải nghiệm thu toàn bộ PR A–D trong kế hoạch. Endpoint hiện có trong `packages/server/src/http/routes-upgrade.ts` chỉ gồm `GET /api/upgrade/check` và `POST /api/upgrade/inspect`. Chưa có apply end-to-end hay CLI upgrade hoàn chỉnh.

## Code đang dở được giữ trong patch

Patch có SHA-256:

`a962cefe245cf018c89675f8c1c448932d0a3d06c3f0c702b3f80a8517d878e5`

Các file đã sửa:

- `packages/core/src/store/file-check.ts` và test: thêm lựa chọn quick integrity check.
- `packages/server/src/upgrade/service.ts`: tách resolve inspection.
- `packages/server/src/upgrade/worker.ts`: cleanup staging sau swap.

Các file mới:

- `packages/server/src/upgrade/archive.ts` và test.
- `packages/server/src/upgrade/stage.ts` và test.
- `packages/server/src/upgrade/readiness.ts` và test.
- `packages/server/src/upgrade/coordinator.ts`, chưa có test riêng trong snapshot.

Patch được tạo từ toàn bộ thay đổi tracked và untracked dưới `packages/` của worktree gốc. Worktree gốc không bị reset, xóa hoặc sửa để tạo checkpoint. `git apply --check` đã pass trên product checkpoint.

## Cách tiếp tục

1. Checkout nhánh remote này trong worktree riêng; đọc `AGENTS.md`, kế hoạch và handoff trước khi sửa.
2. Chạy `bun install --frozen-lockfile`, sau đó kiểm tra baseline bằng `bun run check:fast` và các regression liên quan.
3. Đọc patch như code chưa review. Kiểm SHA-256, rồi dùng `git apply --check reports/arise-review/plans/05-upgrade-wip.patch` trước khi apply.
4. Nếu muốn tiếp tục bản nháp, apply bằng `git apply reports/arise-review/plans/05-upgrade-wip.patch`. Đây là thao tác chủ động của agent tiếp theo, không được tự apply lên worktree đã có cùng WIP.
5. Chạy lại lint/format/typecheck/test sau apply, sửa lỗi và bổ sung test trước khi commit. Không tuyên bố các kiểm tra baseline cũng bao phủ patch.
6. Đối chiếu upstream và PR #80 trước khi rebase; không suy ra main đã có các thay đổi. Giữ script protocol duy nhất là `2`; không khôi phục `with.protocol`, manifest `protocol`, CLI `--protocol` hoặc các export đã bỏ.

## Phần còn lại cần hoàn thiện

- Sửa các blocker của bản nháp được ghi ở mục dưới trước khi phát triển tiếp; không bypass lint/typecheck/knip để commit bản nháp.
- Review archive/staging/readiness và coordinator, kiểm lỗi/race/cancel/idempotency, bổ sung test coordinator.
- Hoàn thiện server boot/internal worker dispatch, handoff/ACK, maintenance trước recovery, restart qua executable mới và recovery khi crash; đối chiếu cả code đã commit, không coi worker unit tests là end-to-end.
- Wire apply/cancel/operation/progress API, schema/types, quyền và concurrency; `routes-upgrade.ts` hiện chưa có các endpoint này.
- Implement CLI `arise upgrade` qua HTTP, JSON/errors, review/confirm/reconnect; CLI không tự tải release hoặc swap binary.
- Hoàn thiện dashboard Check for updates/Upgrade, review/confirm/progress/reload và manual guidance cho installation không hỗ trợ.
- Release workflow/script tạo và ký manifest, pin public key, bootstrap release/rotation runbook, installer provenance và docs. `TRUSTED_RELEASE_KEYS` hiện là mảng rỗng: chưa có release key thật được pin, không được bỏ kiểm chữ ký để né blocker.
- Đối chiếu toàn bộ acceptance/fault-injection/recovery/bounded-work/coverage trong kế hoạch, sau đó full CI trên đúng revision trước merge.

## Blocker do subagent bàn giao sau checkpoint

Subagent đã xác nhận dừng, giữ HEAD `233f380` và toàn bộ WIP, không để lại tiến trình đang chạy có chủ đích. Các kết quả dưới đây là báo cáo của subagent trên worktree có WIP, không phải kết quả parent đã chạy lại trên nhánh checkpoint:

- Full `bun run check` gần nhất dừng ở lint: `packages/server/src/upgrade/archive.ts:47`, hàm `extractMembers` có cognitive complexity 41, giới hạn 15. Các stage sau lint chưa chạy.
- Type error gần nhất chưa xử lý: `packages/server/src/upgrade/coordinator.ts:141`, nhánh bắt lỗi staging để `staged` có type `unknown` nhưng truyền vào chỗ cần `string`.
- Một lần knip trước đó báo `VersionView` không được dùng trong dashboard `api.ts`. Cần tái kiểm trên source hiện hành; smoke typecheck không thay thế knip.
- Các test riêng do subagent báo pass: archive 6, staging 8, readiness 3. Chúng không làm cho bản nháp pass toàn bộ gate.

Log local của full check: `/private/var/folders/t3/_qgkw0ln1vl8_rrgh96799fm0000gn/T/opencode/upgrade-check.log`. Log không được đưa lên Git; agent khác không được mặc định path này tồn tại trên máy mới. Parent đã giữ code gây lỗi trong patch để bảo toàn tiến độ, không đưa nó vào product source của checkpoint và không tuyên bố full suite pass.

## Quyết định không được thay đổi ngầm

- Apply chỉ standalone binary user-owned đủ capability; source/desktop/externally-managed/unknown dùng check/manual.
- Signed manifest bắt buộc; dedicated read-only release token phía daemon; không dùng API bearer làm GitHub token.
- Stable mặc định, RC opt-in; không public downgrade; không force kill workloads.
- Drain mặc định 5 phút; abort/resume trước swap khi timeout.
- Whole-home snapshot, bảo vệ snapshot active, giữ tối thiểu hai snapshot hoàn chỉnh; thiếu disk thì block.
- Auto-rollback chỉ trước commit/enable-work; không tự restore dữ liệu sau khi đã nhận việc.
- Active pack không tương thích chặn upgrade; không đổi ngữ nghĩa API-version range của pack `arise`.
- Không sửa home/config/database/secret thật, chạy provider, tạo signing key, phát hành release hay deploy để “thử” nếu chưa được người dùng cho phép riêng.

## Kiểm chứng tại checkpoint

Parent đã chạy trên product checkpoint `233f380`, trước khi thêm các file bàn giao:

- `bun run check:fast`: pass, gồm lint/format/workspace typecheck và 252 smoke tests.
- `bun test --ci packages/server/src/upgrade packages/core/src/store/file-check.test.ts packages/server/src/app/maintenance.test.ts packages/server/src/http/routes-upgrade.test.ts packages/dashboard/src/version.test.ts packages/server/src/boot/home-lock.test.ts`: pass, 184 tests trong 23 file được Bun chọn.
- `git apply --check reports/arise-review/plans/05-upgrade-wip.patch`: pass, chỉ chứng minh patch apply được, không kiểm hành vi.

Không có chứng nhận full `bun run check`, full coverage/diff coverage, exact-head CI, desktop gate, binary apply/restart end-to-end, Linux native run, live upgrade hay signed production release ở checkpoint này. Pre-commit gate được chạy trước commit bàn giao; denylist local chỉ kiểm forbidden paths vì không có private content patterns. Không gọi live daemon hoặc dùng home thật.
