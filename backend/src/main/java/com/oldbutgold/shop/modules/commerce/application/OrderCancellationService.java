package com.oldbutgold.shop.modules.commerce.application;

import com.oldbutgold.shop.modules.catalog.application.CatalogCommerceFacade;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderEntity;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderItemEntity;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderItemRepository;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderRepository;
import com.oldbutgold.shop.modules.payment.application.OrderCancellationRefundFacade;
import com.oldbutgold.shop.modules.payment.application.OrderCancellationRefundFacade.CancellationRefundResult;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.text.NumberFormat;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Locale;

/**
 * UC82 — hủy đơn đã thanh toán ({@code PAID_HELD}) trước khi Người bán tiếp nhận, kèm hoàn tiền/xu qua UC83
 * (TASK-0153). Ba lối vào dùng chung một luồng:
 * <ul>
 *   <li>Người mua hủy ({@link Actor#BUYER});</li>
 *   <li>Người bán từ chối nhận đơn ({@link Actor#SELLER}, UC30 4a, bắt buộc lý do);</li>
 *   <li>Hệ thống tự hủy khi quá {@code seller_accept_due_at} ({@link Actor#SYSTEM}, BR-UC30-04, UC82 1b).</li>
 * </ul>
 *
 * <p>Đồng thời: mọi lối vào (kể cả Người bán xác nhận đơn) khóa dòng đơn {@code FOR UPDATE} trước rồi mới
 * kiểm tra trạng thái, nên chỉ một bên thắng. Gọi lặp với đơn đã hủy trả kết quả cũ, không hoàn lần hai
 * (UC82 2a); phía payment còn có {@code command_key} unique cho từng khoản tiền và xu.
 */
@Service
public class OrderCancellationService {
    private static final Logger log = LoggerFactory.getLogger(OrderCancellationService.class);
    static final String REFUND_NOTICE_KEY = "UC82-CANCEL";
    static final String OVERDUE_REASON = "Người bán quá 2 ngày chưa tiếp nhận đơn";
    private static final int OVERDUE_BATCH_LIMIT = 100;

    public enum Actor { BUYER, SELLER, SYSTEM }

    private final OrderRepository orderRepository;
    private final OrderItemRepository orderItemRepository;
    private final CatalogCommerceFacade catalogCommerceFacade;
    private final OrderCancellationRefundFacade refundFacade;
    private final TransactionTemplate transactionTemplate;
    private final Clock clock;
    private OrderNotificationFacade orderNotifications;

    public OrderCancellationService(
            OrderRepository orderRepository,
            OrderItemRepository orderItemRepository,
            CatalogCommerceFacade catalogCommerceFacade,
            OrderCancellationRefundFacade refundFacade,
            TransactionTemplate transactionTemplate,
            Clock clock
    ) {
        this.orderRepository = orderRepository;
        this.orderItemRepository = orderItemRepository;
        this.catalogCommerceFacade = catalogCommerceFacade;
        this.refundFacade = refundFacade;
        this.transactionTemplate = transactionTemplate;
        this.clock = clock;
    }

    @Autowired(required = false)
    public void setOrderNotifications(OrderNotificationFacade orderNotifications) {
        this.orderNotifications = orderNotifications;
    }

    /** Người mua hủy hoặc Người bán từ chối một đơn đã thanh toán. */
    @Transactional
    public OrderManagementDtos.OrderActionResponse cancelPaidOrder(long orderId, Actor actor, Long actorId, String reason) {
        if (actor == Actor.SYSTEM) throw new IllegalArgumentException("Dùng cancelOverdueSellerAcceptance cho lối hệ thống.");
        return doCancel(orderId, actor, actorId, reason);
    }

    /**
     * Quét đơn {@code PAID_HELD} quá hạn tiếp nhận; mỗi đơn chạy trong transaction riêng để một đơn lỗi không
     * chặn các đơn khác.
     *
     * @return số đơn đã hủy trong lượt quét
     */
    public int cancelOverdueSellerAcceptance() {
        Instant now = clock.instant();
        List<Long> ids = orderRepository.findOverdueSellerAcceptOrderIds(now, PageRequest.of(0, OVERDUE_BATCH_LIMIT));
        int cancelled = 0;
        for (Long id : ids) {
            try {
                OrderManagementDtos.OrderActionResponse result =
                        transactionTemplate.execute(status -> doCancel(id, Actor.SYSTEM, null, OVERDUE_REASON));
                if (result != null) cancelled++;
            } catch (RuntimeException e) {
                log.error("UC82: tự hủy đơn #{} quá hạn tiếp nhận thất bại: {}", id, e.getMessage(), e);
            }
        }
        return cancelled;
    }

