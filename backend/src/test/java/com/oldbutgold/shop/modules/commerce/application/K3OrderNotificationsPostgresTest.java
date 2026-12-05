package com.oldbutgold.shop.modules.commerce.application;

import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * K3 — UC39/UC40/UC41/UC42/UC45 order notifications against real PostgreSQL.
 *
 * <p>Each case runs in one transaction that is rolled back at the end, so the deferred UC83 checkout
 * aggregate triggers never fire and fixtures stay minimal. Notices are asserted on the transactional
 * outbox rows ({@code public.outbox_events}) written in that same transaction — which is exactly the
 * K3 contract: notice and business change commit or roll back together.</p>
 */
@SpringBootTest
@ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
@DisplayName("K3 order notifications (UC39/40/41/42/45)")
class K3OrderNotificationsPostgresTest {

    @DynamicPropertySource
    static void configureProperties(DynamicPropertyRegistry registry) {
        String url = PostgresTestSafetyGuard.resolveAndAssertSafeFromEnv("OGSHOP_TEST_DB_URL");
        registry.add("spring.datasource.url", () -> url);
        registry.add("spring.datasource.username", () -> System.getenv("OGSHOP_TEST_DB_USER"));
        registry.add("spring.datasource.password", () -> System.getenv("OGSHOP_TEST_DB_PASSWORD"));
        registry.add("spring.datasource.hikari.connection-init-sql", () -> "SET search_path TO og_compat,public");
        registry.add("spring.flyway.enabled", PostgresTestSafetyGuard::isFlywayOptInEnabled);
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
        registry.add("app.scheduling.order-expiry.enabled", () -> "false");
    }

    @Autowired private OrderNotificationService orderNotifications;
    @Autowired private OrderManagementService orderManagementService;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PlatformTransactionManager txManager;

    private long buyerId;
    private long sellerId;

    private record Row(long recipientId, String type, String title, String content, String destination, Long referenceId) {}

    @BeforeEach
    void setUp() {
        buyerId = createUser("k3buyer");
        sellerId = createUser("k3seller");
    }

    @Test
    @DisplayName("UC45 + UC41: new order with money due notifies seller and buyer once, retries do not duplicate")
    void orderCreatedWithMoneyDue() {
        inRollbackTx(() -> {
            long orderId = createLegacyOrder("PAYMENT_PENDING", new BigDecimal("150000"), Instant.now().plusSeconds(3600));

            orderNotifications.orderCreated(orderId);
            orderNotifications.orderCreated(orderId); // retry / replay

            assertThat(eventCount(orderId)).isEqualTo(2); // uc45 + uc41 initial, no duplicates
            List<Row> seller = notices(orderId, sellerId);
            assertThat(seller).hasSize(1);
            assertThat(seller.getFirst().type()).isEqualTo("ORDER_NEW_FOR_SELLER");
            assertThat(seller.getFirst().content()).contains("2 ngày").contains("chưa cần chuẩn bị hàng");
            assertThat(seller.getFirst().destination()).isEqualTo("ORDER_DETAIL");
            assertThat(seller.getFirst().referenceId()).isEqualTo(orderId);

            List<Row> buyer = notices(orderId, buyerId);
            assertThat(buyer).hasSize(1);
            assertThat(buyer.getFirst().type()).isEqualTo("ORDER_PAYMENT_REQUEST");
            assertThat(buyer.getFirst().content()).contains("150.000 đ").contains("không được gia hạn");
        });
    }

    @Test
    @DisplayName("UC41 negative: a 0 đ order never asks the buyer to pay; UC42 says nothing more to pay")
    void zeroAmountOrderNeverRequestsPayment() {
        inRollbackTx(() -> {
            long orderId = createZeroUc83Order(Instant.now().plusSeconds(600));

            orderNotifications.orderCreated(orderId);
            orderNotifications.paymentReminder(orderId, OrderNotificationService.REMINDER_KEY);
            orderNotifications.orderPaid(orderId);

            List<Row> buyer = notices(orderId, buyerId);
            assertThat(buyer).extracting(Row::type).containsExactly("ORDER_PAID");
            assertThat(buyer.getFirst().content()).contains("không cần trả thêm");
            assertThat(notices(orderId, sellerId)).extracting(Row::type)
                    .containsExactlyInAnyOrder("ORDER_NEW_FOR_SELLER", "ORDER_PAID");
        });
    }

