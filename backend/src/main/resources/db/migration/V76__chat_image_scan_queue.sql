-- V76: Hàng đợi kiểm duyệt ảnh chat bằng agent (TASK-0150).
-- Trạng thái quét nằm trong messages.media_metadata.scan (không thêm cột: bảng messages có view tương thích
-- og_compat.messages và trigger INSTEAD OF liệt kê cột cố định). Index một phần chỉ chứa ảnh đang chờ quét
-- để worker lấy việc nhanh; ảnh đã có kết luận rời khỏi index.
CREATE INDEX IF NOT EXISTS idx_messages_image_scan_pending
    ON public.messages (message_id)
    WHERE record_type = 'messages'
      AND message_type = 'IMAGE'
      AND deleted_at IS NULL
      AND (media_metadata->'scan'->>'status') = 'PENDING';
