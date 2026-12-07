# Chat, offer và quan hệ chặn

Base `/api/v1/chat`; Bearer/cookie của Buyer/Seller. Server lấy actor từ JWT, kiểm role thực và ownership; KTV/Admin không vào chat khách hàng. ID ngoài phạm vi trả404. API không trả entity hoặc URL media riêng tư.

| Method / path | Hành vi |
|---|---|
| GET `/conversations?query=&page=0&size=20` | Hộp thư của actor, tìm theo tên món đồ, phân trang và unread; mỗi `Conversation` có `partnerName` và `partnerAvatarUrl` (null nếu đối tác chưa có ảnh hoặc tài khoản đã xoá, UI hiện chữ cái đầu). Tin nhắn văn bản/ảnh/video chỉ báo qua unread, không tạo thông báo chung; đề nghị trả giá vẫn tạo `OFFER_PROPOSED`/`OFFER_COUNTERED` (TASK-0140) |
| POST `/conversations` | `{productId,orderId?}`; một conversation/product/buyer/seller, xác minh đơn thuộc actor nếu có |
| GET `/conversations/{id}?before=&size=50` | Product context hiện tại, messages cursor, offers, quota, quyền canSend/canOffer và lý do |
| POST `/conversations/{id}/messages` | `{clientId:UUID,text,replyTo?}`; tối đa2000 ký tự, retry cùng nội dung trả cùng message |
| POST `/conversations/{id}/read` | `{messageId}`; chỉ message trong thread, cursor không giảm, trả204 |
| POST `/conversations/{id}/media` | Multipart clientId/file/caption; JPEG/PNG/WebP hoặc MP4; recheck quyền/quota sau provider I/O |
| GET `/messages/{id}/media` | Bytes xác thực participant, no-store/nosniff;404 ngoài phạm vi,410 hết hạn,503 provider chưa sẵn sàng |
| (TASK-0150) | Khi bật kiểm duyệt ảnh: ảnh mới ở trạng thái chờ quét; người nhận chưa thấy trong danh sách tin, số chưa đọc, xem trước và GET media trả404 cho tới khi agent cho qua (hoặc quá120 giây/agent lỗi). `Message.scanStatus` chỉ trả cho người gửi: `PENDING` (đang kiểm tra) hoặc `BLOCKED` (không hiển thị cho đối tác, đã chuyển KTV); trường khác null |
| POST `/conversations/{id}/offers` | `{clientId,price}`; Buyer gửi đầu tiên, giá nguyên dương cho1 món. Đề nghị đang chờ (nếu có) chuyển `SUPERSEDED`. `expiresAt` cũ được bỏ qua. 429 `OFFER_RATE_LIMITED` khi vượt 10 đề nghị/tài khoản/hội thoại/24 giờ (TASK-0149) |
| POST `/offers/{id}/decision` | `{commandKey,action,expectedVersion,price?}`; ACCEPT/REJECT/COUNTER/WITHDRAW. ACCEPT thay giá đã chấp nhận cũ chưa dùng (`SUPERSEDED_BY_ACCEPT`). 409 `OFFER_SUPERSEDED`/`OFFER_VOIDED`/`OFFER_LISTING_CHANGED`; COUNTER cũng tính vào giới hạn 429 |
| GET `/blocks` | Danh sách tài khoản đang bị người dùng hiện tại (`BUYER` hoặc `SELLER`) chặn kèm `blockScope` (`CHAT`/`PURCHASE`/`ALL`) |
| GET `/blocks/search?query=` | Tên/mã khách hàng (`BUYER`/`SELLER`), ít nhất 2 ký tự; không trả email/staff hoặc chính mình |
| POST `/blocks` | `{buyerId (alias targetUserId),blocked,reason?,blockScope?}`; cho phép cả `BUYER` và `SELLER` (cấm `KTV`/`ADMIN`), `reason≤500`, ghi audit khi thay đổi |

