-- Ghi nhận danh sách đã trả (SERVED) riêng với danh sách đã hiển thị (IMPRESSION).
SET LOCAL lock_timeout = '10s';

ALTER TABLE public.recommendation_events
    DROP CONSTRAINT ck_recommendation_events_type,
    ADD CONSTRAINT ck_recommendation_events_type
        CHECK (event_type IN ('SERVED', 'IMPRESSION', 'CLICK'));

COMMENT ON TABLE public.recommendation_events IS
    'Danh sách gợi ý đã trả, lượt hiển thị được xác nhận và lượt bấm UC14.';
