package com.oldbutgold.shop.modules.commerce.application;

/**
 * Cross-module facade for UC36 ("Nhận thông báo mặt hàng trong giỏ hàng đã hết").
 * Invoked inside business transactions when product availability or purchase-block state changes.
 * Never deletes cart items, never creates orders, never touches coins/payments.
 */
public interface CartAvailabilityNotificationFacade {

    enum UnavailableReason {
        OUT_OF_STOCK,
        SOLD,
        RESERVED_HELD,
        HIDDEN_OR_UNAVAILABLE,
        BLOCKED
    }

    /**
     * Re-evaluates live buyability of {@code productId} inside the current transaction.
     * - If the product is no longer buyable (out of stock, sold, held, hidden, deleted, or non-public),
     *   notifies every active buyer who currently has {@code productId} in their DB cart (deduplicated per episode).
     * - If the product is buyable again, advances the UC36 episode marker so a future unavailability event notifies again.
     */
    void onProductAvailabilityChanged(long productId, String triggerSource, String triggerRef);

    /**
     * Evaluates two-way purchase-block transitions between {@code actorId} and {@code targetId}.
     * - Only {@code PURCHASE} or {@code ALL} scope blocks trigger UC36 purchase-unavailable notifications.
     * - {@code CHAT}-only blocks NEVER trigger purchase-unavailable notifications.
     * - Unblocking (or downgrading to {@code CHAT}-only) advances the pair's UC36 block episode marker
     *   so a future purchase-level re-block will notify again.
     */
    void onPurchaseBlockChanged(long actorId, long targetId, boolean blocked, String scope, String triggerRef);
}

