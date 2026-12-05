package com.oldbutgold.shop.modules.commerce.application;

import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade;
import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade.Destination;
import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade.Notice;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Timestamp;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;

/**
 * K3 — UC39/UC40/UC41/UC42/UC45 order notifications.
 *
 * <p>Joins the caller's transaction (REQUIRED) and writes only to the platform
 * outbox. Event keys are deterministic per (UC, order, fact) so replays, retries and concurrent
 * workers produce at most one notice per recipient. The order snapshot is read with SQL so callers
 * that change orders through raw SQL are supported; the status itself is passed in explicitly
 * because a JPA caller may not have flushed it yet.</p>
 */
@Service
public class OrderNotificationService implements OrderNotificationFacade {

    static final String TYPE_NEW_ORDER = "ORDER_NEW_FOR_SELLER";        // UC45
    static final String TYPE_PAYMENT_REQUEST = "ORDER_PAYMENT_REQUEST"; // UC41
    static final String TYPE_PAID = "ORDER_PAID";                       // UC42
    static final String TYPE_STATUS = "ORDER_STATUS_CHANGED";           // UC39
    static final String TYPE_REFUND = "ORDER_REFUND";                   // UC40

    private static final ZoneId VN = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm dd/MM/yyyy").withZone(VN);

    private final PlatformNotificationFacade notices;
    private final JdbcTemplate jdbc;

    public OrderNotificationService(PlatformNotificationFacade notices, JdbcTemplate jdbc) {
        this.notices = notices;
        this.jdbc = jdbc;
    }

    record OrderSnapshot(long orderId, Long buyerId, Long sellerId, String status, BigDecimal totalAmount,
                         BigDecimal coinsUsed, Instant paymentDueAt, String productSummary, String cancellationReason) {
        boolean moneyDue() { return totalAmount != null && totalAmount.signum() > 0; }
    }

    @Override
    @Transactional
    public void orderCreated(long orderId) {
        snapshot(orderId).ifPresent(o -> {
            if (o.sellerId() != null) {
                String state = o.moneyDue()
                        ? "Đơn đang chờ Người mua thanh toán; chưa cần chuẩn bị hàng cho đến khi đơn đủ điều kiện thanh toán."
                        : "Đơn 0 đồng đã đủ điều kiện thanh toán.";
                send("uc45:order:" + orderId, orderId, List.of(new Notice(o.sellerId(), TYPE_NEW_ORDER,
                        "Có người mua hàng · Đơn #" + orderId,
                        "Đơn mới #" + orderId + " cho " + o.productSummary() + ". " + state
                                + " Sau khi đủ điều kiện thanh toán, vui lòng tiếp nhận đơn trong 2 ngày.",
                        Destination.ORDER_DETAIL, orderId, 0)));
            }
            if (o.buyerId() != null && o.moneyDue() && "PAYMENT_PENDING".equals(o.status())) {
                send("uc41:order:" + orderId + ":initial", orderId, List.of(paymentRequest(o, false)));
            }
        });
    }

    @Override
    @Transactional
    public void paymentReminder(long orderId, String reminderKey) {
        snapshot(orderId).ifPresent(o -> {
            // BR-UC41-01: stop once the order is cancelled, fully paid or owes 0 đ.
            if (o.buyerId() == null || !o.moneyDue() || !"PAYMENT_PENDING".equals(o.status())) return;
            send("uc41:order:" + orderId + ":" + reminderKey, orderId, List.of(paymentRequest(o, true)));
        });
    }

    /** Minutes before the original deadline at which the single UC41 reminder is sent. */
    static final long REMINDER_WINDOW_MINUTES = 15;
    static final String REMINDER_KEY = "reminder-15m";

