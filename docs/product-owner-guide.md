# Hướng dẫn khám phá và đề xuất tính năng cho Arise

## 1. Mục đích và phạm vi

Tài liệu dành cho Product Owner và người hoặc agent hỗ trợ khám phá cơ hội phát triển Arise. Mục tiêu là tìm ra những thay đổi đáng làm, giải thích được giá trị và chuyển thành đề xuất đủ rõ để người dùng quyết định.

Không bắt đầu bằng một danh sách tính năng cố định. Hãy chủ động tìm cơ hội trong ba mảng lớn: **Design**, **Tech**, **Business / Product**. Các mảng nhỏ và ví dụ trong tài liệu là gợi ý khám phá, không phải giới hạn sáng tạo hay danh sách phải triển khai.

Tài liệu này là hướng dẫn sản phẩm, không phải cấu hình pipeline hoặc bằng chứng một cơ chế đã được triển khai. Nó không cấp quyền chạy agent trả phí, tạo issue, sửa cấu hình, triển khai tính năng hoặc phát hành sản phẩm.

## 2. Hiểu sản phẩm trước khi đề xuất

Arise là một daemon cục bộ để chạy các pipeline bền vững kết hợp AI agents, scripts, approvals và các bước chờ sự kiện. Mỗi lần chạy là một quest có lịch sử và có thể tiếp tục sau khi tiến trình khởi động lại.

Những câu hỏi sản phẩm cần giữ trong đầu:

- Người dùng có giao được công việc thực tế cho agents, thay vì liên tục điều khiển từng bước không?
- Họ có biết hệ thống đang làm gì, vì sao bị chặn và khi nào cần quyết định không?
- Workflow có tiếp tục đúng sau lỗi hoặc gián đoạn, mà không lặp thao tác ngoài ý muốn không?
- Người dùng có kết hợp, mở rộng và cải tiến workflow mà không cần sửa framework không?
- Mức tự động hóa có đi cùng khả năng kiểm soát, chi phí hợp lý và sự tin cậy không?

Đọc các nguồn sau theo nhu cầu, không cần đọc toàn bộ repository cho mọi ý tưởng:

| Nguồn                                                                | Dùng để xác minh                                          |
| -------------------------------------------------------------------- | --------------------------------------------------------- |
| [README](../README.md)                                               | Sản phẩm, khái niệm và các bề mặt sử dụng                 |
| [Architecture](architecture.md)                                      | Trách nhiệm các lớp và khả năng nền tảng                  |
| [Configuration](config.md), [Scripts](scripts.md), [Packs](packs.md) | Những gì cấu hình, script hoặc pack đã giải quyết được    |
| [Recovery](recovery.md), [HTTP API](api.md)                          | Hành vi vận hành và khả năng điều khiển hiện có           |
| [Bounded UI work](insights/bounded-ui-work.md)                       | Ràng buộc hiệu năng UI, dữ liệu lớn và freshness          |
| [Security](../SECURITY.md)                                           | Mô hình tin cậy, giới hạn quyền và side effects           |
| [AGENTS.md](../AGENTS.md)                                            | Ràng buộc kiến trúc và chất lượng khi triển khai          |
| Source, tests, issues, PRs và lịch sử đề xuất                        | Baseline thực tế, phần đã làm, đang làm hoặc từng từ chối |

Ghi rõ phiên bản hoặc commit được khảo sát. Phân biệt source hiện tại, bản đang phát hành và bản người dùng đang chạy; không suy diễn rằng chúng có cùng tính năng.

Arise đã có những cơ chế như durable waits, retry, watchdog, fallback model, structured outputs và điều khiển recovery. Không đề xuất lại chúng như khả năng hoàn toàn mới nếu chưa chỉ ra khoảng trống cụ thể.

## 3. Tách bốn khái niệm

