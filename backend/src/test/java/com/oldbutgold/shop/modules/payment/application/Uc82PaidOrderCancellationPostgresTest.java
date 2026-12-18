package com.oldbutgold.shop.modules.payment.application;

import com.oldbutgold.shop.modules.commerce.application.CheckoutDtos.BuyNowRequest;
import com.oldbutgold.shop.modules.commerce.application.CheckoutService;
import com.oldbutgold.shop.modules.commerce.application.GroupCheckoutDtos.GroupCheckoutExecutionResult;
import com.oldbutgold.shop.modules.commerce.application.GroupCheckoutDtos.GroupCheckoutItemRequest;
import com.oldbutgold.shop.modules.commerce.application.GroupCheckoutDtos.GroupCheckoutRequest;
import com.oldbutgold.shop.modules.commerce.application.GroupCheckoutDtos.ShippingAddressDto;
import com.oldbutgold.shop.modules.commerce.application.GroupCheckoutService;
import com.oldbutgold.shop.modules.commerce.application.OrderCancellationService;
import com.oldbutgold.shop.modules.commerce.application.OrderManagementDtos.OrderActionResponse;
import com.oldbutgold.shop.modules.commerce.application.OrderManagementService;
import com.oldbutgold.shop.modules.commerce.application.SimulatedPoApprovalTestFixture;
import com.oldbutgold.shop.modules.fulfillment.application.FulfillmentStateService;
import com.oldbutgold.shop.modules.fulfillment.infrastructure.client.GhnClient;
import com.oldbutgold.shop.modules.payment.application.GroupPaymentDtos.GroupPaymentResponse;
import com.oldbutgold.shop.modules.payment.application.PaymentDtos.ProcessMockPaymentRequest;
import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import com.oldbutgold.shop.shared.testsupport.PublicRevisionTestFixture;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * TASK-0153 — UC82/UC83 hủy đơn đã thanh toán + tự hủy khi Người bán quá hạn tiếp nhận (BR-UC30-04),
 * chạy trên PostgreSQL thật với dữ liệu tạo bằng luồng thật (checkout nhóm UC83 + VNPay IPN; mua ngay
 * LEGACY_V14 + thanh toán giả lập) và commit thật, nên mọi trigger DB (settlement guard, reservation guard,
 * checkout aggregate) đều được kiểm.
 *
 * <p>Idempotency: gọi lặp/đồng thời không tạo thêm settlement operation, bút toán xu hay thông báo.
 * Đồng thời: nhiều luồng hủy, bước quét hệ thống và Người bán xác nhận cùng tranh một đơn; dòng đơn bị khóa
 * {@code FOR UPDATE} nên chỉ một bên thắng.</p>
 */
@SpringBootTest
@ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@DisplayName("UC82 hủy đơn đã thanh toán — idempotency và đồng thời (TASK-0153)")
class Uc82PaidOrderCancellationPostgresTest {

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

    @Autowired private GroupCheckoutService groupCheckoutService;
    @Autowired private GroupPaymentService groupPaymentService;
    @Autowired private CheckoutService checkoutService;
    @Autowired private PaymentService paymentService;
    @Autowired private OrderManagementService orderManagementService;
    @Autowired private OrderCancellationService orderCancellationService;
    @Autowired private RefundSettlementService refundSettlementService;
    @Autowired private VnPayService vnPayService;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private FulfillmentStateService fulfillmentStateService;
    @MockitoBean private GhnClient ghnClient;

    private TransactionTemplate tx;
    private long adminId;
    private long ktvId;

    @BeforeEach
    void setUp() {
        tx = new TransactionTemplate(transactionManager);
        adminId = createUser("ADMIN");
        ktvId = createUser("KTV");
        groupCheckoutService.setConfiguredMaxRedemptionPercentage("50");
        groupCheckoutService.setConfiguredCanonicalPolicyCode("REWARD_CHECKOUT_STANDARD");
    }

    @AfterEach
    void tearDown() {
        groupCheckoutService.setConfiguredMaxRedemptionPercentage(null);
        groupCheckoutService.setConfiguredCanonicalPolicyCode(null);
    }

    // ------------------------------------------------------------------ UC83

