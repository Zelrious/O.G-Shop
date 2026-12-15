package com.oldbutgold.shop.modules.payment.application;

import java.math.BigDecimal;

/**
 * UC82/UC83: hoàn tiền và xu khi một đơn đã thanh toán bị hủy trước khi Người bán tiếp nhận (TASK-0153).
 *
 * <p>Caller (commerce) phải đã khóa dòng đơn ({@code FOR UPDATE}) và đã ghi đơn sang {@code CANCELLED}
 * trong cùng transaction: trigger {@code settlement_operations} chỉ nhận {@code cause_type='CANCELLATION'}
 * khi đơn đã hủy. Gọi lặp lại cho cùng đơn không hoàn lần hai.
 */
public interface OrderCancellationRefundFacade {

    CancellationRefundResult refundCancelledOrder(long orderId);

    /**
     * @param refundedCash   tiền mặt được hoàn trong lần gọi này (0 nếu đã hoàn trước đó hoặc đơn 0 đồng)
     * @param refundedCoins  số xu được trả trong lần gọi này
     * @param alreadyDone    true khi mọi khoản đã được hoàn từ trước (gọi lặp)
     */
    record CancellationRefundResult(BigDecimal refundedCash, long refundedCoins, boolean alreadyDone) {
        public boolean hasAnything() {
            return (refundedCash != null && refundedCash.signum() > 0) || refundedCoins > 0;
        }
    }
}
