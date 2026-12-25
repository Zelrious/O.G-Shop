-- TASK-0160 (UC20): ghim hội thoại và xóa hội thoại ở phía một người.
-- Bảng riêng thay vì thêm khóa vào conversations.participant_state: view og_compat.conversation_user_state và
-- trigger og70_write_view ghi lại cả phần tử theo danh sách cột cố định nên khóa mới sẽ bị mất.
-- Không xóa dòng nào của conversations/messages: người còn lại và kiểm duyệt viên vẫn thấy đủ lịch sử.
SET LOCAL lock_timeout = '10s';

CREATE TABLE public.conversation_user_preferences (
    user_id                    bigint      NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
    conversation_id            bigint      NOT NULL REFERENCES public.conversations(conversation_id) ON DELETE CASCADE,
    pinned_at                  timestamptz, -- NULL = không ghim
    cleared_through_message_id bigint,      -- người này không còn thấy tin có id <= giá trị này; NULL = chưa xóa
    updated_at                 timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, conversation_id),
    CONSTRAINT ck_conversation_user_preferences_cleared CHECK (cleared_through_message_id >= 0)
);

COMMENT ON TABLE public.conversation_user_preferences IS
    'Tùy chọn riêng của từng người trong một hội thoại: ghim và mốc đã xóa lịch sử ở phía người đó.';

CREATE INDEX ix_conversation_user_preferences_conversation
    ON public.conversation_user_preferences (conversation_id);
