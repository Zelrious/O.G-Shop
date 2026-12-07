# Decisions Pending

## Đã chốt: tin nhắn không vào chuông thông báo chung — TASK-0140 / 2026-12-06

- Chủ dự án chọn "Bỏ, giữ trả giá": văn bản, ảnh, video trong chat chỉ báo qua chuông tin nhắn (số chưa đọc + xem trước của hội thoại). Chỉ đề nghị trả giá (`OFFER_PROPOSED`, `OFFER_COUNTERED`) còn ghi vào thông báo chung UC59.
- **Thay thế Q3 bên dưới** cho sự kiện mới: backend không còn tạo `CHAT_MESSAGE`/`CHAT_MEDIA`. Logic gộp 5 phút trong `NotificationRepository` vẫn giữ để xử lý sự kiện đã nằm sẵn trong outbox trước khi đổi; thông báo cũ trong DB không xoá.

## [Đã thay bởi TASK-0140] Q3 cho UC47 — Gộp thông báo tin nhắn mới (2026-12-04)

- **Quyết định Q3 đã được người dùng chốt**:
  - Áp dụng **cửa sổ cố định 5 phút kể từ lúc tạo thông báo (`created_at`)**, theo cặp **người nhận + hội thoại (`recipient_id`, `conversation_id`)**, dùng chung cho văn bản (`CHAT_MESSAGE`), ảnh và video (`CHAT_MEDIA`).
  - Trong cửa sổ `[created_at, created_at + 5 phút)`, nếu thông báo mới nhất của cặp `(người nhận, hội thoại)` còn **chưa đọc**, cập nhật trực tiếp bản đó bằng tin mới nhất được phép hiển thị (**không thay đổi `created_at`**, không kéo dài cửa sổ).
  - Nếu thông báo mới nhất **đã đọc**, hoặc thời điểm sự kiện tin mới **đạt/vượt mốc 5 phút** (`eventTime >= created_at + 5 phút`), tạo một thông báo mới chưa đọc với `created_at = eventTime`.
  - **Chống trùng & sự kiện đến sai thứ tự**: Dùng thời điểm sự kiện tin nhắn (`eventTime` lưu trong `outbox_events.occurred_at` và payload) làm căn cứ tính cửa sổ khi outbox giao chậm. Xử lý lại cùng `event_id` là idempotent (no-op). Nếu sự kiện đến muộn/sai thứ tự có `eventTime` cũ hơn (hoặc cùng mốc thời gian với `messageId <= lastMessageId`) so với tin mới nhất đã phản ánh trên thông báo hiện có, hệ thống ghi nhận `event_id` đã xử lý nhưng **không tạo thông báo mới và không ghi đè nội dung xem trước của tin mới hơn**.
  - Không thêm migration Flyway mới; metadata gộp (`lastMessageId`, `lastEventTime`, `appliedEventIds`) lưu trong `notifications.target_data` JSONB.

## Đã chốt Phương án A cho xung đột PR #17 (`PO-CHOICE-3` vs `D-08`) — TASK-0119 / 2026-11-19

- **Quyết định chủ dự án ("dùng phương án A")**:
  - **Còn hạn (`now <= deadlineAt`)**: Giữ rào `PO-CHOICE-3` trong `ReturnCaseService.ktvDecideRound2` trả `409 EVIDENCE_REQUEST_IN_PROGRESS` (khớp `UC75 Alt 4a` & Diagram dừng phiên xử lý khi đang chờ bổ sung bằng chứng).
  - **Quá hạn (`now > deadlineAt`)**: Giữ logic `D-08` tự động chuyển `case_evidence_requests` đang `PENDING` sang `CANCELLED` trong cùng transaction khi KTV chốt phán quyết (`"hết hạn thì xét nội dung đã nhận"`).
  - Đã cập nhật đồng bộ `CaseEvidenceRequestPostgresTest` (13/13 PASS), `CaseEvidenceRequestConcurrencyPostgresTest` (`scenarioE` bổ sung đủ quota 1–5 ảnh, 5/5 PASS) và `ReturnCaseServiceTest` (143/143 PASS); toàn bộ CI PostgreSQL 17 `mvnw verify` đạt `Tests run: 1473, Failures: 0, Errors: 0`. Không còn quyết định code chờ trong phạm vi Đợt 1.

## TASK-0090 đã được giao hoàn tất — 2026-10-13

Người dùng yêu cầu hoàn thành toàn bộ năm task rồi tự test; không còn approval pending cho chat/offer/kiểm thử/rollout local. REST polling theo kiến trúc hiện hành; offer cho1 món và optional hạn phản hồi; không tự thêm WebSocket/Redis/full UC83. [Thiết kế](../architecture/CHAT_OFFER_V31_20261013.md). Nghiệm thu provider thực và các UC ngoài phạm vi là công việc tiếp nối riêng, không cản bàn giao năm task.

## Quản lý user đã duyệt — TASK-0088 / 2026-10-12