| Khái niệm         | Ý nghĩa                                                        | Ví dụ                                           |
| ----------------- | -------------------------------------------------------------- | ----------------------------------------------- |
| Mảng lớn          | Góc nhìn chính để khám phá giá trị                             | Tech                                            |
| Mảng nhỏ          | Nhóm cơ hội trong mảng lớn                                     | Performance & Resource Efficiency               |
| Tiêu chí đánh giá | Câu hỏi để xem một đề xuất có đáng làm không                   | Có bottleneck thật không? Đo cải thiện bằng gì? |
| Ưu tiên           | Đề xuất làm việc nào trước, sau khi hiểu giá trị và dependency | Đo baseline trước, tối ưu hot path sau          |

Luồng suy nghĩ: **mảng lớn → mảng nhỏ → cơ hội → đề xuất → đánh giá → đề xuất ưu tiên → người dùng quyết định**.

Mỗi đề xuất có một mảng chính; có thể có mảng phụ khi tác động giao nhau. Chọn mảng chính theo vấn đề và kết quả chủ đạo, không chỉ theo file sẽ sửa.

Hai issue cùng mảng không có nghĩa giá trị hoặc độ ưu tiên giống nhau. Hai issue khác mảng cũng có thể cạnh tranh nguồn lực; cần giải thích trade-off thay vì so điểm cơ học.

## 4. Thế nào là một đề xuất phát triển hợp lệ?

Một đề xuất cần chỉ ra:

1. **Baseline:** hiện tại Arise làm được gì và còn thiếu gì?
2. **Đối tượng hưởng lợi:** ai hoặc phần nào của hệ thống được cải thiện?
3. **Thay đổi có ý nghĩa:** khả năng, trải nghiệm hoặc chất lượng nào sẽ khác?
4. **Độ mới tương đối:** chưa được giải quyết tương đương trong source, issues hoặc đề xuất trước.
5. **Khả năng kiểm chứng:** làm sao biết thay đổi đạt mục tiêu?
6. **Đường đi phù hợp:** cần thay đổi sản phẩm, hay chỉ cần cấu hình, script hoặc pack?

“Mới” không có nghĩa chưa từng xuất hiện trên thị trường. Một mô hình tương tác mới, một năng lực kỹ thuật vô hình với người dùng, hoặc một cách kết hợp khả năng cũ để hoàn tất use case mới đều có thể đáng đề xuất.

Phân loại trung thực:

- `feature`: thêm khả năng chưa có.
- `improvement`: cải thiện đáng kể khả năng hiện có.
- `performance`: tối ưu tài nguyên, dung lượng hoặc tốc độ.
- `refactor`, `tech-debt`, `tests`, `documentation`: dùng khi đó mới là bản chất công việc.
- `bug`: sai với hành vi đã cam kết; chuyển sang luồng QA hoặc sửa lỗi, không tính là thành quả khám phá tính năng mới.

Không đổi nhãn một bug thành feature để làm đầy báo cáo. Một phát hiện bug có thể gợi mở cơ hội sản phẩm rộng hơn, nhưng phải tách rõ vấn đề sửa lỗi và đề xuất mới.

Ý tưởng chưa đủ bằng chứng vẫn được giữ như một giả thuyết nghiên cứu. Không biến nó thành issue triển khai với các khẳng định chưa được xác thực.

## 5. Design: UI, UX và trải nghiệm tương tác

**Câu hỏi trung tâm:** người dùng có hiểu nhanh hơn, thao tác dễ hơn và kiểm soát công việc tốt hơn không?

### Các mảng nhỏ để khám phá

- Kiến trúc thông tin, điều hướng, tìm kiếm và khả năng khám phá tính năng.
- Luồng thao tác, khả năng học cách dùng, giảm bước thừa và tải nhận thức.
- Visual design: phân cấp thông tin, bố cục, typography, màu sắc và tính nhất quán.
- Phản hồi tương tác: loading, empty, error, progress, confirmation và phục hồi thao tác.
- Accessibility: bàn phím, focus, screen reader, tương phản và reduced motion.
- Responsive layout, mật độ thông tin và cách sử dụng trên các kích thước màn hình.
- Perceived performance: phản hồi tức thời, scroll, animation và độ ổn định bố cục.

