# Communication Module

## Ghim và xóa hội thoại ở phía một người — TASK-0160 / V79 / 2026-12-25

- Bảng `public.conversation_user_preferences` (`user_id`, `conversation_id`, `pinned_at`, `cleared_through_message_id`). Không dùng `participant_state` vì `og70_write_view` ghi lại phần tử theo danh sách cột cố định, khóa mới sẽ mất.
- Xóa chỉ đặt mốc `cleared_through_message_id` (đang giữ khóa hội thoại) và bỏ ghim. Danh sách, tổng, số chưa đọc, xem trước và lịch sử của người đó chỉ tính tin sau mốc; đối tác và KTV không bị ảnh hưởng.
- Ghim tối đa 5, tuần tự hóa bằng advisory lock theo người dùng. Hội thoại đã xóa mà chưa có tin mới không ghim được, tránh chiếm suất khi đang ẩn. [API](../api/CHAT_OFFER_API.md)

## Trần giá đề nghị bằng giá niêm yết — TASK-0155 / 2026-12-15

- `OfferService.requireWithinListedPrice`: đề nghị đầu tiên và trả giá khác (COUNTER) cao hơn `listed_price` hiện tại → 400 `OFFER_PRICE_ABOVE_LISTED`; bằng giá niêm yết vẫn nhận. Đề nghị đã gửi trước thay đổi không bị đóng (BR-UC19-08/09).
- `OfferDialog` báo lỗi trước khi gọi máy chủ để người dùng không mất lượt trong giới hạn 10 đề nghị/24 giờ. [Task](../progress/active/TASK-0155-qa-group-b-offer-cap-sold-out.md)

## Tìm kiếm escape ký tự đại diện — TASK-0154 / 2026-12-14

