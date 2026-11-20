# Refactor arise: quy trình tự phát triển

Thư mục này là nguồn sự thật duy nhất cho đợt refactor arise thành framework điều phối agent tổng quát. Bất kỳ session nào (người hay agent) làm việc trên source này đều phải đọc và cập nhật các file ở đây, để session sau tiếp tục được mà không cần lịch sử chat.

| File          | Nội dung                                                                                      | Ai cập nhật                                                    |
| ------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `review.md`   | Đánh giá kiến trúc ban đầu (R1–R12), diagram hiện trạng. Chỉ đọc.                             | Không sửa, trừ khi đính chính                                  |
| `plan.md`     | Kế hoạch theo phase, mô hình khái niệm v2 đã chốt, fitness function, thứ tự PR.               | Sửa khi người dùng chốt một quyết định mới                     |
| `progress.md` | Trạng thái từng phase, commit, phần đã giao, phần hoãn, quyết định phát sinh, bước tiếp theo. | Cập nhật ở mỗi commit hoàn thành một phase hoặc một phần phase |

**Handoff hiện tại:** P0, P1, PQ, P2 đã commit; P3 dừng giữa chừng, lưu riêng tại `phase-3/wip.patch`. Đọc `phase-3/progress.md` trước khi tiếp tục. Bản plan cá nhân ngoài repo không còn là nguồn sự thật.

## Khi bắt đầu một session

1. Đọc `AGENTS.md` (hard rules, lệnh kiểm tra).
2. Đọc `docs/refactor/progress.md`: phase hiện tại, phần hoãn, bước tiếp theo.
3. Đọc mục "Mô hình khái niệm v2 (đã chốt)" và mục phase hiện tại trong `docs/refactor/plan.md`.
4. Đọc mục "Behaviour changes versus v4" và phần state machine trong `docs/plan.md`.
5. Chạy `git log --oneline -10` và `bun run check` để xác nhận nhánh đang xanh trước khi sửa.

## Khi làm một phase

- Một phase gồm một hoặc vài commit, mỗi commit phải qua `bun run check` và `bun run denylist`.
- Giữ hành vi: snapshot trong `tests/characterization` chỉ được đổi khi có chủ ý, và lý do ghi vào `progress.md` ở mục phase đó.
- Đổi API của SDK: chạy `bun run sdk:api --update` và mô tả thay đổi trong `progress.md`.
- Ratchet chỉ đi xuống: chạy `bun run quality:update` sau khi sửa vi phạm. Khi xong phase, đặt `scripts/phase.json` thành phase đó; mọi metric gắn phase đó phải về 0.
- Cập nhật tài liệu người dùng (`docs/plan.md`, `docs/scripts.md`, `docs/api.md`, `docs/setup.md`, `docs/recovery.md`) trong cùng commit với thay đổi hành vi.
- Đổi tên hay đổi định dạng cấu hình theo kiểu parallel change: bản cũ vẫn đọc được kèm cảnh báo deprecated, có đường chuyển đổi (`arise migrate-config`).
- Không tự mở rộng phạm vi: việc không có trong plan thì ghi vào mục "Câu hỏi mở" của `progress.md` và hỏi người dùng.

## Khi kết thúc một session

1. Cập nhật `progress.md`: trạng thái phase, commit hash, phần đã làm, phần hoãn (kèm lý do và phase sẽ nhận), quyết định mới, metric trước/sau, bước tiếp theo cụ thể.
2. Nếu người dùng chốt quyết định mới làm đổi kế hoạch, sửa `plan.md` và thêm một dòng vào bảng "Nhật ký quyết định" trong `progress.md`.
3. Commit theo Conventional Commits (ví dụ `docs(refactor): progress after phase 4`) và chỉ push khi người dùng yêu cầu hoặc cho phép. Không commit code chưa qua checks; khi dừng giữa chừng, lưu patch đầy đủ và hướng dẫn khôi phục thay vì đánh dấu phase đã xong.

## Cách điều phối bằng subagent (đã dùng cho P0 đến P3)

Session chính đóng vai reviewer, mỗi phase giao cho một subagent mới:

1. Subagent nhận brief: đọc `AGENTS.md`, `docs/refactor/README.md`, `progress.md` và mục phase trong `plan.md`; không commit; giữ snapshot; `bun run check` phải xanh; báo cáo ngắn gồm file thay đổi, diff snapshot và sdk-api, metric, thay đổi hành vi, phần hoãn.
2. Session chính review: `git status`, `git diff --stat`, đọc các file lõi mới, chạy `bun run check` và `bun run denylist`, kiểm tra snapshot không đổi ngoài chủ ý.
3. Ổn thì commit, cập nhật `progress.md`, rồi giao phase tiếp theo cho một subagent mới. Chưa ổn thì gửi yêu cầu sửa cho chính subagent đó.
