-- ============================================================================
-- V73__recommendation_events.sql
-- Module: Catalog (TASK-0146 / UC14 — đo hiệu quả gợi ý)
-- Mục đích:
--   1. Tạo bảng public.recommendation_events ghi lượt hiển thị (IMPRESSION) và
--      lượt bấm (CLICK) của danh sách gợi ý, để tính tỉ lệ bấm theo nguồn
--      (PERSONALIZED / POPULAR / SIMILAR) và nơi hiển thị (HOME / PRODUCT_DETAIL).
--   2. Tạo lại 2 index của interaction_events đã có ở V20 nhưng bị mất khi
--      gộp bảng ở V22 (hiện bảng chỉ còn khóa chính).
-- Ghi chú vận hành:
--   - Bảng mới, chưa có dữ liệu; interaction_events khoảng vài nghìn dòng trên
--     dev nên khóa khi tạo index không đáng kể.
--   - Không tạo view og_compat; backend truy cập trực tiếp bảng public.
--   - Bảng chỉ chứa mã người dùng, mã tin và vị trí trong danh sách; không có
--     nội dung cá nhân khác.
-- ============================================================================

SET LOCAL lock_timeout = '10s';

CREATE TABLE IF NOT EXISTS public.recommendation_events (
    event_id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id        uuid        NOT NULL, -- mã của một lần trả danh sách gợi ý
    event_type        varchar(12) NOT NULL,
    surface           varchar(20) NOT NULL,
    source            varchar(20) NOT NULL,
    product_id        bigint      NOT NULL REFERENCES public.products(product_id) ON DELETE CASCADE,
    anchor_product_id bigint      REFERENCES public.products(product_id) ON DELETE SET NULL, -- tin gốc của khối "tương tự"
    position          smallint    NOT NULL, -- vị trí trong danh sách, bắt đầu từ 0
    user_id           bigint      REFERENCES public.users(user_id) ON DELETE SET NULL, -- NULL = khách
    occurred_at       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_recommendation_events_type CHECK (event_type IN ('IMPRESSION', 'CLICK')),
    CONSTRAINT ck_recommendation_events_surface CHECK (surface IN ('HOME', 'PRODUCT_DETAIL')),
    CONSTRAINT ck_recommendation_events_source CHECK (source IN ('PERSONALIZED', 'POPULAR', 'SIMILAR')),
    CONSTRAINT ck_recommendation_events_position CHECK (position >= 0),
    CONSTRAINT uq_recommendation_events_request_product_type UNIQUE (request_id, product_id, event_type)
);

COMMENT ON TABLE public.recommendation_events IS
    'Lượt hiển thị và lượt bấm của danh sách gợi ý UC14, dùng để tính tỉ lệ bấm theo nguồn và nơi hiển thị.';

CREATE INDEX IF NOT EXISTS ix_recommendation_events_occurred
    ON public.recommendation_events (occurred_at, surface, source);

-- Khôi phục index của V20 (bị mất ở V22).
CREATE INDEX IF NOT EXISTS ix_interaction_user_recent
    ON public.interaction_events (user_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS ix_interaction_product_metric
    ON public.interaction_events (product_id, event_type, occurred_at);