- `ChatRepository.list/count` (tìm hội thoại theo tên tin), `searchBuyers` (người bán tìm người mua để chặn) và `ChatModerationRepository` (KTV lọc hồ sơ vi phạm) escape từ khóa bằng `SqlLikePatterns.escape`; `%`/`_` không còn khớp mọi dòng. PostgreSQL dùng `\` làm ký tự thoát mặc định của LIKE/ILIKE nên SQL không đổi.

## Kiểm duyệt ảnh chat bằng agent — TASK-0150 / 2026-12-07

- Sửa theo review PR #54 (2026-12-08):
  - **Quyết định KTV là cuối cùng.** `syncImageScanAfterDecision` áp cả cho ảnh còn `PENDING`: xác nhận vi phạm → `BLOCKED`, bác → `RELEASED`; ghi `previousStatus`, bỏ `claimedAtMs`. Worker (`ChatMediaScanService.apply`) khóa hội thoại rồi mới khóa tin (cùng thứ tự với các lối KTV), bỏ kết quả agent nếu ảnh không còn `PENDING`. Dữ liệu cũ đã có hồ sơ KTV chốt mà ảnh còn `PENDING` thì áp theo quyết định đó, không mở hồ sơ mới.
  - **Thu hồi ảnh đã tải.** `Messages.revokedIds` (detail, id ảnh đối tác đã bị chặn, tối đa 500) và đối soát theo khoảng id của trang (`messageMerge.ts`). Client xóa tin khỏi bộ nhớ đệm kể cả ở lịch sử đã phân trang; `PrivateAttachment` unmount nên blob được giải phóng và lightbox đóng. Lịch sử ngoài khoảng trang được giữ.
  - **Chưa đọc cho ảnh giao muộn.** `ChatRepository.visibleSince` là thời điểm ảnh hiện cho người nhận: `scan.visibleAt` (giờ DB `clock_timestamp()` ghi khi ảnh chuyển từ PENDING/BLOCKED sang CLEAN/REVIEW/UNSCANNED/RELEASED, lúc đang giữ khóa hội thoại), tự giao sau 120 giây, hoặc `scannedAt`/`decidedAt` với dữ liệu cũ. `unread` tính cả tin có thời điểm này sau `last_read_at` dù id nhỏ hơn cursor.
  - **Xác nhận đọc gắn với lần tải (re-review PR #54).** `detail` gọi `ChatRepository.readSnapshot`: giữ `FOR KEY SHARE` trên hội thoại tới hết transaction rồi lấy `readMark = clock_timestamp()`; danh sách tin và `unread` của response tính tự giao theo đúng mốc này. Các lối làm ảnh hiện ra (agent, KTV) giữ `FOR UPDATE` trên hội thoại, nên hoặc commit trước mốc (ảnh có trong response) hoặc phải chờ và ghi `visibleAt` sau mốc. Vì vậy ảnh có trong response ⇔ `visibleSince ≤ readMark`. `POST /read` nhận `{messageId, readMark}` và đặt `last_read_at = GREATEST(last_read_at, LEAST(readMark, clock_timestamp()))`: xác nhận từ dữ liệu cũ không xóa dấu ảnh giao sau đó; thiếu `readMark` (client cũ) thì chỉ dời cursor (lần đầu ghi `last_read_at = -infinity` để thỏa `ck_conversation_user_state_read_time`). Cursor và `last_read_at` không lùi. `detail` vì thế không còn là transaction read-only.
  - **Xác nhận đọc theo phạm vi trang (review cuối PR #54, 2026-12-09).** Mốc thời gian chưa đủ: ảnh giao lại nằm ngoài 50 tin mới nhất từng bị xóa dấu khi đọc trang mới nhất. Nay `POST /read` nhận thêm `fromMessageId` (thiếu thì lấy trang 50 tin mới nhất tại `readMark`):
    - Chỉ ảnh của đối tác trong `fromMessageId..messageId` của lần tải, hiện ra trước `readMark` và còn hiện, được ghi `media_metadata.recipientSeenAt = visibleSince` (jsonb, không cần migration). Ảnh bị thu hồi rồi giao lại có `visibleSince` mới nên phải xem lại. Ảnh có id lớn hơn cursor cũ nhưng nằm ngoài trang (con trỏ còn đứng trước ảnh, có hơn 50 tin mới hơn) không được ghi: review cuối PR #54 trên `f1fc74f`. Quy tắc áp cho mọi ảnh có trạng thái quét (kể cả ảnh CLEAN giao bình thường bị dồn ngoài trang mới nhất); tin chữ và ảnh không qua quét (`visibleSince` null, tính năng tắt) vẫn theo cursor.
    - `last_read_at` bị chặn trần ngay dưới `visibleSince` sớm nhất của ảnh còn hiện mà người nhận chưa xem, nên ảnh nằm ngoài trang vẫn được tính chưa đọc. `unread` = id > cursor, hoặc `visibleSince > last_read_at` và chưa có `recipientSeenAt` cho lần hiện ra đó. Cursor và `last_read_at` vẫn không lùi; xác nhận trang lịch sử (id nhỏ hơn cursor) không đổi cursor.
    - `detail` trả `messages.unseenIds`: ảnh giao muộn trong trang này người xem chưa xác nhận, bất kể `last_read_message_id` đã vượt qua hay chưa (bao phủ cả trường hợp mở trang lịch sử trước khi `POST /read` của trang mới nhất hoàn tất).
  - **Client gửi xác nhận đọc** (`ConversationWorkspace`):
    - Trang mới nhất (`markRead`), khi đang xem cuối hội thoại và tab hiển thị: có tin mới hơn cursor, hoặc trang có `unseenIds` với `readMark` chưa từng gửi; gửi kèm `fromMessageId` = id nhỏ nhất của lần tải trang mới nhất. Ảnh giao lại ngoài trang không nằm trong `unseenIds` nên không bị xóa dấu và không gây POST lặp mỗi lần làm mới (trước đây điều kiện là `unread > 0`).
    - Trang lịch sử (`ackSeenHistory`): ảnh trong `unseenIds` của trang lịch sử chỉ được xác nhận khi người xem thực sự thấy ảnh: thẻ ảnh đã tải xong, phần nằm trong khung xem ít nhất 50% của min(chiều cao ảnh, chiều cao khung) và giữ như vậy ít nhất 500 ms (tab hiện, hội thoại đang mở; cuộn lướt qua, ẩn tab hoặc đổi hội thoại thì hủy). Ảnh lộ vài px ở mép khung không tính. Sau "Xem tin cũ hơn", vị trí cuộn được khôi phục trong `useLayoutEffect` (trước khi vẽ và trước lần kiểm tra), không dùng `requestAnimationFrame`, nên trang cũ không bao giờ bị xét khi còn tạm nằm ở đầu khung. Mỗi ảnh một lần với `readMark` của chính trang đó và phạm vi đúng ảnh đó. Danh sách chờ được xóa khi đổi hội thoại hoặc tài khoản.
- Mặc định tắt (`CHAT_MEDIA_SCAN_ENABLED=false`). Bật mà chưa có bean `ChatMediaInspector` (nhà cung cấp) thì ứng dụng dừng khởi động. Giai đoạn 1 chỉ ảnh; video, chú thích vẫn như cũ.
- `ChatMediaInspector` (application) là cổng tới agent: nhận bytes ảnh + MIME, trả `Verdict(decision ALLOW/BLOCK/REVIEW, category, confidence, reason)`; không gửi mã người dùng/hội thoại. Category ngoài danh sách quy về `OTHER`, lý do cắt 300 ký tự.
- Trạng thái nằm ở `messages.media_metadata.scan` (không thêm cột vì view `og_compat.messages` và trigger INSTEAD OF liệt kê cột cố định): `PENDING` → `CLEAN` / `REVIEW` / `UNSCANNED` / `BLOCKED`; KTV đổi thành `RELEASED` (bác nghi vấn) hoặc `BLOCKED` (xác nhận vi phạm). **V76** chỉ thêm index một phần `idx_messages_image_scan_pending`.
- Hiển thị: người nhận không thấy ảnh `BLOCKED` và ảnh `PENDING` dưới 120 giây (`ChatRepository.SCAN_PENDING_GRACE_SECONDS`, quá hạn thì vẫn giao để worker dừng không làm mất tin) ở danh sách tin (`visibleMessages`), số chưa đọc, xem trước và API tải tệp (404). Biểu thức SQL dùng `COALESCE` để ảnh không có trạng thái quét không bị loại. Người gửi nhận `Message.scanStatus` = `PENDING`/`BLOCKED`.
- `ChatMediaScanScheduler` (mỗi `poll-ms`, 20 ảnh/lượt) gọi `ChatMediaScanService.scan`: transaction 1 nhận việc (`attempts`+1, `claimedAtMs`), gọi agent ngoài transaction, transaction 2 chỉ ghi khi vẫn `PENDING` và đúng lượt nhận (lượt quá 60 giây bị worker khác thay). ALLOW → `CLEAN`; BLOCK ≥ `block-threshold` (0,8) → `BLOCKED` + hồ sơ KTV HIGH; REVIEW/BLOCK yếu → `REVIEW` (vẫn giao) + hồ sơ MEDIUM; lỗi → thử lại, hết `max-attempts` (2) → `UNSCANNED` (vẫn giao) + hồ sơ `IMAGE_SCAN_UNAVAILABLE` LOW.
- Hồ sơ dùng `chat_moderation_reports` có sẵn: `flagged_message_id` = tin ảnh (giữ media làm bằng chứng, KTV xem ảnh), `violation_type` = `IMAGE_<CATEGORY>`, `context_snippet` ghi `source=AUTO_IMAGE_SCAN`, `channel=IMAGE_CONTENT`. `KtvChatModerationService` (quyết định đơn, gắn cờ thủ công, xử lý hàng loạt) gọi `ChatModerationRepository.syncImageScanAfterDecision`.
- Agent Claude: `infrastructure/agent/ClaudeChatMediaInspector`, bật khi `CHAT_MEDIA_SCAN_PROVIDER=claude`. Gọi `POST /v1/messages` bằng `RestClient` (không thêm dependency), header `x-api-key` + `anthropic-version: 2026-10-21`. Thiếu `ANTHROPIC_API_KEY` thì dừng khởi động.
  - Ảnh JPEG/PNG được thu nhỏ cạnh dài về 1568 px và mã hóa lại JPEG (bỏ EXIF/GPS, nền trắng cho ảnh trong suốt); WebP gửi nguyên bản (JDK không giải mã được), tối đa 5 MB.
  - Kết luận lấy qua structured output (`output_config.format` JSON schema: decision/category/confidence/reason). `stop_reason=refusal` → `REVIEW` (giao + KTV); HTTP lỗi, hết giờ, `max_tokens`, JSON sai → exception (thử lại rồi `UNSCANNED`). Exception không chứa khóa, ảnh hay thân phản hồi.
  - Cấu hình `app.chat.media-scan.claude.*`: `CHAT_MEDIA_SCAN_CLAUDE_MODEL` (`claude-opus-5-5`), `_EFFORT` (`low`), `_FALLBACKS` (`default`: fallback phía máy chủ khi mô hình từ chối; bỏ qua với Haiku), `_MAX_TOKENS` (4096), `_MAX_DIMENSION` (1568), `_CONNECT_TIMEOUT` (5s), `_READ_TIMEOUT` (40s, phải ≤ 55s vì lượt nhận hết hạn sau 60s), `_BASE_URL`.
- Phần dùng chung `infrastructure/agent/InspectionSupport`: prompt chính sách, tiền xử lý ảnh, đọc JSON kết luận (chịu được khối ```json), `MediaInspectionException`, HTTP client có read-timeout ≤ 55s.
- Agent Gemini `GeminiChatMediaInspector` (`CHAT_MEDIA_SCAN_PROVIDER=gemini`, khóa `GEMINI_API_KEY` qua header `x-goog-api-key`, mặc định `gemini-3.5-flash`): `generateContent` + `responseSchema`; bỏ phần `thought`; `promptFeedback.blockReason` hoặc `finishReason` an toàn (SAFETY, IMAGE_SAFETY…) → `REVIEW`; `MAX_TOKENS`/HTTP lỗi → exception. Gói miễn phí: Google có thể dùng dữ liệu → chỉ ảnh mẫu.
- Kết luận ALLOW nhưng category khác `NONE` (tự mâu thuẫn, gặp ở mô hình nhỏ) được xử lý như REVIEW: vẫn giao + hồ sơ KTV MEDIUM, `scan.adjusted=ALLOW_WITH_VIOLATION_CATEGORY`.
- Agent Ollama `OllamaChatMediaInspector` (`CHAT_MEDIA_SCAN_PROVIDER=ollama`, mặc định `http://localhost:11434`, `gemma3:4b`, ảnh thu nhỏ 1024 px, `temperature` 0, `keep_alive` 30m): `/api/chat` + `format` JSON schema; `done_reason` khác `stop` → exception. Không cần khóa, ảnh không rời máy.
- Chưa có: quét video. [Task](../progress/active/TASK-0150-chat-image-moderation-agent.md)