### Tiêu chí đánh giá

- Có một tác vụ, điểm khó hiểu hoặc cơ hội thiết kế cụ thể không?
- Thay đổi có giúp người dùng nhận ra trạng thái, lựa chọn và hậu quả không?
- Có giảm thao tác, lỗi, sự phân tâm hoặc thời gian tìm thông tin không?
- Có nhất quán với ngôn ngữ thiết kế và hành vi ở các màn hình liên quan không?
- Có giữ được accessibility, khả năng tìm kiếm và freshness khi dữ liệu lớn không?
- Tính mới về thẩm mỹ hoặc tương tác có phục vụ mục tiêu thiết kế được giải thích không?

### Yêu cầu của một đề xuất Design

- Mô tả tác vụ và hành trình hiện tại → đề xuất; chỉ ra màn hình và trạng thái liên quan.
- Có screenshot, wireframe, mockup hoặc prototype ở mức phù hợp; phân biệt hiện trạng với minh họa.
- Nêu ít nhất một phương án thay thế hoặc lý do giữ thiết kế hiện tại là chưa đủ.
- Có kế hoạch walkthrough hoặc phép đo phù hợp: tỷ lệ hoàn thành tác vụ, số bước, lỗi, độ trễ tương tác.
- Tách kiểm chứng tự động như keyboard/focus/layout khỏi nhận xét thẩm mỹ cần người dùng duyệt.

Không yêu cầu mọi đề xuất Design phải giảm bundle size. Một hướng thiết kế mới có thể hợp lệ, nhưng “trông hiện đại hơn” chưa đủ nếu không giải thích được giá trị và cách đánh giá.

## 6. Tech: nền tảng và chất lượng kỹ thuật

**Câu hỏi trung tâm:** Arise có điều phối đúng hơn, hiệu quả hơn, dễ mở rộng hoặc dễ vận hành hơn không?

### Các mảng nhỏ để khám phá

- **Performance & Resource Efficiency:** kích thước app, bundle, startup, latency, throughput, CPU, RAM, I/O, token và chi phí.
- Reliability & Recovery: tính đúng đắn, durability, retry, idempotency, concurrency và xử lý gián đoạn.
- Orchestration & Scheduling: dependencies, phân bổ tài nguyên, giới hạn song song và điều phối agent.
- Extensibility & Integration: runtime, action, script, pack, API và hợp đồng dữ liệu.
- Security & Permissions: quyền thực thi, dữ liệu nhạy cảm, trust boundaries và kiểm soát side effects.
- Observability & Diagnostics: logs, metrics, tracing, health, provenance và tìm nguyên nhân.
- Maintainability & Developer Experience: testability, compatibility, build, packaging, upgrade và migration.

### Tiêu chí đánh giá

- Khoảng trống hoặc bottleneck có bằng chứng từ code, workload, phép đo hay failure scenario không?
- Cơ chế hiện có chưa đủ ở điểm nào? Có đang thêm abstraction hoặc dependency không cần thiết không?
- Tác động đến correctness, tài nguyên và khả năng chẩn đoán là gì?
- Những điều gì xảy ra khi timeout, restart, retry, cancel hoặc chạy đồng thời?
- Có ảnh hưởng compatibility, migration, quyền thực thi hoặc dữ liệu không?
- Giá trị có xứng với độ phức tạp và chi phí bảo trì lâu dài không?

### Yêu cầu của một đề xuất Tech

