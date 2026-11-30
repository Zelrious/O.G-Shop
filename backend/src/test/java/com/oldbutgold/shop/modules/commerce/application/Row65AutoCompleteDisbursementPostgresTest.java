package com.oldbutgold.shop.modules.commerce.application;

import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderEntity;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderRepository;
import com.oldbutgold.shop.modules.fulfillment.application.GhnWebhookProcessor;
import com.oldbutgold.shop.modules.fulfillment.application.GhnWebhookService;
import com.oldbutgold.shop.modules.fulfillment.infrastructure.client.GhnProperties;
import com.oldbutgold.shop.modules.fulfillment.infrastructure.client.dto.GhnWebhookDtos;
import com.oldbutgold.shop.modules.trustsafety.application.ReturnCaseDtos;
import com.oldbutgold.shop.modules.trustsafety.application.ReturnCaseService;
import com.oldbutgold.shop.modules.trustsafety.infrastructure.persistence.ReturnReasonCode;
import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.doReturn;

@SpringBootTest
@ActiveProfiles("test")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
@DisplayName("Row 65 PostgreSQL Acceptance - Auto-Complete Order & Simulated Disbursement (UC71/UC27/UC62/UC48/UC83)")
class Row65AutoCompleteDisbursementPostgresTest {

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
    private OrderRepository orderRepository;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private GhnWebhookService ghnWebhookService;

    @Autowired
    private GhnWebhookProcessor ghnWebhookProcessor;

    @Autowired
    private GhnProperties ghnProperties;

    @Autowired
    private TransactionTemplate transactionTemplate;

    @Autowired
    private ReturnCaseService returnCaseService;

    @MockitoSpyBean
    private Clock clock;

    private Long buyerId;
    private Long sellerId;
    private Long ktvId;
    private Row65PostgresFixtureHelper.SellerProductFixture returnableProduct;
    private Row65PostgresFixtureHelper.SellerProductFixture nonReturnableProduct;

    @BeforeAll
    void setUp() {
        if (buyerId == null) {
            buyerId = Row65PostgresFixtureHelper.createTestUser(jdbcTemplate, "r65_buyer");
            sellerId = Row65PostgresFixtureHelper.createTestUser(jdbcTemplate, "r65_seller");
            ktvId = Row65PostgresFixtureHelper.createTestUser(jdbcTemplate, "r65_ktv");
            Row65PostgresFixtureHelper.grantRole(jdbcTemplate, buyerId, "BUYER");
            Row65PostgresFixtureHelper.grantRole(jdbcTemplate, ktvId, "KTV");
            jdbcTemplate.update("UPDATE og_compat.users SET identity_workflow = 'UC83' WHERE user_id = ?", buyerId);

            returnableProduct = Row65PostgresFixtureHelper.provisionSellerAndProduct(
                    jdbcTemplate, transactionTemplate, sellerId, ktvId, true);
            nonReturnableProduct = Row65PostgresFixtureHelper.createAdditionalProduct(
                    jdbcTemplate, transactionTemplate, sellerId, ktvId, false);
        }
    }

    private Row65PostgresFixtureHelper.Uc83OrderFixture createOrder(
            Instant validDeliveredAt,
            boolean returnAllowed,
            BigDecimal goodsCash,
            BigDecimal subsidy
    ) {
        return Row65PostgresFixtureHelper.createCommittedDeliveredUc83Order(
                jdbcTemplate,
                transactionTemplate,
                buyerId,
                returnAllowed ? returnableProduct : nonReturnableProduct,
                validDeliveredAt,
                returnAllowed,
                goodsCash,
                subsidy
        );
    }