## Hiệu lực đề nghị giá không theo thời gian — TASK-0149 / 2026-12-07

- Yêu cầu: [UC19_OFFER_VALIDITY_UPDATE.md](../requirements/UC19_OFFER_VALIDITY_UPDATE.md) (BR-UC19-07…14, đã duyệt). Đề nghị không còn hạn; trạng thái mới `SUPERSEDED`, `VOIDED` kèm `closed_at`/`closed_reason`.
- **V75**: cột `offers.product_content_revision`, `closed_at`, `closed_reason`; vá validator `og25_validate_existing_row` (mẫu V41); thay `og31_guard_offer_command` (so `content_revision`, cho PENDING/ACCEPTED chưa có đơn → SUPERSEDED/VOIDED, lý do khớp trạng thái, `closed_*` bất biến) và `og31_guard_offer_checkout`; điền snapshot cho đề nghị cũ còn mở khi bản công khai chưa đổi; gom tối đa 1 giá ACCEPTED chưa dùng mỗi hội thoại.
- `OfferRepository.Stored`: `open()`, `matches(product)` (content_revision, dữ liệu cũ so version), `voidReason(product)` dùng chung cho `OfferService`, `ChatService.detail` và `DefaultNegotiatedCheckoutFacade`.
- `OfferService.propose`: đóng VOIDED đề nghị hết hiệu lực, kiểm giới hạn 10/24 giờ (429 `OFFER_RATE_LIMITED`), thay đề nghị đang chờ (`SUPERSEDED_BY_NEW_OFFER`), bỏ qua `expiresAt`. `decide`: lỗi riêng `OFFER_SUPERSEDED`/`OFFER_VOIDED`; ACCEPT thay giá ACCEPTED cũ chưa dùng (`SUPERSEDED_BY_ACCEPT`); COUNTER tính vào giới hạn.
- `OfferExpiryScheduler`: ngoài hạn cũ, quét hội thoại có đề nghị còn mở (con trỏ 200/lô), kiểm không khóa rồi mới khóa để đóng VOIDED (`SOLD_OUT`, `LISTING_REMOVED`, `LISTING_CHANGED`) và gửi `OFFER_VOIDED` cho hai bên. Trạng thái SOLD do trigger SQL đặt nên không có hook Java; sweeper là đường ghi chính, detail hiển thị VOIDED ngay khi đọc.
- Catalog facade `Product` thêm `contentRevision`. Giỏ nhiều món báo `OFFER_NO_LONGER_VALID` (BLOCKING) thay vì lặng lẽ dùng giá niêm yết. Frontend: nhãn/lý do mới, hộp thoại báo thay đề nghị đang chờ, bỏ dòng hạn phản hồi; checkout một món gặp offerId cũ thì báo và tải lại giá hiện hành. [Task](../progress/active/TASK-0149-offer-validity-without-expiry.md)