“Tiếp tục triển khai” đã duyệt đợt 2. Không còn quyết định code chờ trong phạm vi UC67 core, đọc uy tín/nghĩa vụ, account notice/audit; giữ RS-02 không tự khóa theo điểm. Ngừng mềm giữ lịch sử/login; auth legacy cần ACTIVATE riêng. Bù thời gian áp vào hạn phản hồi hồ sơ cũ, không tăng thời hạn cấm. [Thiết kế/rollout](../architecture/ACCOUNT_GOVERNANCE_V30_20261012.md). App DB chưa apply V26–V30; chat/block/offer và full UC74/UC68 tiếp nối. Checkpoint đợt 1 bên dưới là lịch sử.

## Kiểm duyệt và phí đăng — TASK-0087 / 2026-10-12

Chủ dự án đã duyệt Đợt 1 bằng “tiến hành”. Không mở lại chính sách phí cộng dồn/xu đã chốt; implementation dùng snapshot đối chiếu thủ công MANUAL_V27 và ledger hiện có, có label mock. Không còn quyết định code chờ trong phạm vi này. [Thiết kế/rollout](../architecture/MODERATION_LISTING_V27_20261012.md), [Ảnh và kiểm chứng](../../output/phase1-runtime/README.md). Rollout app DB chưa thực hiện; quản lý user/chat/offer ở các đợt 2–4 là phạm vi tiếp nối cần được duyệt, không coi schema có sẵn là API/UI đã hoàn tất.

## F1–F5/F7 đã được duyệt và sửa — TASK-0086 / 2026-10-11

Người dùng duyệt “tiến hành sửa các F khác” và cung cấp Google Web Client ID. Đã triển khai phạm vi audit bằng purpose-bound OTP/grant, Google ID token/nonce/link, V26 credential version và sửa Back Seller; kiểm local/tests đạt. Không còn quyết định code chờ trong phạm vi auth này. [Bàn giao](../../output/auth-fixes-2026-10-11/README.md), [Google setup](../setup/GOOGLE_AUTH.md). Cấu hình origin, Google/Gmail E2E thật và rollout V26 sau backup còn cần thực hiện; đây là việc kiểm/triển khai, không mở lại chính sách đã chốt. UC09 face/eKYC/KTV/full UC67 ngoài lượt này. Các checkpoint dưới đây giữ lịch sử.

## F6 đã được duyệt và sửa — TASK-0085 / 2026-10-11

Người dùng yêu cầu chỉnh sửa sau khi được giải thích Retry-After/CORS. Đã chọn expose header hiện hành và hiển thị countdown, không đổi hợp đồng JSON; kiểm thử/browser fixture đạt. Không còn quyết định chờ cho F6. [Bàn giao](../../output/auth-retry-fix-2026-10-11/README.md); các F1–F5/F7 của audit tiếp tục theo phạm vi được duyệt, không coi lượt này đã triển khai toàn bộ auth.

## Audit auth — TASK-0084 / 2026-10-11

Không mở lại các chính sách đã chốt của UC01–UC04/UC09/UC67. [Audit](../../output/auth-audit-2026-10-11/AUTH_FUNCTIONAL_AUDIT.md) đã hoàn tất; bảy khoảng trống/lỗi và thứ tự sửa được ghi để duyệt triển khai tiếp. Lượt này chỉ kiểm tra, không tự thêm Google/reset/2FA hoặc sửa source UI. Cấu hình SMTP local đã hoàn tất ở TASK-0083; nhận Gmail thật vẫn chưa nghiệm thu. Checkpoint TASK-0082 bên dưới giữ trạng thái lịch sử.

## Auth đợt 1 — TASK-0082 / 2026-10-10

Không còn chờ chọn nghiệp vụ đợt 1: người dùng duyệt email OTP, Buyer/Seller draft và 3.000 xu. Code/kiểm thử/V25 local đã hoàn tất. Local .env chưa có SMTP host/username/password; Gmail thật cần địa chỉ gửi/mật khẩu ứng dụng theo [hướng dẫn](../setup/EMAIL_OTP.md), không gửi secret trong chat. Google/reset/2FA/eKYC/KTV sẽ theo phạm vi đợt 2–3 đã nêu, không coi schema có sẵn là đã triển khai.

## RS-03 đã chốt — TASK-0081 / 2026-10-10

Người dùng chọn 2FA chỉ dành cho Người mua/Người bán; UC09 BR-04 và UC03 bước 3/BR-06 đã đồng bộ native/local/diagram. [Bằng chứng và scope](../requirements/use-cases-83/report-uc01-18/README.md). Không còn chờ quyết định này; các ghi chú đọc ban đầu dưới đây giữ lịch sử.

## Caption báo cáo — TASK-0080 / 2026-10-10