    /** @return null khi lối hệ thống bỏ qua đơn (đã đổi trạng thái hoặc chưa quá hạn). */
    private OrderManagementDtos.OrderActionResponse doCancel(long orderId, Actor actor, Long actorId, String reason) {
        Instant now = clock.instant();
        OrderEntity order = orderRepository.findByIdForUpdate(orderId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy đơn hàng #" + orderId));

        if (actor == Actor.BUYER && !order.getBuyerId().equals(actorId)) {
            throw new AccessDeniedException("Bạn không có quyền hủy đơn hàng này.");
        }
        if (actor == Actor.SELLER && !order.getSellerId().equals(actorId)) {
            throw new AccessDeniedException("Bạn không phải người bán của đơn hàng này.");
        }

        if (OrderEntity.STATUS_CANCELLED.equals(order.getStatus())) {
            if (actor == Actor.SYSTEM) return null;
            return new OrderManagementDtos.OrderActionResponse(orderId, OrderEntity.STATUS_CANCELLED,
                    "Đơn hàng đã được hủy trước đó. Kết quả hoàn tiền giữ nguyên, không hoàn lần hai.");
        }
        if (!OrderEntity.STATUS_PAID_HELD.equals(order.getStatus())) {
            if (actor == Actor.SYSTEM) return null;
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Chỉ hủy được đơn đã thanh toán khi Người bán chưa tiếp nhận. Trạng thái hiện tại: " + order.getStatus());
        }
        if (actor == Actor.SYSTEM && !order.isSellerAcceptOverdue(now)) {
            return null; // hạn đã đổi hoặc chưa tới: kiểm lại dưới khóa
        }

        String cancelReason = resolveReason(actor, reason);
        order.cancel(cancelReason, now);
        // Flush trước: trigger settlement_operations chỉ nhận CANCELLATION khi orders.status = 'CANCELLED'.
        orderRepository.saveAndFlush(order);

        CancellationRefundResult refund = refundFacade.refundCancelledOrder(orderId);

        List<OrderItemEntity> items = orderItemRepository.findByOrderId(orderId);
        for (OrderItemEntity item : items) {
            catalogCommerceFacade.releaseProductReservation(item.getProductId(), orderId, now);
        }

        if (orderNotifications != null) {
            orderNotifications.statusChanged(orderId, OrderEntity.STATUS_CANCELLED, cancelReason); // UC39
            if (refund.hasAnything()) {
                orderNotifications.refundConfirmed(orderId, REFUND_NOTICE_KEY,
                        refund.refundedCash(), refund.refundedCoins()); // UC40
            }
        }
        log.info("UC82: đơn #{} bị hủy bởi {} (tiền {}, xu {})", orderId, actor, refund.refundedCash(), refund.refundedCoins());
        return new OrderManagementDtos.OrderActionResponse(orderId, OrderEntity.STATUS_CANCELLED, message(actor, refund));
    }

    private static String resolveReason(Actor actor, String reason) {
        String trimmed = reason == null ? "" : reason.strip();
        if (trimmed.length() > 500) trimmed = trimmed.substring(0, 500);
        return switch (actor) {
            case BUYER -> trimmed.isEmpty() ? "Người mua chủ động hủy đơn" : trimmed;
            case SELLER -> {
                if (trimmed.isEmpty()) throw new IllegalArgumentException("Vui lòng nhập lý do từ chối nhận đơn.");
                yield "Người bán từ chối nhận đơn: " + trimmed;
            }
            case SYSTEM -> trimmed.isEmpty() ? OVERDUE_REASON : trimmed;
        };
    }

    private static String message(Actor actor, CancellationRefundResult refund) {
        String head = actor == Actor.SELLER ? "Đã từ chối nhận đơn." : "Đơn hàng đã được hủy.";
        StringBuilder sb = new StringBuilder(head);
        BigDecimal cash = refund.refundedCash() == null ? BigDecimal.ZERO : refund.refundedCash();
        if (cash.signum() > 0) sb.append(" Đã hoàn ").append(money(cash)).append(" cho Người mua.");
        if (refund.refundedCoins() > 0) sb.append(" Đã trả ").append(refund.refundedCoins()).append(" xu.");
        if (!refund.hasAnything()) sb.append(" Không có khoản tiền hoặc xu cần hoàn.");
        sb.append(" Phần hàng giữ cho đơn đã được nhả; voucher đã dùng không được cấp lại.");
        return sb.toString();
    }

    private static String money(BigDecimal amount) {
        return NumberFormat.getIntegerInstance(Locale.forLanguageTag("vi-VN")).format(amount) + " đ";
    }
}