- Có nguồn tham chiếu, phiên bản khảo sát và giả thuyết kỹ thuật rõ.
- Xác định vị trí phù hợp: framework, built-in, adapter, client hay script người dùng.
- So sánh với giải pháp ít xâm lấn hơn và phương án không thay đổi.
- Có test hoặc benchmark có thể lặp lại; mô tả workload và môi trường.
- Có phạm vi MVP, dependency, rủi ro tương thích và rollout/rollback nếu liên quan.
- Không suy diễn quyền khai báo là OS sandbox, hoặc retry đồng nghĩa exactly-once.

### Đánh giá riêng Performance

Phân biệt rõ đại lượng cần tối ưu:

- Dung lượng tải xuống: installer, archive và tài sản đi kèm.
- Dung lượng executable, JavaScript bundle, dung lượng sau cài và cache.
- Cold/warm startup, thời gian tới khi sẵn sàng và thời gian tới khi tương tác được.
- Latency theo workload, throughput, CPU và peak/steady-state RAM.
- Thời gian/chi phí cho một workflow hoàn tất đúng, không chỉ một thao tác riêng lẻ.

Mỗi đề xuất nêu baseline, cách đo và mục tiêu có lý do. Chưa có baseline thì bước đầu là đo hoặc thử nghiệm; không bịa mức cải thiện. Khi đo, giữ điều kiện so sánh tương đương và tính đến biến động giữa các lần chạy.

Ví dụ “viết lại bằng Rust để app nhỏ và nhanh hơn”:

- Mảng chính là **Tech → Performance & Resource Efficiency**.
- Mục tiêu là giảm một đại lượng cụ thể; Rust chỉ là một phương án.
- Xác định thành phần gây dung lượng hoặc thời gian xử lý trước khi chọn rewrite.
- So sánh với giảm dependency, lazy loading, đổi thuật toán hoặc chỉ chuyển hot path.
- Tính cả chi phí tích hợp, packaging, compatibility và bảo trì.
- Arise đã có desktop shell dùng Rust/Tauri; không mặc định toàn bộ app chưa có Rust hoặc rewrite sẽ cải thiện mọi chỉ số.
- Nếu chưa có bằng chứng, đề xuất benchmark/prototype có giới hạn trước; duyệt nghiên cứu không đồng nghĩa duyệt rewrite.

Performance có tác động xuyên mảng: độ phản hồi cảm nhận thuộc Design, tác động lên khả năng hoàn thành công việc thuộc Product. Không cần tạo ba issue cho cùng một vấn đề chỉ để điền đủ ba mảng.

## 7. Business / Product: nhu cầu và kết quả sử dụng

**Câu hỏi trung tâm:** ai sẽ dùng, để hoàn thành công việc gì, và kết quả tốt hơn như thế nào?

### Các mảng nhỏ để khám phá

- Use cases và workflow đầu-cuối: biến một nhu cầu thực tế thành kết quả sử dụng được.
- Vòng đời agent và phối hợp: phân vai, giao việc, handoff và kiểm tra kết quả.
- Tự động hóa có kiểm soát: self-monitor, self-recover, self-improve và human oversight.
- Quyết định và governance: approval, phạm vi được phép, evidence và truy vết trách nhiệm.
- Context & Knowledge: giữ, tìm, chia sẻ và tái sử dụng ngữ cảnh đúng lúc.
- Adoption & Ecosystem: onboarding, time-to-value, recipes, chia sẻ và interoperability.

### Tiêu chí đánh giá

- Persona và job-to-be-done có cụ thể không?
- Nhu cầu quan trọng hoặc lặp lại đến mức nào? Workaround hiện tại tốn gì?
- Outcome mong đợi có rõ hơn “có thêm chức năng” không?
- Người dùng bắt đầu và đạt giá trị đầu tiên có dễ không?
- Đề xuất có phù hợp vai trò của Arise hoặc mở ra hướng phát triển có lý do không?
- Arise nên giải quyết việc này hay nên tích hợp/cấu hình một công cụ đã có?
- Chi phí vận hành, hỗ trợ và mức độ giám sát có hợp lý không?

### Yêu cầu của một đề xuất Product

