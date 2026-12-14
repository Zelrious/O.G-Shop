# TASK-0150: Kiểm Duyệt Ảnh Chat Bằng Vision AI Agent (Giai Đoạn 1)

- **Mã Task**: TASK-0150
- **PR**: #54 (`feat/chat-image-moderation`)
- **Trạng thái**: Đang hoàn thiện theo review PR #54
- **Phạm vi**: Module `communication` (giai đoạn 1 chỉ kiểm duyệt **ảnh**; video thuộc giai đoạn 2).

## Mục tiêu & Thiết kế

1. **Cổng & Adapter (ADR-MOD-05)**:
   - Port `ChatMediaInspector` tại `application` chỉ nhận `byte[] image` và `String mime` (không gửi ID người dùng/hội thoại), trả về `Verdict(Decision ALLOW/BLOCK/REVIEW, category, confidence, reason)`.
   - 3 adapter tại `infrastructure/agent` dùng `RestClient` (không thêm dependency): `ClaudeChatMediaInspector` (`claude`), `GeminiChatMediaInspector` (`gemini`), `OllamaChatMediaInspector` (`ollama`), dùng chung `InspectionSupport` (thu nhỏ ảnh JPEG/PNG, bỏ EXIF/GPS, structured JSON output, chống prompt injection, timeout ≤ 55s).
   - Mặc định tắt (`CHAT_MEDIA_SCAN_ENABLED=false`). Khi bật mà thiếu provider/API key tương ứng thì backend dừng khởi động (fail-fast).
2. **Trạng thái & Migration V76**:
   - Lưu trạng thái quét trong `messages.media_metadata.scan` (`PENDING`, `CLEAN`, `REVIEW`, `UNSCANNED`, `BLOCKED`, `RELEASED`).
   - `V76__chat_image_scan_queue.sql` chỉ thêm partial index `idx_messages_image_scan_pending` trên `public.messages`.
3. **Luồng xử lý & Chính sách (`ADR-MOD-04`)**:
   - Ảnh mới gửi ở trạng thái `PENDING`, ẩn khỏi người nhận tối đa `120` giây (`SCAN_PENDING_GRACE_SECONDS`); người gửi thấy trạng thái `PENDING`/`BLOCKED` qua `Message.scanStatus`.
   - `ChatMediaScanScheduler` + `ChatMediaScanService`: nhận việc (tx 1) → gọi agent ngoài tx → áp kết quả (tx 2).
   - `ALLOW` + `NONE` → `CLEAN`; `BLOCK` với `confidence >= 0.8` → `BLOCKED` + hồ sơ KTV `HIGH`; `REVIEW`, `BLOCK < 0.8`, hoặc `ALLOW` kèm nhóm vi phạm → `REVIEW` (vẫn giao + hồ sơ KTV `MEDIUM`); lỗi sau 2 lần → `UNSCANNED` (vẫn giao + hồ sơ `LOW` `IMAGE_SCAN_UNAVAILABLE`).
4. **Các điểm hoàn thiện theo Review PR #54**:
   - **Quyết định KTV là cuối cùng**: `syncImageScanAfterDecision` áp dụng cả khi ảnh đang `PENDING`; thứ tự khóa thống nhất `conversations` → `messages`.
   - **Thu hồi ảnh đã tải**: `Messages.revokedIds` + `mergeMessagePage` xóa ảnh bị chặn khỏi cache, giải phóng blob và đóng lightbox.
   - **Xác nhận đọc theo `readMark` & phạm vi trang**: `GET detail` khóa `FOR KEY SHARE` và trả `readMark`; `POST /read` nhận `{messageId, readMark, fromMessageId}`; `unseenImageIds` trả về ảnh giao muộn chưa xác nhận trong trang bất kể `last_read_message_id` đã vượt qua hay chưa; frontend `ConversationWorkspace` chỉ xác nhận ảnh lịch sử khi đã tải xong, lộ ≥ 50% trong ≥ 500 ms.
   - **Bộ lọc KTV**: `KtvChatModerationPage` hỗ trợ lọc đủ 9 nhóm vi phạm ảnh (`IMAGE_*`).

## Ngoài phạm vi (Giai đoạn 2)

- Kiểm duyệt video trong chat.
- Cập nhật tài liệu Báo cáo Google Docs (UC18/UC56).
