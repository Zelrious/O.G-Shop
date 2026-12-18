package com.oldbutgold.shop.modules.commerce.application;

import com.oldbutgold.shop.modules.catalog.application.CatalogCommerceFacade;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderEntity;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderItemEntity;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderItemRepository;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderRepository;
import com.oldbutgold.shop.modules.fulfillment.application.OutboundShipmentCancellationFacade;
import com.oldbutgold.shop.modules.payment.application.OrderCancellationRefundFacade;
import com.oldbutgold.shop.modules.payment.application.OrderCancellationRefundFacade.CancellationRefundResult;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.text.NumberFormat;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/**
 * UC82 — hủy đơn đã thanh toán kèm hoàn tiền/xu qua UC83.
 *
 * <p>Lối vào (TASK-0153 + TASK-0157):
 * <ul>
 *   <li>Người mua hủy ({@link Actor#BUYER}): {@code PAID_HELD}; {@code SELLER_CONFIRMED} khi ĐVVC chưa lấy hàng
 *       (bắt buộc lý do).</li>
 *   <li>Người bán từ chối/hủy ({@link Actor#SELLER}, bắt buộc lý do): cùng điều kiện.</li>
 *   <li>KTV hủy ({@link Actor#KTV}, bắt buộc lý do): cùng điều kiện (BR-UC82-02).</li>
 *   <li>Hệ thống tự hủy khi quá {@code seller_accept_due_at} ({@link Actor#SYSTEM}, BR-UC30-04, UC82 1b).</li>
 *   <li>ĐVVC/Admin báo vận đơn chiều đi thất bại hoặc hoàn hàng ({@link Actor#CARRIER}, UC82 1b).</li>
 * </ul>
 *
 * <p>Tồn kho: chưa tiếp nhận → nhả giữ hàng; đã tiếp nhận nhưng hàng chưa rời Người bán → trả về số lượng có thể
 * bán; hàng đã gửi rồi hoàn về → giữ "không bán" tới khi Người bán kiểm tra và mở bán lại (BR-UC82-04).
 *
 * <p>Đồng thời và chống trùng: mọi lối vào khóa dòng đơn {@code FOR UPDATE} trước khi kiểm tra trạng thái nên chỉ
 * một bên thắng; gọi lặp với đơn đã hủy trả kết quả cũ (UC82 2a). Phía payment có {@code command_key} unique cho
 * từng khoản tiền và xu; mỗi lần hủy và mỗi lần mở bán lại ghi đúng một {@code order_events} (khóa unique).
 */
@Service
public class OrderCancellationService {
    private static final Logger log = LoggerFactory.getLogger(OrderCancellationService.class);
    static final String REFUND_NOTICE_KEY = "UC82-CANCEL";
    static final String OVERDUE_REASON = "Người bán quá 2 ngày chưa tiếp nhận đơn";
    static final String EVENT_CANCELLED = "ORDER_CANCELLED";
    static final String EVENT_STOCK_REOPENED = "STOCK_REOPENED";
    private static final int OVERDUE_BATCH_LIMIT = 100;

    public enum Actor { BUYER, SELLER, SYSTEM, KTV, CARRIER }

    /** Cách xử lý tồn kho của một lần hủy, ghi vào {@code order_events.metadata.stock}. */
    public enum StockOutcome { RELEASED, RESTOCKED, AWAITING_INSPECTION }

    private final OrderRepository orderRepository;
    private final OrderItemRepository orderItemRepository;
    private final CatalogCommerceFacade catalogCommerceFacade;
    private final OrderCancellationRefundFacade refundFacade;
    private final TransactionTemplate transactionTemplate;
    private final Clock clock;
    private OrderNotificationFacade orderNotifications;
    private OutboundShipmentCancellationFacade shipmentCancellation;
    private JdbcTemplate jdbc;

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

    @Autowired(required = false)
    public void setShipmentCancellation(OutboundShipmentCancellationFacade shipmentCancellation) {
        this.shipmentCancellation = shipmentCancellation;
    }

