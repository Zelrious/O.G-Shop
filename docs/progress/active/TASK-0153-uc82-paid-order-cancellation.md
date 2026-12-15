# TASK-0153: Hủy đơn đã thanh toán kèm hoàn tiền và tự hủy khi người bán quá hạn tiếp nhận (UC82/UC83, BR-UC30-04)

- Trạng thái: DONE (đã commit trên nhánh `feat/uc82-paid-order-cancellation`, 2026-12-15)
- Ngày: 2026-12-09
- Nhánh khi làm: `feat/chat-image-moderation` (`4e53d6b`); working tree còn thay đổi chưa commit của TASK-0150/0151/0152 và eKYC — task này không đụng các phần đó.
- Nguồn: lỗi #11 trong `output/qa-2026-12-08/BAO_CAO_TONG_KIEM_THU.md` (git-ignored), tách từ TASK-0152.
- Đã duyệt (2026-12-09): phương án khuyến nghị — hoàn tiền xác nhận giả lập ngay trong transaction; backfill 39 đơn legacy với hạn `GREATEST(paid_at + 2 ngày, lúc migrate + 2 ngày)`; làm luôn nút "Từ chối nhận đơn" cho người bán.

## Phạm vi

1. Người mua hủy đơn `PAID_HELD` (trước khi người bán tiếp nhận) → đơn `CANCELLED`, hoàn tiền + xu đúng một lần, nhả giữ hàng, thông báo.
2. Người bán từ chối nhận đơn `PAID_HELD` (UC30 4a) → cùng luồng.
3. Hệ thống tự hủy đơn `PAID_HELD` quá `seller_accept_due_at` (BR-UC30-04, UC82 1b).
4. Đơn legacy được ghi `seller_accept_due_at = paid_at + 2 ngày`; V77 backfill đơn cũ và thêm index quét.
5. Người bán xác nhận sau hạn → 409 rõ ràng (trước: lỗi trigger DB → 500 với UC83).

Ngoài phạm vi: KTV hủy, hủy sau khi người bán đã tiếp nhận/đang giao, tiền đến sau khi hủy (UC82 7a).

## Kết quả

### Trước / sau

| Tình huống | Trước | Sau |
|---|---|---|
| Người mua hủy đơn `PAID_HELD` | 400 "chỉ hủy được khi chờ thanh toán", tiền nằm trong ký quỹ | `CANCELLED`, hoàn tiền + xu đúng một lần, nhả giữ hàng, UC39 + UC40 |
| Người bán không muốn bán đơn đã trả tiền | Không có lối thoát | Nút "Từ chối nhận đơn" (bắt buộc lý do) → cùng luồng hoàn |
| Người bán quá 2 ngày chưa tiếp nhận | `seller_accept_due_at` được ghi nhưng không ai đọc; đơn legacy còn không có hạn | `OrderExpiryScheduler` hủy + hoàn; đơn legacy có hạn; V77 backfill 39 đơn |
| Người bán xác nhận sau hạn | UC83: lỗi trigger → 500 | 409 có lời giải thích |
| Bấm hủy lặp lại / đồng thời | — | Khóa dòng đơn; lần sau trả "đã hủy trước đó", không hoàn lần hai |

### Cách mã tạo ra kết quả

- `OrderCancellationService.doCancel` khóa đơn (`findByIdForUpdate`), kiểm quyền và trạng thái dưới khóa, ghi `CANCELLED` + `saveAndFlush` (trigger `settlement_operations` chỉ nhận `CANCELLATION` khi đơn đã `CANCELLED`), rồi gọi `OrderCancellationRefundFacade` (payment, `MANDATORY` transaction), nhả hàng, gửi thông báo. Tất cả trong một transaction: lỗi ở bước nào cũng rollback toàn bộ.
- `DefaultOrderCancellationRefundFacade`: legacy → `payments` HELD→REFUNDED; UC83 → mỗi `order_fund_components` một `settlement_operations` (`UC82:CANCEL:{order}:{component}`, tiền mặt `REFUND_BUYER`, trợ giá xu `RETURN_PLATFORM`), xác nhận giả lập `INTERNAL_SIMULATED`; xu → một dòng `CREDIT_REFUND` (`UC82:CANCEL:COIN:{order}`) có hạn D10. `command_key` duy nhất + kiểm tra đã có trước khi ghi là lớp idempotency thứ hai sau khóa đơn.
- Quét quá hạn: `findOverdueSellerAcceptOrderIds` (index V77) lấy tối đa 100 id, mỗi đơn một transaction riêng, kiểm lại `isSellerAcceptOverdue` dưới khóa (người bán vừa tiếp nhận thì bỏ qua), một đơn lỗi không chặn cả lượt.

### File đã đổi

