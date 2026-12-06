package com.oldbutgold.shop.modules.communication.application;
import java.math.BigDecimal;
import java.util.Optional;
public interface NegotiatedCheckoutFacade {
    record Agreement(long offerId,BigDecimal price,BigDecimal buyerFee,BigDecimal sellerFee,long feePolicyId) {}
    void requireNotBlocked(long buyer,long seller);
    Agreement preview(long actor,long product,long offerId);
    Agreement bind(long actor,long product,long offerId,String requestFingerprint);
    Optional<Long> existingCheckout(long actor,long product,long offerId,String requestFingerprint);
    Optional<Agreement> findActiveAcceptedOffer(long actor,long product);
    java.util.Map<Long, Agreement> findActiveAcceptedOffersForBuyer(long actor);
    default java.util.Set<Long> findPurchaseBlockedSellerIdsForBuyer(long buyerId) { return java.util.Set.of(); }
    default boolean isPurchaseBlockedBetween(long userA, long userB) { return false; }
    /** TASK-0142: món Buyer đã gửi đề nghị trả giá từ {@code since} (productId -> lần trả giá gần nhất), dùng cho gợi ý UC14. */
    default java.util.Map<Long, java.time.Instant> findOfferedProductsForBuyer(long buyerId, java.time.Instant since) { return java.util.Map.of(); }
    void linkOrder(long actor,long offerId,long orderId);
}