    /**
     * UC41 reminder pass: one reminder per order that still owes money and whose original deadline
     * falls within the reminder window. The deadline is never extended; the dedupe key makes repeated
     * scheduler runs safe.
     */
    @Transactional
    public int remindDuePayments(Instant now) {
        List<Long> due = jdbc.queryForList("""
                SELECT order_id
                FROM og_compat.orders
                WHERE status = 'PAYMENT_PENDING'
                  AND total_amount > 0
                  AND payment_due_at > ?
                  AND payment_due_at <= ?
                ORDER BY payment_due_at, order_id
                LIMIT 200
                """, Long.class, Timestamp.from(now), Timestamp.from(now.plusSeconds(REMINDER_WINDOW_MINUTES * 60)));
        due.forEach(id -> paymentReminder(id, REMINDER_KEY));
        return due.size();
    }

    @Override
    @Transactional
    public void orderPaid(long orderId) {
        snapshot(orderId).ifPresent(o -> {
            List<Notice> batch = new ArrayList<>();
            // points_*_discount_amount are VND values (coins × point_value), so show them as money, not coin counts.
            String coins = o.coinsUsed().signum() > 0 ? "; giảm bằng xu: " + money(o.coinsUsed()) : "";
            if (o.buyerId() != null) {
                String body = o.moneyDue()
                        ? "Đơn #" + orderId + " đã đủ điều kiện thanh toán. Tiền thực trả: " + money(o.totalAmount()) + coins
                                + ". Đơn đang chờ Người bán tiếp nhận."
                        : "Đơn #" + orderId + " là đơn 0 đồng, không cần trả thêm tiền" + coins
                                + ". Đơn đã đủ điều kiện tiếp nhận và đang chờ Người bán xử lý.";
                batch.add(new Notice(o.buyerId(), TYPE_PAID, "Đơn #" + orderId + " đã đủ điều kiện thanh toán", body,
                        Destination.ORDER_DETAIL, orderId, 0));
            }
            if (o.sellerId() != null) {
                batch.add(new Notice(o.sellerId(), TYPE_PAID, "Đơn #" + orderId + " đã đủ điều kiện thanh toán",
                        "Đơn #" + orderId + " (" + o.productSummary() + ") đã đủ điều kiện thanh toán; tiền được giữ an toàn và "
                                + "chưa giải ngân cho đến khi đơn hoàn tất. Vui lòng tiếp nhận đơn trong 2 ngày.",
                        Destination.ORDER_DETAIL, orderId, 0));
            }
            send("uc42:order:" + orderId, orderId, batch);
        });
    }

