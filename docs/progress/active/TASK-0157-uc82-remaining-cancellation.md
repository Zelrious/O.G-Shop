# TASK-0157: Phần còn lại của UC82 — giao thất bại, hủy sau tiếp nhận, KTV hủy

- Trạng thái: DONE (chưa commit, nhánh `feat/uc82-cancellation-remaining` tạo từ TASK-0153, 2026-12-15)
- Ngày: 2026-12-15
- Nhánh: `feat/uc82-cancellation-remaining` (trên `feat/uc82-paid-order-cancellation` = TASK-0153)
- Nguồn: rà soát 83 UC ngày 2026-12-15; chủ dự án duyệt kế hoạch.

## Quyết định của chủ dự án (2026-12-15)

1. Giao thất bại sau khi ĐVVC đã lấy hàng: **hoàn cả phí ship** cho Người mua (sàn chịu phí GHN mô phỏng).
2. Tồn kho khi hủy sau tiếp nhận: hàng **chưa gửi** thì trả về số lượng có thể bán; hàng **đã gửi rồi hoàn về** thì giữ "không bán" tới khi Người bán kiểm tra và mở bán lại (BR-UC82-04).
3. Đã tạo vận đơn GHN nhưng chưa lấy hàng: **gọi API hủy vận đơn GHN** rồi hủy đơn.

## Phạm vi

- a. Vận đơn chiều đi kết thúc `RETURNED`/`FAILED` (webhook/đối soát GHN hoặc Admin xử lý sự cố) → hủy đơn, hoàn tiền + xu đúng một lần, xử lý tồn kho, báo hai bên.
- b. Người mua hoặc Người bán hủy đơn `SELLER_CONFIRMED` khi ĐVVC chưa lấy hàng (bắt buộc lý do); có vận đơn GHN đang chờ lấy thì hủy vận đơn trước.
- c. KTV hủy đơn `PAID_HELD`/`SELLER_CONFIRMED` (chưa lấy hàng), bắt buộc lý do.
- Mọi lần hủy ghi `order_events` `ORDER_CANCELLED` (người làm, lý do, trạng thái trước, số tiền/xu).
- Người bán mở bán lại hàng hoàn về sau khi kiểm tra (`order_events` làm khóa chống làm hai lần).

Ngoài phạm vi: thu hồi hàng đang giao (`RECALL`), hoàn tiền qua cổng thật, tin đã xóa/sửa trong lúc đơn chạy (bỏ qua bước tồn kho, ghi log).

## Thiết kế

- Không thêm migration. `order_events` (bất biến, `command_key` unique) là nhật ký hủy và khóa chống trùng cho tồn kho.
- Fulfillment → commerce: `FulfillmentCommerceFacade.cancelAfterCarrierFailure` (đơn đã khóa trong cùng transaction).
- Commerce → fulfillment: `OutboundShipmentCancellationFacade.cancelBeforePickup` (không phụ thuộc commerce, tránh vòng bean).
- Thứ tự khóa: orders → shipments → payments/components → users, như TASK-0153.
- Catalog: `restockCancelledSale`, `holdReturnedStockForInspection`, `reopenInspectedStock`.

## Kết quả

- Backend: `OrderCancellationService` (5 người hủy, ma trận trạng thái, nhật ký `order_events`, mở bán lại hàng hoàn về), `OrderEntity.cancelAfterAcceptance`, `KtvOrderController`, endpoint `reopen-stock`, `OutboundShipmentCancellationFacade` + `GhnClient.cancelShippingOrder`, `FulfillmentStateService` gọi `cancelAfterCarrierFailure` khi chiều đi `RETURNED`/`FAILED`, `CatalogCommerceFacade` restock / giữ chờ kiểm tra / mở bán lại.
- Frontend: nút hủy cho Người mua và Người bán khi `SELLER_CONFIRMED`, nút mở bán lại hàng hoàn về, nút KTV hủy + hộp thoại lý do.
- Kiểm chứng: unit backend toàn bộ 0 lỗi; Postgres UC82 9/9 + 19 bộ hồi quy 0 lỗi; frontend tsc, eslint sạch, vitest 445/446 (ca voucher chập chờn, chạy riêng đạt).
- Còn lại: thử với GHN sandbox thật; báo Người bán khi có hàng hoàn về; Báo cáo Google Docs.