Tên và cách đánh số bảng/hình đã được người dùng chốt theo chương, không còn quyết định chờ trong lượt caption. [Rà hiện trạng](../requirements/use-cases-83/chapter-captions/README.md) ghi UC11 thiếu hai ảnh, Sequence UC07 đang chứa ảnh Activity và danh mục hình/bảng đầu báo cáo còn mẫu. Chưa có yêu cầu thay ảnh UC07; nếu làm lượt thay ảnh phải hỏi ý kiến trước theo quy trình đã chốt. Không dùng lượt sửa caption để suy diễn quyền thay ảnh hoặc sửa nghiệp vụ.

## Câu chữ đặc tả hiện hành — TASK-0075 / 2026-10-10

[REVIEW bộ 83](../requirements/use-cases-83/REVIEW.md) ghi 8 ghi chú đọc mới: trùng mã nhánh UC15, khóa/xóa dưới 80, actor UC09 so với rule 2FA, dấu câu UC17, phản ứng thiếu ở UC63, hai thời điểm UC22, chi tiết chỉ tiêu/định dạng UC78–UC81 và điểm nối cảnh báo AI UC15/UC16. RS-04 đã sửa dấu câu ở bản local. TASK-0079 đã chốt RS-02 thành xem xét khóa tài khoản dưới 80 và bổ sung phản ứng RS-05 của UC63 theo xác nhận người dùng; native/local/diagram đã đồng bộ. Những ghi chú còn lại giữ giải thích theo nguồn. Không mở lại các chính sách đã được nêu rõ; không lấy các mặc định triển khai lịch sử bên dưới thay cho đặc tả hiện hành.

## Report checkpoint — 2026-10-09

- Quyết định báo cáo hiện hành và nguồn tiếp tục được ghi trong [TASK-0065](archive/TASK-0065-report-policy-checkpoint-20261009.md). Phí tin do Người bán trả sau duyệt, phí bổ sung cộng dồn kể cả Admin giữ nguyên biểu phí; điều kiện nhóm thanh toán, trả/hoàn 100% hoặc miễn hoàn do KTV, cửa sổ lấy trả và phạm vi sandbox đã được đồng bộ trong Google Docs.
- [TASK-0067](archive/TASK-0067-simplify-83-use-case-specifications.md) đã rút gọn 83 UC, giảm 17,3% ký tự và bảo toàn tab sao lưu TASK-0066. Đây là mức giảm quan sát được, không phải mục tiêu trang/tỷ lệ bắt buộc.
- [TASK-0068](archive/TASK-0068-database-coverage-83-use-cases.md) đã hoàn thành [phân tích database theo 83 UC](../architecture/DATABASE_COVERAGE_83_USE_CASES_20261009.md), xác nhận live V1–V14 và chỉ rõ các thiếu hụt/12 nhóm mở rộng. Người dùng đã cho phép triển khai; TASK-0069 đã áp dụng V15–V21 với legacy provenance/backup/restore. Không mở lại các chính sách đã chốt; còn cần nối các API/worker theo [bàn giao V21](../architecture/DATABASE_EXPANSION_V21_20261009.md).
- Bảng quyết định dưới đây là baseline triển khai cũ, chưa đối chiếu toàn bộ với báo cáo 83 UC. Không xem trạng thái cũ của DP-03/DP-07/DP-09/DP-10 là bằng chứng người dùng chưa trả lời cho báo cáo; xem checkpoint mới trước khi tiếp tục.

| ID | Quyết định cần chốt | Mặc định tạm thời | Tác động |
|---|---|---|---|
| DP-02 | Thời hạn reservation khi checkout | Cấu hình, chưa chốt giá trị | Commerce, payment, scheduled job |
| DP-03 | Thời hạn Buyer kiểm tra hàng | Cấu hình, chưa chốt giá trị | Fulfillment, complaint, payment |
| DP-04 | Payment sandbox | Adapter nội bộ trước, provider chọn sau | Payment |
| DP-05 | Shipping sandbox | Adapter nội bộ trước, provider chọn sau | Fulfillment |
| DP-07 | Chính sách hoàn hàng | Full-order refund trong MVP | Complaint, fulfillment, payment |
| DP-08 | Giấy phép repository | Chưa tạo LICENSE | Repository governance |
| DP-09 | Mức phí hệ thống, bên chịu phí và min/max | Policy V3 0% để không thu nhầm; Backend hỗ trợ phí Buyer/Seller | Catalog, offer, checkout, payment |
| DP-10 | Giữ cart nhiều sản phẩm hay chỉ mua trực tiếp từ listing/offer | Tạm giữ `carts`/`cart_items`; accepted offer vẫn có thể checkout trực tiếp | Commerce, frontend checkout |

## Resolved

| ID | Quyết định | Ngày |
|---|---|---|
| DP-01 | Access JWT 15 phút + opaque refresh token 30 ngày, HttpOnly, rotate/revoke | 2026-09-19 |
| DP-06 | Cloudinary là media provider duy nhất cho MVP, ẩn sau outbound port | 2026-09-19 |
| DP-11 | Hoàn thiện và kiểm thử core flow trên PostgreSQL trước WebSocket, outbox worker, Redis hoặc tối ưu multi-instance | 2026-09-19 |