    @Test
    @DisplayName("1. Before 72h is NOT disbursed; at exact 72h is auto-disbursed with exact per-component amounts")
    void before72HoursBlocked_atExact72HoursDisbursed() {
        Instant now = Instant.now();
        var before72 = createOrder(
                now.minus(Duration.ofHours(71).plusMinutes(55)),
                true,
                new BigDecimal("250000.00"),
                new BigDecimal("50000.00")
        );
        var exact72 = createOrder(
                now.minus(Duration.ofHours(72)),
                true,
                new BigDecimal("250000.00"),
                new BigDecimal("50000.00")
        );

        var batchResult = orderManagementService.reconcileOverdueDeliveries();

        assertThat(batchResult.processedOrderIds()).contains(exact72.orderId());
        assertThat(batchResult.processedOrderIds()).doesNotContain(before72.orderId());

        assertThat(orderRepository.findById(before72.orderId()).orElseThrow().getStatus()).isEqualTo(OrderEntity.STATUS_DELIVERED);
        Integer beforeOps = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM og_compat.settlement_operations so JOIN og_compat.order_fund_components ofc ON ofc.component_id = so.component_id WHERE ofc.order_id = ?",
                Integer.class, before72.orderId());
        assertThat(beforeOps).isZero();

        OrderEntity completed = orderRepository.findById(exact72.orderId()).orElseThrow();
        assertThat(completed.getStatus()).isEqualTo(OrderEntity.STATUS_COMPLETED);
        assertThat(completed.getCompletedAt()).isNotNull();