## Sửa 4 lỗi ưu tiên của chat — TASK-0148 / 2026-12-07

- Cấm chat do KTV (`chat_restricted_until`) chặn cả gửi đề nghị giá: `OfferService.propose` gọi `requireSending`; `canOffer` chỉ true khi `canSend`.
- Chú thích ảnh/video qua cùng bộ quét với tin văn bản: `ChatService.priorModerationBlock` + `screenText` dùng chung cho `send` và `ChatMediaService.send`; hồ sơ KTV được commit trước khi trả 403, tệp chưa tải lên kho. `context_snippet` ghi `channel` (`TEXT`/`IMAGE_CAPTION`/`VIDEO_CAPTION`).
- Cửa sổ trượt chống rải SĐT chỉ ghép trọn các tin "mảnh số" (chữ số ≥ chữ cái hoặc ≤ 4 chữ cái, tối đa 10 tin) và phải khớp trọn `(84|0)?[35789]\d{8}` hoặc `\d{10,11}`; năm, mã máy, mã đơn trong tin thường không còn cộng dồn thành "SĐT".
- Media có hồ sơ `chat_moderation_reports` đang chờ hoặc mới xử lý ≤ 7 ngày được giữ (`ChatRepository.hasModerationHold` trong `retained`).
- Lưu ý: code hiện tại CHẶN hẳn tin nghi vi phạm (403 + hồ sơ KTV), không lưu bản che `***` và không tự khóa chat 90 ngày như mô tả ở TASK-0115/0116 bên dưới. [Task](../progress/active/TASK-0148-chat-priority-fixes.md)

## Tín hiệu trả giá cho gợi ý UC14 — TASK-0142 / 2026-12-06

- `NegotiatedCheckoutFacade.findOfferedProductsForBuyer(buyerId, since)` → `ChatRepository.offeredProductsForBuyer`: món Buyer đã chủ động gửi đề nghị (`offers.proposer_id = buyer`) kèm thời điểm gần nhất, tối đa 50. Chỉ đọc, không đổi luồng trả giá.

## Ảnh đại diện trong chat và bỏ thông báo chung cho tin nhắn — TASK-0140 / 2026-12-06

- `ChatDtos.Conversation` thêm `partnerAvatarUrl`, lấy qua `ConversationIdentityFacade.avatarUrl` (module identity; null nếu chưa có ảnh/đã xoá). Frontend dùng `ChatAvatar` cho danh sách hội thoại, tiêu đề khung chat và chuông tin nhắn; chỉ nhận URL `https://`, ảnh lỗi thì quay về chữ cái đầu.
- `ChatService.send` và `ChatMediaService` không còn gọi `notifyMessage`: văn bản/ảnh/video chỉ báo qua unread của hội thoại. `OfferService` vẫn gửi `OFFER_PROPOSED`/`OFFER_COUNTERED` vào thông báo chung. Logic gộp 5 phút (Q3) trong `NotificationRepository` giữ cho sự kiện cũ còn trong outbox.

## Chặn 2 Chiều (`User ↔ User`) Theo 3 Mức Tách Biệt Với Tố Cáo — TASK-0128 / V71 / 2026-12-01

