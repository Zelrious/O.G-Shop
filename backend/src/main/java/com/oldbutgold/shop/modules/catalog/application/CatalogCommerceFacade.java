package com.oldbutgold.shop.modules.catalog.application;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.Optional;

public interface CatalogCommerceFacade {
    Optional<CommerceProductSummary> getActiveProduct(long productId);

    CommerceProductDetail getProductForCheckoutLock(long productId);

    void reserveProduct(long productId, long orderId, Instant reservedUntil, Instant now);

    void releaseProductReservation(long productId, long orderId, Instant now);

    void markProductSold(long productId, long orderId, Instant now);

    /**
     * UC82 (TASK-0157): đơn đã được Người bán tiếp nhận bị hủy khi hàng chưa rời Người bán → trả số lượng đã bán
     * về số lượng có thể bán. Commerce chịu trách nhiệm chỉ gọi một lần cho mỗi đơn.
     */
    void restockCancelledSale(long productId, long orderId, int quantity, Instant now);

    /**
     * UC82 / BR-UC82-04: hàng đã gửi rồi hoàn về → chuyển từ "đã bán" sang "không bán" chờ Người bán kiểm tra.
     */
    void holdReturnedStockForInspection(long productId, long orderId, int quantity, Instant now);

    /** Người bán đã kiểm tra hàng hoàn về → mở bán lại phần đang giữ "không bán". */
    void reopenInspectedStock(long productId, long orderId, int quantity, Instant now);

    /**
     * TASK-0156: số món còn mua được của tin: tin nhiều món theo bộ đếm khi đang mở bán, tin cũ 1 khi đang mở bán.
     */
    int sellableQuantity(long productId);

    record CommerceProductSummary(
            long productId,
            long sellerId,
            String title,
            BigDecimal listedPrice,
            String condition,
            String status,
            String thumbnailUrl,
            boolean requiresBuyerEkyc
    ) {}

    record CommerceProductDetail(
            long productId,
            long sellerId,
            String title,
            BigDecimal listedPrice,
            String condition,
            String status,
            String thumbnailUrl,
            boolean requiresBuyerEkyc,
            long version,
            String workflowModel,
            Long publicRevisionId,
            Boolean returnAllowed
    ) {
        public CommerceProductDetail(
                long productId,
                long sellerId,
                String title,
                BigDecimal listedPrice,
                String condition,
                String status,
                String thumbnailUrl,
                boolean requiresBuyerEkyc,
                long version
        ) {
            this(productId, sellerId, title, listedPrice, condition, status, thumbnailUrl, requiresBuyerEkyc, version,
                    "LEGACY_V14", null, null);
        }
    }
}