    @Test
    @DisplayName("UC83: 4 luồng Người mua hủy cùng lúc → hoàn tiền + xu đúng một lần, đơn cùng nhóm không bị đụng")
    void uc83ConcurrentBuyerCancelRefundsOnce() throws Exception {
        try (var scope = SimulatedPoApprovalTestFixture.openScope(groupCheckoutService)) {
            long buyerId = createUser("BUYER");
            long sellerA = createUser("SELLER");
            long sellerB = createUser("SELLER");
            tx.executeWithoutResult(s -> seedCoins(buyerId, 100_000L));
            long productA = createUc83Product(sellerA, "UC82 Item A", new BigDecimal("200000"));
            long productB = createUc83Product(sellerB, "UC82 Item B", new BigDecimal("100000"));
            UUID groupId = paidUc83Group(buyerId, 60_000L, productA, productB);

            long orderA = orderOf(groupId, sellerA);
            long orderB = orderOf(groupId, sellerB);
            assertThat(status(orderA)).isEqualTo("PAID_HELD");
            Instant paidConfirmed = jdbc.queryForObject("SELECT paid_confirmed_at FROM og_compat.orders WHERE order_id = ?", Timestamp.class, orderA).toInstant();
            assertThat(jdbc.queryForObject("SELECT seller_accept_due_at FROM og_compat.orders WHERE order_id = ?", Timestamp.class, orderA).toInstant())
                    .isEqualTo(paidConfirmed.plus(Duration.ofDays(2)));
            long expectedCoins = refundSettlementService.getCanonicalDebitedCoinsOrFailClosed(orderA, null);
            assertThat(expectedCoins).isPositive();
            BigDecimal cashConfirmed = sumCashComponents(orderA);
            assertThat(cashConfirmed).isPositive();
            long creditBefore = creditRefund(orderA);

            List<Object> results = race(4, i -> () ->
                    orderManagementService.cancelBuyerOrder(buyerId, orderA, "Đổi ý, không mua nữa"));

            assertThat(results).allMatch(r -> r instanceof OrderActionResponse);
            assertThat(status(orderA)).isEqualTo("CANCELLED");
            assertThat(jdbc.queryForObject("SELECT cancellation_reason FROM og_compat.orders WHERE order_id = ?", String.class, orderA))
                    .isEqualTo("Đổi ý, không mua nữa");

            // Settlement: mỗi phần tiền mặt của đơn A có đúng một op CANCELLATION đã CONFIRMED, hoàn đủ phần đã thu.
            List<Map<String, Object>> ops = opsOf(orderA);
            assertThat(ops).isNotEmpty().allSatisfy(op -> {
                assertThat(op.get("cause_type")).isEqualTo("CANCELLATION");
                assertThat(op.get("state")).isEqualTo("CONFIRMED");
                if ("REFUND_BUYER".equals(op.get("operation_type"))) {
                    assertThat(op.get("recipient_user_id")).isEqualTo(buyerId);
                } else {
                    // Phần giảm bằng xu là trợ giá nền tảng: trả về nền tảng, xu trả cho Người mua qua sổ xu.
                    assertThat(op.get("operation_type")).isEqualTo("RETURN_PLATFORM");
                }
            });
            assertThat(ops.stream().filter(op -> "REFUND_BUYER".equals(op.get("operation_type")))).hasSize(cashComponentCount(orderA));
            assertThat(ops).hasSize(componentCount(orderA));
            assertThat(jdbc.queryForObject("""
                    SELECT count(*) FROM og_compat.order_fund_components
                    WHERE order_id = ? AND refunded_amount <> confirmed_amount
                    """, Integer.class, orderA)).isZero();
            assertThat(sumOps(orderA)).isEqualByComparingTo(cashConfirmed);
            assertThat(jdbc.queryForObject("""
                    SELECT COALESCE(SUM(refunded_amount), 0) FROM og_compat.order_fund_components
                    WHERE order_id = ? AND component_type IN ('GOODS_CASH','SHIPPING_CASH')
                    """, BigDecimal.class, orderA)).isEqualByComparingTo(cashConfirmed);

            // Xu: đúng một bút toán, đúng phần xu của đơn A.
            assertThat(creditRefund(orderA) - creditBefore).isEqualTo(expectedCoins);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM og_compat.reward_ledger WHERE command_key = ?",
                    Integer.class, "UC82:CANCEL:COIN:" + orderA)).isEqualTo(1);

            // Giữ hàng được nhả, tồn có thể bán trở lại.
            assertThat(jdbc.queryForList("""
                    SELECT r.state FROM og_compat.inventory_reservations r
                    JOIN og_compat.order_items i ON i.order_item_id = r.order_item_id WHERE i.order_id = ?
                    """, String.class, orderA)).containsOnly("RELEASED");
            assertThat(jdbc.queryForObject("SELECT quantity_held FROM og_compat.products WHERE product_id = ?", Integer.class, productA)).isZero();

            // Thông báo UC39 + UC40 mỗi loại đúng một sự kiện.
            assertThat(outboxEvent("uc39:order:" + orderA + ":CANCELLED")).isEqualTo(1);
            assertThat(outboxEvent("uc40:order:" + orderA + ":refund:UC82-CANCEL")).isEqualTo(1);

            // Đơn còn lại trong nhóm giữ nguyên (BR-UC82-04, BR-UC83-03).
            assertThat(status(orderB)).isEqualTo("PAID_HELD");
            assertThat(opsOf(orderB)).isEmpty();
            assertThat(creditRefund(orderB)).isZero();