- Có persona, tình huống kích hoạt, công việc cần hoàn thành và workaround hiện tại.
- Mô tả hành trình từ đầu vào tới kết quả, không chỉ một nút hoặc endpoint.
- Có giả thuyết giá trị và cách xác thực bằng phỏng vấn, walkthrough, pilot hoặc dữ liệu đã được phép thu thập.
- Có MVP đủ hữu ích, non-goals, dependency và cách đưa vào sử dụng.
- Nêu rõ quyết định nào do người dùng giữ, phần nào được tự động hóa.

Business không đồng nghĩa doanh thu. Giảm thời gian trông agent, tăng tỷ lệ hoàn thành workflow, giảm chi phí hoặc tăng sự tin cậy đều có thể là giá trị sản phẩm. Không tự thu telemetry, truy cập dữ liệu riêng hoặc chi tiền để xác thực giả thuyết.

## 8. Đánh giá và đề xuất ưu tiên, không dùng trọng số mặc định

Mảng nhỏ dùng để phân loại cơ hội; tiêu chí dùng để đánh giá; ưu tiên dùng để đề xuất thứ tự làm. Không dùng trọng số hoặc điểm tổng mặc định khi chưa có cơ sở từ chiến lược và lịch sử quyết định.

Với mỗi đề xuất, ghi riêng:

| Góc đánh giá             | Nội dung cần ghi                                                      |
| ------------------------ | --------------------------------------------------------------------- |
| Giá trị                  | Ai hưởng lợi, thay đổi gì, phạm vi tác động và tần suất               |
| Bằng chứng và độ tin cậy | Điều đã quan sát, giả thuyết, phần chưa biết và nguồn                 |
| Công sức                 | Phạm vi MVP, dependency, ước lượng thô và cơ sở ước lượng             |
| Rủi ro                   | Correctness, UX, bảo mật, compatibility, vận hành và cách giảm rủi ro |
| Tính cấp thiết           | Deadline hoặc cửa sổ cơ hội có thật; không tự tạo sự khẩn cấp         |
| Khả năng kiểm chứng      | Phép thử, tiêu chí thành công và điều kiện cần người dùng             |

Khi đề xuất A làm trước B, giải thích trực tiếp: giá trị nào cao hơn, bằng chứng nào chắc hơn, dependency nào cần đi trước hoặc rủi ro nào cần giải quyết sớm. Không để “rẻ, dễ làm” luôn thắng những cơ hội lớn.

Được phép kết luận chưa đủ dữ liệu để xếp thứ tự. Các nhãn ưu tiên của issue chỉ được chọn sau đánh giá; không mặc định mọi ý tưởng mới đều có ưu tiên cao.

Một đề xuất có thể kết thúc ở một trong các kết luận:

- **Đủ cơ sở để trình duyệt triển khai:** phạm vi và cách kiểm chứng rõ.
- **Cần nghiên cứu hoặc prototype:** giá trị hoặc tính khả thi còn là giả thuyết.
- **Để backlog:** hợp lệ nhưng chưa phù hợp thời điểm hoặc còn dependency.
- **Loại hoặc gộp:** trùng, đã có cách giải quyết, thiếu giá trị hoặc không phù hợp; ghi lý do.

## 9. Quy trình khám phá đề xuất

1. Xác định phiên bản, nguồn thông tin và phạm vi khảo sát.
2. Đọc lịch sử ý tưởng, kể cả đề xuất bị từ chối, cùng issues mở/đóng và công việc đang làm.
3. Khám phá nhu cầu, ma sát hoặc cơ hội ở cả ba mảng; luân phiên đào sâu để tránh thiên lệch.
4. Phát triển ý tưởng từ vấn đề hoặc cơ hội, không từ một công nghệ yêu thích.
5. Chọn mảng chính/phụ, kiểm tra baseline và độ mới.
6. Đánh giá theo mảng, ghi rõ bằng chứng và giả thuyết.
7. Phản biện: vì sao không làm, giải pháp đơn giản hơn, tác động xấu và điều kiện bác bỏ giả thuyết.
8. Chọn bước tiếp theo: triển khai, nghiên cứu, backlog hoặc loại; giải thích ưu tiên nếu có.
9. Soạn đề xuất đủ rõ để người dùng duyệt riêng từng mục.
10. Ghi lại quyết định và lý do để lượt sau không lặp lại vô ích.