- **Database (`V71__bidirectional_user_blocks.sql`)**: giữ bảng `public.seller_buyer_blocks` (`(seller_id, buyer_id)` tương thích `og_compat` và `og70_*`), mở rộng ngữ nghĩa 2 chiều (`seller_id` = người chặn, `buyer_id` = người bị chặn, cho phép cả `BUYER` & `SELLER`, cấm `KTV`/`ADMIN` và tự chặn), thêm partial index `idx_seller_buyer_blocks_buyer_active`, và cập nhật 5 hàm trigger/guard (`og31_guard_block`, `og31_chat_permission`, `og31_guard_blocked_order`, `og31_guard_offer_command`, `og_guard_new_transaction` & `og70_row_inventory_reservations_og_guard_new_transaction`) kiểm tra cả 2 chiều theo đúng `block_scope`, giữ nguyên ngoại lệ đơn/case cũ đang mở.
- **Backend**: `ChatRepository` tách truy vấn 1 chiều (`ownBlockScope`) khỏi kiểm tra hiệu lực 2 chiều (`blocked`, `blockedForChat`, `blockedForPurchase`, `purchaseBlockedSellerIdsForBuyer`); `ChatService` mở `/api/v1/chat/blocks/**` cho cả `BUYER` và `SELLER`, bảo đảm 2 chiều chặn độc lập (bên này bỏ chặn không xóa lệnh chặn bên kia); `ChatDtos.Conversation` bổ sung `blockedByMe`, `myBlockScope`, `blockedByPeer` (tương thích ngược) và `@JsonAlias("targetUserId")` cho `BlockInput`; `NegotiatedCheckoutFacade` thêm `isPurchaseBlockedBetween` phục vụ module `platform`.
- **Frontend**: thêm route `/blocked` cho cả `BUYER` & `SELLER` (giữ `/seller/blocked` làm alias); cập nhật `BlockedBuyersPage.tsx` và `ConversationWorkspace.tsx` cho phép cả 2 vai trò chặn/đổi mức/bỏ chặn đúng `partnerId`, phân biệt `blockedByMe` vs `blockedByPeer` và tách bạch hoàn toàn với nút **Báo cáo** gửi KTV.
- **Tài liệu yêu cầu**: [UC10_BIDIRECTIONAL_USER_BLOCK_UPDATE.md](../requirements/UC10_BIDIRECTIONAL_USER_BLOCK_UPDATE.md).

## Mở Rộng UC10 — Chặn Người Mua Theo Mức (Tin Nhắn / Mua Hàng / Cả Hai) — TASK-0127 / 2026-11-24

- **Mở rộng ngoài đặc tả gốc UC10 (đã được chủ dự án phê duyệt)**: Flyway `V59__seller_buyer_block_scopes.sql` thêm cột `block_scope` (`CHAT` / `PURCHASE` / `ALL`, mặc định `ALL`) vào `public.seller_buyer_blocks` và đồng bộ 3 trigger/function guard từ `V31` (`og31_chat_permission`, `og31_guard_blocked_order`, `og31_guard_offer_command`).
- **Backend**: `ChatRepository` tách `blockedForChat` (`CHAT`/`ALL`) và `blockedForPurchase` (`PURCHASE`/`ALL`); `ChatService` và `DefaultNegotiatedCheckoutFacade` kiểm tra đúng phạm vi chặn và cho phép đổi mức chặn trực tiếp.
- **Frontend**: `BlockedBuyersPage.tsx` và `ConversationWorkspace.tsx` cho phép Người bán chọn/đổi mức chặn (`Chặn tin nhắn`, `Chặn mua hàng`, `Chặn cả tin nhắn & mua hàng`) kèm nút **Chặn** nhanh ngay trên header khung chat.

## Khóa Quyền Riêng Tư Kiểm Duyệt Tin Nhắn KTV & Báo Cáo Tin Nhắn Từ Người Dùng — TASK-0126 / 2026-11-24

- **Phạm vi truy cập KTV tối thiểu**: `ChatModerationRepository.getConversationChunkForKtv` sử dụng `INNER JOIN public.chat_moderation_reports` để chỉ trả về các tin nhắn bị hệ thống tự động phát hiện (`reporter_id IS NULL`, `reportSource = "SYSTEM_AUTO"`) hoặc do người dùng chủ động báo cáo (`reporter_id IS NOT NULL`, `reportSource = "USER_REPORTED"`). Không còn trả `context_snippet` chứa các tin nhắn bình thường xung quanh; `KtvChatModerationService.readMessageMedia` chặn `403 MEDIA_ACCESS_DENIED` đối với media của tin nhắn không có hồ sơ báo cáo/gắn cờ.
- **Báo cáo tin nhắn chủ động từ người dùng**: Bổ sung `POST /api/v1/chat/conversations/{conversationId}/messages/{messageId}/report` (`ChatController`, `ChatService.reportMessage`, `ChatRepository.hasActiveUserReport`) chặn tự báo cáo (`400 CANNOT_REPORT_OWN_MESSAGE`), xử lý idempotent khi báo cáo lặp (`ALREADY_REPORTED`), gắn nút **Báo cáo** trên từng tin nhắn đối tác trong `ConversationWorkspace.tsx`.
- **Giao diện KTV**: `KtvChatModerationPage.tsx` hiển thị banner chế độ bảo mật, nhãn nguồn phát hiện (`Hệ thống quét` / `Người dùng báo cáo`), hỗ trợ lọc `USER_REPORTED` và ẩn phân trang toàn bộ hội thoại khi không còn trang.

