package com.oldbutgold.shop.modules.commerce.application;

import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.FirstPurchaseRewardRepository;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderEntity;
import com.oldbutgold.shop.modules.payment.infrastructure.persistence.PaymentEntity;
import com.oldbutgold.shop.modules.payment.infrastructure.persistence.PaymentRepository;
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
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * TASK-0132 PostgreSQL Integration Tests:
 * <ul>
 *   <li>UC22 BR-UC22-01 & BR-UC22-07: +3,000 xu once per buyer account upon first valid order completion
 *       (both LEGACY_V14 {@code completeBuyerOrder} and UC83 {@code disburseSellerFunds}).</li>
 *   <li>UC28: {@code confirmReceived} persists {@code received_at} and {@code videoOption} and exposes
 *       them on {@code getBuyerOrderDetail}.</li>
 * </ul>
 */
@SpringBootTest
@ActiveProfiles("test")
@Transactional
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
@DisplayName("FirstPurchaseRewardPostgresTest - UC22 BR-UC22-07 (+3,000 xu) & UC28 Order Detail")
class FirstPurchaseRewardPostgresTest {

    @DynamicPropertySource
    static void configureProperties(DynamicPropertyRegistry registry) {
        String url = PostgresTestSafetyGuard.resolveAndAssertSafeFromEnv("OGSHOP_TEST_DB_URL");
        registry.add("spring.datasource.url", () -> url);
        registry.add("spring.datasource.username", () -> System.getenv("OGSHOP_TEST_DB_USER"));
        registry.add("spring.datasource.password", () -> System.getenv("OGSHOP_TEST_DB_PASSWORD"));
        registry.add("spring.datasource.hikari.connection-init-sql", () -> "SET search_path TO og_compat,public");
        registry.add("spring.flyway.enabled", PostgresTestSafetyGuard::isFlywayOptInEnabled);
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
    }

    @Autowired
    private OrderManagementService orderManagementService;

    @Autowired
    private PaymentRepository paymentRepository;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    private Long adminId;
    private Long buyerId;
    private Long sellerId;

    @BeforeEach
    void setUp() {
        adminId = createTestUserWithRole("admin", "ADMIN");
        buyerId = createTestUserWithRole("buyer", "BUYER");
        sellerId = createTestUserWithRole("seller", "SELLER");
        jdbcTemplate.queryForObject("SELECT public.og_provision_canonical_reward_policy(?)", Long.class, adminId);
    }

    private Long createTestUserWithRole(String prefix, String roleName) {
        Long uid = jdbcTemplate.queryForObject(
                "INSERT INTO og_compat.users(email, password_hash, full_name) VALUES (?, 'fixture_pass', ?) RETURNING user_id",
                Long.class,
                prefix + "_" + UUID.randomUUID() + "@example.test",
                "User " + prefix
        );
        Long roleId = jdbcTemplate.queryForObject(
                "SELECT role_id FROM og_compat.roles WHERE role_name = ?",
                Long.class,
                roleName
        );
        jdbcTemplate.update("INSERT INTO og_compat.user_roles(user_id, role_id) VALUES (?, ?)", uid, roleId);
        return uid;
    }

    private UUID createCheckoutGroup(Long buyerId, BigDecimal expectedTotal) {
        UUID groupId = UUID.randomUUID();
        jdbcTemplate.update("""
                INSERT INTO og_compat.checkout_groups(
                    group_id, buyer_id, command_key, request_digest, address_snapshot,
                    delivery_method, payment_method, expected_total, payment_due_at
                ) VALUES (
                    ?, ?, ?, repeat('a', 64),
                    '{"recipient_name":"Buyer","phone_number":"0912345678","province":"HN","district":"BD","ward":"Ward","detail_address":"Detail address"}'::jsonb,
                    'SELF_PICKUP', 'BANK_TRANSFER_MOCK', ?, CURRENT_TIMESTAMP + INTERVAL '1 hour'
                )
                """,
                groupId, buyerId, "CMD_FP_" + UUID.randomUUID(), expectedTotal
        );
        return groupId;
    }

