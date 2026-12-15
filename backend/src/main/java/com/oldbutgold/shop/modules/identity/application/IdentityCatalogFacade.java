package com.oldbutgold.shop.modules.identity.application;

import java.util.Collection;
import java.util.Map;
import java.util.Optional;

public interface IdentityCatalogFacade {
    boolean isSellerActive(long userId);
    void requireListingAllowed(long userId);
    boolean isModeratorActive(long userId);
    java.util.List<Long> getActiveKtvIds();

    /**
     * TASK-0156: bảo đảm Người bán có hồ sơ Người bán kiểu mới đã được duyệt (lập từ quyết định duyệt eKYC của KTV),
     * điều kiện DB đòi để mở bán và bán tin nhiều món. Trả danh sách điều kiện còn thiếu; rỗng khi đã đủ.
     * Phải gọi trong giao dịch ghi của caller.
     */
    java.util.List<String> ensureSellerProfileApproved(long userId);

    /**
     * TASK-0158: Người bán chưa có hoặc đã hết hạn eKYC (cần hồ sơ VERIFIED, tham chiếu chưa quá hạn 3 tháng). Quy tắc chung cho
     * mọi tin: hết hạn thì không đăng/mở bán được và tin đang bán tạm ngưng.
     */
    default boolean isSellerEkycSuspended(long sellerId) { return false; }

    /** TASK-0158: Người bán chưa có hoặc đã hết hạn eKYC; tin của họ bị ẩn khỏi chợ. */
    default java.util.Set<Long> findSuspendedSellerIds() { return java.util.Set.of(); }

    /** Lời nhắc chung khi Người bán cần làm lại eKYC. */
    String EKYC_EXPIRED_SELLER_MESSAGE =
            "Xác thực danh tính (eKYC) của bạn đã hết hạn hoặc chưa có. Hãy làm lại eKYC để tiếp tục đăng và bán tin.";

    Optional<SellerPublicSummary> getSellerSummary(long userId);

    Map<Long, SellerPublicSummary> getSellerSummaries(Collection<Long> userIds);

    record SellerPublicSummary(long sellerId, String displayName, String trustLabel) {
    }
}