## Kiểm Duyệt Bảo Mật Tin Nhắn Đa Tầng và Điều Phối KTV — TASK-0116 / 2026-11-08

- `V38__chat_moderation_reports.sql`: Bảng `chat_moderation_reports` hỗ trợ hàng đợi KTV (UC56) và lưu vết quyết định xử phạt (UC74).
- `TextModerator`: Bổ sung 4 nhóm vi phạm: `POLITICAL_SUBVERSIVE` (CRITICAL), `HATE_SPEECH_REGIONAL` (HIGH), `HARASSMENT_THREAT` (HIGH), `OFFENSIVE_PROFANITY` (LOW). Phân cấp độ ưu tiên nghiêm trọng, ranh giới từ chặt chẽ chống dương tính giả.
- `ChatService`: Chặn đứng vi phạm `CRITICAL` và khóa chat khẩn cấp 90 ngày; che `***` và tự động trích xuất JSON 5 tin nhắn ngữ cảnh đưa vào ticket KTV khi vi phạm `HIGH` hoặc tái phạm rải SĐT; chặn người dùng đang bị cấm chat (`chat_restricted_until`) với lỗi 403 `CHAT_RESTRICTED`.
- `KtvChatModerationService` & `KtvChatModerationController`: Cung cấp API hàng đợi KTV (`/api/v1/ktv/chat-moderation/**`) thực thi 4 mức chế tài UC74 (`DISMISS`, `WARN`, `RESTRICT_CHAT`, `LOCK_ACCOUNT`) đồng bộ trừ điểm uy tín qua `og_compat.penalty_ledger`.
- `KtvChatModerationPage`: Giao diện KTV Split-View 2 cột, xem ngữ cảnh hội thoại bong bóng chat, modal xử phạt UC74, tích hợp Sidebar `KtvLayoutShell.tsx` kèm badge đếm số lượng vi phạm.
- Kiểm chứng: 32/32 `TextModeratorTest` passed (< 0.5ms/tin trên CPU), 52 frontend test files (268/268 tests passed, 100%), typecheck 0 lỗi.

## Kiểm Duyệt Tin Nhắn Văn Bản và Chống Rò Rỉ Giao Dịch — TASK-0115 / 2026-11-07

- `V37__chat_moderation.sql`: Thêm `chat_violation_score` và `chat_restricted_until` vào bảng `users`; tạo bảng lưu vết `chat_moderation_logs` ghi nhận vi phạm kiểm duyệt (SĐT, nền tảng ngoài, chuyển tiền riêng).
- `TextModerator`: Triển khai pipeline chuẩn hóa Zero-Trust (lọc zero-width bytes, NFKC, homoglyphs O/0, l/1, S/5, B/8, số đếm tiếng Việt và từ lóng ngoại sàn). Tích hợp cửa sổ trượt In-Memory 10 tin gần nhất bắt chiêu trò rải SĐT qua nhiều tin nhắn ngắn liên tiếp (TC08–TC10), kèm bộ lọc chống dương tính giả (Anti-False-Positive Filter) triệt tiêu việc bắt nhầm mặc cả giá ("fix 500k") và kích thước sản phẩm.
- `ChatService`: Tự động che nội dung vi phạm bằng `***` (Data Masking) trước khi lưu CSDL, ghi nhận log và tăng điểm vi phạm cho người gửi, trả metadata `moderationStatus: "MASKED"`.
- `ConversationWorkspace`: Tự động hiển thị Banner Cảnh Báo An Toàn ở đầu khung chat với icon khiên bảo vệ (outline stroke SVG) và nhãn `[Đã ẩn thông tin liên hệ]` bên cạnh tin nhắn bị che, tương thích 100% Dark/Light mode.
- Kiểm chứng: 9/9 `TextModeratorTest` passed (0.054s), 712 backend tests passed, 266/266 frontend tests passed, frontend build đạt.

## Cung cấp Giá Thương lượng đã Chấp thuận — TASK-0099 / 2026-10-20

- `OfferRepository`: Bổ sung `activeAcceptedOffersForBuyer(long buyerId)` lọc các offer có `status = 'ACCEPTED'`, chưa tạo đơn (`NOT EXISTS order_items`), theo thứ tự mới nhất.
- `NegotiatedCheckoutFacade`: Thêm `findActiveAcceptedOffersForBuyer(long actor)` trả về `Map<Long, Agreement>`.
- `DefaultNegotiatedCheckoutFacade`: Xác thực tính hợp lệ qua `eligible()` (kiểm tra tồn tại tài khoản, quan hệ chặn, snapshot listing version/revision không đổi, sản phẩm còn hàng).
- `ConversationWorkspace`: Widget thông tin sản phẩm trên thanh header hội thoại hiển thị trực tiếp giá đã thỏa thuận, gạch ngang giá niêm yết và nút "Mua ngay" dẫn trực tiếp đến checkout.

## Hộp thư gọn — TASK-0092 / 2026-10-13

MessagesPage truyền returnTo hợp lệ vào toolbar chung của ConversationWorkspace. Bỏ eyebrow/mô tả/H1 lớn; giữ H1 cho screen reader, return/connection/blocked. Inbox root100dvh và main/workspace flex/min-height0 giữ composer trong màn hình; mobile connection chỉ hiển thị khi lỗi/offline. Compact dock và send/read/draft/owner authority không đổi.21 regression chat/theme/footer, full lint/build và browser fixture đạt; [ảnh/geometry](../../output/ui-0092/README.md).

