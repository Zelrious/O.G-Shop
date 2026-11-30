package com.oldbutgold.shop.modules.commerce.application;

import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderEntity;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderRepository;
import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Isolated test context proving a live self-triggered ReturnReconciliationScheduler tick
 * on PostgreSQL 17 with ONLY app.scheduling.overdue-delivery-disbursement.enabled=true.
 * Production defaults in application.yml remain false.
 */
@SpringBootTest
@ActiveProfiles("test")
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@TestPropertySource(properties = {
        "app.scheduling.overdue-delivery-disbursement.enabled=true",
        "app.scheduling.overdue-delivery-disbursement.initial-delay-ms=150",
        "app.scheduling.overdue-delivery-disbursement.fixed-delay-ms=250",
        "app.scheduling.return-reconciliation.enabled=false",
        "app.scheduling.overdue-return-pickup.enabled=false",
        "app.scheduling.seller-kpi-monthly.enabled=false"
})
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
@DisplayName("Row 65 Live Self-Triggered Scheduler Verification on PostgreSQL")
class Row65SelfTriggeredSchedulerPostgresTest {

    private static final Logger log = LoggerFactory.getLogger(Row65SelfTriggeredSchedulerPostgresTest.class);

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
    private OrderRepository orderRepository;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private TransactionTemplate transactionTemplate;

    private Long buyerId;
    private Row65PostgresFixtureHelper.SellerProductFixture product;

    @BeforeEach
    void setUp() {
        buyerId = Row65PostgresFixtureHelper.createTestUser(jdbcTemplate, "r65_sched_buyer");
        Long sellerId = Row65PostgresFixtureHelper.createTestUser(jdbcTemplate, "r65_sched_seller");
        Long ktvId = Row65PostgresFixtureHelper.createTestUser(jdbcTemplate, "r65_sched_ktv");
        Row65PostgresFixtureHelper.grantRole(jdbcTemplate, buyerId, "BUYER");
        Row65PostgresFixtureHelper.grantRole(jdbcTemplate, ktvId, "KTV");
        jdbcTemplate.update("UPDATE og_compat.users SET identity_workflow = 'UC83' WHERE user_id = ?", buyerId);

        product = Row65PostgresFixtureHelper.provisionSellerAndProduct(
                jdbcTemplate, transactionTemplate, sellerId, ktvId, true);
    }

    @Test
    @DisplayName("Spring @Scheduled ReturnReconciliationScheduler auto-triggers and reconciles overdue order without manual invocation")
    void liveSchedulerTick_autoCompletesAndDisbursesOverdueOrderOnly() throws Exception {
        var overdueOrder = Row65PostgresFixtureHelper.createCommittedDeliveredUc83Order(
                jdbcTemplate, transactionTemplate, buyerId, product,
                Instant.now().minus(Duration.ofHours(73)), true,
                new BigDecimal("350000.00"), new BigDecimal("50000.00")
        );
        var notYetDueOrder = Row65PostgresFixtureHelper.createCommittedDeliveredUc83Order(
                jdbcTemplate, transactionTemplate, buyerId, product,
                Instant.now().minus(Duration.ofHours(24)), true,
                new BigDecimal("150000.00"), new BigDecimal("20000.00")
        );

        Instant deadline = Instant.now().plusSeconds(10);
        String status = OrderEntity.STATUS_DELIVERED;
        while (Instant.now().isBefore(deadline)) {
            status = orderRepository.findById(overdueOrder.orderId()).orElseThrow().getStatus();
            if (OrderEntity.STATUS_COMPLETED.equals(status)) {
                break;
            }
            Thread.sleep(100);
        }

        // Allow at least one more scheduler tick to prove idempotency (no duplicate ops on subsequent tick)
        Thread.sleep(400);

        assertThat(status).isEqualTo(OrderEntity.STATUS_COMPLETED);
        assertThat(orderRepository.findById(notYetDueOrder.orderId()).orElseThrow().getStatus()).isEqualTo(OrderEntity.STATUS_DELIVERED);

        List<Map<String, Object>> ops = jdbcTemplate.queryForList("""
                SELECT ofc.component_type, so.operation_type, so.cause_type, so.state, so.amount, so.provider, so.provider_operation_id, ofc.released_amount
                FROM og_compat.settlement_operations so
                JOIN og_compat.order_fund_components ofc ON ofc.component_id = so.component_id
                WHERE ofc.order_id = ?
                ORDER BY ofc.component_type
                """, overdueOrder.orderId());

        assertThat(ops).hasSize(1);
        assertThat(ops.get(0).get("component_type")).isEqualTo("GOODS_CASH");
        assertThat((BigDecimal) ops.get(0).get("amount")).isEqualByComparingTo("250000.00");
        assertThat((BigDecimal) ops.get(0).get("released_amount")).isEqualByComparingTo("250000.00");
        assertThat(ops.get(0).get("provider")).isEqualTo("INTERNAL_SIMULATED");

        log.info("ROW65_LIVE_SCHEDULER_EVIDENCE: overdueOrderId={} status={} ops={} notYetDueOrderId={} status={}",
                overdueOrder.orderId(), status, ops, notYetDueOrder.orderId(),
                orderRepository.findById(notYetDueOrder.orderId()).orElseThrow().getStatus());
    }
}
