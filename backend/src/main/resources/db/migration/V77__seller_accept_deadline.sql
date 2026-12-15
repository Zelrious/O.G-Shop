-- V77: Hạn người bán tiếp nhận đơn (BR-UC30-04) cho mọi đơn đã thanh toán — TASK-0153.
-- Trước đây chỉ đơn UC83 có seller_accept_due_at; đơn LEGACY_V14 không có hạn nên không bao giờ tự hủy.
-- 1) Index một phần cho bước quét quá hạn: chỉ chứa đơn PAID_HELD có hạn.
--    Phải tạo TRƯỚC khi UPDATE: bảng orders có trigger ràng buộc trì hoãn (deferred), UPDATE để lại
--    "pending trigger events" khiến CREATE INDEX cùng transaction bị Postgres từ chối.
-- 2) Backfill đơn LEGACY_V14 đang PAID_HELD: hạn = GREATEST(paid_at + 2 ngày, lúc migrate + 2 ngày),
--    tức đơn cũ được thêm 2 ngày ân hạn thay vì bị tự hủy hàng loạt ở lần quét đầu (chủ dự án duyệt 2026-12-09).
--    Đơn UC83 không đụng tới: trigger yêu cầu hạn đúng bằng paid_confirmed_at + 2 ngày.
CREATE INDEX IF NOT EXISTS idx_orders_paid_held_seller_accept_due
    ON public.orders (seller_accept_due_at)
    WHERE record_type = 'orders'
      AND status = 'PAID_HELD'
      AND seller_accept_due_at IS NOT NULL;

UPDATE public.orders o
SET seller_accept_due_at = GREATEST(p.paid_at + INTERVAL '2 days', now() + INTERVAL '2 days')
FROM public.payments p
WHERE p.record_type = 'payments'
  AND p.order_id = o.order_id
  AND p.paid_at IS NOT NULL
  AND o.record_type = 'orders'
  AND o.workflow_model = 'LEGACY_V14'
  AND o.status = 'PAID_HELD'
  AND o.seller_accept_due_at IS NULL;
