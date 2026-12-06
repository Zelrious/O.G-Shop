-- ============================================================================
-- V72__product_embeddings.sql
-- Module: Catalog (TASK-0144 / UC14 giai đoạn 3 — gợi ý ngữ nghĩa pgvector)
-- Mục đích:
--   Tạo bảng public.product_embeddings lưu vector embedding 1024 chiều
--   (model mặc định BAAI/bge-m3) cho nội dung công khai của tin đăng sản phẩm,
--   kèm index HNSW (vector_cosine_ops) và index theo model_name.
-- Ghi chú vận hành:
--   - Extension vector đã có từ V1, không cần CREATE EXTENSION.
--   - Không tạo view og_compat; backend truy cập trực tiếp public.product_embeddings.
--   - Bảng mới chưa có dữ liệu nên lock không đáng kể; nếu cần phục hồi, có thể
--     xóa bảng mà gợi ý UC14 vẫn tự lùi về thuật toán heuristic hiện có.
-- ============================================================================

SET LOCAL lock_timeout = '10s';

CREATE TABLE IF NOT EXISTS public.product_embeddings (
    product_id   bigint PRIMARY KEY REFERENCES public.products(product_id) ON DELETE CASCADE,
    model_name   varchar(100) NOT NULL,
    content_hash char(64)     NOT NULL, -- sha256(model_name + văn bản đầu vào)
    embedding    vector(1024) NOT NULL, -- BAAI/bge-m3 (1024 chiều, chuẩn hóa L2)
    created_at   timestamptz  NOT NULL DEFAULT now(),
    updated_at   timestamptz  NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.product_embeddings IS
    'Lưu vector embedding ngữ nghĩa (1024 chiều, pgvector) cho nội dung công khai của tin đăng sản phẩm phục vụ gợi ý UC14; không chứa dữ liệu cá nhân.';

CREATE INDEX IF NOT EXISTS ix_product_embeddings_hnsw
    ON public.product_embeddings
    USING hnsw (embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS ix_product_embeddings_model_name
    ON public.product_embeddings (model_name);