    private Long createDeliveredLegacyOrder(Long buyerId, Long sellerId) {
        UUID checkoutGroupId = createCheckoutGroup(buyerId, new BigDecimal("120000.00"));
        Long orderId = jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.orders(
                    checkout_group_id, buyer_id, seller_id, shipping_recipient_name, shipping_phone_number,
                    shipping_province, shipping_district, shipping_ward, shipping_detail_address,
                    subtotal, shipping_fee, total_amount, seller_proceeds,
                    voucher_discount_amount, buyer_system_fee, seller_system_fee,
                    payment_due_at, status, workflow_model
                ) VALUES (
                    ?, ?, ?, 'Legacy Buyer', '0912345678',
                    'HN', 'BD', 'Ward', 'Detail address',
                    100000, 20000, 120000, 100000,
                    0, 0, 0,
                    CURRENT_TIMESTAMP + INTERVAL '1 hour', 'DELIVERED', 'LEGACY_V14'
                ) RETURNING order_id
                """,
                Long.class,
                checkoutGroupId, buyerId, sellerId
        );
        PaymentEntity payment = new PaymentEntity(orderId, new BigDecimal("120000.00"), PaymentEntity.METHOD_BANK_TRANSFER, Instant.now());
        payment.markHeld("TX_FP_" + UUID.randomUUID(), Instant.now());
        paymentRepository.saveAndFlush(payment);
        return orderId;
    }

    private Long createDeliveredUc83OrderReadyForDisbursement(Long buyerId, Long sellerId) {
        BigDecimal subtotal = new BigDecimal("200000.00");
        BigDecimal totalAmount = new BigDecimal("200000.00");
        UUID groupId = createCheckoutGroup(buyerId, totalAmount);

        Long orderId = jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.orders(
                    checkout_group_id, group_id, buyer_id, seller_id, shipping_recipient_name, shipping_phone_number,
                    shipping_province, shipping_district, shipping_ward, shipping_detail_address,
                    subtotal, shipping_fee, total_amount, voucher_discount_amount, buyer_system_fee, seller_system_fee,
                    seller_proceeds, payment_due_at, workflow_model, return_allowed, delivery_method, handover_day,
                    status, valid_delivered_at
                ) VALUES (
                    ?, ?, ?, ?, 'UC83 Buyer', '0912345678',
                    'HN', 'BD', 'Ward', 'Detail address',
                    ?, 0, ?, 0, 0, 0,
                    ?, CURRENT_TIMESTAMP + INTERVAL '1 hour', 'UC83', true, 'SELF_PICKUP', CURRENT_DATE,
                    'PAYMENT_PENDING', CURRENT_TIMESTAMP - INTERVAL '4 days'
                ) RETURNING order_id
                """,
                Long.class,
                groupId, groupId, buyerId, sellerId, subtotal, totalAmount, subtotal
        );

        UUID intentId = UUID.randomUUID();
        jdbcTemplate.update("""
                INSERT INTO og_compat.payment_intents(
                    intent_id, purpose, group_id, expected_amount, payment_method, deadline, command_key
                ) VALUES (?, 'CHECKOUT_GROUP', ?, ?, 'BANK_TRANSFER_MOCK', CURRENT_TIMESTAMP + INTERVAL '1 hour', ?)
                """,
                intentId, groupId, totalAmount, "CMD_INT_FP_" + UUID.randomUUID()
        );