    @Autowired(required = false)
    public void setJdbcTemplate(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Người mua, Người bán hoặc KTV hủy một đơn đã thanh toán. */
    @Transactional
    public OrderManagementDtos.OrderActionResponse cancelPaidOrder(long orderId, Actor actor, Long actorId, String reason) {
        if (actor == Actor.SYSTEM || actor == Actor.CARRIER) {
            throw new IllegalArgumentException("Lối hệ thống/ĐVVC có phương thức riêng.");
        }
        if (actorId == null) throw new IllegalArgumentException("Thiếu người thực hiện hủy đơn.");
        return doCancel(orderId, actor, actorId, reason, false);
    }

    /**
     * UC82 1b: vận đơn chiều đi kết thúc thất bại/hoàn hàng. Chạy trong transaction của fulfillment (đơn đã khóa).
     *
     * @return true khi lần gọi này hủy đơn
     */
    @Transactional
    public boolean cancelAfterCarrierFailure(long orderId, boolean pickedUp, String carrierStatus) {
        String reason = "Giao hàng không thành công, đơn vị vận chuyển "
                + (pickedUp ? "hoàn hàng về Người bán" : "hủy vận đơn trước khi lấy hàng")
                + (carrierStatus == null || carrierStatus.isBlank() ? "" : " (" + carrierStatus.strip() + ")");
        return doCancel(orderId, Actor.CARRIER, null, reason, pickedUp) != null;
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
                        transactionTemplate.execute(status -> doCancel(id, Actor.SYSTEM, null, OVERDUE_REASON, false));
                if (result != null) cancelled++;
            } catch (RuntimeException e) {
                log.error("UC82: tự hủy đơn #{} quá hạn tiếp nhận thất bại: {}", id, e.getMessage(), e);
            }
        }
        return cancelled;
    }

    /**
     * BR-UC82-04: Người bán đã nhận lại và kiểm tra hàng hoàn về → mở bán lại phần đang giữ "không bán".
     * Gọi lặp trả kết quả cũ.
     */
    @Transactional
    public OrderManagementDtos.OrderActionResponse reopenReturnedStock(long sellerId, long orderId) {
        OrderEntity order = orderRepository.findByIdForUpdate(orderId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy đơn hàng #" + orderId));
        if (!order.getSellerId().equals(sellerId)) {
            throw new AccessDeniedException("Bạn không phải người bán của đơn hàng này.");
        }
        requireJdbc();
        if (eventExists(reopenKey(orderId))) {
            return new OrderManagementDtos.OrderActionResponse(orderId, order.getStatus(),
                    "Hàng của đơn này đã được mở bán lại trước đó.");
        }
        if (!isStockAwaitingInspection(orderId)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Đơn này không có hàng hoàn về đang chờ kiểm tra để mở bán lại.");
        }
        Instant now = clock.instant();
        recordEvent(orderId, sellerId, EVENT_STOCK_REOPENED, "Người bán đã kiểm tra hàng hoàn về và mở bán lại",
                "{}", reopenKey(orderId), now);
        for (OrderItemEntity item : orderItemRepository.findByOrderId(orderId)) {
            catalogCommerceFacade.reopenInspectedStock(item.getProductId(), orderId, item.getQuantity(), now);
        }
        log.info("UC82: Người bán #{} mở bán lại hàng hoàn về của đơn #{}", sellerId, orderId);
        return new OrderManagementDtos.OrderActionResponse(orderId, order.getStatus(),
                "Đã mở bán lại sản phẩm sau khi kiểm tra hàng hoàn về.");
    }

    /** true khi đơn đã hủy với hàng hoàn về đang chờ Người bán kiểm tra và chưa mở bán lại. */
    @Transactional(readOnly = true)
    public boolean isStockAwaitingInspection(long orderId) {
        if (jdbc == null) return false;
        Boolean awaiting = jdbc.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM og_compat.order_events
                              WHERE command_key = ? AND metadata->>'stock' = 'AWAITING_INSPECTION')
                   AND NOT EXISTS(SELECT 1 FROM og_compat.order_events WHERE command_key = ?)
                """, Boolean.class, cancelledKey(orderId), reopenKey(orderId));
        return Boolean.TRUE.equals(awaiting);
    }

    /** @return null khi lối hệ thống/ĐVVC bỏ qua đơn (đã đổi trạng thái hoặc chưa đủ điều kiện). */
    private OrderManagementDtos.OrderActionResponse doCancel(long orderId, Actor actor, Long actorId, String reason,
                                                             boolean pickedUp) {
        Instant now = clock.instant();
        OrderEntity order = orderRepository.findByIdForUpdate(orderId)
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy đơn hàng #" + orderId));
        boolean automatic = actor == Actor.SYSTEM || actor == Actor.CARRIER;

        if (actor == Actor.BUYER && !order.getBuyerId().equals(actorId)) {
            throw new AccessDeniedException("Bạn không có quyền hủy đơn hàng này.");
        }
        if (actor == Actor.SELLER && !order.getSellerId().equals(actorId)) {
            throw new AccessDeniedException("Bạn không phải người bán của đơn hàng này.");
        }

        String fromStatus = order.getStatus();
        if (OrderEntity.STATUS_CANCELLED.equals(fromStatus)) {
            if (automatic) return null;
            return new OrderManagementDtos.OrderActionResponse(orderId, OrderEntity.STATUS_CANCELLED,
                    "Đơn hàng đã được hủy trước đó. Kết quả hoàn tiền giữ nguyên, không hoàn lần hai.");
        }

        boolean accepted;
        switch (fromStatus) {
            case OrderEntity.STATUS_PAID_HELD -> {
                if (actor == Actor.CARRIER) return null; // chưa tiếp nhận thì không có vận đơn
                if (actor == Actor.SYSTEM && !order.isSellerAcceptOverdue(now)) return null;
                accepted = false;
            }
            case OrderEntity.STATUS_SELLER_CONFIRMED -> {
                if (actor == Actor.SYSTEM) return null;
                accepted = true;
            }
            case OrderEntity.STATUS_SHIPPED -> {
                if (actor == Actor.SYSTEM) return null;
                if (actor != Actor.CARRIER) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT,
                            "Hàng đang được giao nên không hủy trực tiếp được. Nếu giao không thành công, đơn sẽ tự hủy "
                                    + "và hoàn tiền khi hàng hoàn về Người bán.");
                }
                accepted = true;
            }
            default -> {
                if (automatic) {
                    log.warn("UC82: bỏ qua hủy đơn #{} ({}) vì trạng thái {}", orderId, actor, fromStatus);
                    return null;
                }
                throw new ResponseStatusException(HttpStatus.CONFLICT, notCancellableMessage(fromStatus));
            }
        }

        String cancelReason = resolveReason(actor, reason, accepted);
        if (accepted && actor != Actor.CARRIER) {
            cancelShipmentBeforePickup(orderId);
        }

        if (accepted) order.cancelAfterAcceptance(cancelReason, now);
        else order.cancel(cancelReason, now);
        // Flush trước: trigger settlement_operations chỉ nhận CANCELLATION khi orders.status = 'CANCELLED'.
        orderRepository.saveAndFlush(order);

        CancellationRefundResult refund = refundFacade.refundCancelledOrder(orderId);

        StockOutcome stock = !accepted ? StockOutcome.RELEASED
                : (actor == Actor.CARRIER && pickedUp) ? StockOutcome.AWAITING_INSPECTION : StockOutcome.RESTOCKED;
        for (OrderItemEntity item : orderItemRepository.findByOrderId(orderId)) {
            switch (stock) {
                case RELEASED -> catalogCommerceFacade.releaseProductReservation(item.getProductId(), orderId, now);
                case RESTOCKED -> catalogCommerceFacade.restockCancelledSale(item.getProductId(), orderId, item.getQuantity(), now);
                case AWAITING_INSPECTION -> catalogCommerceFacade.holdReturnedStockForInspection(
                        item.getProductId(), orderId, item.getQuantity(), now);
            }
        }

        if (jdbc != null) {
            String metadata = "{\"actor\":\"" + actor + "\",\"fromStatus\":\"" + fromStatus + "\",\"stock\":\"" + stock
                    + "\",\"refundedCash\":\"" + plain(refund.refundedCash()) + "\",\"refundedCoins\":" + refund.refundedCoins() + "}";
            recordEvent(orderId, actorId, EVENT_CANCELLED, cancelReason, metadata, cancelledKey(orderId), now);
        }

        if (orderNotifications != null) {
            orderNotifications.statusChanged(orderId, OrderEntity.STATUS_CANCELLED, cancelReason); // UC39
            if (refund.hasAnything()) {
                orderNotifications.refundConfirmed(orderId, REFUND_NOTICE_KEY,
                        refund.refundedCash(), refund.refundedCoins()); // UC40
            }
        }
        log.info("UC82: đơn #{} ({}) bị hủy bởi {} (tiền {}, xu {}, tồn kho {})",
                orderId, fromStatus, actor, refund.refundedCash(), refund.refundedCoins(), stock);
        return new OrderManagementDtos.OrderActionResponse(orderId, OrderEntity.STATUS_CANCELLED,
                message(actor, fromStatus, refund, stock));
    }

    private void cancelShipmentBeforePickup(long orderId) {
        if (shipmentCancellation == null) return;
        try {
            shipmentCancellation.cancelBeforePickup(orderId);
        } catch (OutboundShipmentCancellationFacade.ShipmentAlreadyPickedUpException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, e.getMessage());
        } catch (OutboundShipmentCancellationFacade.CarrierCancellationFailedException e) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, e.getMessage());
        }
    }

    private static String notCancellableMessage(String status) {
        return switch (status) {
            case OrderEntity.STATUS_DELIVERED, OrderEntity.STATUS_COMPLETED ->
                    "Đơn đã giao thành công nên không hủy được. Nếu hàng có vấn đề, hãy gửi yêu cầu trả hàng nếu đơn còn trong hạn.";
            case OrderEntity.STATUS_PAYMENT_PENDING -> "Đơn chưa thanh toán, hãy dùng chức năng hủy đơn chờ thanh toán.";
            default -> "Đơn hàng đang ở trạng thái " + status + " nên không hủy được.";
        };
    }

    private static String resolveReason(Actor actor, String reason, boolean accepted) {
        String trimmed = reason == null ? "" : reason.strip();
        if (trimmed.length() > 500) trimmed = trimmed.substring(0, 500);
        return switch (actor) {
            case BUYER -> {
                if (trimmed.isEmpty()) {
                    if (accepted) throw new IllegalArgumentException("Vui lòng nhập lý do hủy đơn.");
                    yield "Người mua chủ động hủy đơn";
                }
                yield trimmed;
            }
            case SELLER -> {
                if (trimmed.isEmpty()) {
                    throw new IllegalArgumentException(accepted ? "Vui lòng nhập lý do hủy đơn." : "Vui lòng nhập lý do từ chối nhận đơn.");
                }
                yield (accepted ? "Người bán hủy đơn: " : "Người bán từ chối nhận đơn: ") + trimmed;
            }
            case KTV -> {
                if (trimmed.isEmpty()) throw new IllegalArgumentException("KTV phải nhập lý do hủy đơn.");
                yield "KTV hủy đơn: " + trimmed;
            }
            case SYSTEM -> trimmed.isEmpty() ? OVERDUE_REASON : trimmed;
            case CARRIER -> trimmed;
        };
    }

    private static String message(Actor actor, String fromStatus, CancellationRefundResult refund, StockOutcome stock) {
        boolean sellerReject = actor == Actor.SELLER && OrderEntity.STATUS_PAID_HELD.equals(fromStatus);
        StringBuilder sb = new StringBuilder(sellerReject ? "Đã từ chối nhận đơn." : "Đơn hàng đã được hủy.");
        BigDecimal cash = refund.refundedCash() == null ? BigDecimal.ZERO : refund.refundedCash();
        if (cash.signum() > 0) sb.append(" Đã hoàn ").append(money(cash)).append(" cho Người mua.");
        if (refund.refundedCoins() > 0) sb.append(" Đã trả ").append(refund.refundedCoins()).append(" xu.");
        if (!refund.hasAnything()) sb.append(" Không có khoản tiền hoặc xu cần hoàn.");
        sb.append(switch (stock) {
            case RELEASED -> " Phần hàng giữ cho đơn đã được nhả;";
            case RESTOCKED -> " Sản phẩm được mở bán lại;";
            case AWAITING_INSPECTION -> " Hàng hoàn về chờ Người bán kiểm tra trước khi mở bán lại;";
        });
        sb.append(" voucher đã dùng không được cấp lại.");
        return sb.toString();
    }

    private void recordEvent(long orderId, Long actorId, String type, String reason, String metadataJson,
                             String commandKey, Instant now) {
        jdbc.update("""
                        INSERT INTO og_compat.order_events(event_id, order_id, actor_id, event_type, reason, metadata, occurred_at, command_key)
                        VALUES (?, ?, ?, ?, ?, ?::jsonb, ?, ?)
                        """,
                UUID.randomUUID(), orderId, actorId, type, reason, metadataJson, Timestamp.from(now), commandKey);
    }

    private boolean eventExists(String commandKey) {
        Integer n = jdbc.queryForObject("SELECT count(*) FROM og_compat.order_events WHERE command_key = ?", Integer.class, commandKey);
        return n != null && n > 0;
    }

    private void requireJdbc() {
        if (jdbc == null) throw new IllegalStateException("Chức năng mở bán lại hàng hoàn về chưa sẵn sàng.");
    }

    static String cancelledKey(long orderId) { return "UC82:CANCELLED:" + orderId; }

    static String reopenKey(long orderId) { return "UC82:STOCK_REOPENED:" + orderId; }

    private static String plain(BigDecimal amount) {
        return amount == null ? "0" : amount.toPlainString();
    }

    private static String money(BigDecimal amount) {
        return NumberFormat.getIntegerInstance(Locale.forLanguageTag("vi-VN")).format(amount) + " đ";
    }
}