    @Override
    @Transactional
    public void statusChanged(long orderId, String status, String reason) {
        if (status == null || status.isBlank()) return;
        snapshot(orderId).ifPresent(o -> {
            String buyerText;
            String sellerText;
            String label;
            switch (status) {
                case "UNDER_REVIEW" -> {
                    label = "đang chờ phê duyệt";
                    buyerText = "Thanh toán của đơn #" + orderId + " đang được hệ thống rà soát trước khi đơn được xử lý.";
                    sellerText = "Đơn #" + orderId + " đang chờ phê duyệt thanh toán; chưa cần chuẩn bị hàng.";
                }
                case "SELLER_CONFIRMED" -> {
                    label = "đang xử lý";
                    buyerText = "Người bán đã tiếp nhận đơn #" + orderId + " và đang chuẩn bị hàng.";
                    sellerText = "Bạn đã tiếp nhận đơn #" + orderId + ". Vui lòng bàn giao hàng cho đơn vị vận chuyển đúng hẹn.";
                }
                case "SHIPPED" -> {
                    label = "đang giao";
                    buyerText = "Đơn #" + orderId + " đang được giao đến bạn.";
                    sellerText = "Đơn #" + orderId + " đã được bàn giao và đang trên đường giao.";
                }
                case "OUT_FOR_DELIVERY" -> {
                    label = "sắp đến";
                    buyerText = "Đơn #" + orderId + " đang được giao và sắp đến nơi. Vui lòng chú ý điện thoại.";
                    sellerText = "Đơn #" + orderId + " đang ở chặng giao cuối cho Người mua.";
                }
                case "DELIVERED" -> {
                    label = "giao thành công";
                    buyerText = "Đơn #" + orderId + " đã giao thành công. Hãy kiểm tra hàng trong thời hạn kiểm tra.";
                    sellerText = "Đơn #" + orderId + " đã giao thành công. Giao xong chưa đồng nghĩa đã giải ngân; "
                            + "tiền được giải ngân khi đơn hoàn tất.";
                }
                case "COMPLETED" -> {
                    label = "đã hoàn tất";
                    buyerText = "Đơn #" + orderId + " đã hoàn tất.";
                    sellerText = "Đơn #" + orderId + " đã hoàn tất. Khoản giải ngân được xử lý theo quy trình ký quỹ.";
                }
                case "DISPUTED" -> {
                    label = "đang khiếu nại";
                    buyerText = "Đơn #" + orderId + " đang trong quá trình xử lý khiếu nại.";
                    sellerText = "Đơn #" + orderId + " đang có khiếu nại cần xử lý. Tiền vẫn được giữ cho đến khi có kết quả.";
                }
                case "CANCELLED" -> {
                    label = "bị hủy";
                    // A JPA caller may not have flushed cancellation_reason yet, so prefer the explicit reason.
                    String cause = reason != null && !reason.isBlank() ? reason : o.cancellationReason();
                    String why = cause == null || cause.isBlank() ? "" : " Lý do: " + cause.strip() + ".";
                    buyerText = "Đơn #" + orderId + " đã bị hủy." + why
                            + " Hủy đơn chưa có nghĩa đã hoàn tiền xong; kết quả hoàn tiền (nếu có) sẽ được báo riêng.";
                    sellerText = "Đơn #" + orderId + " đã bị hủy." + why + " Không cần giao hàng cho đơn này.";
                }
                default -> { return; }
            }
            List<Notice> batch = new ArrayList<>();
            String title = "Đơn #" + orderId + " " + label;
            if (o.buyerId() != null) batch.add(new Notice(o.buyerId(), TYPE_STATUS, title, buyerText, Destination.ORDER_DETAIL, orderId, 0));
            if (o.sellerId() != null) batch.add(new Notice(o.sellerId(), TYPE_STATUS, title, sellerText, Destination.ORDER_DETAIL, orderId, 0));
            send("uc39:order:" + orderId + ":" + status, orderId, batch);
        });
    }

    @Override
    @Transactional
    public void refundUnderReview(long orderId, String reviewKey, String reason) {
        snapshot(orderId).ifPresent(o -> {
            String why = reason == null || reason.isBlank() ? "" : " Nguyên nhân: " + reason.strip() + ".";
            String body = "Đơn #" + orderId + " đang được xem xét hoàn tiền." + why
                    + " Được xem xét hoặc được duyệt hoàn chưa có nghĩa đã hoàn xong; kết quả sẽ được báo khi xác nhận.";
            List<Notice> batch = new ArrayList<>();
            String title = "Đơn #" + orderId + " đang xem xét hoàn tiền";
            if (o.buyerId() != null) batch.add(new Notice(o.buyerId(), TYPE_REFUND, title, body, Destination.ORDER_DETAIL, orderId, 0));
            if (o.sellerId() != null) batch.add(new Notice(o.sellerId(), TYPE_REFUND, title, body, Destination.ORDER_DETAIL, orderId, 0));
            send("uc40:order:" + orderId + ":review:" + reviewKey, orderId, batch);
        });
    }