    @Test
    @DisplayName("UC42: paid notice tells the seller money is held, not disbursed")
    void orderPaidNotDisbursed() {
        inRollbackTx(() -> {
            long orderId = createLegacyOrder("PAID_HELD", new BigDecimal("200000"), Instant.now().plusSeconds(600));

            orderNotifications.orderPaid(orderId);
            orderNotifications.orderPaid(orderId);

            assertThat(notices(orderId, buyerId)).hasSize(1);
            List<Row> seller = notices(orderId, sellerId);
            assertThat(seller).hasSize(1);
            assertThat(seller.getFirst().content()).contains("chưa giải ngân");
        });
    }

    @Test
    @DisplayName("UC39: cancel notice keeps the reason and never claims the refund is done")
    void cancelIsNotRefund() {
        inRollbackTx(() -> {
            long orderId = createLegacyOrder("CANCELLED", new BigDecimal("90000"), Instant.now().plusSeconds(600));

            orderNotifications.statusChanged(orderId, "CANCELLED", "Người bán hết hàng");
            orderNotifications.statusChanged(orderId, "CANCELLED", "Người bán hết hàng");

            List<Row> buyer = notices(orderId, buyerId);
            assertThat(buyer).hasSize(1);
            assertThat(buyer.getFirst().type()).isEqualTo("ORDER_STATUS_CHANGED");
            assertThat(buyer.getFirst().content())
                    .contains("Người bán hết hàng")
                    .contains("Hủy đơn chưa có nghĩa đã hoàn tiền xong");
            assertThat(notices(orderId, sellerId)).hasSize(1);
        });
    }

    @Test
    @DisplayName("UC39: each distinct milestone notifies once; unknown statuses are ignored")
    void milestonesDedupedPerStatus() {
        inRollbackTx(() -> {
            long orderId = createLegacyOrder("DELIVERED", new BigDecimal("90000"), Instant.now().plusSeconds(600));

            orderNotifications.statusChanged(orderId, "SHIPPED");
            orderNotifications.statusChanged(orderId, "SHIPPED");
            orderNotifications.statusChanged(orderId, "DELIVERED");
            orderNotifications.statusChanged(orderId, "PAYMENT_PENDING"); // not a UC39 milestone

            assertThat(eventCount(orderId)).isEqualTo(2);
            assertThat(notices(orderId, buyerId)).hasSize(2);
            List<Row> seller = notices(orderId, sellerId);
            assertThat(seller).hasSize(2);
            assertThat(seller).anySatisfy(r -> assertThat(r.content()).contains("chưa đồng nghĩa đã giải ngân"));
        });
    }

    @Test
    @DisplayName("Rollback: the notice is written in the caller's transaction and disappears with it")
    void rollbackLeavesNoNotice() {
        AtomicLong order = new AtomicLong();
        inRollbackTx(() -> {
            long orderId = createLegacyOrder("SELLER_CONFIRMED", new BigDecimal("90000"), Instant.now().plusSeconds(600));
            order.set(orderId);
            orderNotifications.statusChanged(orderId, "SELLER_CONFIRMED");
            assertThat(eventExists("uc39:order:" + orderId + ":SELLER_CONFIRMED")).isTrue();
        });
        assertThat(eventExists("uc39:order:" + order.get() + ":SELLER_CONFIRMED")).isFalse();
    }

    @Test
    @DisplayName("UC40: review notice is not a refund; confirmed refund shows money and coins separately, once")
    void refundReviewThenConfirmed() {
        inRollbackTx(() -> {
            long orderId = createLegacyOrder("REFUNDED", new BigDecimal("300000"), Instant.now().plusSeconds(600));

            orderNotifications.refundUnderReview(orderId, "uc83-decision:1", "Hàng không đúng mô tả");
            orderNotifications.refundUnderReview(orderId, "uc83-decision:1", "Hàng không đúng mô tả");
            orderNotifications.refundConfirmed(orderId, "uc83-settlement", new BigDecimal("250000"), 500);
            orderNotifications.refundConfirmed(orderId, "uc83-settlement", new BigDecimal("250000"), 500);

            List<Row> buyer = notices(orderId, buyerId);
            assertThat(buyer).hasSize(2);
            assertThat(buyer).anySatisfy(r -> assertThat(r.content())
                    .contains("đang được xem xét hoàn tiền")
                    .contains("chưa có nghĩa đã hoàn xong"));
            assertThat(buyer).anySatisfy(r -> assertThat(r.content())
                    .contains("tiền hoàn: 250.000 đ")
                    .contains("xu được trả: 500 xu")
                    .contains("Voucher đã dùng không được cấp lại"));
            assertThat(notices(orderId, sellerId)).hasSize(2);
        });
    }