**Hiệu lực đề nghị (TASK-0149, [UC19 cập nhật](../requirements/UC19_OFFER_VALIDITY_UPDATE.md))**: không còn hạn theo thời gian. Trạng thái thêm `SUPERSEDED` (`closedReason` `SUPERSEDED_BY_NEW_OFFER`/`SUPERSEDED_BY_ACCEPT`) và `VOIDED` (`SOLD_OUT`/`LISTING_REMOVED`/`LISTING_CHANGED`); Offer trả thêm `closedAt`, `closedReason`. Chỉ đề nghị còn mở (PENDING hoặc ACCEPTED chưa gắn đơn) mới đổi sang hai trạng thái này. "Tin thay đổi" so `products.content_revision` (sửa nội dung/ảnh), không so `version` (tăng cả khi người khác giữ hàng). Detail hiển thị `VOIDED` ngay khi đọc; sweeper (`OfferExpiryScheduler`, `app.chat.expiry-delay-ms`) ghi DB và gửi `OFFER_VOIDED` cho hai bên. `canOffer` không còn phụ thuộc đề nghị đang chờ. Checkout với offer đã thay/hết hiệu lực trả 409 `OFFER_SUPERSEDED`/`OFFER_VOIDED`/`OFFER_LISTING_CHANGED`; giỏ nhiều món trả issue `OFFER_NO_LONGER_VALID` (BLOCKING).

Offer trả trạng thái, chain parentId, snapshot/version, fee, orderId, allowedActions và canCheckout. UI chỉ hiển thị hành động server cho phép. Một PENDING/thread; counter đóng row cũ và tạo row con trong cùng transaction. Đề nghị cũ có `expiresAt` vẫn chuyển `EXPIRED` theo hạn cũ; đề nghị mới không có hạn. Accept không giữ hàng hoặc đổi giá niêm yết. Snapshot mới đúng buyer/product/version/public revision; một offer dùng cho một order. Giá legacy chưa có snapshot được giữ để đọc, cần đề nghị mới để checkout.

Checkout hiện hành: GET `/api/v1/commerce/checkout/preview?productId=&offerId=&voucherCode=` và POST `/api/v1/commerce/checkout/buy-now` thêm `offerId?`. Preview giữ listedPrice và trả agreedPrice/acceptedOfferId. Retry cùng payload sau thành công trả cùng order; khác payload hoặc order đã CANCELLED/REFUNDED trả409. Không nhận giá/phí do client gửi. Voucher tính trên giá thỏa thuận; lưu listed/agreed/fee snapshot và liên kết conversation-order. Offer/order/outbox/inventory cùng transaction.

SELLER_BUYER_BLOCKED áp dụng 2 chiều (User ↔ User theo `V71`) theo `blockScope`: `CHAT`/`ALL` ngăn chat mới ở cả 2 chiều nhưng vẫn cho chat khi còn đơn/hồ sơ mở của món đồ đó; `PURCHASE`/`ALL` ngăn offer, `BuyNow`, `GroupCheckout`, đồng thời ẩn sản phẩm trên Marketplace/Chi tiết SP và ẩn Hồ sơ Người bán công khai (`404`) ở cả 2 chiều. `Conversation` trả thêm `blockedByMe`, `myBlockScope`, `blockedByPeer` để phân biệt quyền bỏ chặn riêng của từng bên. Hạn chế CHAT của KTV luôn chặn gửi trực tiếp; giữ login, lịch sử, cursor và quyền xử lý hồ sơ chính thức. BUY_ALL không cấm chat. CHAT đơn thuần không vô hiệu hóa giá đã accepted để mua nếu quyền mua còn hợp lệ.

Media: mỗi participant/thread/ngày Asia/Saigon tối đa5 ảnh≤5MB,1 video≤20MB/30s, tổng45MB. Lưu7 ngày; giữ khi có nghĩa vụ/hồ sơ còn mở, grace7 ngày sau kết thúc. Cleanup3AM chỉ quản lý assets CHAT_V31. Legacy/unmanaged không lộ URL cũ và không bị worker tự xóa. Provider I/O ngoài transaction; quota và permission kiểm lại dưới locks. Blob phía UI được thu hồi khi bỏ attachment hoặc đổi actor. Cloudinary dùng authenticated; chưa cấu hình thì local private storage.

Lỗi tiêu biểu: OFFER_COMMAND_CONFLICT/OFFER_VERSION_CONFLICT/OFFER_STATE_CONFLICT/OFFER_LISTING_CHANGED/OFFER_ALREADY_USED/OFFER_CHECKOUT_CONFLICT (409); CHAT_CLIENT_ID_CONFLICT (409); CHAT_MEDIA_QUOTA (429); ACCOUNT_ACTION_RESTRICTED/SELLER_BUYER_BLOCKED (403). UI giữ draft và command key cho retry, đọc lại state khi conflict. Poll list5s/detail2.5s khi tab hiển thị, reconnect khi online; PostgreSQL/outbox là nguồn lịch sử.

[Thiết kế và rollout](../architecture/CHAT_OFFER_V31_20261013.md) · [Kiểm chứng và hướng dẫn test](../../output/phase34-runtime/README.md).