    @Override
    @Transactional
    public void refundConfirmed(long orderId, String operationKey, BigDecimal refundAmount, long refundedCoins) {
        snapshot(orderId).ifPresent(o -> {
            BigDecimal amount = refundAmount == null ? BigDecimal.ZERO : refundAmount.max(BigDecimal.ZERO);
            List<String> parts = new ArrayList<>();
            if (amount.signum() > 0) parts.add("tiền hoàn: " + money(amount));
            if (refundedCoins > 0) parts.add("xu được trả: " + coins(BigDecimal.valueOf(refundedCoins)));
            if (parts.isEmpty()) return; // nothing confirmed to report
            String result = String.join("; ", parts);
            List<Notice> batch = new ArrayList<>();
            String title = "Đơn #" + orderId + " đã hoàn tiền";
            if (o.buyerId() != null) {
                batch.add(new Notice(o.buyerId(), TYPE_REFUND, title,
                        "Kết quả hoàn của đơn #" + orderId + " đã được xác nhận: " + result + ". Voucher đã dùng không được cấp lại.",
                        Destination.ORDER_DETAIL, orderId, 0));
            }
            if (o.sellerId() != null) {
                batch.add(new Notice(o.sellerId(), TYPE_REFUND, title,
                        "Đơn #" + orderId + " đã được hoàn cho Người mua (" + result + "). Khoản này không được giải ngân cho bạn.",
                        Destination.ORDER_DETAIL, orderId, 0));
            }
            send("uc40:order:" + orderId + ":refund:" + operationKey, orderId, batch);
        });
    }

    private Notice paymentRequest(OrderSnapshot o, boolean reminder) {
        String due = o.paymentDueAt() == null ? "" : " trước " + TIME.format(o.paymentDueAt());
        return new Notice(o.buyerId(), TYPE_PAYMENT_REQUEST,
                (reminder ? "Nhắc thanh toán · Đơn #" : "Cần thanh toán · Đơn #") + o.orderId(),
                "Đơn #" + o.orderId() + " còn " + money(o.totalAmount()) + " cần thanh toán" + due
                        + ". Hạn thanh toán không được gia hạn; quá hạn đơn sẽ tự hủy. Mở đơn để tiếp tục thanh toán.",
                Destination.ORDER_DETAIL, o.orderId(), 0);
    }

    private void send(String eventKey, long orderId, List<Notice> batch) {
        if (batch.isEmpty()) return; // Exception 2a: no eligible recipient, nothing to send
        notices.enqueue(eventKey, orderId, batch);
    }

    Optional<OrderSnapshot> snapshot(long orderId) {
        return jdbc.query("""
                SELECT o.order_id, o.buyer_id, o.seller_id, o.status, o.total_amount,
                       COALESCE(o.points_discount_amount, 0) + COALESCE(o.points_shipping_discount_amount, 0) AS coins_used,
                       o.payment_due_at, o.cancellation_reason,
                       (SELECT min(oi.product_title) FROM og_compat.order_items oi WHERE oi.order_id = o.order_id) AS first_title,
                       (SELECT count(*) FROM og_compat.order_items oi WHERE oi.order_id = o.order_id) AS item_count
                FROM og_compat.orders o WHERE o.order_id = ?
                """, (rs, n) -> {
            Timestamp due = rs.getTimestamp("payment_due_at");
            String title = rs.getString("first_title");
            long count = rs.getLong("item_count");
            String summary = title == null || title.isBlank() ? "sản phẩm của bạn"
                    : "\"" + title.strip() + "\"" + (count > 1 ? " và " + (count - 1) + " sản phẩm khác" : "");
            return new OrderSnapshot(
                    rs.getLong("order_id"),
                    rs.getObject("buyer_id", Long.class),
                    rs.getObject("seller_id", Long.class),
                    rs.getString("status"),
                    rs.getBigDecimal("total_amount"),
                    rs.getBigDecimal("coins_used"),
                    due == null ? null : due.toInstant(),
                    summary,
                    rs.getString("cancellation_reason"));
        }, orderId).stream().findFirst();
    }

    static String money(BigDecimal value) {
        DecimalFormat f = new DecimalFormat("#,##0", DecimalFormatSymbols.getInstance(Locale.of("vi", "VN")));
        return f.format((value == null ? BigDecimal.ZERO : value).setScale(0, RoundingMode.HALF_UP)) + " đ";
    }

    static String coins(BigDecimal value) {
        DecimalFormat f = new DecimalFormat("#,##0", DecimalFormatSymbols.getInstance(Locale.of("vi", "VN")));
        return f.format((value == null ? BigDecimal.ZERO : value).setScale(0, RoundingMode.HALF_UP)) + " xu";
    }
}