            // Gọi lại sau cùng: trả kết quả cũ, không thêm gì (UC82 2a).
            OrderActionResponse replay = orderManagementService.cancelBuyerOrder(buyerId, orderA, null);
            assertThat(replay.status()).isEqualTo("CANCELLED");
            assertThat(replay.message()).contains("trước đó");
            assertThat(opsOf(orderA)).hasSize(ops.size());
            assertThat(creditRefund(orderA) - creditBefore).isEqualTo(expectedCoins);
        }
    }

    @Test
    @DisplayName("UC83: Người bán xác nhận và Người mua hủy cùng lúc → chỉ một bên thắng, không hoàn khi Người bán thắng")
    void uc83SellerConfirmRacesBuyerCancel() throws Exception {
        try (var scope = SimulatedPoApprovalTestFixture.openScope(groupCheckoutService)) {
            long buyerId = createUser("BUYER");
            long sellerId = createUser("SELLER");
            long product = createUc83Product(sellerId, "UC82 Race Item", new BigDecimal("150000"));
            UUID groupId = paidUc83Group(buyerId, 0L, product);
            long orderId = orderOf(groupId, sellerId);

            List<Object> results = race(2, i -> i == 0
                    ? () -> orderManagementService.confirmSellerOrder(sellerId, orderId)
                    : () -> orderManagementService.cancelBuyerOrder(buyerId, orderId, "Đua với người bán"));

            // TASK-0157: hủy sau khi Người bán tiếp nhận (chưa giao) cũng hợp lệ, nên Người mua luôn hủy được;
            // nếu Người bán thắng trước thì hàng đã "bán" được trả lại kho.
            assertThat(results.get(1)).isInstanceOf(OrderActionResponse.class);
            assertThat(status(orderId)).isEqualTo("CANCELLED");
            assertThat(opsOf(orderId)).isNotEmpty().allMatch(op -> "CONFIRMED".equals(op.get("state")));
            List<String> reservationStates = jdbc.queryForList("""
                    SELECT r.state FROM og_compat.inventory_reservations r
                    JOIN og_compat.order_items i ON i.order_item_id = r.order_item_id WHERE i.order_id = ?
                    """, String.class, orderId);
            if (results.get(0) instanceof OrderActionResponse) {
                assertThat(reservationStates).containsOnly("CONSUMED");
                assertThat(stockEvent(orderId)).isEqualTo("RESTOCKED");
            } else {
                assertThat(results.get(0)).isInstanceOf(IllegalStateException.class);
                assertThat(reservationStates).containsOnly("RELEASED");
                assertThat(stockEvent(orderId)).isEqualTo("RELEASED");
            }
            assertThat(quantities(product)).containsExactly(1, 0, 0, 0, 1);
            assertThat(productStatus(product)).isEqualTo("ACTIVE");
        }
    }

    // ------------------------------------------------------------------ LEGACY_V14

    @Test
    @DisplayName("LEGACY: thanh toán ghi hạn tiếp nhận; quá hạn → bước quét và Người mua hủy cùng lúc chỉ hoàn một lần")
    void legacyOverdueScanRacesBuyerCancel() throws Exception {
        long buyerId = createUser("BUYER");
        long sellerId = createUser("SELLER");
        long orderId = paidLegacyOrder(buyerId, sellerId);

        Instant paidAt = jdbc.queryForObject("SELECT paid_at FROM og_compat.payments WHERE order_id = ?", Timestamp.class, orderId).toInstant();
        Instant due = jdbc.queryForObject("SELECT seller_accept_due_at FROM og_compat.orders WHERE order_id = ?", Timestamp.class, orderId).toInstant();
        assertThat(due).isEqualTo(paidAt.plus(Duration.ofDays(2)));

        // Chưa quá hạn: bước quét không đụng tới.
        orderCancellationService.cancelOverdueSellerAcceptance();
        assertThat(status(orderId)).isEqualTo("PAID_HELD");

        jdbc.update("UPDATE og_compat.orders SET seller_accept_due_at = now() - INTERVAL '1 minute' WHERE order_id = ?", orderId);

        List<Object> results = race(3, i -> i == 0
                ? () -> orderCancellationService.cancelOverdueSellerAcceptance()
                : () -> orderManagementService.cancelBuyerOrder(buyerId, orderId, null));
        assertThat(results).noneMatch(r -> r instanceof Throwable);

        assertThat(status(orderId)).isEqualTo("CANCELLED");
        Map<String, Object> payment = jdbc.queryForMap("SELECT status, amount, refund_amount FROM og_compat.payments WHERE order_id = ?", orderId);
        assertThat(payment.get("status")).isEqualTo("REFUNDED");
        assertThat((BigDecimal) payment.get("refund_amount")).isEqualByComparingTo((BigDecimal) payment.get("amount"));
        long productId = jdbc.queryForObject("SELECT product_id FROM og_compat.order_items WHERE order_id = ?", Long.class, orderId);
        assertThat(jdbc.queryForObject("SELECT status FROM og_compat.products WHERE product_id = ?", String.class, productId)).isEqualTo("ACTIVE");
        assertThat(outboxEvent("uc39:order:" + orderId + ":CANCELLED")).isEqualTo(1);
        assertThat(outboxEvent("uc40:order:" + orderId + ":refund:UC82-CANCEL")).isEqualTo(1);
    }

    @Test
    @DisplayName("LEGACY: Người bán xác nhận sau hạn → 409, đơn không đổi; bước quét hủy với lý do quá hạn")
    void legacySellerConfirmAfterDeadlineIsConflict() {
        long buyerId = createUser("BUYER");
        long sellerId = createUser("SELLER");
        long orderId = paidLegacyOrder(buyerId, sellerId);
        jdbc.update("UPDATE og_compat.orders SET seller_accept_due_at = now() - INTERVAL '1 minute' WHERE order_id = ?", orderId);

        assertThatThrownBy(() -> orderManagementService.confirmSellerOrder(sellerId, orderId))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));
        assertThat(status(orderId)).isEqualTo("PAID_HELD");

        assertThat(orderCancellationService.cancelOverdueSellerAcceptance()).isGreaterThanOrEqualTo(1);
        assertThat(status(orderId)).isEqualTo("CANCELLED");
        assertThat(jdbc.queryForObject("SELECT cancellation_reason FROM og_compat.orders WHERE order_id = ?", String.class, orderId))
                .contains("quá 2 ngày");
        // Lượt quét sau không hủy/hoàn lại.
        orderCancellationService.cancelOverdueSellerAcceptance();
        assertThat(outboxEvent("uc40:order:" + orderId + ":refund:UC82-CANCEL")).isEqualTo(1);
    }

    @Test
    @DisplayName("Âm tính: người lạ không hủy được; Người bán từ chối phải có lý do; đã tiếp nhận thì phải có lý do")
    void negativePaths() {
        long buyerId = createUser("BUYER");
        long sellerId = createUser("SELLER");
        long strangerId = createUser("BUYER");
        long orderId = paidLegacyOrder(buyerId, sellerId);

        assertThatThrownBy(() -> orderManagementService.cancelBuyerOrder(strangerId, orderId, null))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> orderManagementService.rejectSellerOrder(strangerId, orderId, "x"))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> orderManagementService.rejectSellerOrder(sellerId, orderId, "  "))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(status(orderId)).isEqualTo("PAID_HELD");

        orderManagementService.confirmSellerOrder(sellerId, orderId);
        assertThatThrownBy(() -> orderManagementService.cancelBuyerOrder(buyerId, orderId, null))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> orderManagementService.rejectSellerOrder(sellerId, orderId, " "))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> orderManagementService.cancelOrderByKtv(ktvId, orderId, ""))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(status(orderId)).isEqualTo("SELLER_CONFIRMED");
        assertThat(jdbc.queryForObject("SELECT status FROM og_compat.payments WHERE order_id = ?", String.class, orderId)).isEqualTo("HELD");
    }

    @Test
    @DisplayName("LEGACY: Người bán từ chối nhận đơn → hủy kèm lý do, hoàn tiền, mở bán lại")
    void legacySellerReject() {
        long buyerId = createUser("BUYER");
        long sellerId = createUser("SELLER");
        long orderId = paidLegacyOrder(buyerId, sellerId);

        OrderActionResponse res = orderManagementService.rejectSellerOrder(sellerId, orderId, "Hàng bị trầy khi kiểm tra");
        assertThat(res.status()).isEqualTo("CANCELLED");
        assertThat(res.message()).contains("Đã từ chối nhận đơn").contains("Đã hoàn");
        assertThat(jdbc.queryForObject("SELECT cancellation_reason FROM og_compat.orders WHERE order_id = ?", String.class, orderId))
                .isEqualTo("Người bán từ chối nhận đơn: Hàng bị trầy khi kiểm tra");
        assertThat(jdbc.queryForObject("SELECT status FROM og_compat.payments WHERE order_id = ?", String.class, orderId)).isEqualTo("REFUNDED");
    }


    // ------------------------------------------------------------------ TASK-0157

    @Test
    @DisplayName("UC83: ĐVVC hoàn hàng (2 webhook + Người mua hủy cùng lúc) → hủy + hoàn đúng một lần, hàng chờ kiểm tra rồi mở bán lại")
    void uc83CarrierReturnAfterPickupRefundsOnceAndHoldsStock() throws Exception {
        try (var scope = SimulatedPoApprovalTestFixture.openScope(groupCheckoutService)) {
            long buyerId = createUser("BUYER");
            long sellerId = createUser("SELLER");
            long strangerId = createUser("SELLER");
            tx.executeWithoutResult(s -> seedCoins(buyerId, 100_000L));
            long product = createUc83Product(sellerId, "UC82 Returned Item", new BigDecimal("300000"));
            UUID groupId = paidUc83Group(buyerId, 40_000L, product);
            long orderId = orderOf(groupId, sellerId);
            long expectedCoins = refundSettlementService.getCanonicalDebitedCoinsOrFailClosed(orderId, null);
            BigDecimal cashConfirmed = sumCashComponents(orderId);
            long creditBefore = creditRefund(orderId);

            orderManagementService.confirmSellerOrder(sellerId, orderId);
            assertThat(quantities(product)).containsExactly(1, 0, 1, 0, 0);
            String tracking = pickedUpShipment(orderId);
            assertThat(status(orderId)).isEqualTo("SHIPPED");

            assertThatThrownBy(() -> orderManagementService.cancelBuyerOrder(buyerId, orderId, "Không muốn nữa"))
                    .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));

            List<Object> results = race(3, i -> i < 2
                    ? () -> { fulfillmentStateService.applyCarrierReturned(tracking, Instant.now(), "returned"); return "ok"; }
                    : () -> orderManagementService.cancelBuyerOrder(buyerId, orderId, "Đua với ĐVVC"));
            assertThat(results.get(0)).isEqualTo("ok");
            assertThat(results.get(1)).isEqualTo("ok");

            assertThat(status(orderId)).isEqualTo("CANCELLED");
            assertThat(jdbc.queryForObject("SELECT status FROM og_compat.shipments WHERE order_id = ? AND leg = 'OUTBOUND'", String.class, orderId))
                    .isEqualTo("RETURNED");
            assertThat(opsOf(orderId)).hasSize(componentCount(orderId)).allMatch(op -> "CONFIRMED".equals(op.get("state")));
            assertThat(sumOps(orderId)).isEqualByComparingTo(cashConfirmed); // hoàn cả phí ship (quyết định 2026-12-15)
            assertThat(creditRefund(orderId) - creditBefore).isEqualTo(expectedCoins);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM og_compat.order_events WHERE order_id = ? AND event_type = 'ORDER_CANCELLED'",
                    Integer.class, orderId)).isEqualTo(1);
            assertThat(stockEvent(orderId)).isEqualTo("AWAITING_INSPECTION");
            assertThat(quantities(product)).containsExactly(1, 0, 0, 1, 0);
            assertThat(orderManagementService.getSellerOrderDetail(sellerId, orderId).stockAwaitingInspection()).isTrue();
            assertThat(outboxEvent("uc40:order:" + orderId + ":refund:UC82-CANCEL")).isEqualTo(1);

            // Webhook đến muộn sau cùng: không hoàn thêm.
            fulfillmentStateService.applyCarrierReturned(tracking, Instant.now(), "returned");
            assertThat(opsOf(orderId)).hasSize(componentCount(orderId));

            // Người bán kiểm tra rồi mở bán lại: người lạ bị chặn, gọi đồng thời chỉ mở một lần.
            assertThatThrownBy(() -> orderManagementService.reopenReturnedStock(strangerId, orderId))
                    .isInstanceOf(AccessDeniedException.class);
            List<Object> reopen = race(2, i -> () -> orderManagementService.reopenReturnedStock(sellerId, orderId));
            assertThat(reopen).allMatch(r -> r instanceof OrderActionResponse);
            assertThat(quantities(product)).containsExactly(1, 0, 0, 0, 1);
            assertThat(productStatus(product)).isEqualTo("ACTIVE");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM og_compat.order_events WHERE order_id = ? AND event_type = 'STOCK_REOPENED'",
                    Integer.class, orderId)).isEqualTo(1);
            assertThat(orderManagementService.getSellerOrderDetail(sellerId, orderId).stockAwaitingInspection()).isFalse();
        }
    }

    @Test
    @DisplayName("UC83: Người mua hủy sau khi Người bán tiếp nhận (chưa có vận đơn) → hoàn, trả hàng về kho, ghi nhật ký hủy")
    void uc83BuyerCancelAfterAcceptanceRestocks() {
        try (var scope = SimulatedPoApprovalTestFixture.openScope(groupCheckoutService)) {
            long buyerId = createUser("BUYER");
            long sellerId = createUser("SELLER");
            long product = createUc83Product(sellerId, "UC82 Restock Item", new BigDecimal("180000"));
            UUID groupId = paidUc83Group(buyerId, 0L, product);
            long orderId = orderOf(groupId, sellerId);
            orderManagementService.confirmSellerOrder(sellerId, orderId);
            assertThat(productStatus(product)).isEqualTo("SOLD");

            OrderActionResponse res = orderManagementService.cancelBuyerOrder(buyerId, orderId, "Đặt nhầm");

            assertThat(res.message()).contains("mở bán lại");
            assertThat(status(orderId)).isEqualTo("CANCELLED");
            assertThat(sumOps(orderId)).isEqualByComparingTo(sumCashComponents(orderId));
            assertThat(quantities(product)).containsExactly(1, 0, 0, 0, 1);
            assertThat(productStatus(product)).isEqualTo("ACTIVE");
            Map<String, Object> event = jdbc.queryForMap(
                    "SELECT actor_id, reason, metadata->>'actor' AS actor, metadata->>'fromStatus' AS from_status FROM og_compat.order_events WHERE command_key = ?",
                    "UC82:CANCELLED:" + orderId);
            assertThat(event.get("actor_id")).isEqualTo(buyerId);
            assertThat(event.get("actor")).isEqualTo("BUYER");
            assertThat(event.get("from_status")).isEqualTo("SELLER_CONFIRMED");
            assertThat(event.get("reason")).isEqualTo("Đặt nhầm");
            verify(ghnClient, never()).cancelShippingOrder(anyString());
        }
    }

    @Test
    @DisplayName("LEGACY: KTV hủy đơn đã tiếp nhận có vận đơn GHN chờ lấy → hủy vận đơn GHN, hoàn tiền, mở bán lại; GHN từ chối → 503, giữ nguyên")
    void legacyKtvCancelCancelsPendingGhnShipment() {
        reset(ghnClient);
        long buyerId = createUser("BUYER");
        long sellerId = createUser("SELLER");

        long refused = paidLegacyOrder(buyerId, sellerId);
        orderManagementService.confirmSellerOrder(sellerId, refused);
        String refusedTracking = pendingGhnShipment(refused);
        when(ghnClient.cancelShippingOrder(refusedTracking)).thenReturn(false);
        assertThatThrownBy(() -> orderManagementService.cancelOrderByKtv(ktvId, refused, "Người bán vi phạm"))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        assertThat(status(refused)).isEqualTo("SELLER_CONFIRMED");
        assertThat(jdbc.queryForObject("SELECT status FROM og_compat.shipments WHERE order_id = ?", String.class, refused)).isEqualTo("PENDING");
        assertThat(jdbc.queryForObject("SELECT status FROM og_compat.payments WHERE order_id = ?", String.class, refused)).isEqualTo("HELD");

        long buyer2 = createUser("BUYER");
        long seller2 = createUser("SELLER");
        long orderId = paidLegacyOrder(buyer2, seller2);
        orderManagementService.confirmSellerOrder(seller2, orderId);
        long productId = jdbc.queryForObject("SELECT product_id FROM og_compat.order_items WHERE order_id = ?", Long.class, orderId);
        assertThat(productStatus(productId)).isEqualTo("SOLD");
        String tracking = pendingGhnShipment(orderId);
        when(ghnClient.cancelShippingOrder(tracking)).thenReturn(true);

        OrderActionResponse res = orderManagementService.cancelOrderByKtv(ktvId, orderId, "Người bán vi phạm chính sách");

        assertThat(res.status()).isEqualTo("CANCELLED");
        verify(ghnClient, times(1)).cancelShippingOrder(tracking);
        assertThat(jdbc.queryForObject("SELECT cancellation_reason FROM og_compat.orders WHERE order_id = ?", String.class, orderId))
                .isEqualTo("KTV hủy đơn: Người bán vi phạm chính sách");
        assertThat(jdbc.queryForObject("SELECT status FROM og_compat.payments WHERE order_id = ?", String.class, orderId)).isEqualTo("REFUNDED");
        assertThat(jdbc.queryForObject("SELECT status FROM og_compat.shipments WHERE order_id = ?", String.class, orderId)).isEqualTo("FAILED");
        assertThat(productStatus(productId)).isEqualTo("ACTIVE");
        assertThat(jdbc.queryForObject("SELECT actor_id FROM og_compat.order_events WHERE command_key = ?", Long.class,
                "UC82:CANCELLED:" + orderId)).isEqualTo(ktvId);

        // Gọi lại: kết quả cũ, không gọi GHN lần hai.
        assertThat(orderManagementService.cancelOrderByKtv(ktvId, orderId, "lặp").message()).contains("trước đó");
        verify(ghnClient, times(1)).cancelShippingOrder(tracking);
    }

    // ------------------------------------------------------------------ helpers

    /** [quantity_total, quantity_held, quantity_sold, quantity_unavailable, quantity_available] */
    private List<Integer> quantities(long productId) {
        Map<String, Object> r = jdbc.queryForMap(
                "SELECT quantity_total, quantity_held, quantity_sold, quantity_unavailable, quantity_available FROM og_compat.products WHERE product_id = ?",
                productId);
        return List.of(((Number) r.get("quantity_total")).intValue(), ((Number) r.get("quantity_held")).intValue(),
                ((Number) r.get("quantity_sold")).intValue(), ((Number) r.get("quantity_unavailable")).intValue(),
                ((Number) r.get("quantity_available")).intValue());
    }

    private String productStatus(long productId) {
        return jdbc.queryForObject("SELECT status FROM og_compat.products WHERE product_id = ?", String.class, productId);
    }

    private String stockEvent(long orderId) {
        return jdbc.queryForObject("SELECT metadata->>'stock' FROM og_compat.order_events WHERE command_key = ?",
                String.class, "UC82:CANCELLED:" + orderId);
    }

    /** Vận đơn GHN chiều đi chờ lấy hàng, rồi ĐVVC lấy hàng qua luồng thật → đơn SHIPPED. */
    private String pickedUpShipment(long orderId) {
        String tracking = pendingGhnShipment(orderId);
        fulfillmentStateService.applyCarrierPickedUp(tracking, Instant.now(), "picked");
        return tracking;
    }

    private String pendingGhnShipment(long orderId) {
        String tracking = "GHN_UC82_" + UUID.randomUUID().toString().substring(0, 8).toUpperCase();
        String workflow = jdbc.queryForObject("SELECT workflow_model FROM og_compat.orders WHERE order_id = ?", String.class, orderId);
        jdbc.update("""
                INSERT INTO og_compat.shipments(order_id, carrier, tracking_number, status, workflow_model, leg, delivery_method, fee_snapshot, fee_payer, initiated_at)
                VALUES (?, 'GHN', ?, 'PENDING', ?, 'OUTBOUND', 'CARRIER', 20000, 'BUYER', CURRENT_TIMESTAMP)
                """, orderId, tracking, workflow);
        return tracking;
    }

    @FunctionalInterface
    private interface TaskFactory { Callable<Object> task(int index); }

    /** Chạy n tác vụ đồng thời (mỗi tác vụ tự mở transaction qua proxy service); trả kết quả hoặc exception theo thứ tự. */
    private List<Object> race(int n, TaskFactory factory) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(n);
        CyclicBarrier barrier = new CyclicBarrier(n);
        List<Future<Object>> futures = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            Callable<Object> task = factory.task(i);
            futures.add(pool.submit(() -> {
                barrier.await(10, TimeUnit.SECONDS);
                try {
                    return task.call();
                } catch (Throwable t) {
                    return t;
                }
            }));
        }
        List<Object> results = new ArrayList<>();
        for (Future<Object> f : futures) results.add(f.get(60, TimeUnit.SECONDS));
        pool.shutdown();
        return results;
    }

    private String status(long orderId) {
        return jdbc.queryForObject("SELECT status FROM og_compat.orders WHERE order_id = ?", String.class, orderId);
    }

    private List<Map<String, Object>> opsOf(long orderId) {
        return jdbc.queryForList("""
                SELECT so.operation_type, so.cause_type, so.state, so.amount, so.recipient_user_id
                FROM og_compat.settlement_operations so
                JOIN og_compat.order_fund_components c ON c.component_id = so.component_id
                WHERE c.order_id = ?
                """, orderId);
    }

    private BigDecimal sumOps(long orderId) {
        return jdbc.queryForObject("""
                SELECT COALESCE(SUM(so.amount), 0) FROM og_compat.settlement_operations so
                JOIN og_compat.order_fund_components c ON c.component_id = so.component_id
                WHERE c.order_id = ? AND so.operation_type = 'REFUND_BUYER' AND so.state = 'CONFIRMED'
                """, BigDecimal.class, orderId);
    }

    private BigDecimal sumCashComponents(long orderId) {
        return jdbc.queryForObject("""
                SELECT COALESCE(SUM(confirmed_amount), 0) FROM og_compat.order_fund_components
                WHERE order_id = ? AND component_type IN ('GOODS_CASH','SHIPPING_CASH')
                """, BigDecimal.class, orderId);
    }

    private int cashComponentCount(long orderId) {
        return jdbc.queryForObject("""
                SELECT count(*) FROM og_compat.order_fund_components
                WHERE order_id = ? AND component_type IN ('GOODS_CASH','SHIPPING_CASH') AND confirmed_amount > 0
                """, Integer.class, orderId);
    }

    private int componentCount(long orderId) {
        return jdbc.queryForObject(
                "SELECT count(*) FROM og_compat.order_fund_components WHERE order_id = ? AND confirmed_amount > 0",
                Integer.class, orderId);
    }

    private long creditRefund(long orderId) {
        return jdbc.queryForObject("""
                SELECT COALESCE(SUM(points_delta), 0) FROM og_compat.reward_ledger
                WHERE order_id = ? AND entry_type = 'CREDIT_REFUND'
                """, Long.class, orderId);
    }

    private int outboxEvent(String eventKey) {
        UUID id = UUID.nameUUIDFromBytes(("og-listing:" + eventKey).getBytes(StandardCharsets.UTF_8));
        return jdbc.queryForObject("SELECT count(*) FROM public.outbox_events WHERE event_id = ?", Integer.class, id);
    }

    private long orderOf(UUID groupId, long sellerId) {
        return jdbc.queryForObject("SELECT order_id FROM og_compat.orders WHERE group_id = ? AND seller_id = ?",
                Long.class, groupId, sellerId);
    }

    /** Checkout nhóm UC83 qua VNPay rồi nhận IPN thành công → các đơn PAID_HELD với order_fund_components thật. */
    private UUID paidUc83Group(long buyerId, long coins, long... productIds) {
        List<GroupCheckoutItemRequest> items = new ArrayList<>();
        for (long p : productIds) items.add(new GroupCheckoutItemRequest(p, 1, null));
        GroupCheckoutRequest req = new GroupCheckoutRequest(
                "UC82-GRP-" + UUID.randomUUID(),
                new ShippingAddressDto("UC82 Buyer", "0987654321", "TP Ho Chi Minh", "Quan 1", "Phuong Ben Nghe", "1 Le Loi"),
                "SELF_PICKUP", null, "VNPAY", null, coins, items);
        GroupCheckoutExecutionResult checkout = tx.execute(s -> groupCheckoutService.executeCheckout(buyerId, req));
        UUID groupId = checkout.response().groupId();
        GroupPaymentResponse payment = tx.execute(s -> groupPaymentService.createGroupPayment(buyerId, groupId, "127.0.0.1"));
        Map<String, String> ipn = signedCallback(payment.txnRef(), payment.amount());
        var result = tx.execute(s -> groupPaymentService.processGroupPaymentIpn(ipn, "127.0.0.1"));
        assertThat(result.rspCode()).isEqualTo("00");
        return groupId;
    }

    /** Mua ngay tin LEGACY_V14 rồi thanh toán giả lập thành công → đơn PAID_HELD, payments HELD. */
    private long paidLegacyOrder(long buyerId, long sellerId) {
        long productId = tx.execute(s -> {
            Long p = jdbc.queryForObject(
                    "INSERT INTO og_compat.products(seller_id, category_id, title, description, listed_price, condition, status, workflow_model) "
                            + "VALUES (?, (SELECT min(category_id) FROM og_compat.categories), 'UC82 Legacy Camera', 'UC82 fixture', 120000, 'GOOD', 'ACTIVE', 'LEGACY_V14') RETURNING product_id",
                    Long.class, sellerId);
            jdbc.update("INSERT INTO og_compat.product_categories(product_id, category_id) SELECT ?, min(category_id) FROM og_compat.categories", p);
            PublicRevisionTestFixture.publish(jdbc, p);
            return p;
        });
        long addressId = tx.execute(s -> {
            jdbc.update("INSERT INTO og_compat.addresses(user_id, recipient_name, phone_number, province, district, ward, detail_address, is_default, ghn_province_id, ghn_district_id, ghn_ward_code) "
                    + "VALUES (?, 'Seller', '0900000002', 'TP Ho Chi Minh', 'Quan 1', 'Phuong Ben Nghe', '1 Nguyen Hue', true, 201, 1442, '20101')", sellerId);
            return jdbc.queryForObject("INSERT INTO og_compat.addresses(user_id, recipient_name, phone_number, province, district, ward, detail_address, is_default, ghn_province_id, ghn_district_id, ghn_ward_code) "
                    + "VALUES (?, 'Buyer', '0900000001', 'TP Ho Chi Minh', 'Quan 1', 'Phuong Ben Nghe', '2 Nguyen Hue', true, 201, 1442, '20101') RETURNING address_id", Long.class, buyerId);
        });
        long orderId = checkoutService.buyNow(buyerId,
                new BuyNowRequest(productId, addressId, null, null, null, 0L, "UC82-LEGACY-" + UUID.randomUUID(), null)).orderId();
        paymentService.processMockPayment(buyerId, new ProcessMockPaymentRequest(orderId, "BANK_TRANSFER_MOCK", true));
        assertThat(status(orderId)).isEqualTo("PAID_HELD");
        return orderId;
    }

    private long createUser(String role) {
        Long id = jdbc.queryForObject(
                "INSERT INTO og_compat.users(email, password_hash, full_name) VALUES (?, '{noop}test-pass', 'UC82 User') RETURNING user_id",
                Long.class, UUID.randomUUID() + "@uc82.test");
        jdbc.update("INSERT INTO og_compat.user_roles(user_id, role_id) SELECT ?, role_id FROM og_compat.roles WHERE role_name = ?", id, role);
        return id;
    }

    private void seedCoins(long userId, long points) {
        Long policyId = jdbc.queryForObject("SELECT public.og_provision_canonical_reward_policy(?)", Long.class, adminId);
        Integer acc = jdbc.queryForObject("SELECT count(*) FROM og_compat.reward_accounts WHERE user_id = ?", Integer.class, userId);
        if (acc == null || acc == 0) jdbc.update("INSERT INTO og_compat.reward_accounts(user_id) VALUES (?)", userId);
        jdbc.update("""
                INSERT INTO og_compat.reward_ledger(entry_id, user_id, policy_id, entry_type, points_delta, actor_id, reason, command_key)
                VALUES (?, ?, ?, 'CORRECTION', ?, ?, 'UC82 coin seed', ?)
                """, UUID.randomUUID(), userId, policyId, points, adminId, "CMD_UC82_SEED_" + UUID.randomUUID());
    }

    private void ensureSellerApproved(long sellerId) {
        Integer count = jdbc.queryForObject("SELECT count(*) FROM og_compat.seller_profiles WHERE user_id = ?", Integer.class, sellerId);
        if (count != null && count > 0) return;
        tx.executeWithoutResult(status -> {
            Long profileId = jdbc.queryForObject(
                    "INSERT INTO og_compat.ekyc_profiles(user_id, revision_no) VALUES (?, 1) RETURNING profile_id", Long.class, sellerId);
            String digest = UUID.randomUUID().toString().replace("-", "") + UUID.randomUUID().toString().replace("-", "");
            jdbc.update("INSERT INTO og_compat.identity_document_registry(document_digest, digest_key_version, user_id, first_profile_id) VALUES (?, 'TEST-HMAC', ?, ?)",
                    digest, sellerId, profileId);
            for (String type : new String[]{"CARD_FRONT", "CARD_BACK", "LIVE_FRAME", "REFERENCE"}) {
                jdbc.update("INSERT INTO og_compat.ekyc_private_assets(profile_id, asset_type, object_key, content_digest, expires_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP + INTERVAL '2 months')",
                        profileId, type, "private/test/" + UUID.randomUUID(), digest);
            }
            jdbc.update("UPDATE og_compat.ekyc_profiles SET document_digest = ?, state = 'PENDING', submitted_at = CURRENT_TIMESTAMP WHERE profile_id = ?", digest, profileId);
            jdbc.update("INSERT INTO og_compat.ekyc_decisions(profile_id, reviewed_by, outcome, command_key) VALUES (?, ?, 'VERIFIED', ?)",
                    profileId, ktvId, "DEC-EKYC-" + UUID.randomUUID());
            Long addressId = jdbc.queryForObject(
                    "INSERT INTO og_compat.addresses(user_id, recipient_name, phone_number, province, district, ward, detail_address) VALUES (?, 'Seller Pickup', '0901234567', 'HN', 'BD', 'W', 'Street 1') RETURNING address_id",
                    Long.class, sellerId);
            Long spId = jdbc.queryForObject(
                    "INSERT INTO og_compat.seller_profiles(user_id, revision_no, state, ekyc_profile_id, pickup_address_id, bank_snapshot) VALUES (?, 1, 'PENDING_REVIEW', ?, ?, '{\"bank_name\":\"MockBank\",\"account_number\":\"123456789\",\"account_holder\":\"Seller\"}'::jsonb) RETURNING seller_profile_id",
                    Long.class, sellerId, profileId, addressId);
            jdbc.update("INSERT INTO og_compat.seller_profile_decisions(seller_profile_id, revision_no, reviewed_by, outcome, profile_snapshot, command_key) VALUES (?, 1, ?, 'APPROVED', '{}'::jsonb, ?)",
                    spId, ktvId, "DEC-SP-" + UUID.randomUUID());
        });
    }

    private long createUc83Product(long sellerId, String title, BigDecimal price) {
        ensureSellerApproved(sellerId);
        return tx.execute(status -> {
            Long productId = jdbc.queryForObject(
                    "INSERT INTO og_compat.products(seller_id, category_id, title, description, listed_price, condition, status, workflow_model, quantity_total, quantity_held, quantity_sold, quantity_unavailable, return_allowed, delivery_options) "
                            + "VALUES (?, (SELECT min(category_id) FROM og_compat.categories), ?, 'UC82 fixture', ?, 'GOOD', 'DRAFT', 'UC83', 1, 0, 0, 0, true, '[\"CARRIER\", \"SELF_PICKUP\", \"SELF_DELIVERY\"]'::jsonb) RETURNING product_id",
                    Long.class, sellerId, title, price);
            jdbc.update("INSERT INTO og_compat.product_categories(product_id, category_id) SELECT ?, min(category_id) FROM og_compat.categories", productId);
            Long revisionId = jdbc.queryForObject(
                    "INSERT INTO og_compat.product_revisions(product_id, revision_no, provenance, state, listed_unit_price, quantity, return_allowed, delivery_options, content_snapshot, checklist_snapshot) "
                            + "VALUES (?, 1, 'UC83', 'DRAFT', ?, 1, true, '[\"CARRIER\", \"SELF_PICKUP\", \"SELF_DELIVERY\"]'::jsonb, '{}'::jsonb, '[]'::jsonb) RETURNING revision_id",
                    Long.class, productId, price);
            jdbc.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'IMAGE', 'img1', repeat('a', 64), 100, 0, 0)", revisionId);
            jdbc.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'VIDEO', 'vid1', repeat('a', 64), 100, 10, 1)", revisionId);
            jdbc.update("UPDATE og_compat.product_revisions SET state = 'SUBMITTED', submitted_at = CURRENT_TIMESTAMP WHERE revision_id = ?", revisionId);
            jdbc.update("UPDATE og_compat.products SET status = 'PENDING', current_revision_id = ? WHERE product_id = ?", revisionId, productId);
            Long decisionId = jdbc.queryForObject(
                    "INSERT INTO og_compat.product_moderation_decisions(product_id, revision_id, reviewer_id, decision, product_version, command_key) VALUES (?, ?, ?, 'APPROVED', 0, ?) RETURNING decision_id",
                    Long.class, productId, revisionId, ktvId, "MOD-" + UUID.randomUUID());
            Long assessmentId = jdbc.queryForObject(
                    "INSERT INTO og_compat.listing_fee_assessments(product_id, revision_id, decision_id, policy_id, listed_total, computed_fee, cumulative_before, amount_due, command_key) "
                            + "SELECT ?, ?, ?, policy_id, 1, 0, 0, 0, ? FROM og_compat.listing_fee_policies WHERE effective_until IS NULL RETURNING assessment_id",
                    Long.class, productId, revisionId, decisionId, "FEE-" + UUID.randomUUID());
            BigDecimal due = jdbc.queryForObject("SELECT amount_due FROM og_compat.listing_fee_assessments WHERE assessment_id = ?", BigDecimal.class, assessmentId);
            if (due != null && due.signum() > 0) {
                UUID chargeId = UUID.randomUUID();
                jdbc.update("INSERT INTO og_compat.listing_fee_charges(charge_id, assessment_id, amount, command_key) VALUES (?, ?, ?, ?)",
                        chargeId, assessmentId, due, "CHG-" + UUID.randomUUID());
                jdbc.update("INSERT INTO og_compat.listing_fee_receipts(receipt_id, charge_id, provider, provider_transaction_id, amount) VALUES (?, ?, 'BANK_TRANSFER_MOCK', ?, ?)",
                        UUID.randomUUID(), chargeId, "RCP-" + UUID.randomUUID(), due);
            }
            jdbc.update("UPDATE og_compat.products SET status = 'ACTIVE', public_revision_id = ?, current_revision_id = ?, listed_price = ?, quantity_total = 1, return_allowed = true, delivery_options = '[\"CARRIER\", \"SELF_PICKUP\", \"SELF_DELIVERY\"]'::jsonb WHERE product_id = ?",
                    revisionId, revisionId, price, productId);
            return productId;
        });
    }

    private Map<String, String> signedCallback(String txnRef, BigDecimal amount) {
        Map<String, String> params = new HashMap<>();
        params.put("vnp_TmnCode", vnPayService.merchantCode());
        params.put("vnp_TxnRef", txnRef);
        params.put("vnp_Amount", String.valueOf(VnPayService.scaledAmount(amount)));
        params.put("vnp_ResponseCode", "00");
        params.put("vnp_TransactionStatus", "00");
        params.put("vnp_TransactionNo", Long.toUnsignedString(UUID.randomUUID().getMostSignificantBits()));
        params.put("vnp_BankCode", "NCB");
        params.put("vnp_BankTranNo", "VNPAY12345");
        params.put("vnp_CardType", "ATM");
        params.put("vnp_PayDate", "20261209000000");
        params.put("vnp_SecureHash", vnPayService.sign(params));
        return params;
    }
}