## Chat nhanh — TASK-0091 / 2026-10-13

MessageBell riêng và ChatDock desktop/mobile inbox; ConversationWorkspace dùng chung giữ draft/tệp/clientId retry và pending-send theo owner. Đổi tài khoản/quyền xóa memory; thu nhỏ dừng detail polling/read. Sản phẩm/đơn/notification mở đúng hội thoại. Giữ REST/private media/permission/offer authority V31, không đổi backend. Frontend183/39, full lint/build và browser fixture đạt; [bằng chứng/giới hạn](../../output/ui-0091/README.md).

## Chat/offer V31 — TASK-0090 / 2026-10-13

Communication đã triển khai UC18/UC19/UC10 và nguồn notices UC47/59/60: REST thread/message/media/cursor/block/offer, expiry/cleanup, snapshot single-use nối checkout. Desktop/mobile inbox và authority từ server. PostgreSQL/history/outbox là nguồn bền vững; polling visible/reconnect. WebSocket/Redis là phần mở rộng sau khi có nhu cầu.

[API](../api/CHAT_OFFER_API.md), [thiết kế/rollout](../architecture/CHAT_OFFER_V31_20261013.md), [test guide/ảnh](../../output/phase34-runtime/README.md). Năm task marketplace hoàn tất trong phạm vi hiện hành; app DB V31/47 bảng, backup/preservation150 nguồn đạt, runtime5174/8080 sẵn sàng. Các checkpoint dưới giữ lịch sử.

## Diagram báo cáo — TASK-0081 / 2026-10-10

[UC01–UC18 đã có 36 ảnh kiểm nguồn/native/PDF](../requirements/use-cases-83/report-uc01-18/README.md), gồm UC18, quyền gửi và nhánh lỗi giữ bản soạn. Thay 34 ảnh được duyệt và thêm hai ảnh UC11, giữ Hình 3.3–3.38 và ảnh ngoài phạm vi. 2FA chỉ dành cho Người mua/Người bán theo quyết định người dùng. Đây là cập nhật yêu cầu/diagram; không nâng trạng thái code/schema/nghiệm thu module.

## Report diagrams — TASK-0079 / 2026-10-10

[UC19–UC83 đã có đủ 130 Activity/Sequence trong báo cáo](../requirements/use-cases-83/report-from-uc19/README.md), kiểm native/PDF trọn trang. RS-02/RS-05 được chốt và đồng bộ theo xác nhận người dùng; chuẩn Activity/Sequence gọn được giữ. Đây là tài liệu, không nâng trạng thái code/database/nghiệm thu module.

## Diagram presentation — TASK-0077 / 2026-10-10

Mã Activity/Sequence hiện dùng [cách trình bày gọn](../requirements/use-cases-83/diagram-presentation/README.md): bỏ legend khỏi ảnh, rút nhãn và giữ đủ đường đi theo đặc tả. Kiểm nguồn/1.000 đường đi và render 166 PNG đạt; ảnh UC79–UC83 đã kiểm trọn một trang trên PDF. Đây là cập nhật trình bày tài liệu.

## Current use-case documents — TASK-0075 / 2026-10-10

[Bộ 83 đặc tả/166 Activity–Sequence](../requirements/use-cases-83/README.md) đã đọc lại trực tiếp báo cáo và viết theo 830 trường hiện hành; [rà soát](../requirements/use-cases-83/REVIEW.md) ghi các điểm nguồn cần làm rõ. UC18/UC19 và UC34–UC60 giữ trao đổi, thương lượng, thông báo theo sự kiện/quyền nhận; UC57/UC58 đã có nội dung trong nguồn mới. Đây là yêu cầu và diagram ở mức yêu cầu; trạng thái code/schema/nghiệm thu của module không được nâng từ kết quả tài liệu. [Bàn giao](../handoff/USE_CASE_83_AGENT_HANDOFF.md).

## Database report — TASK-0072 / 2026-10-09

[TASK-0072](../progress/archive/TASK-0072-database-design-report.md) đã điền chương bảng database trong báo cáo Google Docs theo schema V23: danh sách 48 bảng và 48 bảng chi tiết/907 trường, giữ mẫu native và kiểm tra căn lề, ghim tiêu đề, căn giữa chiều dọc. Đây là cập nhật tài liệu; trạng thái triển khai module vẫn theo code/kiểm thử. PDF/HTML export bị từ chối 403, chưa kiểm bố cục trang.

## Public policies — TASK-0071 / 2026-10-09

[TASK-0071](../progress/archive/TASK-0071-public-use-case-policies-and-coins.md) sửa UC18–UC19/UC47/UC56: chat, thương lượng và quyền đối tác được viết theo thao tác sử dụng; dấu hiệu chat chưa phải vi phạm. KTV xác nhận ngôn từ không phù hợp trừ 3–5 uy tín, cấm chat 1 tuần–3 tháng theo mốc tuần hoặc cấm tài khoản nếu nặng. Giữ lịch sử và phản hồi hồ sơ chính thức của đơn cũ. Báo cáo đã đọc lại, chưa triển khai chính sách mới vào code/V23.

