package com.oldbutgold.shop.modules.commerce.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.VoucherWalletRepository;
import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.YearMonth;
import java.time.ZonedDateTime;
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

@SpringBootTest
@ActiveProfiles("test")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestPropertySource(properties = {
        "app.rewards.seller-kpi.grant-enabled=true",
        "app.rewards.seller-kpi.clawback-enabled=true"
})
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
@DisplayName("Row 63 PostgreSQL Acceptance - Seller KPI Monthly Coin Reward & Clawback (UC22/UC74)")
class SellerKpiRewardPostgresTest {

    private static final Logger log = LoggerFactory.getLogger(SellerKpiRewardPostgresTest.class);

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
    private SellerKpiRewardService service;

    @Autowired
    private VoucherWalletRepository voucherWalletRepository;

    @Autowired
    private com.oldbutgold.shop.modules.commerce.infrastructure.persistence.ListingRewardRepository listingRewardRepository;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private TransactionTemplate transactionTemplate;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private Clock clock;

    private Long buyerId;
    private Long ktvId;
    private Long adminId;
    private Long categoryId;

    private final YearMonth cycleMonth = YearMonth.now(SellerKpiRewardService.VN_ZONE).minusMonths(1);
    private final Instant cutoff = SellerKpiRewardService.officialCutoffForCycle(cycleMonth);
    private final YearMonth currentUnclosedCycle = YearMonth.now(SellerKpiRewardService.VN_ZONE);

    @BeforeAll
    void setUpSharedActors() {
        buyerId = createUser("r63_buyer");
        ktvId = createUser("r63_ktv");
        adminId = createUser("r63_admin");
        grantRole(buyerId, "BUYER");
        grantRole(ktvId, "KTV");
        grantRole(adminId, "ADMIN");
        jdbcTemplate.update("UPDATE og_compat.users SET identity_workflow = 'UC83' WHERE user_id = ?", buyerId);
        categoryId = jdbcTemplate.queryForObject("SELECT min(category_id) FROM og_compat.categories", Long.class);
    }

    @AfterAll
    void cleanupOverdueDeliveredTestOrders() {
        if (buyerId != null) {
            jdbcTemplate.update("""
                    UPDATE public.orders
                    SET status = 'COMPLETED', completed_at = COALESCE(completed_at, valid_delivered_at, CURRENT_TIMESTAMP)
                    WHERE buyer_id = ? AND status = 'DELIVERED'
                    """, buyerId);
        }
    }

    private Long createUser(String prefix) {
        return jdbcTemplate.queryForObject(
                "INSERT INTO og_compat.users(email, password_hash, full_name, status) VALUES (?, 'fixture_pass', ?, 'ACTIVE') RETURNING user_id",
                Long.class,
                prefix + "_" + UUID.randomUUID() + "@example.test",
                "User " + prefix
        );
    }

    private void grantRole(Long userId, String roleName) {
        jdbcTemplate.update("""
                INSERT INTO og_compat.user_roles(user_id, role_id)
                SELECT ?, role_id FROM og_compat.roles WHERE role_name = ?
                ON CONFLICT DO NOTHING
                """, userId, roleName);
    }

    private record SellerFixture(Long sellerId, Long primaryProductId, Long primaryRevisionId) {}

    private SellerFixture createApprovedSellerWithListings(Instant approvedAt, int activeListings, int soldListings) {
        return transactionTemplate.execute(status -> {
            Long sellerId = createUser("r63_seller");
            grantRole(sellerId, "BUYER");
            grantRole(sellerId, "SELLER");

            // Approve via seller_verifications (sets exact reviewed_at)
            jdbcTemplate.update("""
                    INSERT INTO og_compat.seller_verifications(user_id, verification_method, status, submitted_at, reviewed_at, verified_by)
                    VALUES (?, 'MANUAL_ID_DOCUMENT', 'VERIFIED', ?, ?, ?)
                    """, sellerId, Timestamp.from(approvedAt.minusSeconds(60)), Timestamp.from(approvedAt), ktvId);

            Long primaryPid = null;
            Long primaryRid = null;
            int total = activeListings + soldListings;
            Instant listingTime = approvedAt.plusSeconds(3600);
            for (int i = 0; i < total; i++) {
                String targetStatus = i < activeListings ? "ACTIVE" : "SOLD";
                Long pid = createApprovedPublishedListing(sellerId, targetStatus, listingTime, listingTime, listingTime);
                if (primaryPid == null) {
                    primaryPid = pid;
                }
            }
            return new SellerFixture(sellerId, primaryPid, primaryRid);
        });
    }