        Long attemptId = jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.payment_attempts(intent_id, txn_ref, amount, provider)
                VALUES (?, ?, ?, 'BANK_TRANSFER_MOCK') RETURNING attempt_id
                """,
                Long.class, intentId, "TXN_FP_" + UUID.randomUUID(), totalAmount
        );

        UUID confirmationId = UUID.randomUUID();
        jdbcTemplate.update("""
                INSERT INTO og_compat.payment_confirmations(
                    confirmation_id, intent_id, attempt_id, provider, provider_transaction_id, amount
                ) VALUES (?, ?, ?, 'BANK_TRANSFER_MOCK', ?, ?)
                """,
                confirmationId, intentId, attemptId, "PROV_FP_" + UUID.randomUUID(), totalAmount
        );

        UUID allocationId = UUID.randomUUID();
        jdbcTemplate.update("""
                INSERT INTO og_compat.payment_allocations(allocation_id, intent_id, confirmation_id, order_id, amount)
                VALUES (?, ?, ?, ?, ?)
                """,
                allocationId, intentId, confirmationId, orderId, totalAmount
        );

        jdbcTemplate.update("""
                UPDATE og_compat.orders
                SET status = 'DELIVERED',
                    paid_confirmed_at = (SELECT confirmed_at FROM og_compat.payment_confirmations WHERE confirmation_id = ?)
                WHERE order_id = ?
                """,
                confirmationId, orderId
        );

        jdbcTemplate.update("""
                INSERT INTO og_compat.order_fund_components(
                    component_id, order_id, allocation_id, component_type, confirmed_amount
                ) VALUES (?, ?, ?, 'GOODS_CASH', ?)
                """,
                UUID.randomUUID(), orderId, allocationId, totalAmount
        );

        return orderId;
    }

    @Test
    @DisplayName("BR-UC22-07 (Legacy): First completed order grants +3,000 xu; second completed order grants 0 additional xu")
    void legacyCompletion_grants3000CoinsExactlyOncePerBuyer() {
        Long firstOrderId = createDeliveredLegacyOrder(buyerId, sellerId);
        Long secondOrderId = createDeliveredLegacyOrder(buyerId, sellerId);

        var resp1 = orderManagementService.completeBuyerOrder(buyerId, firstOrderId);
        assertThat(resp1.status()).isEqualTo(OrderEntity.STATUS_COMPLETED);

        Long balanceAfterFirst = jdbcTemplate.queryForObject(
                "SELECT balance FROM og_compat.reward_accounts WHERE user_id = ?",
                Long.class, buyerId
        );
        Integer entriesAfterFirst = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM og_compat.reward_ledger WHERE user_id = ? AND entry_type = 'CREDIT_COMPLETION'",
                Integer.class, buyerId
        );
        assertThat(balanceAfterFirst).isEqualTo(FirstPurchaseRewardRepository.FIRST_PURCHASE_REWARD_COINS);
        assertThat(entriesAfterFirst).isEqualTo(1);

        // Complete a second order for the same buyer -> strictly once per account!
        var resp2 = orderManagementService.completeBuyerOrder(buyerId, secondOrderId);
        assertThat(resp2.status()).isEqualTo(OrderEntity.STATUS_COMPLETED);

        Long balanceAfterSecond = jdbcTemplate.queryForObject(
                "SELECT balance FROM og_compat.reward_accounts WHERE user_id = ?",
                Long.class, buyerId
        );
        Integer entriesAfterSecond = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM og_compat.reward_ledger WHERE user_id = ? AND entry_type = 'CREDIT_COMPLETION'",
                Integer.class, buyerId
        );
        assertThat(balanceAfterSecond).isEqualTo(FirstPurchaseRewardRepository.FIRST_PURCHASE_REWARD_COINS);
        assertThat(entriesAfterSecond).isEqualTo(1);
    }

    @Test
    @DisplayName("BR-UC22-07 (UC83): disburseSellerFunds grants +3,000 xu once and is idempotent across replay and 2nd order")
    void uc83Disbursement_grants3000CoinsExactlyOnce() {
        Long firstOrderId = createDeliveredUc83OrderReadyForDisbursement(buyerId, sellerId);
        Long secondOrderId = createDeliveredUc83OrderReadyForDisbursement(buyerId, sellerId);

        var resp1 = orderManagementService.disburseSellerFunds(firstOrderId);
        assertThat(resp1.status()).isEqualTo(OrderEntity.STATUS_COMPLETED);

        // Replay disbursement on already-completed first order
        var replay = orderManagementService.disburseSellerFunds(firstOrderId);
        assertThat(replay.status()).isEqualTo(OrderEntity.STATUS_COMPLETED);

        // Disburse second order for same buyer
        var resp2 = orderManagementService.disburseSellerFunds(secondOrderId);
        assertThat(resp2.status()).isEqualTo(OrderEntity.STATUS_COMPLETED);

        Long balance = jdbcTemplate.queryForObject(
                "SELECT balance FROM og_compat.reward_accounts WHERE user_id = ?",
                Long.class, buyerId
        );
        Integer ledgerCount = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM og_compat.reward_ledger WHERE user_id = ? AND entry_type = 'CREDIT_COMPLETION'",
                Integer.class, buyerId
        );
        assertThat(balance).isEqualTo(FirstPurchaseRewardRepository.FIRST_PURCHASE_REWARD_COINS);
        assertThat(ledgerCount).isEqualTo(1);
    }

    @Test
    @DisplayName("UC28: confirmReceived persists videoOption and exposes receivedAt + inspectionVideoOption on OrderDetailResponse")
    void confirmReceived_persistsInspectionVideoOptionOnOrderDetail() {
        Long uc83OrderId = createDeliveredUc83OrderReadyForDisbursement(buyerId, sellerId);

        orderManagementService.confirmReceived(
                buyerId,
                uc83OrderId,
                new OrderManagementDtos.ConfirmReceivedRequest(OrderManagementDtos.ConfirmReceivedRequest.VIDEO_OPTION_SKIPPED_AFTER_WARNING)
        );

        OrderManagementDtos.OrderDetailResponse detail = orderManagementService.getBuyerOrderDetail(buyerId, uc83OrderId);
        assertThat(detail.receivedAt()).isNotNull();
        assertThat(detail.inspectionVideoOption())
                .isEqualTo(OrderManagementDtos.ConfirmReceivedRequest.VIDEO_OPTION_SKIPPED_AFTER_WARNING);
        assertThat(detail.returnAllowed()).isTrue();
    }
}
