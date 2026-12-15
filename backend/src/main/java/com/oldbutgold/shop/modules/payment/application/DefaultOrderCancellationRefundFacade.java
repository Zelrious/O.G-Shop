package com.oldbutgold.shop.modules.payment.application;

import com.oldbutgold.shop.modules.payment.infrastructure.persistence.PaymentEntity;
import com.oldbutgold.shop.modules.payment.infrastructure.persistence.PaymentRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Hoàn tiền + xu cho đơn đã thanh toán bị hủy trước khi Người bán tiếp nhận (UC82 → UC83, TASK-0153).
 *
 * <p>Ba nguồn tiền, mỗi nguồn có khóa chống trùng riêng:
 * <ul>
 *   <li><b>UC83 — order_fund_components:</b> mỗi phần còn khả dụng tạo một {@code settlement_operation}
 *       {@code cause_type='CANCELLATION'} với {@code command_key = UC82:CANCEL:{orderId}:{componentId}} (unique),
 *       rồi xác nhận giả lập ngay. GOODS_CASH/SHIPPING_CASH → REFUND_BUYER; PLATFORM_* → RETURN_PLATFORM
 *       (đơn 0 đồng: không có giao dịch tiền). Trigger DB tự cộng {@code refunded_amount} và chặn vượt số đã thu.</li>
 *   <li><b>LEGACY_V14 — payments:</b> HELD → REFUNDED (toàn bộ số đã thu; ràng buộc DB bắt refund_amount = amount).
 *       Đã REFUNDED thì bỏ qua.</li>
 *   <li><b>Xu:</b> trả đủ số xu đã trừ của đơn trừ phần đã trả trước đó, ghi {@code CREDIT_REFUND} với
 *       {@code command_key = UC82:CANCEL:COIN:{orderId}} (unique). Voucher không được cấp lại.</li>
 * </ul>
 * Thứ tự khóa: orders (caller) → payments → order_fund_components (trigger) → users (xu).
 */
@Service
@Transactional(propagation = Propagation.MANDATORY)
public class DefaultOrderCancellationRefundFacade implements OrderCancellationRefundFacade {
    private static final Logger log = LoggerFactory.getLogger(DefaultOrderCancellationRefundFacade.class);
    static final String PROVIDER = "INTERNAL_SIMULATED";

    private final JdbcTemplate jdbc;
    private final PaymentRepository paymentRepository;
    private final RefundSettlementService refundSettlementService;
    private final Clock clock;

    public DefaultOrderCancellationRefundFacade(
            JdbcTemplate jdbc,
            PaymentRepository paymentRepository,
            RefundSettlementService refundSettlementService,
            Clock clock
    ) {
        this.jdbc = jdbc;
        this.paymentRepository = paymentRepository;
        this.refundSettlementService = refundSettlementService;
        this.clock = clock;
    }