## Database consolidation — TASK-0070 / V23

3 bảng: conversations/messages/offers; participant state và media quota lưu trên conversations. Order conversation links lưu trên orders và conversation_id của order_items. Không bỏ lịch sử thương lượng hay quyền của hai bên.

Local og_shop đã migrate/validate V23: 48 bảng nghiệp vụ, 49 gồm Flyway history; 104 nguồn khớp fingerprint trước/sau. Backend entity/join-table dùng schema og_compat. 252 tests: 251 pass, 1 Windows symlink skip; 33 expansion PostgreSQL pass. [Bàn giao V22](../architecture/DATABASE_CONSOLIDATION_V22_20261009.md), [dictionary 48 bảng](../../database/docs/DATABASE_TABLE_DICTIONARY_V22.md). API/UI/worker canonical còn cần nối; checkpoint V21/baseline dưới đây là lịch sử.

V22 tạo cấu trúc 48 bảng; V23 đã căn bộ đếm ID qua mọi loại dòng, kiểm thử tạo mới profile/legacy verification/voucher/payment sau populated upgrade đạt. Trạng thái runtime hiện hành là V23.

## Database expansion — TASK-0069 / V21

V17/V20 tái dùng conversations/messages/offers, thêm conversation_order_links, kiểm tra accepted offer đúng parties/product và blocks theo tài khoản. API chat và lifecycle media cho nghĩa vụ cũ còn cần nối service. [Bàn giao và ma trận 83 UC](../architecture/DATABASE_EXPANSION_V21_20261009.md). Local og_shop V1–V21 đã migrate/validate; 249 tests, 0 failures/errors, 1 Windows symlink skip; 30 expansion PostgreSQL tests đạt. Đây là nền database và mapping tương thích, chưa nghiệm thu các API/UI mới. Phần Database review và trạng thái baseline cũ bên dưới ghi tình trạng trước TASK-0069.


## Database review — 2026-10-09

Theo [bản rà soát 83 UC](../architecture/DATABASE_COVERAGE_83_USE_CASES_20261009.md), UC18–UC19/UC47/UC56 tái dùng participant/message dedup/offer chain; cần link đơn, snapshot lượng, kiểm tra offer đúng buyer/product và quyền trao đổi nghĩa vụ cũ khi chặn. Media hold chỉ từ hồ sơ chính thức, chat không tự giữ tiền. Chưa triển khai; trạng thái bên dưới là baseline trước rà soát.

- Status: IMPLEMENTED / VERIFIED local UC18, UC19, UC10 (baseline UC-05/UC-06 dưới là lịch sử)
- Requirements: UC-05, UC-06
- Completion: UC18/UC19/UC10 đã nối và kiểm local; các UC ngoài phạm vi không tự nâng trạng thái
- Last reviewed: 2026-09-17

## Purpose and scope

Quản lý conversation giữa Buyer/Seller, message realtime và offer cho một Product.

## Out of scope

Reservation, checkout, payment và quyết định khiếu nại.

## Owned paths

- `backend/src/main/java/com/oldbutgold/shop/modules/communication/`
- `frontend/src/features/chat-offer/` khi được tạo
- Flyway tables Conversation, Message, Offer

## Dependencies

- Identity cho participant.
- Catalog cho Product và giá niêm yết.
- Platform cho notification.

## Security invariants

- Chỉ participant được xem conversation.
- Offer không giữ hàng.
- Message/evidence riêng tư không dùng public URL dài hạn.
- Message sender và offer proposer/responder phải có row `(conversation_id, user_id)` trong `conversation_user_state`.
- `client_message_id` idempotent trong một conversation; retry không được sinh message thứ hai.
- Mỗi conversation chỉ có một offer `PENDING`; counter-offer tạo row mới và trỏ `parent_offer_id`; đề nghị mới thay đề nghị đang chờ (`SUPERSEDED`, TASK-0149).
- Redis/PubSub không phải nguồn lịch sử chat; PostgreSQL và outbox là biên bền vững.

## Completed tasks

- [x] Tạo package boundary và tài liệu module.
- [x] V3 chuẩn hóa conversation product snapshot, read cursor, message idempotency và multi-round offer chain.

## Remaining tasks

- [x] Thiết kế offer state machine ở database (`PENDING/ACCEPTED/REJECTED/COUNTERED/WITHDRAWN/EXPIRED`).
- [x] Triển khai REST tạo/lấy conversation, lịch sử cursor, gửi message và read cursor.
- [x] Triển khai offer/counter-offer/reject/withdraw/accept trong transaction.
- [x] Kết nối frontend chat/offer cơ bản bằng REST hoặc polling.
- [x] Kiểm thử participant access, idempotency, transition và accept đồng thời.
- [ ] Chỉ sau khi các mục trên đạt: bổ sung WebSocket single-instance và chốt authentication/reconnect.
- [ ] Chỉ bổ sung Redis cache/Pub/Sub khi có số đo hoặc yêu cầu multi-instance.

## Expected changes

Ưu tiên REST history, application services và frontend conversation state để hoàn thiện hành vi nghiệp vụ. WebSocket là lớp realtime tiếp theo; Redis là lớp tối ưu sau cùng và không phải nguồn dữ liệu hay điều kiện để chat hoạt động.
