package com.oldbutgold.shop.modules.commerce.application;

import com.oldbutgold.shop.modules.platform.application.NotificationService;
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
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * K3 — UC39/UC40/UC41/UC42/UC45 order notifications against real PostgreSQL.
 *
 * <p>Verifies recipients, content rules (0 đ needs no payment, cancel is not a refund, refund money
 * and coins shown separately), deterministic dedupe on retries, rollback safety, the UC41 reminder
 * pass and the expiry-cancel hook in {@link OrderManagementService}.</p>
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
    @Autowired private NotificationService notificationService;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PlatformTransactionManager txManager;

    private long buyerId;
    private long sellerId;

    private record Row(String type, String title, String content, String referenceType, Long referenceId) {}

    @BeforeEach
    void setUp() {
        buyerId = createUser("k3buyer");
        sellerId = createUser("k3seller");
    }

    @Test
    @DisplayName("UC45 + UC41: new order with money due notifies seller and buyer once, retries do not duplicate")
    void orderCreatedWithMoneyDue() {
        long orderId = createOrder("PAYMENT_PENDING", new BigDecimal("150000"), Instant.now().plusSeconds(3600));

        inTx(() -> orderNotifications.orderCreated(orderId));
        inTx(() -> orderNotifications.orderCreated(orderId)); // retry / replay
        drain();

        List<Row> seller = notices(sellerId);
        assertThat(seller).hasSize(1);
        assertThat(seller.getFirst().type()).isEqualTo("ORDER_NEW_FOR_SELLER");
        assertThat(seller.getFirst().content()).contains("2 ngày").contains("chưa cần chuẩn bị hàng");
        assertThat(seller.getFirst().referenceType()).isEqualTo("ORDER");
        assertThat(seller.getFirst().referenceId()).isEqualTo(orderId);

        List<Row> buyer = notices(buyerId);
        assertThat(buyer).hasSize(1);
        assertThat(buyer.getFirst().type()).isEqualTo("ORDER_PAYMENT_REQUEST");
        assertThat(buyer.getFirst().content()).contains("150.000 đ").contains("không được gia hạn");
    }

    @Test
    @DisplayName("UC41 negative: a 0 đ order never asks the buyer to pay; UC42 says nothing more to pay")
    void zeroAmountOrderNeverRequestsPayment() {
        long orderId = createOrder("PAYMENT_PENDING", BigDecimal.ZERO, Instant.now().plusSeconds(600));

        inTx(() -> orderNotifications.orderCreated(orderId));
        inTx(() -> orderNotifications.paymentReminder(orderId, "reminder-15m"));
        inTx(() -> orderNotifications.orderPaid(orderId));
        drain();

        List<Row> buyer = notices(buyerId);
        assertThat(buyer).extracting(Row::type).doesNotContain("ORDER_PAYMENT_REQUEST");
        assertThat(buyer).extracting(Row::type).containsExactly("ORDER_PAID");
        assertThat(buyer.getFirst().content()).contains("không cần trả thêm");
        assertThat(notices(sellerId)).extracting(Row::type).containsExactlyInAnyOrder("ORDER_NEW_FOR_SELLER", "ORDER_PAID");
    }

    @Test
    @DisplayName("UC42: paid notice tells the seller money is held, not disbursed")
    void orderPaidNotDisbursed() {
        long orderId = createOrder("PAID_HELD", new BigDecimal("200000"), Instant.now().plusSeconds(600));

        inTx(() -> orderNotifications.orderPaid(orderId));
        inTx(() -> orderNotifications.orderPaid(orderId));
        drain();

        assertThat(notices(buyerId)).hasSize(1);
        List<Row> seller = notices(sellerId);
        assertThat(seller).hasSize(1);
        assertThat(seller.getFirst().content()).contains("chưa giải ngân");
    }

    @Test
    @DisplayName("UC39: cancel notice keeps the reason and never claims the refund is done")
    void cancelIsNotRefund() {
        long orderId = createOrder("CANCELLED", new BigDecimal("90000"), Instant.now().plusSeconds(600));

        inTx(() -> orderNotifications.statusChanged(orderId, "CANCELLED", "Người bán hết hàng"));
        inTx(() -> orderNotifications.statusChanged(orderId, "CANCELLED", "Người bán hết hàng"));
        drain();

        List<Row> buyer = notices(buyerId);
        assertThat(buyer).hasSize(1);
        assertThat(buyer.getFirst().type()).isEqualTo("ORDER_STATUS_CHANGED");
        assertThat(buyer.getFirst().content())
                .contains("Người bán hết hàng")
                .contains("Hủy đơn chưa có nghĩa đã hoàn tiền xong");
        assertThat(notices(sellerId)).hasSize(1);
    }

    @Test
    @DisplayName("UC39: each distinct milestone notifies once; unknown statuses are ignored")
    void milestonesDedupedPerStatus() {
        long orderId = createOrder("DELIVERED", new BigDecimal("90000"), Instant.now().plusSeconds(600));

        inTx(() -> {
            orderNotifications.statusChanged(orderId, "SHIPPED");
            orderNotifications.statusChanged(orderId, "SHIPPED");
            orderNotifications.statusChanged(orderId, "DELIVERED");
            orderNotifications.statusChanged(orderId, "PAYMENT_PENDING"); // not a UC39 milestone
        });
        drain();

        assertThat(notices(buyerId)).hasSize(2);
        List<Row> seller = notices(sellerId);
        assertThat(seller).hasSize(2);
        assertThat(seller).anySatisfy(r -> assertThat(r.content()).contains("chưa đồng nghĩa đã giải ngân"));
    }

    @Test
    @DisplayName("Rollback: a notice enqueued in a rolled-back transaction is never delivered")
    void rollbackLeavesNoNotice() {
        long orderId = createOrder("SELLER_CONFIRMED", new BigDecimal("90000"), Instant.now().plusSeconds(600));

        new TransactionTemplate(txManager).executeWithoutResult(status -> {
            orderNotifications.statusChanged(orderId, "SELLER_CONFIRMED");
            status.setRollbackOnly();
        });
        drain();

        assertThat(notices(buyerId)).isEmpty();
        assertThat(notices(sellerId)).isEmpty();
    }

    @Test
    @DisplayName("UC40: review notice is not a refund; confirmed refund shows money and coins separately, once")
    void refundReviewThenConfirmed() {
        long orderId = createOrder("REFUNDED", new BigDecimal("300000"), Instant.now().plusSeconds(600));

        inTx(() -> {
            orderNotifications.refundUnderReview(orderId, "uc83-decision:1", "Hàng không đúng mô tả");
            orderNotifications.refundUnderReview(orderId, "uc83-decision:1", "Hàng không đúng mô tả");
        });
        inTx(() -> orderNotifications.refundConfirmed(orderId, "uc83-settlement", new BigDecimal("250000"), 500));
        inTx(() -> orderNotifications.refundConfirmed(orderId, "uc83-settlement", new BigDecimal("250000"), 500));
        drain();

        List<Row> buyer = notices(buyerId);
        assertThat(buyer).hasSize(2);
        assertThat(buyer).anySatisfy(r -> assertThat(r.content())
                .contains("đang được xem xét hoàn tiền")
                .contains("chưa có nghĩa đã hoàn xong"));
        assertThat(buyer).anySatisfy(r -> assertThat(r.content())
                .contains("tiền hoàn: 250.000 đ")
                .contains("xu được trả: 500 xu")
                .contains("Voucher đã dùng không được cấp lại"));
        assertThat(notices(sellerId)).hasSize(2);
    }

    @Test
    @DisplayName("UC40 negative: nothing confirmed means no refund notice")
    void emptyRefundSendsNothing() {
        long orderId = createOrder("REFUNDED", new BigDecimal("300000"), Instant.now().plusSeconds(600));

        inTx(() -> orderNotifications.refundConfirmed(orderId, "uc83-settlement", BigDecimal.ZERO, 0));
        drain();

        assertThat(notices(buyerId)).isEmpty();
    }

    @Test
    @DisplayName("UC41 reminder pass: only unpaid orders near the original deadline, once per order")
    void reminderPass() {
        Instant now = Instant.now();
        long dueSoon = createOrder("PAYMENT_PENDING", new BigDecimal("120000"), now.plusSeconds(10 * 60));
        long dueLater = createOrder("PAYMENT_PENDING", new BigDecimal("120000"), now.plusSeconds(50 * 60));
        long cancelled = createOrder("CANCELLED", new BigDecimal("120000"), now.plusSeconds(10 * 60));
        long zero = createOrder("PAYMENT_PENDING", BigDecimal.ZERO, now.plusSeconds(10 * 60));

        orderNotifications.remindDuePayments(now);
        orderNotifications.remindDuePayments(now.plusSeconds(60)); // next scheduler tick
        drain();

        List<Row> buyer = notices(buyerId);
        assertThat(buyer).hasSize(1);
        assertThat(buyer.getFirst().type()).isEqualTo("ORDER_PAYMENT_REQUEST");
        assertThat(buyer.getFirst().title()).startsWith("Nhắc thanh toán");
        assertThat(buyer.getFirst().content()).contains("#" + dueSoon);
        assertThat(buyer.getFirst().content()).doesNotContain("#" + dueLater, "#" + cancelled, "#" + zero);
    }

    @Test
    @DisplayName("Hook: expiry cancel in OrderManagementService notifies both parties with the 1-hour reason")
    void expiryCancelHook() {
        long orderId = createOrder("PAYMENT_PENDING", new BigDecimal("120000"), Instant.now().minusSeconds(60));

        orderManagementService.expireOverdueOrders();
        drain();

        String status = jdbc.queryForObject("SELECT status FROM og_compat.orders WHERE order_id = ?", String.class, orderId);
        assertThat(status).isEqualTo("CANCELLED");
        List<Row> buyer = notices(buyerId);
        assertThat(buyer).hasSize(1);
        assertThat(buyer.getFirst().content()).contains("Hết hạn thời gian thanh toán (1 giờ)");
        assertThat(notices(sellerId)).hasSize(1);
    }

    // ---- helpers ----

    private void inTx(Runnable action) {
        new TransactionTemplate(txManager).executeWithoutResult(s -> action.run());
    }

    private void drain() {
        while (notificationService.dispatchBatch() > 0) {
            // drain all pending batches
        }
    }

    private List<Row> notices(long userId) {
        return jdbc.query("""
                SELECT type, title, content, reference_type, reference_id
                FROM og_compat.notifications
                WHERE user_id = ?
                ORDER BY notification_id
                """, (rs, n) -> new Row(rs.getString("type"), rs.getString("title"), rs.getString("content"),
                rs.getString("reference_type"), rs.getObject("reference_id", Long.class)), userId);
    }

    private long createUser(String prefix) {
        return jdbc.queryForObject(
                "INSERT INTO og_compat.users(email, password_hash, full_name) VALUES (?, 'fixture_pass', ?) RETURNING user_id",
                Long.class, prefix + "_" + UUID.randomUUID() + "@example.test", "User " + prefix);
    }

    private long createOrder(String status, BigDecimal total, Instant paymentDueAt) {
        UUID groupId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO checkout_groups(
                    group_id, buyer_id, command_key, request_digest, address_snapshot,
                    delivery_method, payment_method, expected_total, payment_due_at
                ) VALUES (
                    ?, ?, ?, repeat('a', 64),
                    '{"recipient_name":"Buyer","phone_number":"0912345678","province":"HN","district":"BD","ward":"Ward","detail_address":"Detail address"}'::jsonb,
                    'SELF_PICKUP', 'BANK_TRANSFER_MOCK', ?, ?
                )
                """, groupId, buyerId, "CMD_K3_" + UUID.randomUUID(), total, Timestamp.from(paymentDueAt));
        return jdbc.queryForObject("""
                INSERT INTO og_compat.orders(
                    checkout_group_id, buyer_id, seller_id, shipping_recipient_name, shipping_phone_number,
                    shipping_province, shipping_district, shipping_ward, shipping_detail_address,
                    subtotal, shipping_fee, total_amount, seller_proceeds,
                    voucher_discount_amount, buyer_system_fee, seller_system_fee,
                    payment_due_at, status, workflow_model
                ) VALUES (
                    ?, ?, ?, 'K3 Buyer', '0912345678',
                    'HN', 'BD', 'Ward', 'Detail address',
                    ?, 0, ?, ?,
                    0, 0, 0,
                    ?, ?, 'LEGACY_V14'
                ) RETURNING order_id
                """, Long.class, groupId, buyerId, sellerId, total, total, total, Timestamp.from(paymentDueAt), status);
    }
}