    @Override
    public CancellationRefundResult refundCancelledOrder(long orderId) {
        OrderRow order = jdbc.query("""
                        SELECT order_id, buyer_id, status, workflow_model, group_id,
                               COALESCE(points_discount_amount, 0) + COALESCE(points_shipping_discount_amount, 0) AS points_total
                        FROM og_compat.orders WHERE order_id = ?
                        """,
                (rs, n) -> new OrderRow(
                        rs.getLong("order_id"),
                        rs.getLong("buyer_id"),
                        rs.getString("status"),
                        rs.getString("workflow_model"),
                        rs.getObject("group_id", UUID.class),
                        rs.getBigDecimal("points_total")),
                orderId).stream().findFirst()
                .orElseThrow(() -> new IllegalArgumentException("Không tìm thấy đơn hàng #" + orderId));
        if (!"CANCELLED".equals(order.status())) {
            throw new IllegalStateException("Chỉ hoàn tiền hủy cho đơn đã hủy. Trạng thái hiện tại: " + order.status());
        }

        Instant now = clock.instant();
        boolean hasComponents = Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM og_compat.order_fund_components WHERE order_id = ?)",
                Boolean.class, orderId));

        BigDecimal cash = BigDecimal.ZERO;
        boolean cashTouched = false;

        // Legacy payment row (UC83 mock buy-now cũng có dòng payments). Khóa sau orders.
        Optional<PaymentEntity> paymentOpt = paymentRepository.findByOrderIdForUpdate(orderId);
        if (paymentOpt.isPresent()) {
            PaymentEntity payment = paymentOpt.get();
            if (PaymentEntity.STATUS_HELD.equals(payment.getStatus())) {
                payment.markRefunded(payment.getAmount(), "Hoàn tiền do hủy đơn #" + orderId + " (UC82)", now);
                paymentRepository.saveAndFlush(payment);
                cashTouched = true;
                if (!hasComponents) cash = cash.add(payment.getAmount());
            }
        }

        if (hasComponents) {
            BigDecimal componentCash = settleComponents(orderId, order.buyerId(), now);
            cash = cash.add(componentCash);
            cashTouched = cashTouched || componentCash.signum() > 0;
        }

        long coins = refundCoins(order, now);
        boolean alreadyDone = !cashTouched && coins == 0;
        log.info("UC82 cancellation refund order={} cash={} coins={} alreadyDone={}", orderId, cash, coins, alreadyDone);
        return new CancellationRefundResult(cash, coins, alreadyDone);
    }

    /** @return tổng tiền mặt hoàn cho Người mua (REFUND_BUYER) được xác nhận trong lần gọi này. */
    private BigDecimal settleComponents(long orderId, long buyerId, Instant now) {
        List<Component> components = jdbc.query("""
                        SELECT component_id, component_type, confirmed_amount,
                               confirmed_amount - reserved_amount - refunded_amount - released_amount AS available
                        FROM og_compat.order_fund_components
                        WHERE order_id = ?
                        ORDER BY component_id
                        """,
                (rs, n) -> new Component(
                        rs.getObject("component_id", UUID.class),
                        rs.getString("component_type"),
                        rs.getBigDecimal("confirmed_amount"),
                        rs.getBigDecimal("available")),
                orderId);
        BigDecimal buyerCash = BigDecimal.ZERO;
        Timestamp nowTs = Timestamp.from(now);
        for (Component c : components) {
            String opType;
            Long recipient;
            if ("GOODS_CASH".equals(c.type()) || "SHIPPING_CASH".equals(c.type())) {
                opType = "REFUND_BUYER";
                recipient = buyerId;
            } else if (c.type() != null && c.type().startsWith("PLATFORM_")) {
                opType = "RETURN_PLATFORM";
                recipient = null;
            } else {
                // LATE_PAYMENT_CASH: thuộc luồng đối soát (UC82 7a), không xử lý ở đây.
                continue;
            }
            String commandKey = "UC82:CANCEL:" + orderId + ":" + c.componentId();
            List<OpRow> existing = jdbc.query(
                    "SELECT operation_id, state FROM og_compat.settlement_operations WHERE command_key = ?",
                    (rs, n) -> new OpRow(rs.getObject("operation_id", UUID.class), rs.getString("state")),
                    commandKey);
            UUID opId;
            if (existing.isEmpty()) {
                if (c.available() == null || c.available().signum() <= 0) continue;
                // REFUND_BUYER phải bằng đúng confirmed_amount (trigger); phần đã giữ/hoàn/giải ngân khác → không hoàn.
                BigDecimal amount = "REFUND_BUYER".equals(opType) ? c.confirmedAmount() : c.available();
                if ("REFUND_BUYER".equals(opType) && c.available().compareTo(c.confirmedAmount()) != 0) {
                    throw new IllegalStateException("Phần tiền " + c.componentId() + " của đơn #" + orderId
                            + " đã có thao tác khác; không thể hoàn toàn bộ khi hủy.");
                }
                opId = UUID.randomUUID();
                jdbc.update("""
                                INSERT INTO og_compat.settlement_operations(
                                    operation_id, component_id, operation_type, amount, cause_type,
                                    recipient_user_id, state, requested_at, command_key)
                                VALUES (?, ?, ?, ?, 'CANCELLATION', ?, 'REQUESTED', ?, ?)
                                """,
                        opId, c.componentId(), opType, amount, recipient, nowTs, commandKey);
            } else {
                OpRow op = existing.getFirst();
                if ("CONFIRMED".equals(op.state())) continue;
                if ("FAILED".equals(op.state())) {
                    throw new IllegalStateException("Thao tác hoàn " + op.operationId() + " của đơn #" + orderId + " đang FAILED.");
                }
                opId = op.operationId();
            }
            int updated = jdbc.update("""
                            UPDATE og_compat.settlement_operations
                            SET state = 'CONFIRMED', confirmed_at = ?, provider = ?, provider_operation_id = ?
                            WHERE operation_id = ? AND state IN ('REQUESTED', 'PROCESSING')
                            """,
                    nowTs, PROVIDER, "SIM-CANCEL-" + opId, opId);
            if (updated == 1 && "REFUND_BUYER".equals(opType)) {
                BigDecimal amount = jdbc.queryForObject(
                        "SELECT amount FROM og_compat.settlement_operations WHERE operation_id = ?", BigDecimal.class, opId);
                if (amount != null) buyerCash = buyerCash.add(amount);
            }
        }
        return buyerCash;
    }

    private long refundCoins(OrderRow order, Instant now) {
        long debited = debitedCoins(order);
        if (debited <= 0) return 0L;
        String commandKey = "UC82:CANCEL:COIN:" + order.orderId();
        // Khóa user trước khi đọc số đã trả để hai giao dịch không cùng tính "còn thiếu".
        jdbc.queryForObject("SELECT user_id FROM public.users WHERE user_id = ? FOR UPDATE", Long.class, order.buyerId());
        Integer exists = jdbc.queryForObject(
                "SELECT count(*) FROM og_compat.reward_ledger WHERE command_key = ?", Integer.class, commandKey);
        if (exists != null && exists > 0) return 0L;
        Long alreadyRefunded = jdbc.queryForObject("""
                        SELECT COALESCE(SUM(points_delta), 0) FROM og_compat.reward_ledger
                        WHERE order_id = ? AND entry_type = 'CREDIT_REFUND'
                        """, Long.class, order.orderId());
        long coins = debited - (alreadyRefunded == null ? 0L : alreadyRefunded);
        if (coins <= 0) return 0L;
        Integer accounts = jdbc.queryForObject(
                "SELECT count(*) FROM og_compat.reward_accounts WHERE user_id = ?", Integer.class, order.buyerId());
        if (accounts == null || accounts == 0) {
            jdbc.update("INSERT INTO og_compat.reward_accounts(user_id) VALUES (?)", order.buyerId());
        }
        jdbc.update("""
                        INSERT INTO og_compat.reward_ledger(
                            entry_id, user_id, entry_type, points_delta, order_id, reason, command_key, expires_at)
                        VALUES (?, ?, 'CREDIT_REFUND', ?, ?, ?, ?, ?)
                        """,
                UUID.randomUUID(), order.buyerId(), coins, order.orderId(),
                "REFUND:CANCELLATION:" + order.orderId(), commandKey,
                Timestamp.from(D10ExpiryCalculator.calculateExpiry(now)));
        return coins;
    }

    /**
     * Số xu đã trừ của đơn: ưu tiên bút toán DEBIT_CHECKOUT gắn trực tiếp đơn (mua ngay); nếu đơn thuộc nhóm có
     * bút toán cấp nhóm thì lấy phần của đơn theo quy tắc canonical (fail-closed). Đơn có ghi giảm bằng xu
     * nhưng không tìm thấy bút toán → dừng (không đoán số xu).
     */
    private long debitedCoins(OrderRow order) {
        Long direct = jdbc.queryForObject("""
                        SELECT COALESCE(-SUM(points_delta), 0) FROM og_compat.reward_ledger
                        WHERE order_id = ? AND entry_type = 'DEBIT_CHECKOUT'
                        """, Long.class, order.orderId());
        if (direct != null && direct > 0) return direct;
        if (order.groupId() != null) {
            Integer groupDebits = jdbc.queryForObject("""
                            SELECT count(*) FROM og_compat.reward_ledger
                            WHERE group_id = ? AND entry_type = 'DEBIT_CHECKOUT'
                            """, Integer.class, order.groupId());
            if (groupDebits != null && groupDebits > 0) {
                return refundSettlementService.getCanonicalDebitedCoinsOrFailClosed(order.orderId(), null);
            }
        }
        if (order.pointsTotal() != null && order.pointsTotal().signum() > 0) {
            throw new IllegalStateException("Đơn #" + order.orderId()
                    + " có giảm giá bằng xu nhưng không tìm thấy bút toán trừ xu; không thể xác định số xu cần trả.");
        }
        return 0L;
    }

    private record OrderRow(long orderId, long buyerId, String status, String workflowModel, UUID groupId, BigDecimal pointsTotal) {}

    private record Component(UUID componentId, String type, BigDecimal confirmedAmount, BigDecimal available) {}

    private record OpRow(UUID operationId, String state) {}
}