- Backend mới: `payment/application/OrderCancellationRefundFacade.java`, `DefaultOrderCancellationRefundFacade.java`; `commerce/application/OrderCancellationService.java`; `db/migration/V77__seller_accept_deadline.sql`.
- Backend sửa: `OrderEntity` (hạn legacy, `isSellerAcceptOverdue`), `OrderRepository` (truy vấn quét), `OrderManagementService` (hủy PAID_HELD, từ chối, 409 quá hạn, trả `sellerAcceptDueAt`), `OrderManagementDtos`, `OrderController` (`POST /api/v1/commerce/seller/orders/{id}/reject`), `OrderExpiryScheduler`.
- Test: `OrderCancellationServiceTest` (mới, 6), `Uc82PaidOrderCancellationPostgresTest` (mới, 6), `OrderEntityTest` (+2).
- Frontend: `features/orders/types.ts`, `ordersApi.ts`, `SellerOrderDetailView.tsx` (nút + hộp thoại lý do, dòng "Hạn tiếp nhận"), `BuyerOrderDetailView.tsx`, `BuyerOrdersView.tsx`, `Orders.test.tsx` (+1).
- Tài liệu: `docs/modules/commerce.md`, `docs/modules/payment.md`, task này, `STATUS.md`, `BACKLOG.md`.

### Kiểm chứng (2026-12-09)

- Postgres (container tạm pgvector pg17, DB mới, Flyway V1→V77 sạch): `Uc82PaidOrderCancellationPostgresTest` 6/6 — 4 luồng người mua hủy cùng lúc đơn UC83 (đúng số operation/số tiền, 1 dòng xu, giữ hàng RELEASED, `quantity_held` 0, UC39/UC40 mỗi loại 1, đơn cùng nhóm không bị đụng, gọi lại không hoàn thêm); người bán xác nhận đua với người mua hủy (chỉ một bên thắng, trạng thái nhất quán); quét quá hạn đua với 2 lần người mua hủy; legacy xác nhận sau hạn → 409 rồi quét hủy; nhánh âm; người bán từ chối legacy.
- Hồi quy Postgres liên quan: K3OrderNotifications 10, SellerDisbursement 13, GroupPayment 7, GroupPaymentConcurrency 4, RefundSettlement 22, RoundDecisionSettlement 9, LegacyCheckoutPersistence 8, CheckoutIdempotency 7, GroupCheckout 8, PaymentShippingLedger 2, Row65AutoCompleteDisbursement 10, EarlyCompletion 12, Pr3KtvEscrowMonitor 7 — tất cả 0 lỗi.
- Unit backend toàn bộ: 1883 test, 0 lỗi (588 bỏ qua là test Postgres). OrderManagementServiceTest 61/61, OrderCancellationServiceTest 6/6, OrderEntityTest 7/7.
- Frontend: tsc, eslint sạch; vitest 437 đạt / 5 bỏ qua; Orders 24/24.
- App thật trên **bản sao** DB dev (restore vào container tạm, backend cổng 8093; DB dev không bị đụng):
  - V77 lần đầu **hỏng** trên dữ liệu thật: `cannot CREATE INDEX "orders" because it has pending trigger events` (UPDATE kích hoạt trigger deferred, DB test rỗng nên không lộ). Flyway rollback sạch. Đã sửa: tạo index trước UPDATE. Chạy lại: áp V77 thành công, 39/39 đơn legacy `PAID_HELD` có hạn = lúc migrate + 2 ngày, không đơn nào bị hủy ở lần quét đầu.
  - Đơn 1276 (legacy, 233.900 đ + 50.000 xu): người lạ hủy → 403; người mua hủy → 200 "Đã hoàn 233.900 đ… Đã trả 50000 xu"; hủy lần 2 → 200 "đã được hủy trước đó". DB: `payments` REFUNDED 233.900, `reward_ledger` đúng 1 dòng `CREDIT_REFUND` +50.000 (`UC82:CANCEL:COIN:1276`, hết hạn 31/12), sản phẩm 480 về ACTIVE, 2 sự kiện `ORDER_NOTIFICATION`.
  - Đơn 1208: người bán từ chối không lý do → 400 "Vui lòng nhập lý do"; có lý do → 200 hoàn 390.000 đ, lý do lưu "Người bán từ chối nhận đơn: Hàng lỗi khi kiểm tra"; gọi lại → "đã được hủy trước đó"; xác nhận sau đó → 400 (đơn đã CANCELLED). Sản phẩm 510 vẫn SOLD — đúng, vì dữ liệu seed có 4 đơn trên cùng sản phẩm (2 COMPLETED, 1 SHIPPED) nên giữ hàng không thuộc đơn 1208; câu thông báo đã đổi thành "Phần hàng giữ cho đơn đã được nhả" thay vì khẳng định "mở bán lại".
  - Ghi chú công cụ: curl của Git Bash trên Windows gửi chữ có dấu trong `-d` thành `?` (lý do đơn 1276 lưu "Th? h?y…" trên bản sao); gửi body bằng file UTF-8 thì đúng. Không phải lỗi ứng dụng.

### Chưa làm / tiếp theo

- Chưa commit (chờ chủ dự án).
- Ngoài phạm vi: KTV hủy; hủy sau khi đã tiếp nhận/đang giao; tiền đến sau khi đơn đã hủy (UC82 7a).
- Hoàn tiền hiện xác nhận giả lập ngay (`INTERNAL_SIMULATED`); khi nối cổng thật cần bước xác nhận bất đồng bộ.
- Khi áp V77 lên DB dev thật: 39 đơn legacy `PAID_HELD` sẽ có hạn = lúc khởi động backend + 2 ngày; sau đó scheduler sẽ tự hủy + hoàn những đơn người bán chưa tiếp nhận.