    @Test
    @DisplayName("UC40 negative: nothing confirmed means no refund notice")
    void emptyRefundSendsNothing() {
        inRollbackTx(() -> {
            long orderId = createLegacyOrder("REFUNDED", new BigDecimal("300000"), Instant.now().plusSeconds(600));

            orderNotifications.refundConfirmed(orderId, "uc83-settlement", BigDecimal.ZERO, 0);

            assertThat(eventCount(orderId)).isZero();
        });
    }

    @Test
    @DisplayName("UC41 reminder pass: only unpaid orders near the original deadline, once per order")
    void reminderPass() {
        inRollbackTx(() -> {
            Instant now = Instant.now();
            long dueSoon = createLegacyOrder("PAYMENT_PENDING", new BigDecimal("120000"), now.plusSeconds(10 * 60));
            long dueLater = createLegacyOrder("PAYMENT_PENDING", new BigDecimal("120000"), now.plusSeconds(50 * 60));
            long cancelled = createLegacyOrder("CANCELLED", new BigDecimal("120000"), now.plusSeconds(10 * 60));

            orderNotifications.remindDuePayments(now);
            orderNotifications.remindDuePayments(now.plusSeconds(60)); // next scheduler tick

            List<Row> reminders = notices(dueSoon, buyerId);
            assertThat(reminders).hasSize(1);
            assertThat(reminders.getFirst().type()).isEqualTo("ORDER_PAYMENT_REQUEST");
            assertThat(reminders.getFirst().title()).startsWith("Nhắc thanh toán");
            assertThat(eventCount(dueLater)).isZero();
            assertThat(eventCount(cancelled)).isZero();
        });
    }

    @Test
    @DisplayName("Hook: expiry cancel in OrderManagementService notifies both parties with the 1-hour reason")
    void expiryCancelHook() {
        inRollbackTx(() -> {
            long orderId = createLegacyOrder("PAYMENT_PENDING", new BigDecimal("120000"), Instant.now().minusSeconds(60));

            orderManagementService.expireOverdueOrders();

            List<Row> buyer = notices(orderId, buyerId);
            assertThat(buyer).hasSize(1);
            assertThat(buyer.getFirst().type()).isEqualTo("ORDER_STATUS_CHANGED");
            assertThat(buyer.getFirst().content()).contains("Hết hạn thời gian thanh toán (1 giờ)");
            assertThat(notices(orderId, sellerId)).hasSize(1);
        });
    }

    // ---- helpers ----

    private void inRollbackTx(Runnable action) {
        new TransactionTemplate(txManager).executeWithoutResult(status -> {
            try {
                action.run();
            } finally {
                status.setRollbackOnly();
            }
        });
    }

    private boolean eventExists(String eventKey) {
        UUID id = UUID.nameUUIDFromBytes(("og-listing:" + eventKey).getBytes(StandardCharsets.UTF_8));
        Integer n = jdbc.queryForObject("SELECT COUNT(*) FROM public.outbox_events WHERE event_id = ?", Integer.class, id);
        return n != null && n > 0;
    }

    private int eventCount(long orderId) {
        Integer n = jdbc.queryForObject("""
                SELECT COUNT(*) FROM public.outbox_events
                WHERE aggregate_type = 'ORDER' AND event_type = 'ORDER_NOTIFICATION' AND aggregate_id = ?
                """, Integer.class, Long.toString(orderId));
        return n == null ? 0 : n;
    }

    private List<Row> notices(long orderId, long recipientId) {
        return jdbc.query("""
                SELECT (n->>'recipientId')::bigint AS recipient_id, n->>'type' AS type, n->>'title' AS title,
                       n->>'content' AS content, n->>'destination' AS destination,
                       (n->>'referenceId')::bigint AS reference_id
                FROM public.outbox_events e, jsonb_array_elements(e.payload->'notices') n
                WHERE e.aggregate_type = 'ORDER' AND e.aggregate_id = ? AND (n->>'recipientId')::bigint = ?
                ORDER BY e.occurred_at, e.event_id
                """, (rs, i) -> new Row(rs.getLong("recipient_id"), rs.getString("type"), rs.getString("title"),
                rs.getString("content"), rs.getString("destination"), rs.getObject("reference_id", Long.class)),
                Long.toString(orderId), recipientId);
    }