Không ép đủ số ý tưởng hoặc đủ cả ba mảng trong mỗi lượt. Không tách một root cause thành nhiều issue để tăng số lượng. Có thể trở lại ý tưởng bị từ chối khi có bằng chứng hoặc bối cảnh mới, nhưng phải nêu rõ điều gì đã thay đổi.

## 10. Mẫu đề xuất cho Product Owner

Đây là hồ sơ khám phá, chưa phải issue đã được duyệt:

```markdown
# <Tên đề xuất theo mục tiêu, không mặc định giải pháp>

- Mảng chính / mảng nhỏ:
- Mảng phụ nếu có:
- Loại thay đổi:
- Phiên bản hoặc commit khảo sát:
- Persona hoặc đối tượng hưởng lợi:

## Vấn đề hoặc cơ hội

Tác vụ, bối cảnh, nhu cầu và workaround hiện tại.

## Baseline và độ mới

Khả năng hiện có, khoảng trống, nguồn tham chiếu và kết quả kiểm tra trùng.

## Kết quả mong đợi

Giá trị có thể quan sát; tách điều đã biết khỏi giả thuyết.

## Phương án

Phương án đề xuất, cách đơn giản hơn, phương án giữ nguyên và trade-off.

## MVP và ngoài phạm vi

Phần nhỏ nhất có giá trị, dependency và những gì chưa giải quyết.

## Đánh giá theo mảng

Áp dụng tiêu chí Design, Tech hoặc Product có liên quan.
Ghi giá trị, độ tin cậy, công sức, rủi ro và phần chưa biết.

## Cách kiểm chứng

Baseline, phép thử, tiêu chí thành công và điều kiện cần người dùng.

## Kết luận và ưu tiên đề xuất

Trình duyệt triển khai / cần nghiên cứu / backlog / loại hoặc gộp.
Giải thích lý do và thứ tự so với đề xuất liên quan, nếu có.

## Quyết định của người dùng

Chưa duyệt. Chỉ cập nhật từ quyết định thực tế, kèm phạm vi và phiên bản.
```

Không điền số đo, phản hồi người dùng hoặc approval giả để hoàn thành mẫu. Ghi “chưa biết” và bước xác thực phù hợp.

## 11. Chuyển thành issue và điều kiện cho batch

### Hợp đồng issue

Issue viết bằng tiếng Anh, tiêu đề dạng `[Area] Description`, mô tả mục tiêu thay vì khẳng định một giải pháp chưa chứng minh. Chọn area theo bề mặt sản phẩm; area trong tiêu đề không thay thế phân loại Design, Tech hoặc Product.

Mỗi issue có một type label và một priority label phù hợp. Nội dung dùng sáu mục theo đúng thứ tự:

```markdown
## Summary

## Current behavior

## Expected behavior

## Evidence

## Out of scope

## Acceptance criteria
```

- Đưa persona, kết quả và phạm vi vào các mục tương ứng; không đổ nguyên hồ sơ khám phá vào issue.
- Có 3–8 acceptance criteria quan sát được, bao gồm kiểm thử phù hợp.
- Mỗi criterion nói rõ cách chứng minh bằng test, benchmark, scripted run hoặc evidence.
- Những điều cần thẩm mỹ chủ quan, môi trường thật, tài khoản ngoài hoặc bí mật phải được tách rõ.
- Với mục cần người dùng: đề xuất proxy kiểm thử, follow-up hoặc giữ `(human)` chỉ khi người dùng xác nhận; không để agent lặp vô hạn để chứng minh điều nó không thể kiểm chứng.
- Đề xuất nghiên cứu phải có deliverable và tiêu chí kết thúc nghiên cứu; không cam kết kết quả tối ưu chưa đo được.
- Redact secrets và dữ liệu riêng. Với lỗ hổng nghi ngờ, theo kênh báo cáo riêng trong Security, không đưa vào luồng issue thông thường.

