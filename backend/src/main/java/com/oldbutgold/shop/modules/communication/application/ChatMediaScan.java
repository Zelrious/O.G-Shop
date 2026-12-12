package com.oldbutgold.shop.modules.communication.application;

import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatRepository;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatRepository.StoredMessage;

import java.time.Instant;
import java.util.Map;
import java.util.Objects;

/**
 * Trạng thái quét ảnh lưu ở {@code messages.media_metadata.scan} (TASK-0150).
 *
 * <ul>
 *   <li>{@code PENDING}: chờ agent; người nhận chưa thấy, tối đa {@link ChatRepository#SCAN_PENDING_GRACE_SECONDS} giây.</li>
 *   <li>{@code CLEAN}: agent cho qua.</li>
 *   <li>{@code REVIEW}: agent nghi ngờ nhưng chưa đủ chắc; vẫn giao và chuyển KTV.</li>
 *   <li>{@code UNSCANNED}: agent lỗi hết số lần thử; vẫn giao và chuyển KTV.</li>
 *   <li>{@code BLOCKED}: agent chặn hoặc KTV xác nhận vi phạm; người nhận không thấy.</li>
 *   <li>{@code RELEASED}: KTV bác nghi vấn của một ảnh đã bị chặn; giao lại cho người nhận.</li>
 * </ul>
 * Tin không có khóa {@code scan} (văn bản, video, ảnh gửi khi tắt tính năng) hiển thị như trước.
 */
public final class ChatMediaScan {
    public static final String PENDING = "PENDING";
    public static final String CLEAN = "CLEAN";
    public static final String REVIEW = "REVIEW";
    public static final String UNSCANNED = "UNSCANNED";
    public static final String BLOCKED = "BLOCKED";
    public static final String RELEASED = "RELEASED";

    private ChatMediaScan() {}

    @SuppressWarnings("unchecked")
    public static Map<String, Object> of(StoredMessage message) {
        Object scan = message.metadata() == null ? null : message.metadata().get("scan");
        return scan instanceof Map<?, ?> map ? (Map<String, Object>) map : null;
    }

    public static String status(StoredMessage message) {
        var scan = of(message);
        return scan == null ? null : Objects.toString(scan.get("status"), null);
    }

    /** Cùng điều kiện với {@link ChatRepository#hiddenFromRecipient(String)}. */
    public static boolean hiddenFromRecipient(StoredMessage message, Instant now) {
        if (!"IMAGE".equals(message.type())) return false;
        String status = status(message);
        if (BLOCKED.equals(status)) return true;
        return PENDING.equals(status)
            && message.created().isAfter(now.minusSeconds(ChatRepository.SCAN_PENDING_GRACE_SECONDS));
    }

    public static boolean hiddenFrom(StoredMessage message, long actor, Instant now) {
        return message.sender() != actor && hiddenFromRecipient(message, now);
    }

    /** Người gửi thấy ảnh của mình đang chờ quét hoặc bị chặn; người nhận và trạng thái khác: null. */
    public static String visibleStatus(StoredMessage message, long actor, Instant now) {
        return message.sender() == actor && hiddenFromRecipient(message, now) ? status(message) : null;
    }
}