    private long createUser(String prefix) {
        return jdbc.queryForObject(
                "INSERT INTO og_compat.users(email, password_hash, full_name) VALUES (?, 'fixture_pass', ?) RETURNING user_id",
                Long.class, prefix + "_" + UUID.randomUUID() + "@example.test", "User " + prefix);
    }

    private UUID createCheckoutGroup(BigDecimal expectedTotal, Instant paymentDueAt) {
        UUID groupId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO checkout_groups(
                    group_id, buyer_id, command_key, request_digest, address_snapshot,
                    delivery_method, payment_method, expected_total, created_at, payment_due_at
                ) VALUES (
                    ?, ?, ?, repeat('a', 64),
                    '{"recipient_name":"K3 Buyer","phone_number":"0912345678","province":"HN","district":"BD","ward":"Ward","detail_address":"Detail address"}'::jsonb,
                    'SELF_PICKUP', 'BANK_TRANSFER_MOCK', ?, ?, ?
                )
                """, groupId, buyerId, "CMD_K3_" + UUID.randomUUID(), expectedTotal,
                // checkout_groups_check: payment_due_at must equal created_at + 1 hour (fixed UC41 deadline).
                Timestamp.from(paymentDueAt.minusSeconds(3600)), Timestamp.from(paymentDueAt));
        return groupId;
    }

    /** LEGACY_V14 order (total = subtotal > 0); CANCELLED rows carry cancelled_at + reason per ck_orders_terminal_time. */
    private long createLegacyOrder(String status, BigDecimal total, Instant paymentDueAt) {
        UUID groupId = createCheckoutGroup(total, paymentDueAt);
        boolean cancelled = "CANCELLED".equals(status);
        Timestamp createdAt = Timestamp.from(paymentDueAt.minusSeconds(3600));
        return jdbc.queryForObject("""
                INSERT INTO og_compat.orders(
                    checkout_group_id, buyer_id, seller_id, shipping_recipient_name, shipping_phone_number,
                    shipping_province, shipping_district, shipping_ward, shipping_detail_address,
                    subtotal, shipping_fee, total_amount, seller_proceeds,
                    voucher_discount_amount, buyer_system_fee, seller_system_fee,
                    created_at, payment_due_at, status, workflow_model, cancelled_at, cancellation_reason
                ) VALUES (
                    ?, ?, ?, 'K3 Buyer', '0912345678',
                    'HN', 'BD', 'Ward', 'Detail address',
                    ?, 0, ?, ?,
                    0, 0, 0,
                    ?, ?, ?, 'LEGACY_V14', ?, ?
                ) RETURNING order_id
                """, Long.class, groupId, buyerId, sellerId, total, total, total,
                createdAt, Timestamp.from(paymentDueAt), status,
                cancelled ? Timestamp.from(Instant.now()) : null, cancelled ? "K3 fixture cancel" : null);
    }

    /** UC83 order fully covered by a platform voucher: total_amount = 0 (only UC83 allows a 0 đ total). */
    private long createZeroUc83Order(Instant paymentDueAt) {
        BigDecimal subtotal = new BigDecimal("100000");
        UUID groupId = createCheckoutGroup(BigDecimal.ZERO, paymentDueAt);
        return jdbc.queryForObject("""
                INSERT INTO og_compat.orders(
                    checkout_group_id, group_id, buyer_id, seller_id, shipping_recipient_name, shipping_phone_number,
                    shipping_province, shipping_district, shipping_ward, shipping_detail_address,
                    subtotal, shipping_fee, total_amount, voucher_discount_amount, buyer_system_fee, seller_system_fee,
                    seller_proceeds, created_at, payment_due_at, workflow_model, return_allowed, delivery_method,
                    handover_day, status
                ) VALUES (
                    ?, ?, ?, ?, 'K3 Buyer', '0912345678',
                    'HN', 'BD', 'Ward', 'Detail address',
                    ?, 0, 0, ?, 0, 0,
                    ?, ?, ?, 'UC83', true, 'SELF_PICKUP',
                    CURRENT_DATE, 'PAYMENT_PENDING'
                ) RETURNING order_id
                """, Long.class, groupId, groupId, buyerId, sellerId, subtotal, subtotal, subtotal,
                Timestamp.from(paymentDueAt.minusSeconds(3600)), Timestamp.from(paymentDueAt));
    }
}
