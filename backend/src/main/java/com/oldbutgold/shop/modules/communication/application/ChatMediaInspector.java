package com.oldbutgold.shop.modules.communication.application;

import java.util.Locale;
import java.util.Set;

/**
 * Cổng tới agent kiểm duyệt ảnh chat (TASK-0150). Bản cài đặt gọi một mô hình AI có thị giác ở
 * infrastructure; application chỉ biết kết luận có cấu trúc.
 *
 * <p>Bản cài đặt chỉ nhận ảnh và kiểu MIME: không được gửi mã người dùng, hội thoại hay nội dung chat
 * sang nhà cung cấp. Lỗi mạng, quá thời gian chờ hoặc phản hồi sai định dạng thì ném exception;
 * {@link ChatMediaScanService} quyết định thử lại hay giao tin kèm hồ sơ KTV.
 */
public interface ChatMediaInspector {

    enum Decision { ALLOW, BLOCK, REVIEW }

    /** Nhóm vi phạm agent được phép trả về; giá trị khác được quy về {@code OTHER}. */
    Set<String> CATEGORIES = Set.of(
        "NONE", "CONTACT_INFO", "QR_CODE", "EXTERNAL_LINK", "NUDITY",
        "VIOLENCE", "PROHIBITED_ITEM", "IDENTITY_DOCUMENT", "OTHER");

    record Verdict(Decision decision, String category, double confidence, String reason) {
        public Verdict {
            if (decision == null) throw new IllegalArgumentException("Verdict decision is required");
            if (!Double.isFinite(confidence) || confidence < 0 || confidence > 1)
                throw new IllegalArgumentException("Verdict confidence must be within [0,1]");
            String normalized = category == null ? "NONE" : category.strip().toUpperCase(Locale.ROOT);
            category = CATEGORIES.contains(normalized) ? normalized : "OTHER";
            String text = reason == null ? "" : reason.strip().replaceAll("\\s+", " ");
            reason = text.length() > 300 ? text.substring(0, 300) : text;
        }
    }

    Verdict inspect(byte[] image, String mime);
}