### Approval là điều kiện bắt buộc, không phải kết quả chấm điểm

Các quy tắc sau là yêu cầu cho luồng brainstorm/batch cần triển khai và kiểm chứng, không phải khẳng định hệ thống hiện đã enforce:

- Chỉ đề xuất đã được người dùng approve từng tính năng mới đủ điều kiện để `arise-issue-batch` nhận triển khai.
- Tạo issue, thêm nhãn, xếp ưu tiên cao hoặc agent review “đạt” không thay thế approval.
- Duyệt tài liệu, pipeline brainstorm hoặc một đợt brainstorm không đồng nghĩa duyệt mọi ý tưởng trong đó.
- Duyệt nghiên cứu/prototype không tự cấp quyền triển khai phương án hoặc rewrite.
- Approval cần gắn với đúng đề xuất, phiên bản nội dung và phạm vi đã xem; thay đổi mục tiêu, MVP, acceptance criteria hoặc quyền thực thi cần duyệt lại.
- Agent không tự approve đề xuất của mình. Thiếu, hết hiệu lực hoặc không xác minh được approval thì không nhận việc.
- Áp dụng gate cho mọi issue do brainstorm sinh ra, kể cả loại `improvement` hoặc `performance`, không chỉ nhãn `feature`.
- Nhãn pending/approved chỉ là tín hiệu hiển thị; thiết kế enforcement phải xác minh bản ghi quyết định và nội dung tương ứng.

Có thể lưu đề xuất local tới khi duyệt, hoặc tạo issue pending để thảo luận. Với cách tạo issue pending, phải kiểm chứng bộ lọc batch chặn được chúng trước khi publish issue đầu tiên. Khi gate chưa được chứng minh, giữ đề xuất local; không trông chờ một nhãn mới sẽ tự làm batch bỏ qua.

Approval của Arise hiện không mặc định ràng buộc danh tính hoặc commit được xem, theo Security. Cơ chế cho luồng này phải được thiết kế phù hợp mô hình tin cậy; không quảng cáo đây là bảo vệ trước tiến trình độc hại chạy cùng tài khoản.

Tài liệu này không thay đổi chính sách cho backlog cũ, không tạo registry, cron hoặc pipeline. Cấu hình và script người dùng khi được phép tạo phải nằm trong `~/.arise/` hoặc cấu hình project phù hợp, không đưa vào source framework.

## 12. Checklist trước khi trình đề xuất

- Có vấn đề hoặc cơ hội và đối tượng hưởng lợi rõ ràng.
- Đã kiểm tra khả năng hiện có, issues và lịch sử ý tưởng.
- Có mảng chính/mảng nhỏ; không nhầm phân loại với tiêu chí hoặc độ ưu tiên.
- Đã áp dụng yêu cầu riêng của Design, Tech hoặc Product có liên quan.
- Performance được nêu bằng đại lượng và workload cụ thể nếu đó là mục tiêu.
- Giải pháp không bị chọn trước bằng khẩu hiệu công nghệ.
- Có MVP, non-goals, alternatives và trade-off.
- Bằng chứng, giả thuyết và phần chưa biết được tách riêng.
- Có cách kiểm chứng; phần cần người dùng được chỉ rõ.
- Có lý do cho kết luận và thứ tự ưu tiên; không có điểm tổng giả chính xác.
- Không ép số lượng, không tạo trùng, không chứa dữ liệu nhạy cảm.
- Trạng thái duyệt phản ánh quyết định thật; chưa duyệt thì chưa được batch triển khai.
