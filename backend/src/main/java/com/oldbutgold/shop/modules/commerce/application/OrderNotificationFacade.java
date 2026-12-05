package com.oldbutgold.shop.modules.commerce.application;

import java.math.BigDecimal;

/**
 * K3 order notifications (UC39, UC40, UC41, UC42, UC45).
 *
 * <p>Every method must be called inside the transaction that performed the business change: the
 * notice is written to the platform outbox in that same transaction, so a rolled-back change never
 * notifies anyone, and each notice uses a deterministic event key so retries never duplicate it.
 * Notices only describe confirmed facts and never change orders, money or profiles.</p>
 */
public interface OrderNotificationFacade {

    /** UC45 (seller: new order) and UC41 (buyer: payment request when money is still due). */
    void orderCreated(long orderId);

    /** UC42: the order is fully funded (paid, or a 0 đ order confirmed) — both parties. */
    void orderPaid(long orderId);

    /** UC39: a confirmed status change or shipping milestone — both parties. {@code reason} is optional. */
    void statusChanged(long orderId, String status, String reason);

    default void statusChanged(long orderId, String status) { statusChanged(orderId, status, null); }

    /** UC41 reminder: buyer still owes money before the original deadline (never extends it). */
    void paymentReminder(long orderId, String reminderKey);

    /** UC40: refund is under review (not refunded yet) — both parties. */
    void refundUnderReview(long orderId, String reviewKey, String reason);

    /** UC40: refund result confirmed; money and coins are shown separately. */
    void refundConfirmed(long orderId, String operationKey, BigDecimal refundAmount, long refundedCoins);
}