        List<Map<String, Object>> ops = jdbcTemplate.queryForList("""
                SELECT ofc.component_type, so.operation_type, so.cause_type, so.state, so.amount, so.provider, so.provider_operation_id
                FROM og_compat.settlement_operations so
                JOIN og_compat.order_fund_components ofc ON ofc.component_id = so.component_id
                WHERE ofc.order_id = ?
                ORDER BY ofc.component_type
                """, exact72.orderId());
        assertThat(ops).hasSize(1);
        assertThat(ops.get(0).get("component_type")).isEqualTo("GOODS_CASH");
        assertThat((BigDecimal) ops.get(0).get("amount")).isEqualByComparingTo("250000.00");
        assertThat(ops.get(0).get("provider")).isEqualTo("INTERNAL_SIMULATED");
        assertThat((String) ops.get(0).get("provider_operation_id")).startsWith("SIM-RELEASE-");
    }

    @Test
    @DisplayName("2. Non-returnable order (return_allowed=false): blocked before 72h, auto-disbursed after 72h")
    void nonReturnableOrder_follows72HourAutoDisbursementPolicy() {
        Instant now = Instant.now();
        var before72NonReturnable = createOrder(
                now.minus(Duration.ofHours(24)), false, new BigDecimal("180000.00"), BigDecimal.ZERO);
        var after72NonReturnable = createOrder(
                now.minus(Duration.ofHours(73)), false, new BigDecimal("180000.00"), BigDecimal.ZERO);

        var batchResult = orderManagementService.reconcileOverdueDeliveries();

        assertThat(batchResult.processedOrderIds()).contains(after72NonReturnable.orderId());
        assertThat(batchResult.processedOrderIds()).doesNotContain(before72NonReturnable.orderId());
        assertThat(orderRepository.findById(before72NonReturnable.orderId()).orElseThrow().getStatus()).isEqualTo(OrderEntity.STATUS_DELIVERED);
        assertThat(orderRepository.findById(after72NonReturnable.orderId()).orElseThrow().getStatus()).isEqualTo(OrderEntity.STATUS_COMPLETED);
    }

    @Test
    @DisplayName("3. Missing valid_delivered_at is never auto-disbursed and rejected on direct disburse")
    void missingValidDeliveredAt_neverDisbursed() {
        var missingTs = createOrder(null, true, new BigDecimal("150000.00"), BigDecimal.ZERO);

        var batchResult = orderManagementService.reconcileOverdueDeliveries();
        assertThat(batchResult.processedOrderIds()).doesNotContain(missingTs.orderId());

        assertThatThrownBy(() -> orderManagementService.disburseSellerFunds(missingTs.orderId()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("validDeliveredAt");

        assertThat(orderRepository.findById(missingTs.orderId()).orElseThrow().getStatus()).isEqualTo(OrderEntity.STATUS_DELIVERED);
    }

    @Test
    @DisplayName("4 & 5. Buyer confirmReceived does NOT trigger early disbursement; Buyer earlyComplete IS separate path")
    void confirmReceivedDoesNotTriggerDisbursement_earlyCompleteIsSeparatePath() {
        Instant delivered24hAgo = Instant.now().minus(Duration.ofHours(24));
        var confirmOnly = createOrder(delivered24hAgo, true, new BigDecimal("200000.00"), BigDecimal.ZERO);
        var earlyComplete = createOrder(delivered24hAgo, true, new BigDecimal("220000.00"), new BigDecimal("30000.00"));

        orderManagementService.confirmReceived(buyerId, confirmOnly.orderId(),
                new OrderManagementDtos.ConfirmReceivedRequest("VIDEO_RECORDED"));
        OrderEntity confirmReloaded = orderRepository.findById(confirmOnly.orderId()).orElseThrow();
        assertThat(confirmReloaded.getReceivedAt()).isNotNull();
        assertThat(confirmReloaded.getStatus()).isEqualTo(OrderEntity.STATUS_DELIVERED);

        assertThatThrownBy(() -> orderManagementService.disburseSellerFunds(confirmOnly.orderId()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("Chưa đủ 3 ngày");

        orderManagementService.earlyCompleteOrder(buyerId, earlyComplete.orderId(),
                new OrderManagementDtos.EarlyCompleteRequest(true, "R65_EARLY_" + UUID.randomUUID()));
        OrderEntity afterEarly = orderRepository.findById(earlyComplete.orderId()).orElseThrow();
        assertThat(afterEarly.getEarlyCompletedAt()).isNotNull();
        assertThat(afterEarly.getStatus()).isEqualTo(OrderEntity.STATUS_DELIVERED);

        var disburseResp = orderManagementService.disburseSellerFunds(earlyComplete.orderId());
        assertThat(disburseResp.status()).isEqualTo(OrderEntity.STATUS_COMPLETED);
        assertThat(disburseResp.totalDisbursedAmount()).isEqualByComparingTo("250000.00");
        assertThat(orderRepository.findById(earlyComplete.orderId()).orElseThrow().getStatus()).isEqualTo(OrderEntity.STATUS_COMPLETED);
    }

    private void backdateDeliveryProofToHoursAgo(Long orderId, int hoursAgo) {
        transactionTemplate.executeWithoutResult(status -> {
            Instant deliveredAt = Instant.now().minus(Duration.ofHours(hoursAgo));
            Instant shippedAt = deliveredAt.minusSeconds(300);
            Instant returnDueAt = deliveredAt.plus(Duration.ofHours(72));
            jdbcTemplate.update("""
                    UPDATE public.shipments
                    SET shipped_at = ?,
                        delivered_at = ?,
                        valid_delivery_at = ?
                    WHERE order_id = ? AND leg = 'OUTBOUND'
                    """,
                    java.sql.Timestamp.from(shippedAt),
                    java.sql.Timestamp.from(deliveredAt),
                    java.sql.Timestamp.from(deliveredAt),
                    orderId
            );
            jdbcTemplate.update("""
                    UPDATE public.orders
                    SET valid_delivered_at = ?,
                        return_due_at = ?
                    WHERE order_id = ?
                    """,
                    java.sql.Timestamp.from(deliveredAt),
                    java.sql.Timestamp.from(returnDueAt),
                    orderId
            );
        });
    }

    @Test
    @DisplayName("6. Duplicate GHN delivered callbacks preserve delivery timestamp and result in single disbursement")
    void duplicateGhnDeliveredCallbacks_singleDisbursementNoDuplicates() {
        var fixture = createOrder(null, true, new BigDecimal("250000.00"), BigDecimal.ZERO);
        jdbcTemplate.update("UPDATE og_compat.orders SET status = 'SHIPPED', valid_delivered_at = NULL WHERE order_id = ?", fixture.orderId());
        String tracking = "GHN_R65_" + UUID.randomUUID().toString().substring(0, 8).toUpperCase();
        jdbcTemplate.update("""
                INSERT INTO og_compat.shipments(order_id, carrier, tracking_number, status, workflow_model, leg, delivery_method, fee_snapshot, fee_payer, initiated_at, shipped_at)
                VALUES (?, 'GHN', ?, 'IN_TRANSIT', 'UC83', 'OUTBOUND', 'CARRIER', 20000, 'BUYER', CURRENT_TIMESTAMP - INTERVAL '96 hours', CURRENT_TIMESTAMP - INTERVAL '80 hours')
                """, fixture.orderId(), tracking);

        GhnWebhookDtos.WebhookPayloadDto payload = new GhnWebhookDtos.WebhookPayloadDto(
                tracking, "OG-" + fixture.orderId(), "switch_status", "delivered",
                "2026-11-20T10:00:00Z", "Delivered", 20000L, 0L,
                500, 20, 20, 10, 500, "HN", null, null, null, null
        );

        String secret = ghnProperties.webhookSecret();
        var ack1 = ghnWebhookService.ingestWebhook(secret, payload);
        var ack2 = ghnWebhookService.ingestWebhook(secret, payload);
        assertThat(ack1.status()).isEqualTo("OK");
        assertThat(ack2.status()).isEqualTo("OK");
        assertThat(ack2.message()).contains("Duplicate");

        ghnWebhookProcessor.recoverAndProcessPendingEvents();

        OrderEntity afterWebhook = orderRepository.findById(fixture.orderId()).orElseThrow();
        assertThat(afterWebhook.getStatus()).isEqualTo(OrderEntity.STATUS_DELIVERED);
        assertThat(afterWebhook.getValidDeliveredAt()).isNotNull();

        backdateDeliveryProofToHoursAgo(fixture.orderId(), 73);

        var batchResult = orderManagementService.reconcileOverdueDeliveries();
        assertThat(batchResult.processedOrderIds()).contains(fixture.orderId());

        Integer opsCount = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM og_compat.settlement_operations so JOIN og_compat.order_fund_components ofc ON ofc.component_id = so.component_id WHERE ofc.order_id = ?",
                Integer.class, fixture.orderId());
        assertThat(opsCount).isEqualTo(1);
    }

    @Test
    @DisplayName("7. Buyer opening return request concurrently with job is strictly mutually exclusive")
    void buyerOpensReturnConcurrentlyWithJob_mutuallyExclusive() throws Exception {
        var fixture = createOrder(
                Instant.now().minus(Duration.ofHours(72)), true, new BigDecimal("210000.00"), BigDecimal.ZERO);

        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        var buyerErr = new java.util.concurrent.atomic.AtomicReference<Throwable>();
        var jobErr = new java.util.concurrent.atomic.AtomicReference<Throwable>();
        try {
            Future<?> buyerFuture = pool.submit(() -> {
                ready.countDown();
                try {
                    start.await(5, TimeUnit.SECONDS);
                    returnCaseService.createReturnRequest(
                            buyerId,
                            fixture.orderId(),
                            new ReturnCaseDtos.CreateReturnRequest(
                                    ReturnReasonCode.DAMAGED_OR_DEFECTIVE,
                                    "Concurrent return at deadline",
                                    List.of(),
                                    "R65_RACE_CASE_" + UUID.randomUUID()
                            )
                    );
                } catch (Exception ex) {
                    buyerErr.set(ex);
                }
            });

            Future<?> jobFuture = pool.submit(() -> {
                ready.countDown();
                try {
                    start.await(5, TimeUnit.SECONDS);
                    orderManagementService.disburseSellerFunds(fixture.orderId());
                } catch (Exception ex) {
                    jobErr.set(ex);
                }
            });

            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            buyerFuture.get(15, TimeUnit.SECONDS);
            jobFuture.get(15, TimeUnit.SECONDS);
        } finally {
            pool.shutdownNow();
        }

        assertThat(containsDeadlock(buyerErr.get())).as("buyerFuture must not deadlock: %s", buyerErr.get()).isFalse();
        assertThat(containsDeadlock(jobErr.get())).as("jobFuture must not deadlock: %s", jobErr.get()).isFalse();

        Integer openCases = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM og_compat.cases WHERE order_id = ? AND state NOT IN ('CLOSED','REJECTED')",
                Integer.class, fixture.orderId());
        Integer opsCount = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM og_compat.settlement_operations so JOIN og_compat.order_fund_components ofc ON ofc.component_id = so.component_id WHERE ofc.order_id = ?",
                Integer.class, fixture.orderId());
        String finalStatus = orderRepository.findById(fixture.orderId()).orElseThrow().getStatus();

        assertThat(openCases > 0 && opsCount > 0).isFalse();
        if (openCases > 0) {
            assertThat(finalStatus).isEqualTo(OrderEntity.STATUS_DELIVERED);
            assertThat(opsCount).isZero();
        } else {
            assertThat(finalStatus).isEqualTo(OrderEntity.STATUS_COMPLETED);
            assertThat(opsCount).isEqualTo(1);
        }
    }

    @Test
    @DisplayName("8. Two concurrent workers produce single disbursement with zero duplicate operations")
    void twoConcurrentWorkers_singleDisbursementNoDuplicates() throws Exception {
        var fixture = createOrder(
                Instant.now().minus(Duration.ofHours(74)), true,
                new BigDecimal("260000.00"), new BigDecimal("40000.00"));

        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<OrderManagementDtos.OverdueDeliveryBatchResult> f1 = pool.submit(() -> {
                ready.countDown();
                start.await(5, TimeUnit.SECONDS);
                return orderManagementService.reconcileOverdueDeliveries();
            });
            Future<OrderManagementDtos.OverdueDeliveryBatchResult> f2 = pool.submit(() -> {
                ready.countDown();
                start.await(5, TimeUnit.SECONDS);
                return orderManagementService.reconcileOverdueDeliveries();
            });

            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            f1.get(15, TimeUnit.SECONDS);
            f2.get(15, TimeUnit.SECONDS);
        } finally {
            pool.shutdownNow();
        }

        Integer opsCount = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM og_compat.settlement_operations so JOIN og_compat.order_fund_components ofc ON ofc.component_id = so.component_id WHERE ofc.order_id = ?",
                Integer.class, fixture.orderId());
        assertThat(opsCount).isEqualTo(1);

        BigDecimal cashReleased = jdbcTemplate.queryForObject(
                "SELECT released_amount FROM og_compat.order_fund_components WHERE component_id = ?",
                BigDecimal.class, fixture.cashComponentId());
        assertThat(cashReleased).isEqualByComparingTo("250000.00");
        assertThat(orderRepository.findById(fixture.orderId()).orElseThrow().getStatus()).isEqualTo(OrderEntity.STATUS_COMPLETED);
    }

    @Test
    @DisplayName("9. Mid-batch failing/blocked order does not roll back other orders; replay creates zero duplicates")
    void midBatchFailureIsolated_andReplayIdempotent() {
        Instant overdue = Instant.now().minus(Duration.ofHours(75));
        var orderA = createOrder(overdue, true, new BigDecimal("100000.00"), BigDecimal.ZERO);
        var orderB = createOrder(overdue, true, new BigDecimal("120000.00"), BigDecimal.ZERO);
        var orderC = createOrder(overdue, true, new BigDecimal("130000.00"), BigDecimal.ZERO);

        jdbcTemplate.update("""
                INSERT INTO og_compat.money_holds(hold_id, component_id, source_key, reason)
                VALUES (gen_random_uuid(), ?, 'R65_MID_BATCH_HOLD', 'Active hold mid-batch')
                """, orderB.cashComponentId());

        var firstBatch = orderManagementService.reconcileOverdueDeliveries();
        assertThat(firstBatch.processedOrderIds()).contains(orderA.orderId(), orderC.orderId());
        assertThat(firstBatch.skippedOrderIds()).contains(orderB.orderId());

        assertThat(orderRepository.findById(orderA.orderId()).orElseThrow().getStatus()).isEqualTo(OrderEntity.STATUS_COMPLETED);
        assertThat(orderRepository.findById(orderB.orderId()).orElseThrow().getStatus()).isEqualTo(OrderEntity.STATUS_DELIVERED);
        assertThat(orderRepository.findById(orderC.orderId()).orElseThrow().getStatus()).isEqualTo(OrderEntity.STATUS_COMPLETED);

        var replayBatch = orderManagementService.reconcileOverdueDeliveries();
        assertThat(replayBatch.processedOrderIds()).doesNotContain(orderA.orderId(), orderC.orderId());

        var replayDirect = orderManagementService.disburseSellerFunds(orderA.orderId());
        assertThat(replayDirect.status()).isEqualTo(OrderEntity.STATUS_COMPLETED);
        assertThat(replayDirect.message()).contains("trước đó");

        Integer opsA = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM og_compat.settlement_operations so JOIN og_compat.order_fund_components ofc ON ofc.component_id = so.component_id WHERE ofc.order_id = ?",
                Integer.class, orderA.orderId());
        assertThat(opsA).isEqualTo(1);
    }

    @Test
    @DisplayName("10. Order with final EXEMPT_GOODS_REFUND decision and recorded non-COMPLETION settlement blocks COMPLETION disbursement")
    void nonCompletionSettlementRecorded_blocksCompletionDisbursement() {
        var fixture = createOrder(
                Instant.now().minus(Duration.ofHours(24)), true, new BigDecimal("250000.00"), BigDecimal.ZERO);

        Long caseId = jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.cases(case_type, order_id, created_by, description, state, command_key)
                VALUES ('RETURN', ?, ?, 'Return case for exempt refund', 'OPEN', ?) RETURNING case_id
                """, Long.class, fixture.orderId(), buyerId, "R65_EX_CASE_" + UUID.randomUUID());

        Long r1 = jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.case_rounds(case_id, round_no, stage)
                VALUES (?, 1, 'RETURN_APPROVAL') RETURNING round_id
                """, Long.class, caseId);
        jdbcTemplate.update("""
                INSERT INTO og_compat.case_decisions(round_id, reviewed_by, actor_type, outcome, is_final, reason, command_key)
                VALUES (?, ?, 'USER', 'APPROVE_RETURN', true, 'Approve return', ?)
                """, r1, ktvId, "R65_EX_D1_" + UUID.randomUUID());

        Long returnShipId = jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.shipments(order_id, carrier, status, workflow_model, leg, return_case_id, delivery_method, fee_snapshot, fee_payer)
                VALUES (?, 'SELF_PICKUP', 'PENDING', 'UC83', 'RETURN', ?, 'SELF_PICKUP', 0, 'BUYER') RETURNING shipment_id
                """, Long.class, fixture.orderId(), caseId);
        jdbcTemplate.update("""
                INSERT INTO og_compat.handover_confirmations(confirmation_id, shipment_id, party, user_id, outcome, confirmed_at, command_key)
                VALUES (?, ?, 'BUYER', ?, 'SUCCESS', CURRENT_TIMESTAMP + INTERVAL '1 minute', ?),
                       (?, ?, 'SELLER', ?, 'SUCCESS', CURRENT_TIMESTAMP + INTERVAL '1 minute', ?)
                """, UUID.randomUUID(), returnShipId, buyerId, "R65_EX_HB_" + UUID.randomUUID(),
                     UUID.randomUUID(), returnShipId, sellerId, "R65_EX_HS_" + UUID.randomUUID());
        jdbcTemplate.queryForObject("SELECT og_confirm_direct_handover(?)", Boolean.class, returnShipId);

        Long r2 = jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.case_rounds(case_id, round_no, stage)
                VALUES (?, 2, 'POST_RETURN_RESOLUTION') RETURNING round_id
                """, Long.class, caseId);
        jdbcTemplate.update("UPDATE og_compat.case_rounds SET valid_damage_request_at = CURRENT_TIMESTAMP WHERE round_id = ?", r2);
        Long decisionId = jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.case_decisions(round_id, reviewed_by, actor_type, outcome, is_final, reason, command_key)
                VALUES (?, ?, 'USER', 'EXEMPT_GOODS_REFUND', true, 'Exempt goods refund', ?) RETURNING decision_id
                """, Long.class, r2, ktvId, "R65_EX_D2_" + UUID.randomUUID());

        // Move valid_delivered_at past 72h (with matching shipment delivery proof)
        backdateDeliveryProofToHoursAgo(fixture.orderId(), 75);

        // Batch scheduler skips it; direct disburse rejects it; 0 COMPLETION ops recorded
        var batch = orderManagementService.reconcileOverdueDeliveries();
        assertThat(batch.processedOrderIds()).doesNotContain(fixture.orderId());
        assertThat(batch.skippedOrderIds()).contains(fixture.orderId());

        assertThatThrownBy(() -> orderManagementService.disburseSellerFunds(fixture.orderId()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("FULL_GOODS_REFUND/EXEMPT_GOODS_REFUND");

        assertThat(orderRepository.findById(fixture.orderId()).orElseThrow().getStatus()).isEqualTo(OrderEntity.STATUS_DELIVERED);
        Integer completionOps = jdbcTemplate.queryForObject("""
                SELECT count(*) FROM og_compat.settlement_operations so
                JOIN og_compat.order_fund_components ofc ON ofc.component_id = so.component_id
                WHERE ofc.order_id = ? AND so.cause_type = 'COMPLETION'
                """, Integer.class, fixture.orderId());
        assertThat(completionOps).isZero();
    }

    @Test
    @DisplayName("Buyer opens a valid return before 72h; overdue reconciliation leaves the funds held")
    void validReturnBefore72Hours_blocksScheduledDisbursementAtDeadlineAndOnReplay() {
        Instant deliveredAt = Instant.now().truncatedTo(ChronoUnit.SECONDS).minus(Duration.ofDays(1));
        Instant deadline = deliveredAt.plus(Duration.ofHours(72));
        var fixture = createOrder(deliveredAt, true, new BigDecimal("250000.00"), BigDecimal.ZERO);

        doReturn(deadline.minusSeconds(1)).when(clock).instant();
        var returnCase = returnCaseService.createReturnRequest(
                buyerId,
                fixture.orderId(),
                new ReturnCaseDtos.CreateReturnRequest(
                        ReturnReasonCode.DAMAGED_OR_DEFECTIVE,
                        "Hàng bị hỏng khi nhận",
                        List.of(),
                        "R65_VALID_RETURN_" + UUID.randomUUID()
                )
        );
        assertThat(returnCase.state()).isEqualTo("OPEN");
        assertThat(jdbcTemplate.queryForObject("SELECT og_order_has_blocking_case(?)", Boolean.class,
                fixture.orderId())).isTrue();

        doReturn(deadline).when(clock).instant();
        for (int attempt = 0; attempt < 2; attempt++) {
            var batch = orderManagementService.reconcileOverdueDeliveries();
            assertThat(batch.skippedOrderIds()).contains(fixture.orderId());
            assertThat(batch.processedOrderIds()).doesNotContain(fixture.orderId());
            assertThat(batch.failedOrderIds()).doesNotContain(fixture.orderId());

            var order = orderRepository.findById(fixture.orderId()).orElseThrow();
            assertThat(order.getStatus()).isEqualTo(OrderEntity.STATUS_DELIVERED);
            assertThat(order.getCompletedAt()).isNull();
            assertThat(jdbcTemplate.queryForObject("SELECT state FROM og_compat.cases WHERE case_id = ?",
                    String.class, returnCase.caseId())).isEqualTo("OPEN");
            assertThat(jdbcTemplate.queryForObject("""
                    SELECT count(*) FROM og_compat.money_holds
                    WHERE component_id = ? AND closed_at IS NULL
                    """, Integer.class, fixture.cashComponentId())).isPositive();
            assertThat(jdbcTemplate.queryForObject("""
                    SELECT released_amount FROM og_compat.order_fund_components
                    WHERE component_id = ?
                    """, BigDecimal.class, fixture.cashComponentId())).isEqualByComparingTo(BigDecimal.ZERO);
            assertThat(jdbcTemplate.queryForObject("""
                    SELECT count(*)
                    FROM og_compat.settlement_operations so
                    JOIN og_compat.order_fund_components ofc ON ofc.component_id = so.component_id
                    WHERE ofc.order_id = ? AND so.operation_type = 'RELEASE_SELLER'
                      AND so.cause_type = 'COMPLETION'
                    """, Integer.class, fixture.orderId())).isZero();
        }
    }

    private static boolean containsDeadlock(Throwable error) {
        for (Throwable cur = error; cur != null; cur = cur.getCause()) {
            String msg = cur.getMessage();
            if (msg != null && (msg.toLowerCase().contains("deadlock") || msg.contains("40P01"))) {
                return true;
            }
        }
        return false;
    }
}
