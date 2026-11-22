# Refactor arise: quy trình tự phát triển

Thư mục này là nguồn sự thật duy nhất cho đợt refactor arise thành framework điều phối agent tổng quát. Bất kỳ session nào (người hay agent) làm việc trên source này đều phải đọc và cập nhật các file ở đây, để session sau tiếp tục được mà không cần lịch sử chat.

| File          | Nội dung                                                                                      | Ai cập nhật                                                    |
| ------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `review.md`   | Đánh giá kiến trúc ban đầu (R1–R12), diagram hiện trạng. Chỉ đọc.                             | Không sửa, trừ khi đính chính                                  |
| `plan.md`     | Kế hoạch theo phase, mô hình khái niệm v2 đã chốt, fitness function, thứ tự PR.               | Sửa khi người dùng chốt một quyết định mới                     |
| `progress.md` | Trạng thái từng phase, commit, phần đã giao, phần hoãn, quyết định phát sinh, bước tiếp theo. | Cập nhật ở mỗi commit hoàn thành một phase hoặc một phần phase |

**Handoff hiện tại:** P0 đến P10 (kể cả PC) và follow-up quan sát 1–3 đã được parent accept. P11 local đã được parent accept và commit (check độc lập PASS 1776 tests, 15 snapshots không đổi), denylist/diff check sạch; còn publish repo mẫu và fresh install GitHub; shutdown hazard DB hoãn chờ quyết định. Support-triage đã khôi phục guardrail thật và bỏ standalone duplicate theo parent review. Người dùng duyệt seam core guardrail generic duy nhất; SDK không đổi. Repo mẫu đã chọn `Fbin243/arise-packs`; `examples/packs/` sẵn làm monorepo root, parent publish tag chung `v1.0.0` và kiểm tra fresh install GitHub sau accept. Worker chưa commit/push/publish; không mở P12. Chi tiết: `phase-11/progress.md`. Không re-apply `phase-3/wip.patch`.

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
- Ratchet lint/architecture chỉ đi xuống: chạy `bun run quality:update` sau khi sửa vi phạm. Coverage package dùng sàn cố định, không nâng baseline khi coverage tăng. Khi xong phase, đặt `scripts/phase.json` thành phase đó; mọi metric gắn phase đó phải về 0.
- Cập nhật tài liệu người dùng (`docs/plan.md`, `docs/scripts.md`, `docs/api.md`, `docs/setup.md`, `docs/recovery.md`) trong cùng commit với thay đổi hành vi.
- Đổi tên hay đổi định dạng cấu hình theo kiểu parallel change: bản cũ vẫn đọc được kèm cảnh báo deprecated, có đường chuyển đổi (`arise migrate-config`).
- Không tự mở rộng phạm vi: việc không có trong plan thì ghi vào mục "Câu hỏi mở" của `progress.md` và hỏi người dùng.

## Khi kết thúc một session

1. Cập nhật `progress.md`: trạng thái phase, commit hash, phần đã làm, phần hoãn (kèm lý do và phase sẽ nhận), quyết định mới, metric trước/sau, bước tiếp theo cụ thể.
2. Nếu người dùng chốt quyết định mới làm đổi kế hoạch, sửa `plan.md` và thêm một dòng vào bảng "Nhật ký quyết định" trong `progress.md`.
3. Commit theo Conventional Commits (ví dụ `docs(refactor): progress after phase 4`) và chỉ push khi người dùng yêu cầu hoặc cho phép. Không commit code chưa qua checks; khi dừng giữa chừng, lưu patch đầy đủ và hướng dẫn khôi phục thay vì đánh dấu phase đã xong.

## Guideline tránh vòng lặp và stuck

- Tiếp quản working tree hiện có, không làm lại phase hoặc bỏ thay đổi đang dở. Đọc tài liệu bắt buộc lúc bắt đầu; khi resume chỉ đọc lại phần liên quan đã đổi hoặc thiếu context.
- Trước khi sửa, liệt kê ngắn các blocker còn mở: hành vi mong muốn theo plan, đường production hiện tại, test có sẵn và bằng chứng còn thiếu. Không suy ra hoàn thành từ tên class, bảng DB hoặc checklist.
- Sửa theo một luồng hoàn chỉnh, không thêm hàng loạt abstraction trước khi nối production: nhận việc → thực thi → lưu kết quả → lần chạy tiếp → phục hồi. Chứng minh ít nhất ba lần chạy cho cơ chế định kỳ, không chỉ lần đầu.
- Tìm test hiện có trước; ưu tiên thêm case vào đúng suite. Chỉ thêm file test khi có ranh giới kiểm thử riêng hoặc rule repo yêu cầu; tránh test trùng và test chỉ khóa chặt cách viết helper.
- Viết test tái hiện lỗi trước hoặc cùng bản sửa. Chạy suite liên quan trong lúc sửa; chạy full gates sau nhóm sửa liền mạch, không chạy full suite sau mỗi thay đổi nhỏ.
- Không tách file/helper cơ học chỉ để qua lint. Giữ các phần cùng trách nhiệm gần nhau, giới hạn file hiện tại 500 dòng. Không tự nới rule, tăng baseline hoặc sửa snapshot để che lỗi.
- Nếu cùng lỗi tái diễn sau hai cách sửa, dừng thử mò: thu nhỏ reproduction, ghi giả thuyết và bằng chứng, kiểm tra caller/transaction/lifecycle. Chỉ hỏi khi cần quyết định hoặc quyền ngoài phạm vi; không tự bỏ yêu cầu gốc.
- Test thực tế dùng một pipeline tối giản không gọi agent/LLM, với action local có kết quả xác định. Chỉ dùng fake runtime cho boundary runtime; không gọi provider trả phí hay tạo task phức tạp để thử.
- Khi bị chặn công cụ, báo command và lỗi thật cùng việc đã thử; không bàn giao với câu “không chạy được tests” mà thiếu bằng chứng. Không đọc lại toàn repo hoặc lặp cùng lệnh không có giả thuyết mới.
- Chỉ bàn giao “sẵn sàng review” sau khi chạy format, `bun run check`, `bun run denylist`, `git diff --check`. Báo ngắn: blocker → đường sửa → test → kết quả; nêu rõ phần chưa xác minh. Checks xanh không thay thế review đúng plan; parent review luồng production trước khi commit. Subagent không tự commit/push.

## Cách điều phối bằng subagent (đã dùng cho P0 đến P3)

Session chính đóng vai reviewer, mỗi phase giao cho một subagent mới:

1. Subagent nhận brief: đọc `AGENTS.md`, `docs/refactor/README.md`, `progress.md` và mục phase trong `plan.md`; không commit; giữ snapshot; `bun run check` phải xanh; báo cáo ngắn gồm file thay đổi, diff snapshot và sdk-api, metric, thay đổi hành vi, phần hoãn.
2. Session chính review: `git status`, `git diff --stat`, đọc các file lõi mới, chạy `bun run check` và `bun run denylist`, kiểm tra snapshot không đổi ngoài chủ ý.
3. Ổn thì commit, cập nhật `progress.md`, rồi giao phase tiếp theo cho một subagent mới. Chưa ổn thì gửi yêu cầu sửa cho chính subagent đó.
