package com.oldbutgold.shop.modules.commerce.application;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Clock;

@Component
@ConditionalOnProperty(name = "app.scheduling.order-expiry.enabled", havingValue = "true", matchIfMissing = true)
public class OrderExpiryScheduler {
    private static final Logger log = LoggerFactory.getLogger(OrderExpiryScheduler.class);

    private final OrderManagementService orderManagementService;

    public OrderExpiryScheduler(OrderManagementService orderManagementService) {
        this.orderManagementService = orderManagementService;
    }

    private OrderNotificationService orderNotifications;
    private Clock clock = Clock.systemUTC();

    /** K3 UC41: optional so existing constructor-based tests keep working. */
    @Autowired(required = false)
    public void setOrderNotifications(OrderNotificationService orderNotifications) {
        this.orderNotifications = orderNotifications;
    }

    private OrderCancellationService orderCancellationService;

    /** TASK-0153 BR-UC30-04: tự hủy đơn đã thanh toán khi Người bán quá hạn tiếp nhận. */
    @Autowired(required = false)
    public void setOrderCancellationService(OrderCancellationService orderCancellationService) {
        this.orderCancellationService = orderCancellationService;
    }

    @Autowired(required = false)
    public void setClock(Clock clock) {
        if (clock != null) this.clock = clock;
    }

    @Scheduled(fixedDelay = 60000, initialDelay = 60000)
    public void cleanupOverdueOrders() {
        try {
            int expiredCount = orderManagementService.expireOverdueOrders();
            if (expiredCount > 0) {
                log.info("OrderExpiryScheduler: Đã tự động hủy {} đơn hàng quá hạn 1 giờ chưa thanh toán.", expiredCount);
            }
        } catch (Exception e) {
            log.error("OrderExpiryScheduler gặp lỗi khi dọn dẹp đơn quá hạn: {}", e.getMessage(), e);
        }
        if (orderCancellationService != null) {
            try {
                int overdue = orderCancellationService.cancelOverdueSellerAcceptance();
                if (overdue > 0) {
                    log.info("OrderExpiryScheduler: Đã tự động hủy và hoàn tiền {} đơn Người bán quá hạn tiếp nhận.", overdue);
                }
            } catch (Exception e) {
                log.error("OrderExpiryScheduler gặp lỗi khi hủy đơn quá hạn tiếp nhận (UC82): {}", e.getMessage(), e);
            }
        }
        if (orderNotifications != null) {
            try {
                orderNotifications.remindDuePayments(clock.instant());
            } catch (Exception e) {
                log.error("OrderExpiryScheduler gặp lỗi khi gửi nhắc thanh toán (UC41): {}", e.getMessage(), e);
            }
        }
    }
}
