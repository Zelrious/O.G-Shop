package com.oldbutgold.shop.modules.commerce.application;

import java.time.Instant;
import java.util.List;

/**
 * TASK-0142: tín hiệu mua sắm của chính Buyer cho gợi ý UC14 (catalog đọc qua facade, không đọc bảng commerce).
 * Chỉ trả productId và thời điểm; không lộ giá, địa chỉ hay trạng thái đơn.
 */
public interface RecommendationSignalFacade {
    record ProductTouch(long productId, Instant at) {}

    /** Món đang nằm trong giỏ của Buyer. */
    List<ProductTouch> cartProducts(long buyerId);

    /** Món Buyer đã mua (đơn đã thanh toán, không tính đơn hủy/hoàn/hết hạn/chờ thanh toán) từ thời điểm {@code since}. */
    List<ProductTouch> purchasedProducts(long buyerId, Instant since);
}