    /**
     * Creates a listing with real moderation approval proof and status transition timestamps so
     * product_status_history records the exact point-in-time publication timestamp.
     */
    private Long createApprovedPublishedListing(
            Long sellerId,
            String finalStatus,
            Instant createdAt,
            Instant approvedAt,
            Instant publishedAt
    ) {
        Long pid = jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.products(
                    seller_id, category_id, title, description, listed_price, condition,
                    workflow_model, quantity_total, return_allowed, delivery_options,
                    status, created_at, updated_at
                ) VALUES (
                    ?, ?, ?, 'Desc', 100000.00, 'GOOD',
                    'LEGACY_V14', 10, true, '["SELF_PICKUP"]'::jsonb,
                    'PENDING', ?, ?
                ) RETURNING product_id
                """, Long.class, sellerId, categoryId, "R63 Product " + UUID.randomUUID(),
                Timestamp.from(createdAt), Timestamp.from(createdAt));
        jdbcTemplate.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", pid, categoryId);
        jdbcTemplate.update("""
                INSERT INTO og_compat.product_revisions(
                    product_id, revision_no, provenance, state, listed_unit_price, quantity, content_snapshot, created_at
                ) VALUES (?, 1, 'LEGACY_MIGRATION', 'LEGACY', 100000.00, 10, '{}'::jsonb, ?)
                """, pid, Timestamp.from(createdAt));
        jdbcTemplate.update("""
                INSERT INTO og_compat.product_moderation_decisions(
                    product_id, reviewer_id, decision, product_version, command_key, created_at, decision_content_revision
                ) VALUES (?, ?, 'APPROVED', 0, ?, ?, 1)
                """, pid, ktvId, "R63_MOD_" + UUID.randomUUID(), Timestamp.from(approvedAt));
        jdbcTemplate.update("""
                UPDATE public.products
                SET status = ?, updated_at = ?
                WHERE product_id = ?
                """, finalStatus, Timestamp.from(publishedAt), pid);
        return pid;
    }

    private Long createLegacyDeliveredOrder(Long sellerId, Instant validDeliveredAt, boolean completed, Instant completedAt) {
        return transactionTemplate.execute(status -> {
            UUID checkoutGroupId = UUID.randomUUID();
            Long oid = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.orders(
                        checkout_group_id, buyer_id, seller_id, shipping_recipient_name, shipping_phone_number,
                        shipping_province, shipping_district, shipping_ward, shipping_detail_address,
                        subtotal, shipping_fee, total_amount, seller_proceeds,
                        voucher_discount_amount, buyer_system_fee, seller_system_fee,
                        payment_due_at, status, workflow_model, valid_delivered_at, completed_at,
                        version, created_at, updated_at
                    ) VALUES (
                        ?, ?, ?, 'Buyer', '0912345678',
                        'HN', 'BD', 'Ward', 'Detail',
                        100000, 0, 100000, 100000,
                        0, 0, 0,
                        CURRENT_TIMESTAMP + INTERVAL '1 hour', ?, 'LEGACY_V14', ?, ?,
                        0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
                    ) RETURNING order_id
                    """,
                    Long.class,
                    checkoutGroupId, buyerId, sellerId,
                    completed ? "COMPLETED" : "DELIVERED",
                    Timestamp.from(validDeliveredAt),
                    completed && completedAt != null ? Timestamp.from(completedAt) : null
            );
            return oid;
        });
    }

    private Long createLegacyDeliveredOrderWithReturn(Long sellerId, Instant targetValidDeliveredAt, Instant decidedAt, boolean twoRounds) {
        // Called inside @Transactional test methods so deferred checkout_groups/order proof triggers do not block historical test fixtures.
        Instant recentDelivery = Instant.now().minus(Duration.ofHours(24));
        UUID groupId = UUID.randomUUID();
        jdbcTemplate.update("""
                INSERT INTO checkout_groups(
                    group_id, buyer_id, command_key, request_digest, address_snapshot,
                    delivery_method, payment_method, expected_total, payment_due_at
                ) VALUES (
                    ?, ?, ?, repeat('a', 64),
                    '{"recipient_name":"Buyer","phone_number":"0912345678","province":"HN","district":"BD","ward":"Ward","detail_address":"Detail"}'::jsonb,
                    'SELF_PICKUP', 'BANK_TRANSFER_MOCK', 100000.00, CURRENT_TIMESTAMP + INTERVAL '1 hour'
                )
                """, groupId, buyerId, "R63_GRP_" + UUID.randomUUID());

        Long oid = jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.orders(
                    checkout_group_id, group_id, buyer_id, seller_id, shipping_recipient_name, shipping_phone_number,
                    shipping_province, shipping_district, shipping_ward, shipping_detail_address,
                    subtotal, shipping_fee, total_amount, seller_proceeds,
                    voucher_discount_amount, buyer_system_fee, seller_system_fee,
                    payment_due_at, status, workflow_model, return_allowed, delivery_method, handover_day, valid_delivered_at,
                    version, created_at, updated_at
                ) VALUES (
                    ?, ?, ?, ?, 'Buyer', '0912345678',
                    'HN', 'BD', 'Ward', 'Detail',
                    100000, 0, 100000, 100000,
                    0, 0, 0,
                    CURRENT_TIMESTAMP + INTERVAL '1 hour', 'DELIVERED', 'UC83', true, 'SELF_PICKUP', CURRENT_DATE, ?,
                    0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
                ) RETURNING order_id
                """, Long.class, groupId, groupId, buyerId, sellerId, Timestamp.from(recentDelivery));

        Long caseId = jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.cases(case_type, order_id, created_by, description, state, command_key)
                VALUES ('RETURN', ?, ?, 'R63 Return case', 'OPEN', ?) RETURNING case_id
                """, Long.class, oid, buyerId, "R63_CASE_" + UUID.randomUUID());

        Long r1 = jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.case_rounds(case_id, round_no, stage)
                VALUES (?, 1, 'RETURN_APPROVAL') RETURNING round_id
                """, Long.class, caseId);
        jdbcTemplate.update("""
                INSERT INTO og_compat.case_decisions(round_id, reviewed_by, actor_type, outcome, is_final, reason, decided_at, command_key)
                VALUES (?, ?, 'USER', 'APPROVE_RETURN', true, 'Approved return', ?, ?)
                """, r1, ktvId, Timestamp.from(decidedAt), "R63_DEC1_" + UUID.randomUUID());

        if (twoRounds) {
            Long returnShipId = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.shipments(order_id, carrier, status, workflow_model, leg, return_case_id, delivery_method, fee_snapshot, fee_payer)
                    VALUES (?, 'SELF_PICKUP', 'PENDING', 'UC83', 'RETURN', ?, 'SELF_PICKUP', 0, 'BUYER') RETURNING shipment_id
                    """, Long.class, oid, caseId);
            jdbcTemplate.update("""
                    INSERT INTO og_compat.handover_confirmations(confirmation_id, shipment_id, party, user_id, outcome, confirmed_at, command_key)
                    VALUES (?, ?, 'BUYER', ?, 'SUCCESS', CURRENT_TIMESTAMP + INTERVAL '1 minute', ?),
                           (?, ?, 'SELLER', ?, 'SUCCESS', CURRENT_TIMESTAMP + INTERVAL '1 minute', ?)
                    """, UUID.randomUUID(), returnShipId, buyerId, "R63_HB_" + UUID.randomUUID(),
                         UUID.randomUUID(), returnShipId, sellerId, "R63_HS_" + UUID.randomUUID());
            jdbcTemplate.queryForObject("SELECT og_confirm_direct_handover(?)", Boolean.class, returnShipId);
            jdbcTemplate.update("""
                    UPDATE public.cases
                    SET approved_at = LEAST(COALESCE(approved_at, ?), ?),
                        valid_returned_at = ?,
                        seller_response_due_at = ?
                    WHERE case_id = ?
                    """,
                    Timestamp.from(decidedAt),
                    Timestamp.from(decidedAt),
                    Timestamp.from(decidedAt),
                    Timestamp.from(decidedAt.plus(Duration.ofDays(2))),
                    caseId);

            Long r2 = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.case_rounds(case_id, round_no, stage)
                    VALUES (?, 2, 'POST_RETURN_RESOLUTION') RETURNING round_id
                    """, Long.class, caseId);
            jdbcTemplate.update("""
                    INSERT INTO og_compat.case_decisions(round_id, reviewed_by, actor_type, outcome, is_final, reason, decided_at, command_key)
                    VALUES (?, ?, 'USER', 'FULL_GOODS_REFUND', true, 'Full refund round 2', ?, ?)
                    """, r2, ktvId, Timestamp.from(decidedAt.plusSeconds(60)), "R63_DEC2_" + UUID.randomUUID());
        }

        jdbcTemplate.update("UPDATE public.orders SET valid_delivered_at = ?, return_due_at = ? WHERE order_id = ?",
                Timestamp.from(targetValidDeliveredAt), Timestamp.from(targetValidDeliveredAt.plus(Duration.ofHours(72))), oid);
        return oid;
    }

    private void insertReport(Long sellerId, String status, Long resolvedBy, Instant resolvedAt, String incidentKey) {
        jdbcTemplate.update("""
                INSERT INTO og_compat.reports(reporter_id, reported_user_id, reason, description, status, resolved_by, resolved_at, incident_key)
                VALUES (?, ?, 'FAKE_LISTING', 'R63 report', ?, ?, ?, ?)
                """,
                buyerId, sellerId, status,
                resolvedBy,
                resolvedAt != null ? Timestamp.from(resolvedAt) : null,
                incidentKey
        );
    }

    @Test
    @Transactional
    @DisplayName("1. Boundary thresholds: tenure 6m, 5 listings (ACTIVE+SOLD), 1 completed, >=3 delivered & <=20% return (1/5 PASS vs 1/3 FAIL), <=5 verified reports")
    void boundaryThresholds_allFiveKpiCriteriaVerified() {
        Instant inWindow = cutoff.minus(Duration.ofDays(15));

        // (A) Exact eligible seller: 6m tenure, 3 ACTIVE + 2 SOLD = 5 listings, 5 delivered (1 completed, 1 returned with 2 rounds -> 1/5 = 20% PASS), 5 KTV-verified reports + 1 OPEN + 1 REJECTED + 1 duplicate incident_key
        Instant exact6MonthsAgo = cutoff.atZone(SellerKpiRewardService.VN_ZONE).minusMonths(6).toInstant();
        SellerFixture eligibleSeller = createApprovedSellerWithListings(exact6MonthsAgo, 3, 2);

        createLegacyDeliveredOrder(eligibleSeller.sellerId(), inWindow, true, inWindow.plusSeconds(3600));
        // o2 has BOTH round 1 APPROVE_RETURN and round 2 FULL_GOODS_REFUND -> must count ONCE (1/5 = 20.00% PASS)
        createLegacyDeliveredOrderWithReturn(eligibleSeller.sellerId(), inWindow, inWindow.plusSeconds(7200), true);
        createLegacyDeliveredOrder(eligibleSeller.sellerId(), inWindow, false, null);
        createLegacyDeliveredOrder(eligibleSeller.sellerId(), inWindow, false, null);
        createLegacyDeliveredOrder(eligibleSeller.sellerId(), inWindow, false, null);

        // 5 distinct KTV-verified reports + 1 duplicate incident_key + 1 OPEN (unverified) + 1 REJECTED
        for (int i = 1; i <= 5; i++) {
            insertReport(eligibleSeller.sellerId(), "RESOLVED", ktvId, inWindow.plusSeconds(i * 10L), "INC_" + eligibleSeller.sellerId() + "_" + i);
        }
        insertReport(eligibleSeller.sellerId(), "RESOLVED", ktvId, inWindow.plusSeconds(100), "INC_" + eligibleSeller.sellerId() + "_1"); // duplicate incident
        insertReport(eligibleSeller.sellerId(), "OPEN", null, null, "INC_" + eligibleSeller.sellerId() + "_OPEN");
        insertReport(eligibleSeller.sellerId(), "REJECTED", ktvId, inWindow.plusSeconds(200), "INC_" + eligibleSeller.sellerId() + "_REJ");

        var dryRunPass = service.evaluateDryRun(eligibleSeller.sellerId(), cycleMonth, cutoff);
        assertThat(dryRunPass.dryRun()).isTrue();
        assertThat(dryRunPass.timezone()).isEqualTo("Asia/Ho_Chi_Minh");
        assertThat(dryRunPass.eligible()).isTrue();
        assertThat(dryRunPass.tenureMet()).isTrue();
        assertThat(dryRunPass.approvedListingsCount()).isEqualTo(5);
        assertThat(dryRunPass.completedOrders2m()).isEqualTo(1);
        assertThat(dryRunPass.deliveredOrders2m()).isEqualTo(5);
        assertThat(dryRunPass.returnedOrders2m()).isEqualTo(1);
        assertThat(dryRunPass.returnRatePercent()).isEqualByComparingTo("20.0000");
        assertThat(dryRunPass.verifiedReports2m()).isEqualTo(5);
        assertThat(dryRunPass.rewardCoins()).isEqualTo(10_000L);
        assertThat(dryRunPass.failureReasons()).isEmpty();
        log.info("ROW63_KPI_DRY_RUN_PASS: {}", dryRunPass);

        // (B) Return rate 1/3 (33.33%) -> FAIL; and 6th verified report -> FAIL; and 4 listings -> FAIL; and <6m tenure (2026-06-01 -> +6m = 2026-12-01 > 2026-11-30) -> FAIL
        Instant justUnder6Months = exact6MonthsAgo.plus(Duration.ofDays(2));
        SellerFixture failingSeller = createApprovedSellerWithListings(justUnder6Months, 2, 2); // 4 listings
        createLegacyDeliveredOrder(failingSeller.sellerId(), inWindow, true, inWindow.plusSeconds(3600));
        createLegacyDeliveredOrderWithReturn(failingSeller.sellerId(), inWindow, inWindow.plusSeconds(7200), true); // valid return + refund -> 1/3 = 33.33% FAIL
        createLegacyDeliveredOrder(failingSeller.sellerId(), inWindow, false, null);
        for (int i = 1; i <= 6; i++) {
            insertReport(failingSeller.sellerId(), "RESOLVED", ktvId, inWindow.plusSeconds(i * 10L), "INC_F_" + failingSeller.sellerId() + "_" + i);
        }

        var dryRunFail = service.evaluateDryRun(failingSeller.sellerId(), cycleMonth, cutoff);
        assertThat(dryRunFail.eligible()).isFalse();
        assertThat(dryRunFail.tenureMet()).isFalse();
        assertThat(dryRunFail.approvedListingsCount()).isEqualTo(4);
        assertThat(dryRunFail.deliveredOrders2m()).isEqualTo(3);
        assertThat(dryRunFail.returnedOrders2m()).isEqualTo(1);
        assertThat(dryRunFail.returnRatePercent()).isEqualByComparingTo("33.3333");
        assertThat(dryRunFail.verifiedReports2m()).isEqualTo(6);
        assertThat(dryRunFail.rewardCoins()).isZero();
        assertThat(dryRunFail.failureReasons()).hasSize(4);

        // (C) Only 2 delivered orders -> FAIL (below minimum 3)
        SellerFixture twoDeliveredSeller = createApprovedSellerWithListings(exact6MonthsAgo, 5, 0);
        createLegacyDeliveredOrder(twoDeliveredSeller.sellerId(), inWindow, true, inWindow.plusSeconds(3600));
        createLegacyDeliveredOrder(twoDeliveredSeller.sellerId(), inWindow, false, null);

        var dryRunTwoDelivered = service.evaluateDryRun(twoDeliveredSeller.sellerId(), cycleMonth, cutoff);
        assertThat(dryRunTwoDelivered.eligible()).isFalse();
        assertThat(dryRunTwoDelivered.deliveredOrders2m()).isEqualTo(2);
        assertThat(dryRunTwoDelivered.failureReasons()).anyMatch(r -> r.contains("tối thiểu 3 đơn"));
    }

    @Test
    @Transactional
    @DisplayName("2. Outside 2-month window excluded, late-arriving verification handled by cutoff, and cycle re-evaluation reuses same cutoff")
    void windowBoundary_lateVerification_andSameCutoffReconciliation() {
        Instant sevenMonthsAgo = cutoff.atZone(SellerKpiRewardService.VN_ZONE).minusMonths(7).toInstant();
        Instant outside2m = cutoff.atZone(SellerKpiRewardService.VN_ZONE).minusMonths(2).minusDays(1).toInstant();
        Instant inside2m = cutoff.minus(Duration.ofDays(10));
        Instant afterCutoff = cutoff.plus(Duration.ofHours(2));

        SellerFixture seller = createApprovedSellerWithListings(sevenMonthsAgo, 5, 0);
        // 3 orders inside 2m (1 completed), 1 old returned order OUTSIDE 2m (must NOT pollute denominator/numerator)
        createLegacyDeliveredOrder(seller.sellerId(), inside2m, true, inside2m.plusSeconds(3600));
        createLegacyDeliveredOrder(seller.sellerId(), inside2m, false, null);
        createLegacyDeliveredOrder(seller.sellerId(), inside2m, false, null);
        createLegacyDeliveredOrderWithReturn(seller.sellerId(), outside2m, outside2m.plusSeconds(3600), true);

        // 5 reports inside 2m + 1 old report OUTSIDE 2m + 1 LATE-ARRIVING verification AFTER cutoff
        for (int i = 1; i <= 5; i++) {
            insertReport(seller.sellerId(), "RESOLVED", ktvId, inside2m.plusSeconds(i * 10L), "WIN_" + seller.sellerId() + "_" + i);
        }
        insertReport(seller.sellerId(), "RESOLVED", ktvId, outside2m, "WIN_OLD_" + seller.sellerId());
        insertReport(seller.sellerId(), "RESOLVED", ktvId, afterCutoff, "WIN_LATE_" + seller.sellerId());

        // Persist evaluation at cutoff -> excludes old & late reports -> PASS (5 reports, 0/3 return rate)
        var eval1 = service.evaluateAndPersist(seller.sellerId(), cycleMonth, cutoff);
        assertThat(eval1.eligible()).isTrue();
        assertThat(eval1.deliveredOrders2m()).isEqualTo(3);
        assertThat(eval1.returnedOrders2m()).isZero();
        assertThat(eval1.verifiedReports2m()).isEqualTo(5);

        // Re-evaluate same cycle without explicit cutoff -> reuses same persisted cutoff -> identical reconcilable numbers!
        var evalReconcile = service.evaluateAndPersist(seller.sellerId(), cycleMonth, null);
        assertThat(evalReconcile.cutoffAt()).isEqualTo(eval1.cutoffAt());
        assertThat(evalReconcile.verifiedReports2m()).isEqualTo(5);
        assertThat(evalReconcile.eligible()).isTrue();

        // Evaluating at a later cutoff (after late-arriving verification) in the current cycle sees the 6th verified report -> FAIL!
        Instant nextCycleCutoff = cutoff.plus(Duration.ofHours(3));
        if (nextCycleCutoff.isAfter(clock.instant())) {
            nextCycleCutoff = clock.instant();
        }
        var evalLater = service.evaluateDryRun(seller.sellerId(), currentUnclosedCycle, nextCycleCutoff);
        assertThat(evalLater.verifiedReports2m()).isEqualTo(6);
        assertThat(evalLater.eligible()).isFalse();
    }

    @Test
    @Transactional
    @DisplayName("5. Return rate: Round 1 APPROVE_RETURN without buyer shipment counts 0; valid return + confirmed refund counts 1")
    void returnRate_round1ApproveWithoutReturnCountsZero_andValidReturnPlusRefundCountsOne() {
        Instant sevenMonthsAgo = cutoff.atZone(SellerKpiRewardService.VN_ZONE).minusMonths(7).toInstant();
        Instant inWindow = cutoff.minus(Duration.ofDays(10));

        // Seller A: 3 delivered orders, 1 has Round 1 APPROVE_RETURN ONLY (Buyer has NOT sent return -> valid_returned_at IS NULL) -> numerator MUST be 0 (0/3 = 0% PASS)
        SellerFixture sellerApproveOnly = createApprovedSellerWithListings(sevenMonthsAgo, 5, 0);
        createLegacyDeliveredOrder(sellerApproveOnly.sellerId(), inWindow, true, inWindow.plusSeconds(3600));
        createLegacyDeliveredOrder(sellerApproveOnly.sellerId(), inWindow, false, null);
        createLegacyDeliveredOrderWithReturn(sellerApproveOnly.sellerId(), inWindow, inWindow.plusSeconds(7200), false); // Round 1 APPROVE_RETURN only!

        var resApproveOnly = service.evaluateDryRun(sellerApproveOnly.sellerId(), cycleMonth, cutoff);
        assertThat(resApproveOnly.deliveredOrders2m()).isEqualTo(3);
        assertThat(resApproveOnly.returnedOrders2m()).isZero();
        assertThat(resApproveOnly.returnRatePercent()).isEqualByComparingTo("0.0000");
        assertThat(resApproveOnly.eligible()).isTrue();

        // Seller B: 5 delivered orders, 1 order has BOTH valid_returned_at AND Round 2 FULL_GOODS_REFUND -> counted ONCE (1/5 = 20% PASS)
        SellerFixture sellerReturnAndRefund = createApprovedSellerWithListings(sevenMonthsAgo, 5, 0);
        createLegacyDeliveredOrder(sellerReturnAndRefund.sellerId(), inWindow, true, inWindow.plusSeconds(3600));
        createLegacyDeliveredOrderWithReturn(sellerReturnAndRefund.sellerId(), inWindow, inWindow.plusSeconds(7200), true);
        createLegacyDeliveredOrder(sellerReturnAndRefund.sellerId(), inWindow, false, null);
        createLegacyDeliveredOrder(sellerReturnAndRefund.sellerId(), inWindow, false, null);
        createLegacyDeliveredOrder(sellerReturnAndRefund.sellerId(), inWindow, false, null);

        var resReturnAndRefund = service.evaluateDryRun(sellerReturnAndRefund.sellerId(), cycleMonth, cutoff);
        assertThat(resReturnAndRefund.deliveredOrders2m()).isEqualTo(5);
        assertThat(resReturnAndRefund.returnedOrders2m()).isEqualTo(1);
        assertThat(resReturnAndRefund.returnRatePercent()).isEqualByComparingTo("20.0000");
        assertThat(resReturnAndRefund.eligible()).isTrue();
    }

    @Test
    @DisplayName("6. Mid-month preview does not lock cutoff; late-month completed order is picked up by Dec 1 monthly job")
    void previewMidMonth_doesNotLock_lateMonthCompletedOrderIncludedByDec1Job() {
        YearMonth nov2026 = YearMonth.of(2026, 11);
        Instant nov15 = ZonedDateTime.of(2026, 11, 15, 10, 0, 0, 0, SellerKpiRewardService.VN_ZONE).toInstant();
        Instant nov25 = ZonedDateTime.of(2026, 11, 25, 15, 0, 0, 0, SellerKpiRewardService.VN_ZONE).toInstant();
        Instant dec01 = ZonedDateTime.of(2026, 12, 1, 0, 5, 0, 0, SellerKpiRewardService.VN_ZONE).toInstant();
        Instant officialNovCutoff = SellerKpiRewardService.officialCutoffForCycle(nov2026);

        Instant approved7mAgo = ZonedDateTime.of(2026, 4, 1, 9, 0, 0, 0, SellerKpiRewardService.VN_ZONE).toInstant();
        SellerFixture seller = createApprovedSellerWithListings(approved7mAgo, 5, 0);

        // On Nov 15: 3 delivered orders, 0 completed orders yet
        Long orderToCompleteLater = createLegacyDeliveredOrder(seller.sellerId(), nov15.minus(Duration.ofDays(3)), false, null);
        createLegacyDeliveredOrder(seller.sellerId(), nov15.minus(Duration.ofDays(2)), false, null);
        createLegacyDeliveredOrder(seller.sellerId(), nov15.minus(Duration.ofDays(1)), false, null);

        SellerKpiRewardService serviceNov15 = new SellerKpiRewardService(
                jdbcTemplate, objectMapper, Clock.fixed(nov15, SellerKpiRewardService.VN_ZONE),
                "SELLER_KPI_MONTHLY", "SELLER_KPI_V1", 10_000L, true, true);

        // Preview on Nov 15 -> shows missing completed order, writes ZERO rows!
        var preview = serviceNov15.evaluateDryRun(seller.sellerId(), nov2026, null);
        assertThat(preview.dryRun()).isTrue();
        assertThat(preview.eligible()).isFalse();
        assertThat(preview.completedOrders2m()).isZero();
        assertThat(preview.failureReasons()).anyMatch(r -> r.contains("đơn hoàn tất"));

        // Direct official persist on unclosed Nov 15 MUST be rejected
        assertThatThrownBy(() -> serviceNov15.evaluateAndPersist(seller.sellerId(), nov2026, null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("chưa kết thúc");

        Integer cutoffRowsAfterPreview = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM public.seller_kpi_cycle_cutoffs WHERE seller_id = ? AND cycle_month = '2026-11'",
                Integer.class, seller.sellerId());
        Integer evalRowsAfterPreview = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM public.seller_kpi_evaluations WHERE seller_id = ? AND cycle_month = '2026-11'",
                Integer.class, seller.sellerId());
        assertThat(cutoffRowsAfterPreview).isZero();
        assertThat(evalRowsAfterPreview).isZero();

        // Order completes on Nov 25
        transactionTemplate.executeWithoutResult(st ->
                jdbcTemplate.update("UPDATE public.orders SET status = 'COMPLETED', completed_at = ? WHERE order_id = ?",
                        Timestamp.from(nov25), orderToCompleteLater));

        // On Dec 1: monthly job runs for 2026-11 -> evaluates seller who previously previewed, sees Nov 25 order -> PENDING_APPROVAL!
        SellerKpiRewardService serviceDec1 = new SellerKpiRewardService(
                jdbcTemplate, objectMapper, Clock.fixed(dec01, SellerKpiRewardService.VN_ZONE),
                "SELLER_KPI_MONTHLY", "SELLER_KPI_V1", 10_000L, true, true);
        serviceDec1.runMonthlyEvaluationBatch(nov2026, null);

        var queued = serviceDec1.listEvaluations("2026-11", "PENDING_APPROVAL", seller.sellerId());
        assertThat(queued).hasSize(1);
        assertThat(queued.getFirst().eligible()).isTrue();
        assertThat(queued.getFirst().completedOrders2m()).isEqualTo(1);
        assertThat(queued.getFirst().cutoffAt()).isEqualTo(officialNovCutoff);
        log.info("ROW63_PREVIEW_TO_DEC1_JOB_EVIDENCE: sellerId={} evalId={} cutoffAt={}",
                seller.sellerId(), queued.getFirst().evaluationId(), queued.getFirst().cutoffAt());
    }

    @Test
    @Transactional
    @DisplayName("7. Late-month return rate (>20%), 6th verified report, and exact month-end boundary (23:59:59+07 vs 00:00:00+07)")
    void lateMonthReturnAndReport_andExactMonthBoundaryInVnTimezone() {
        YearMonth nov2026 = YearMonth.of(2026, 11);
        Instant nov15 = ZonedDateTime.of(2026, 11, 15, 10, 0, 0, 0, SellerKpiRewardService.VN_ZONE).toInstant();
        Instant nov28 = ZonedDateTime.of(2026, 11, 28, 18, 0, 0, 0, SellerKpiRewardService.VN_ZONE).toInstant();
        Instant nov30LastSecond = ZonedDateTime.of(2026, 11, 30, 23, 59, 59, 0, SellerKpiRewardService.VN_ZONE).toInstant();
        Instant dec01Midnight = ZonedDateTime.of(2026, 12, 1, 0, 0, 0, 0, SellerKpiRewardService.VN_ZONE).toInstant();
        Instant dec01Morning = ZonedDateTime.of(2026, 12, 1, 8, 0, 0, 0, SellerKpiRewardService.VN_ZONE).toInstant();
        Instant approved7mAgo = ZonedDateTime.of(2026, 4, 1, 9, 0, 0, 0, SellerKpiRewardService.VN_ZONE).toInstant();

        SellerKpiRewardService serviceNov15 = new SellerKpiRewardService(
                jdbcTemplate, objectMapper, Clock.fixed(nov15, SellerKpiRewardService.VN_ZONE),
                "SELLER_KPI_MONTHLY", "SELLER_KPI_V1", 10_000L, true, true);
        SellerKpiRewardService serviceDec1 = new SellerKpiRewardService(
                jdbcTemplate, objectMapper, Clock.fixed(dec01Morning, SellerKpiRewardService.VN_ZONE),
                "SELLER_KPI_MONTHLY", "SELLER_KPI_V1", 10_000L, true, true);

        // (A) Seller passing return rate mid-month (0/3) -> confirmed return/refund on Nov 28 pushes rate to 1/3 (33.33% > 20%) -> FAIL at Dec 1
        SellerFixture sellerReturn = createApprovedSellerWithListings(approved7mAgo, 5, 0);
        createLegacyDeliveredOrder(sellerReturn.sellerId(), nov15.minus(Duration.ofDays(5)), true, nov15.minus(Duration.ofDays(4)));
        createLegacyDeliveredOrder(sellerReturn.sellerId(), nov15.minus(Duration.ofDays(3)), false, null);
        createLegacyDeliveredOrderWithReturn(sellerReturn.sellerId(), nov15.minus(Duration.ofDays(2)), nov28, true);

        // On Nov 15 preview, the Nov 28 return decision hasn't happened yet -> 0/3 PASS
        var midPreviewReturn = serviceNov15.evaluateDryRun(sellerReturn.sellerId(), nov2026, null);
        assertThat(midPreviewReturn.returnedOrders2m()).isZero();
        assertThat(midPreviewReturn.eligible()).isTrue();

        // On Dec 1 official evaluation -> sees Nov 28 confirmed refund -> 1/3 = 33.33% FAIL
        var officialReturn = serviceDec1.evaluateAndPersist(sellerReturn.sellerId(), nov2026, null);
        assertThat(officialReturn.returnedOrders2m()).isEqualTo(1);
        assertThat(officialReturn.returnRatePercent()).isEqualByComparingTo("33.3333");
        assertThat(officialReturn.eligible()).isFalse();
        assertThat(officialReturn.status()).isEqualTo("INELIGIBLE");

        // (B) Seller with 5 reports mid-month + 6th KTV-verified report at 2026-11-30T23:59:59+07:00 -> INCLUDED -> FAIL!
        SellerFixture sellerReportEnd = createApprovedSellerWithListings(approved7mAgo, 5, 0);
        createLegacyDeliveredOrder(sellerReportEnd.sellerId(), nov15.minus(Duration.ofDays(5)), true, nov15.minus(Duration.ofDays(4)));
        createLegacyDeliveredOrder(sellerReportEnd.sellerId(), nov15.minus(Duration.ofDays(3)), false, null);
        createLegacyDeliveredOrder(sellerReportEnd.sellerId(), nov15.minus(Duration.ofDays(2)), false, null);
        for (int i = 1; i <= 5; i++) {
            insertReport(sellerReportEnd.sellerId(), "RESOLVED", ktvId, nov15.minusSeconds(i * 60L), "LM_REP_" + sellerReportEnd.sellerId() + "_" + i);
        }
        insertReport(sellerReportEnd.sellerId(), "RESOLVED", ktvId, nov30LastSecond, "LM_REP_" + sellerReportEnd.sellerId() + "_6");

        assertThat(serviceNov15.evaluateDryRun(sellerReportEnd.sellerId(), nov2026, null).eligible()).isTrue();
        var officialReportEnd = serviceDec1.evaluateAndPersist(sellerReportEnd.sellerId(), nov2026, null);
        assertThat(officialReportEnd.verifiedReports2m()).isEqualTo(6);
        assertThat(officialReportEnd.eligible()).isFalse();

        // (C) Seller with 5 reports in Nov + 6th KTV-verified report at exact 2026-12-01T00:00:00+07:00 -> EXCLUDED from Nov -> PASS!
        SellerFixture sellerReportNextMonth = createApprovedSellerWithListings(approved7mAgo, 5, 0);
        createLegacyDeliveredOrder(sellerReportNextMonth.sellerId(), nov15.minus(Duration.ofDays(5)), true, nov15.minus(Duration.ofDays(4)));
        createLegacyDeliveredOrder(sellerReportNextMonth.sellerId(), nov15.minus(Duration.ofDays(3)), false, null);
        createLegacyDeliveredOrder(sellerReportNextMonth.sellerId(), nov15.minus(Duration.ofDays(2)), false, null);
        for (int i = 1; i <= 5; i++) {
            insertReport(sellerReportNextMonth.sellerId(), "RESOLVED", ktvId, nov15.minusSeconds(i * 60L), "NM_REP_" + sellerReportNextMonth.sellerId() + "_" + i);
        }
        insertReport(sellerReportNextMonth.sellerId(), "RESOLVED", ktvId, dec01Midnight, "NM_REP_" + sellerReportNextMonth.sellerId() + "_6");

        var officialNextMonth = serviceDec1.evaluateAndPersist(sellerReportNextMonth.sellerId(), nov2026, null);
        assertThat(officialNextMonth.verifiedReports2m()).isEqualTo(5);
        assertThat(officialNextMonth.eligible()).isTrue();
        assertThat(officialNextMonth.status()).isEqualTo("PENDING_APPROVAL");
    }

    @Test
    @DisplayName("8. Official cutoff enforcement: rejects mid-month & future cutoffs, concurrent post-close requests converge on official cutoff")
    void officialCutoff_rejectsInvalidClientOverrides_andConcurrentPostCloseConvergence() throws Exception {
        Instant sevenMonthsAgo = cutoff.atZone(SellerKpiRewardService.VN_ZONE).minusMonths(7).toInstant();
        Instant inWindow = cutoff.minus(Duration.ofDays(15));
        SellerFixture seller = createApprovedSellerWithListings(sevenMonthsAgo, 5, 0);
        createLegacyDeliveredOrder(seller.sellerId(), inWindow, true, inWindow.plusSeconds(3600));
        createLegacyDeliveredOrder(seller.sellerId(), inWindow, false, null);
        createLegacyDeliveredOrder(seller.sellerId(), inWindow, false, null);

        // (A) Mid-month cutoff rejected on closed cycle
        Instant midCycle = cycleMonth.atDay(15).atTime(12, 0).atZone(SellerKpiRewardService.VN_ZONE).toInstant();
        assertThatThrownBy(() -> service.evaluateAndPersist(seller.sellerId(), cycleMonth, midCycle))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("không cho phép thay đổi hoặc khóa mốc giữa tháng");

        // (B) Future cutoff rejected on both preview and persist
        Instant futureCutoff = clock.instant().plus(Duration.ofDays(2));
        assertThatThrownBy(() -> service.evaluateDryRun(seller.sellerId(), currentUnclosedCycle, futureCutoff))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("tương lai");
        assertThatThrownBy(() -> service.evaluateAndPersist(seller.sellerId(), cycleMonth, futureCutoff))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("tương lai");

        // (C) Concurrent post-close official evaluations converge on the exact official end-of-month cutoff
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<SellerKpiRewardDtos.EvaluationResult> f1 = pool.submit(() -> {
                ready.countDown();
                start.await(5, TimeUnit.SECONDS);
                return service.evaluateAndPersist(seller.sellerId(), cycleMonth, null);
            });
            Future<SellerKpiRewardDtos.EvaluationResult> f2 = pool.submit(() -> {
                ready.countDown();
                start.await(5, TimeUnit.SECONDS);
                return service.evaluateAndPersist(seller.sellerId(), cycleMonth, cutoff);
            });
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            var r1 = f1.get(15, TimeUnit.SECONDS);
            var r2 = f2.get(15, TimeUnit.SECONDS);

            assertThat(r1.cutoffAt()).isEqualTo(cutoff);
            assertThat(r2.cutoffAt()).isEqualTo(cutoff);
        } finally {
            pool.shutdownNow();
        }

        Integer distinctCutoffs = jdbcTemplate.queryForObject(
                "SELECT COUNT(DISTINCT cutoff_at) FROM public.seller_kpi_evaluations WHERE seller_id = ? AND cycle_month = ?",
                Integer.class, seller.sellerId(), cycleMonth.toString());
        assertThat(distinctCutoffs).isEqualTo(1);
        log.info("ROW63_CUTOFF_CONVERGENCE_EVIDENCE: sellerId={} officialCutoff={} distinctCutoffs={}",
                seller.sellerId(), cutoff, distinctCutoffs);
    }

    @Test
    @DisplayName("9. Legacy early-locked official records: un-granted is superseded (history preserved, old blocked); already-granted is reconciled without mutating ledger and clawed back cleanly")
    void legacyEarlyLockedRecords_ungrantedSuperseded_andGrantedReconciledViaClawback() {
        String cycleStr = cycleMonth.toString();
        Instant sevenMonthsAgo = cutoff.atZone(SellerKpiRewardService.VN_ZONE).minusMonths(7).toInstant();
        Instant earlyCutoff = cycleMonth.atDay(15).atTime(12, 0).atZone(SellerKpiRewardService.VN_ZONE).toInstant();
        Instant earlyWindowStart = earlyCutoff.atZone(SellerKpiRewardService.VN_ZONE).minusMonths(2).toInstant();
        Instant inCycle = cycleMonth.atDay(10).atTime(10, 0).atZone(SellerKpiRewardService.VN_ZONE).toInstant();

        // --- (A) Un-granted legacy early-locked record ---
        SellerFixture sellerUngranted = createApprovedSellerWithListings(sevenMonthsAgo, 5, 0);
        createLegacyDeliveredOrder(sellerUngranted.sellerId(), inCycle, true, inCycle.plusSeconds(3600));
        createLegacyDeliveredOrder(sellerUngranted.sellerId(), inCycle, false, null);
        createLegacyDeliveredOrder(sellerUngranted.sellerId(), inCycle, false, null);

        UUID legacyEvalId = UUID.randomUUID();
        transactionTemplate.executeWithoutResult(st -> {
            jdbcTemplate.update("""
                    INSERT INTO public.seller_kpi_cycle_cutoffs(program_code, seller_id, cycle_month, timezone, cutoff_at)
                    VALUES ('SELLER_KPI_MONTHLY', ?, ?, 'Asia/Ho_Chi_Minh', ?)
                    """, sellerUngranted.sellerId(), cycleStr, Timestamp.from(earlyCutoff));
            jdbcTemplate.update("""
                    INSERT INTO public.seller_kpi_evaluations(
                        evaluation_id, program_code, seller_id, cycle_month, policy_version, timezone,
                        window_start_at, cutoff_at, seller_approved_at, tenure_months_met,
                        approved_listings_count, completed_orders_2m, delivered_orders_2m,
                        returned_orders_2m, return_rate_percent, verified_reports_2m,
                        eligible, reward_coins, failure_reasons, evidence_snapshot, status, evaluated_at
                    ) VALUES (
                        ?, 'SELLER_KPI_MONTHLY', ?, ?, 'SELLER_KPI_V1', 'Asia/Ho_Chi_Minh',
                        ?, ?, ?, true,
                        5, 1, 3,
                        0, 0.0000, 0,
                        true, 10000, '[]'::jsonb, '{}'::jsonb, 'PENDING_APPROVAL', ?
                    )
                    """, legacyEvalId, sellerUngranted.sellerId(), cycleStr,
                    Timestamp.from(earlyWindowStart), Timestamp.from(earlyCutoff),
                    Timestamp.from(sevenMonthsAgo), Timestamp.from(earlyCutoff));
        });

        // Approving the legacy early evaluation MUST be blocked!
        assertThatThrownBy(() -> service.approveAndGrant(legacyEvalId, ktvId, "Attempt to approve early lock"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("chốt sớm");

        // Re-evaluating at official end-of-month cutoff supersedes old row (preserving history) & produces approvable official row
        var officialEval = service.evaluateAndPersist(sellerUngranted.sellerId(), cycleMonth, null);
        assertThat(officialEval.cutoffAt()).isEqualTo(cutoff);
        assertThat(officialEval.status()).isEqualTo("PENDING_APPROVAL");

        Map<String, Object> oldRow = jdbcTemplate.queryForMap(
                "SELECT status, superseded_by_evaluation_id FROM public.seller_kpi_evaluations WHERE evaluation_id = ?",
                legacyEvalId);
        assertThat(oldRow.get("status")).isEqualTo("SUPERSEDED");
        assertThat(oldRow.get("superseded_by_evaluation_id")).isEqualTo(officialEval.evaluationId());

        // Old SUPERSEDED row still cannot be approved; new official row CAN be approved!
        assertThatThrownBy(() -> service.approveAndGrant(legacyEvalId, ktvId, "Attempt superseded"))
                .isInstanceOf(IllegalStateException.class);
        var grantOfficial = service.approveAndGrant(officialEval.evaluationId(), ktvId, "Approved official cutoff");
        assertThat(grantOfficial.grantedAmount()).isEqualTo(10_000L);
        assertThat(service.getWalletBalance(sellerUngranted.sellerId())).isEqualTo(10_000L);

        // --- (B) Already-granted legacy early-locked record ---
        SellerFixture sellerGranted = createApprovedSellerWithListings(sevenMonthsAgo, 5, 0);
        createLegacyDeliveredOrder(sellerGranted.sellerId(), inCycle, true, inCycle.plusSeconds(3600));
        createLegacyDeliveredOrder(sellerGranted.sellerId(), inCycle, false, null);
        createLegacyDeliveredOrder(sellerGranted.sellerId(), inCycle, false, null);

        // Late-month 6 verified reports (all resolved on day 28, after earlyCutoff day 15!) -> seller is actually INELIGIBLE at month end!
        Instant lateCycle = cycleMonth.atDay(28).atTime(14, 0).atZone(SellerKpiRewardService.VN_ZONE).toInstant();
        for (int i = 1; i <= 6; i++) {
            insertReport(sellerGranted.sellerId(), "RESOLVED", ktvId, lateCycle.plusSeconds(i * 10L), "LEG_G_REP_" + sellerGranted.sellerId() + "_" + i);
        }

        UUID earlyGrantedEvalId = UUID.randomUUID();
        UUID earlyGrantId = UUID.randomUUID();
        UUID earlyLedgerId = UUID.randomUUID();
        transactionTemplate.executeWithoutResult(st -> {
            jdbcTemplate.update("""
                    INSERT INTO public.seller_kpi_cycle_cutoffs(program_code, seller_id, cycle_month, timezone, cutoff_at)
                    VALUES ('SELLER_KPI_MONTHLY', ?, ?, 'Asia/Ho_Chi_Minh', ?)
                    """, sellerGranted.sellerId(), cycleStr, Timestamp.from(earlyCutoff));
            jdbcTemplate.update("""
                    INSERT INTO public.seller_kpi_evaluations(
                        evaluation_id, program_code, seller_id, cycle_month, policy_version, timezone,
                        window_start_at, cutoff_at, seller_approved_at, tenure_months_met,
                        approved_listings_count, completed_orders_2m, delivered_orders_2m,
                        returned_orders_2m, return_rate_percent, verified_reports_2m,
                        eligible, reward_coins, failure_reasons, evidence_snapshot, status, evaluated_at, approved_by, approved_at
                    ) VALUES (
                        ?, 'SELLER_KPI_MONTHLY', ?, ?, 'SELLER_KPI_V1', 'Asia/Ho_Chi_Minh',
                        ?, ?, ?, true,
                        5, 1, 3,
                        0, 0.0000, 0,
                        true, 10000, '[]'::jsonb, '{}'::jsonb, 'APPROVED_GRANTED', ?, ?, ?
                    )
                    """, earlyGrantedEvalId, sellerGranted.sellerId(), cycleStr,
                    Timestamp.from(earlyWindowStart), Timestamp.from(earlyCutoff),
                    Timestamp.from(sevenMonthsAgo), Timestamp.from(earlyCutoff), ktvId, Timestamp.from(earlyCutoff));
            jdbcTemplate.update("INSERT INTO og_compat.reward_accounts(user_id) VALUES (?) ON CONFLICT DO NOTHING", sellerGranted.sellerId());
            jdbcTemplate.update("""
                    INSERT INTO og_compat.reward_ledger(entry_id, user_id, entry_type, points_delta, actor_id, reason, created_at, command_key)
                    VALUES (?, ?, 'CREDIT_SELLER_KPI', 10000, ?, 'Thưởng hoạt động người bán', ?, ?)
                    """, earlyLedgerId, sellerGranted.sellerId(), ktvId, Timestamp.from(earlyCutoff),
                    "SELLER_KPI:GRANT:LEGACY_EARLY:" + sellerGranted.sellerId() + ":" + cycleStr);
            jdbcTemplate.update("""
                    INSERT INTO public.seller_kpi_reward_grants(
                        grant_id, evaluation_id, program_code, seller_id, cycle_month, policy_version,
                        granted_amount, clawed_back_amount, unrecovered_amount, wallet_label,
                        ledger_entry_id, approved_by, approval_note, status, granted_at
                    ) VALUES (?, ?, 'SELLER_KPI_MONTHLY', ?, ?, 'SELLER_KPI_V1',
                              10000, 0, 0, 'Thưởng hoạt động người bán', ?, ?, 'Early legacy grant', 'GRANTED', ?)
                    """, earlyGrantId, earlyGrantedEvalId, sellerGranted.sellerId(), cycleStr, earlyLedgerId, ktvId, Timestamp.from(earlyCutoff));
        });

        // Re-evaluation at official cutoff flags NEEDS_RECONCILIATION, keeps reward_ledger untouched, marks grant reconciliation_required=true
        var reconcileEval = service.evaluateAndPersist(sellerGranted.sellerId(), cycleMonth, null);
        assertThat(reconcileEval.status()).isEqualTo("NEEDS_RECONCILIATION");
        assertThat(reconcileEval.eligible()).isFalse();
        assertThat(reconcileEval.verifiedReports2m()).isEqualTo(6);
        assertThat(reconcileEval.cutoffAt()).isEqualTo(cutoff);

        // Original ledger entry is UNTOUCHED (still 10,000 coins)
        assertThat(service.getWalletBalance(sellerGranted.sellerId())).isEqualTo(10_000L);
        Map<String, Object> grantRow = jdbcTemplate.queryForMap(
                "SELECT reconciliation_required, reconciliation_note FROM public.seller_kpi_reward_grants WHERE grant_id = ?",
                earlyGrantId);
        assertThat(grantRow.get("reconciliation_required")).isEqualTo(true);
        assertThat((String) grantRow.get("reconciliation_note")).contains("KHÔNG ĐẠT KPI").contains("clawbackGrant");

        // NEEDS_RECONCILIATION evaluation cannot be approved
        assertThatThrownBy(() -> service.approveAndGrant(reconcileEval.evaluationId(), adminId, "Should block"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("NEEDS_RECONCILIATION");

        // Recovery goes strictly through approved clawbackGrant flow -> offsetting DEBIT_SELLER_KPI, original CREDIT row preserved!
        var cb = service.clawbackGrant(earlyGrantId, adminId, 10_000L, "Đối soát chốt cuối tháng không đạt KPI (6 báo cáo vi phạm)", "CB_RECON_" + UUID.randomUUID());
        assertThat(cb.recoveredAmount()).isEqualTo(10_000L);
        assertThat(cb.sellerWalletBalanceAfter()).isZero();
        assertThat(cb.grantStatusAfter()).isEqualTo("CLAWED_BACK");
        log.info("ROW63_LEGACY_RECONCILIATION_EVIDENCE: ungrantedSuperseded={} grantedReconciled={} clawbackId={}",
                legacyEvalId, earlyGrantId, cb.clawbackId());
    }

    @Test
    @DisplayName("3. RBAC, policy-version-independent uniqueness, concurrent approval, and wallet label 'Thưởng hoạt động người bán'")
    void rbac_concurrentApproval_policyVersionChange_andWalletHistory() throws Exception {
        Instant sevenMonthsAgo = cutoff.atZone(SellerKpiRewardService.VN_ZONE).minusMonths(7).toInstant();
        Instant inside2m = cutoff.minus(Duration.ofDays(5));
        SellerFixture seller = createApprovedSellerWithListings(sevenMonthsAgo, 5, 0);
        createLegacyDeliveredOrder(seller.sellerId(), inside2m, true, inside2m.plusSeconds(3600));
        createLegacyDeliveredOrder(seller.sellerId(), inside2m, false, null);
        createLegacyDeliveredOrder(seller.sellerId(), inside2m, false, null);

        var evalV1 = service.evaluateAndPersistWithPolicy(seller.sellerId(), cycleMonth, cutoff, "SELLER_KPI_V1");
        var evalV2 = service.evaluateAndPersistWithPolicy(seller.sellerId(), cycleMonth, cutoff, "SELLER_KPI_V2");
        assertThat(evalV1.eligible()).isTrue();
        assertThat(evalV2.eligible()).isTrue();

        // Unauthorized user (buyer) rejected
        assertThatThrownBy(() -> service.approveAndGrant(evalV1.evaluationId(), buyerId, "Unauthorized"))
                .isInstanceOf(AccessDeniedException.class);

        // Dry-run config guard check (service with grantEnabled=false rejects approval)
        SellerKpiRewardService dryRunOnlyService = new SellerKpiRewardService(
                jdbcTemplate, objectMapper, clock, "SELLER_KPI_MONTHLY", "SELLER_KPI_V1", 10_000L, false, false);
        assertThatThrownBy(() -> dryRunOnlyService.approveAndGrant(evalV1.evaluationId(), ktvId, "Should block in dry-run"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("dry-run");

        // Two concurrent workers (KTV approving V1 + Admin approving V2 for same seller & month) -> ONLY 1 grant created!
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<SellerKpiRewardDtos.GrantResult> f1 = pool.submit(() -> {
                ready.countDown();
                start.await(5, TimeUnit.SECONDS);
                return service.approveAndGrant(evalV1.evaluationId(), ktvId, "KTV approved V1");
            });
            Future<SellerKpiRewardDtos.GrantResult> f2 = pool.submit(() -> {
                ready.countDown();
                start.await(5, TimeUnit.SECONDS);
                return service.approveAndGrant(evalV2.evaluationId(), adminId, "Admin approved V2");
            });
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            var r1 = f1.get(15, TimeUnit.SECONDS);
            var r2 = f2.get(15, TimeUnit.SECONDS);
            assertThat(r1.grantId()).isEqualTo(r2.grantId());
            assertThat(r1.idempotentReplay() || r2.idempotentReplay()).isTrue();
        } finally {
            pool.shutdownNow();
        }

        // Exactly 1 grant row & 1 ledger entry & wallet shows 10,000 xu + exact Vietnamese label
        Integer grantCount = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM public.seller_kpi_reward_grants WHERE seller_id = ? AND cycle_month = ?",
                Integer.class, seller.sellerId(), cycleMonth.toString());
        assertThat(grantCount).isEqualTo(1);

        long walletPoints = voucherWalletRepository.points(seller.sellerId());
        assertThat(walletPoints).isEqualTo(10_000L);
        var history = voucherWalletRepository.pointsHistory(seller.sellerId());
        assertThat(history).hasSize(1);
        assertThat(history.getFirst().delta()).isEqualTo(10_000L);
        assertThat(history.getFirst().type()).isEqualTo("CREDIT_SELLER_KPI");
        assertThat(history.getFirst().reason()).isEqualTo("Thưởng hoạt động người bán");
        log.info("ROW63_GRANT_WALLET_EVIDENCE: sellerId={} balance={} history={}", seller.sellerId(), walletPoints, history);
    }

    @Test
    @DisplayName("4. Clawback: full recovery, insufficient balance (0 floor + unrecovered remainder + no future auto-deduct), duplicate & concurrent clawback, atomic rollback")
    void clawback_full_partial_duplicate_concurrent_andRollback() throws Exception {
        Instant sevenMonthsAgo = cutoff.atZone(SellerKpiRewardService.VN_ZONE).minusMonths(7).toInstant();
        Instant inside2m = cutoff.minus(Duration.ofDays(5));

        // --- (A) Full clawback + duplicate & concurrent clawback protection ---
        SellerFixture sellerFull = createApprovedSellerWithListings(sevenMonthsAgo, 5, 0);
        createLegacyDeliveredOrder(sellerFull.sellerId(), inside2m, true, inside2m.plusSeconds(3600));
        createLegacyDeliveredOrder(sellerFull.sellerId(), inside2m, false, null);
        createLegacyDeliveredOrder(sellerFull.sellerId(), inside2m, false, null);

        var evalFull = service.evaluateAndPersist(sellerFull.sellerId(), cycleMonth, cutoff);
        var grantFull = service.approveAndGrant(evalFull.evaluationId(), adminId, "Admin approved");
        assertThat(service.getWalletBalance(sellerFull.sellerId())).isEqualTo(10_000L);

        // Unauthorized clawback rejected
        assertThatThrownBy(() -> service.clawbackGrant(grantFull.grantId(), buyerId, 10_000L, "Fraud", "CB_UNAUTH"))
                .isInstanceOf(AccessDeniedException.class);

        // Two concurrent clawbacks on same grant -> only ONE succeeds in debiting; wallet stays at 0 (never -10,000!)
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        int succeeded = 0;
        int rejected = 0;
        try {
            Future<Boolean> c1 = pool.submit(() -> {
                ready.countDown();
                start.await(5, TimeUnit.SECONDS);
                try {
                    service.clawbackGrant(grantFull.grantId(), ktvId, 10_000L, "Xác nhận gian lận đơn ảo", "CB_CONC_1_" + UUID.randomUUID());
                    return true;
                } catch (IllegalStateException e) {
                    return false;
                }
            });
            Future<Boolean> c2 = pool.submit(() -> {
                ready.countDown();
                start.await(5, TimeUnit.SECONDS);
                try {
                    service.clawbackGrant(grantFull.grantId(), adminId, 10_000L, "Xác nhận gian lận đơn ảo", "CB_CONC_2_" + UUID.randomUUID());
                    return true;
                } catch (IllegalStateException e) {
                    return false;
                }
            });
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            if (c1.get(15, TimeUnit.SECONDS)) succeeded++; else rejected++;
            if (c2.get(15, TimeUnit.SECONDS)) succeeded++; else rejected++;
        } finally {
            pool.shutdownNow();
        }
        assertThat(succeeded).isEqualTo(1);
        assertThat(rejected).isEqualTo(1);
        assertThat(service.getWalletBalance(sellerFull.sellerId())).isZero();

        // Original CREDIT_SELLER_KPI row is untouched (immutable) + 1 DEBIT_SELLER_KPI offsetting row
        List<Map<String, Object>> ledgerRows = jdbcTemplate.queryForList(
                "SELECT entry_type, points_delta, reason, actor_id FROM public.reward_ledger WHERE user_id = ? ORDER BY created_at ASC",
                sellerFull.sellerId());
        assertThat(ledgerRows).hasSize(2);
        assertThat(ledgerRows.get(0).get("entry_type")).isEqualTo("CREDIT_SELLER_KPI");
        assertThat(((Number) ledgerRows.get(0).get("points_delta")).longValue()).isEqualTo(10_000L);
        assertThat(ledgerRows.get(1).get("entry_type")).isEqualTo("DEBIT_SELLER_KPI");
        assertThat(((Number) ledgerRows.get(1).get("points_delta")).longValue()).isEqualTo(-10_000L);
        log.info("ROW63_CLAWBACK_FULL_EVIDENCE: sellerId={} ledger={}", sellerFull.sellerId(), ledgerRows);

        // --- (B) Insufficient balance clawback (0-coin floor, unrecovered remainder tracked, no auto-deduct on future coins) ---
        SellerFixture sellerPartial = createApprovedSellerWithListings(sevenMonthsAgo, 5, 0);
        createLegacyDeliveredOrder(sellerPartial.sellerId(), inside2m, true, inside2m.plusSeconds(3600));
        createLegacyDeliveredOrder(sellerPartial.sellerId(), inside2m, false, null);
        createLegacyDeliveredOrder(sellerPartial.sellerId(), inside2m, false, null);

        var evalPartial = service.evaluateAndPersist(sellerPartial.sellerId(), cycleMonth, cutoff);
        var grantPartial = service.approveAndGrant(evalPartial.evaluationId(), ktvId, "Approved");

        // Simulate seller spending 6,000 coins (leaving 4,000 available)
        jdbcTemplate.update("""
                INSERT INTO og_compat.reward_ledger(entry_id, user_id, entry_type, points_delta, actor_id, reason, command_key)
                VALUES (?, ?, 'DEBIT_SELLER_KPI', -6000, ?, 'Simulated prior spend', ?)
                """, UUID.randomUUID(), sellerPartial.sellerId(), adminId, "SIM_SPEND_" + UUID.randomUUID());
        assertThat(service.getWalletBalance(sellerPartial.sellerId())).isEqualTo(4_000L);

        String cmdKey = "CB_PARTIAL_" + UUID.randomUUID();
        var partialRes = service.clawbackGrant(grantPartial.grantId(), adminId, 10_000L, "Điều chỉnh điều kiện KPI", cmdKey);
        assertThat(partialRes.recoveredAmount()).isEqualTo(4_000L);
        assertThat(partialRes.unrecoveredAmount()).isEqualTo(6_000L);
        assertThat(partialRes.sellerWalletBalanceAfter()).isZero();
        assertThat(partialRes.grantStatusAfter()).isEqualTo("PARTIALLY_CLAWED_BACK");

        // Replay with same commandKey -> idempotent, zero extra debit
        var replayRes = service.clawbackGrant(grantPartial.grantId(), adminId, 10_000L, "Điều chỉnh điều kiện KPI", cmdKey);
        assertThat(replayRes.idempotentReplay()).isTrue();
        assertThat(replayRes.clawbackId()).isEqualTo(partialRes.clawbackId());
        assertThat(service.getWalletBalance(sellerPartial.sellerId())).isZero();

        // Future coin credit (+3,000) is NOT auto-deducted!
        jdbcTemplate.update("""
                INSERT INTO og_compat.reward_ledger(entry_id, user_id, entry_type, points_delta, actor_id, reason, command_key)
                VALUES (?, ?, 'CREDIT_SELLER_KPI', 3000, ?, 'Future reward', ?)
                """, UUID.randomUUID(), sellerPartial.sellerId(), adminId, "FUTURE_CREDIT_" + UUID.randomUUID());
        assertThat(service.getWalletBalance(sellerPartial.sellerId())).isEqualTo(3_000L);
        log.info("ROW63_CLAWBACK_PARTIAL_EVIDENCE: recovered={} unrecovered={} balanceAfterFutureCredit={}",
                partialRes.recoveredAmount(), partialRes.unrecoveredAmount(), service.getWalletBalance(sellerPartial.sellerId()));

        // --- (C) Ledger insert failure rolls back grant atomically ---
        SellerFixture sellerRollback = createApprovedSellerWithListings(sevenMonthsAgo, 5, 0);
        createLegacyDeliveredOrder(sellerRollback.sellerId(), inside2m, true, inside2m.plusSeconds(3600));
        createLegacyDeliveredOrder(sellerRollback.sellerId(), inside2m, false, null);
        createLegacyDeliveredOrder(sellerRollback.sellerId(), inside2m, false, null);

        var evalRb = service.evaluateAndPersist(sellerRollback.sellerId(), cycleMonth, cutoff);
        JdbcTemplate failingLedgerJdbc = new JdbcTemplate(jdbcTemplate.getDataSource()) {
            @Override
            public int update(String sql, Object... args) throws DataAccessException {
                if (sql != null && sql.contains("INSERT INTO og_compat.reward_ledger")) {
                    throw new DataAccessResourceFailureException("Simulated reward_ledger failure");
                }
                return super.update(sql, args);
            }
        };
        SellerKpiRewardService failingService = new SellerKpiRewardService(
                failingLedgerJdbc, objectMapper, clock, "SELLER_KPI_MONTHLY", "SELLER_KPI_V1", 10_000L, true, true);

        assertThatThrownBy(() -> transactionTemplate.executeWithoutResult(st ->
                failingService.approveAndGrant(evalRb.evaluationId(), ktvId, "Should rollback")))
                .isInstanceOf(DataAccessException.class);

        Integer rbGrants = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM public.seller_kpi_reward_grants WHERE seller_id = ?",
                Integer.class, sellerRollback.sellerId());
        String rbEvalStatus = jdbcTemplate.queryForObject(
                "SELECT status FROM public.seller_kpi_evaluations WHERE evaluation_id = ?",
                String.class, evalRb.evaluationId());
        assertThat(rbGrants).isZero();
        assertThat(rbEvalStatus).isEqualTo("PENDING_APPROVAL");
    }

    /**
     * Helper creating a real MANUAL_V27 fee-assessed listing (with paid listing_fee_charges + listing_fee_receipts)
     * so approval timestamp and fee-paid publication timestamp can be placed independently relative to cutoff.
     */
    private Long createManualV27FeePaidListing(
            Long sellerId,
            Instant createdAt,
            Instant approvedAt,
            Instant publishedAt
    ) {
        return transactionTemplate.execute(st -> {
            Long pid = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.products(
                        seller_id, category_id, title, description, listed_price, condition,
                        workflow_model, quantity_total, return_allowed, delivery_options,
                        status, created_at, updated_at
                    ) VALUES (
                        ?, ?, ?, 'Desc', 100000.00, 'GOOD',
                        'LEGACY_V14', 1, true, '["SELF_PICKUP"]'::jsonb,
                        'PENDING', ?, ?
                    ) RETURNING product_id
                    """, Long.class, sellerId, categoryId, "R63 V27 Listing " + UUID.randomUUID(),
                    Timestamp.from(createdAt), Timestamp.from(createdAt));
            jdbcTemplate.update("UPDATE public.products SET manual_listing_fee_required = true WHERE product_id = ?", pid);
            jdbcTemplate.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", pid, categoryId);

            Long revId = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.product_revisions(
                        product_id, revision_no, provenance, state, listed_unit_price, quantity,
                        content_snapshot, created_at, submitted_at
                    ) VALUES (
                        ?, 1, 'MANUAL_V27', 'SUBMITTED', 100000.00, 1,
                        '{"contentRevision":1,"version":0,"title":"V27","description":"Desc","media":[]}'::jsonb,
                        ?, ?
                    ) RETURNING revision_id
                    """, Long.class, pid, Timestamp.from(createdAt), Timestamp.from(createdAt));
            jdbcTemplate.update("UPDATE public.products SET current_revision_id = ? WHERE product_id = ?", revId, pid);

            Long policyId = jdbcTemplate.queryForObject("""
                    SELECT policy_id FROM og_compat.listing_fee_policies
                    WHERE effective_from <= CURRENT_TIMESTAMP
                      AND (effective_until IS NULL OR effective_until > CURRENT_TIMESTAMP)
                    LIMIT 1
                    """, Long.class);

            Long decisionId = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.product_moderation_decisions(
                        product_id, reviewer_id, decision, product_version, command_key,
                        created_at, decision_content_revision, revision_id
                    ) VALUES (?, ?, 'APPROVED', 0, ?, ?, 1, ?) RETURNING decision_id
                    """, Long.class, pid, ktvId, "R63_V27_DEC_" + UUID.randomUUID(), Timestamp.from(approvedAt), revId);

            Long assessmentId = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.listing_fee_assessments(
                        product_id, revision_id, decision_id, policy_id,
                        listed_total, computed_fee, cumulative_before, amount_due, assessed_at, command_key
                    ) VALUES (?, ?, ?, ?, 100000.00, 0, 0, 0, ?, ?) RETURNING assessment_id
                    """, Long.class, pid, revId, decisionId, policyId, Timestamp.from(approvedAt), "R63_V27_ASSESS_" + UUID.randomUUID());

            BigDecimal amountDue = jdbcTemplate.queryForObject(
                    "SELECT amount_due FROM og_compat.listing_fee_assessments WHERE assessment_id = ?",
                    BigDecimal.class, assessmentId);

            if (amountDue != null && amountDue.signum() > 0) {
                jdbcTemplate.update("UPDATE public.products SET status = 'APPROVED_AWAITING_FEE', updated_at = ? WHERE product_id = ?",
                        Timestamp.from(approvedAt), pid);
                UUID chargeId = UUID.randomUUID();
                jdbcTemplate.update("""
                        INSERT INTO og_compat.listing_fee_charges(charge_id, assessment_id, amount, state, created_at, command_key)
                        VALUES (?, ?, ?, 'PENDING', ?, ?)
                        """, chargeId, assessmentId, amountDue, Timestamp.from(approvedAt), "R63_V27_CHG_" + UUID.randomUUID());
                jdbcTemplate.update("""
                        INSERT INTO og_compat.listing_fee_receipts(receipt_id, charge_id, provider, provider_transaction_id, amount, confirmed_at)
                        VALUES (?, ?, 'MOCK_GATEWAY', ?, ?, ?)
                        """, UUID.randomUUID(), chargeId, "TXN_" + UUID.randomUUID(), amountDue, Timestamp.from(publishedAt));
                jdbcTemplate.update("UPDATE og_compat.listing_fee_charges SET state = 'CONFIRMED' WHERE charge_id = ?", chargeId);
            }

            jdbcTemplate.update("""
                    UPDATE public.products
                    SET status = 'ACTIVE', public_revision_id = ?, updated_at = ?
                    WHERE product_id = ?
                    """, revId, Timestamp.from(publishedAt), pid);
            return pid;
        });
    }

    @Test
    @DisplayName("10. Approved listings KPI at cutoff: 4 mandatory boundary scenarios + multi-revision dedup + legacy fail-closed")
    void approvedListingsPointInTime_allFourCutoffScenarios_multiRevisionDedup_andLegacyFailClosed() {
        YearMonth oldCycle = YearMonth.of(2026, 10);
        YearMonth nextCycle = YearMonth.of(2026, 11);
        Instant oldCutoff = SellerKpiRewardService.officialCutoffForCycle(oldCycle); // 2026-11-01T00:00:00+07:00
        Instant dec02 = ZonedDateTime.of(2026, 12, 2, 9, 0, 0, 0, SellerKpiRewardService.VN_ZONE).toInstant();
        Instant approved7mAgo = oldCutoff.atZone(SellerKpiRewardService.VN_ZONE).minusMonths(7).toInstant();
        Instant inOldWindow = oldCutoff.minus(Duration.ofDays(10));

        SellerKpiRewardService serviceDec2 = new SellerKpiRewardService(
                jdbcTemplate, objectMapper, Clock.fixed(dec02, SellerKpiRewardService.VN_ZONE),
                "SELLER_KPI_MONTHLY", "SELLER_KPI_V1", 10_000L, true, true);

        // --- Scenario 1: 4 valid listings before cutoff + 5th created BEFORE cutoff, approved & published AFTER cutoff -> old cycle counts 4 ---
        SellerFixture s1 = createApprovedSellerWithListings(approved7mAgo, 4, 0);
        createLegacyDeliveredOrder(s1.sellerId(), inOldWindow, true, inOldWindow.plusSeconds(3600));
        createLegacyDeliveredOrder(s1.sellerId(), inOldWindow, false, null);
        createLegacyDeliveredOrder(s1.sellerId(), inOldWindow, false, null);
        createManualV27FeePaidListing(
                s1.sellerId(),
                oldCutoff.minus(Duration.ofDays(2)),  // created before cutoff
                oldCutoff.plus(Duration.ofHours(2)),  // approved AFTER cutoff
                oldCutoff.plus(Duration.ofHours(3))   // published AFTER cutoff
        );

        var res1Old = serviceDec2.evaluateAndPersist(s1.sellerId(), oldCycle, null);
        assertThat(res1Old.approvedListingsCount()).isEqualTo(4);
        assertThat(res1Old.eligible()).isFalse();

        // --- Scenario 2: 4 valid listings before cutoff + 5th approved BEFORE cutoff, published AFTER cutoff -> old cycle counts 4 ---
        SellerFixture s2 = createApprovedSellerWithListings(approved7mAgo, 4, 0);
        createLegacyDeliveredOrder(s2.sellerId(), inOldWindow, true, inOldWindow.plusSeconds(3600));
        createLegacyDeliveredOrder(s2.sellerId(), inOldWindow, false, null);
        createLegacyDeliveredOrder(s2.sellerId(), inOldWindow, false, null);
        createManualV27FeePaidListing(
                s2.sellerId(),
                oldCutoff.minus(Duration.ofDays(3)),   // created before cutoff
                oldCutoff.minus(Duration.ofHours(2)),  // approved BEFORE cutoff
                oldCutoff.plus(Duration.ofHours(1))    // fee paid & published AFTER cutoff
        );

        var res2Old = serviceDec2.evaluateAndPersist(s2.sellerId(), oldCycle, null);
        assertThat(res2Old.approvedListingsCount()).isEqualTo(4);
        assertThat(res2Old.eligible()).isFalse();

        // --- Scenario 3a: 4 valid listings + 5th approved & published 1s BEFORE cutoff -> old cycle counts 5 ---
        SellerFixture s3a = createApprovedSellerWithListings(approved7mAgo, 4, 0);
        createLegacyDeliveredOrder(s3a.sellerId(), inOldWindow, true, inOldWindow.plusSeconds(3600));
        createLegacyDeliveredOrder(s3a.sellerId(), inOldWindow, false, null);
        createLegacyDeliveredOrder(s3a.sellerId(), inOldWindow, false, null);
        createManualV27FeePaidListing(
                s3a.sellerId(),
                oldCutoff.minus(Duration.ofDays(2)),
                oldCutoff.minusSeconds(10),
                oldCutoff.minusSeconds(1) // 2026-10-31T23:59:59+07:00
        );

        var res3aOld = serviceDec2.evaluateAndPersist(s3a.sellerId(), oldCycle, null);
        assertThat(res3aOld.approvedListingsCount()).isEqualTo(5);
        assertThat(res3aOld.eligible()).isTrue();

        // --- Scenario 3b: 4 valid listings + 5th published AT EXACT cutoff (00:00:00+07:00) -> old cycle counts 4, next cycle counts 5 ---
        SellerFixture s3b = createApprovedSellerWithListings(approved7mAgo, 4, 0);
        createLegacyDeliveredOrder(s3b.sellerId(), inOldWindow, true, inOldWindow.plusSeconds(3600));
        createLegacyDeliveredOrder(s3b.sellerId(), inOldWindow, false, null);
        createLegacyDeliveredOrder(s3b.sellerId(), inOldWindow, false, null);
        createManualV27FeePaidListing(
                s3b.sellerId(),
                oldCutoff.minus(Duration.ofDays(2)),
                oldCutoff.minusSeconds(10),
                oldCutoff // exact 2026-11-01T00:00:00+07:00 -> excluded from Oct, included in Nov!
        );

        var res3bOld = serviceDec2.evaluateAndPersist(s3b.sellerId(), oldCycle, null);
        assertThat(res3bOld.approvedListingsCount()).isEqualTo(4);
        assertThat(res3bOld.eligible()).isFalse();

        var res3bNext = serviceDec2.evaluateAndPersist(s3b.sellerId(), nextCycle, null);
        assertThat(res3bNext.approvedListingsCount()).isEqualTo(5);
        assertThat(res3bNext.eligible()).isTrue();

        // --- Scenario 4: 5th listing eligible before cutoff, then HIDDEN & soft-deleted AFTER cutoff; plus multiple revisions of same product_id -> old cycle STILL counts 5 ---
        SellerFixture s4 = createApprovedSellerWithListings(approved7mAgo, 4, 0);
        createLegacyDeliveredOrder(s4.sellerId(), inOldWindow, true, inOldWindow.plusSeconds(3600));
        createLegacyDeliveredOrder(s4.sellerId(), inOldWindow, false, null);
        createLegacyDeliveredOrder(s4.sellerId(), inOldWindow, false, null);
        Long fifthListingId = createManualV27FeePaidListing(
                s4.sellerId(),
                oldCutoff.minus(Duration.ofDays(5)),
                oldCutoff.minus(Duration.ofDays(4)),
                oldCutoff.minus(Duration.ofDays(3))
        );
        // Add a 2nd approved revision on the same product_id -> must NOT double-count!
        transactionTemplate.executeWithoutResult(st -> {
            jdbcTemplate.update("""
                    INSERT INTO og_compat.product_revisions(
                        product_id, revision_no, provenance, state, listed_unit_price, quantity, content_snapshot, created_at
                    ) VALUES (?, 2, 'LEGACY_MIGRATION', 'LEGACY', 100000.00, 1, '{}'::jsonb, ?)
                    """, fifthListingId, Timestamp.from(oldCutoff.minus(Duration.ofDays(2))));
            jdbcTemplate.update("""
                    INSERT INTO og_compat.product_moderation_decisions(
                        product_id, reviewer_id, decision, product_version, command_key, created_at, decision_content_revision
                    ) VALUES (?, ?, 'APPROVED', 0, ?, ?, 2)
                    """, fifthListingId, ktvId, "R63_REV2_DEC_" + UUID.randomUUID(), Timestamp.from(oldCutoff.minus(Duration.ofDays(2))));
            // Change status to HIDDEN and soft-delete AFTER cutoff
            jdbcTemplate.update("""
                    UPDATE public.products
                    SET status = 'HIDDEN', deleted_at = ?, updated_at = ?
                    WHERE product_id = ?
                    """, Timestamp.from(oldCutoff.plus(Duration.ofDays(5))), Timestamp.from(oldCutoff.plus(Duration.ofDays(5))), fifthListingId);
        });

        var res4Old = serviceDec2.evaluateAndPersist(s4.sellerId(), oldCycle, null);
        assertThat(res4Old.approvedListingsCount()).isEqualTo(5);
        assertThat(res4Old.eligible()).isTrue();
        // And in nextCycle (after it was hidden/deleted on Nov 6), it is NO LONGER active/sold at Dec 1 cutoff -> counts 4!
        var res4Next = serviceDec2.evaluateAndPersist(s4.sellerId(), nextCycle, null);
        assertThat(res4Next.approvedListingsCount()).isEqualTo(4);
        assertThat(res4Next.eligible()).isFalse();

        // --- Fail-closed Legacy check: 4 valid listings + 5th legacy product with ONLY created_at < cutoff and status='ACTIVE' (NO approval decision) -> counts 4 ---
        SellerFixture sLegacy = createApprovedSellerWithListings(approved7mAgo, 4, 0);
        createLegacyDeliveredOrder(sLegacy.sellerId(), inOldWindow, true, inOldWindow.plusSeconds(3600));
        createLegacyDeliveredOrder(sLegacy.sellerId(), inOldWindow, false, null);
        createLegacyDeliveredOrder(sLegacy.sellerId(), inOldWindow, false, null);
        transactionTemplate.executeWithoutResult(st -> {
            Long unverifiedPid = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.products(
                        seller_id, category_id, title, description, listed_price, condition,
                        workflow_model, quantity_total, return_allowed, delivery_options,
                        status, created_at, updated_at
                    ) VALUES (
                        ?, ?, 'Unverified Legacy Listing', 'Desc', 100000.00, 'GOOD',
                        'LEGACY_V14', 1, true, '["SELF_PICKUP"]'::jsonb,
                        'ACTIVE', ?, ?
                    ) RETURNING product_id
                    """, Long.class, sLegacy.sellerId(), categoryId, Timestamp.from(inOldWindow), Timestamp.from(inOldWindow));
            jdbcTemplate.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", unverifiedPid, categoryId);
        });

        var resLegacy = serviceDec2.evaluateAndPersist(sLegacy.sellerId(), oldCycle, null);
        assertThat(resLegacy.approvedListingsCount()).isEqualTo(4);
        assertThat(resLegacy.eligible()).isFalse();
        assertThat(resLegacy.status()).isEqualTo("NEEDS_RECONCILIATION");
        assertThat(resLegacy.evidenceSnapshot().get("listingsThresholdAmbiguous")).isEqualTo(true);
        assertThat(resLegacy.evidenceSnapshot().get("listingsNeedingReconciliation")).isNotNull();
        assertThatThrownBy(() -> serviceDec2.approveAndGrant(resLegacy.evaluationId(), ktvId, "Should block reconciliation"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("NEEDS_RECONCILIATION");

        log.info("ROW63_LISTING_CUTOFF_EVIDENCE: s1={} s2={} s3a={} s3bOld={} s3bNext={} s4Old={} s4Next={} sLegacy={} sLegacyStatus={}",
                res1Old.approvedListingsCount(), res2Old.approvedListingsCount(),
                res3aOld.approvedListingsCount(), res3bOld.approvedListingsCount(), res3bNext.approvedListingsCount(),
                res4Old.approvedListingsCount(), res4Next.approvedListingsCount(), resLegacy.approvedListingsCount(), resLegacy.status());
    }
}
