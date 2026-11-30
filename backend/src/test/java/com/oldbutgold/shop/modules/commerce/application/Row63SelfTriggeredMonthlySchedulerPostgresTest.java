package com.oldbutgold.shop.modules.commerce.application;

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
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.YearMonth;
import java.time.ZonedDateTime;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Isolated Spring Boot test proving:
 * 1. SellerKpiMonthlyScheduler auto-triggers via @Scheduled on PostgreSQL 17 and writes
 *    PENDING_APPROVAL rows into the approval queue WITHOUT auto-granting coins.
 * 2. Via HTTP (MockMvc): KTV/Admin can inspect the pending queue and approve; Seller is rejected (403);
 *    wallet increases by 10,000 coins ONLY after approval; duplicate approval does NOT add coins twice.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestPropertySource(properties = {
        "app.scheduling.seller-kpi-monthly.enabled=true",
        "app.scheduling.seller-kpi-monthly.initial-delay-ms=1500",
        "app.scheduling.seller-kpi-monthly.fixed-delay-ms=500",
        "app.scheduling.seller-kpi-monthly.target-cycle-month=",
        "app.rewards.seller-kpi.grant-enabled=true",
        "app.rewards.seller-kpi.clawback-enabled=true"
})
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
@DisplayName("Row 63 Live Monthly Scheduler + HTTP Approval Queue & RBAC on PostgreSQL")
class Row63SelfTriggeredMonthlySchedulerPostgresTest {

    private static final Logger log = LoggerFactory.getLogger(Row63SelfTriggeredMonthlySchedulerPostgresTest.class);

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
    private MockMvc mockMvc;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private TransactionTemplate transactionTemplate;

    @Autowired
    private VoucherWalletRepository voucherWalletRepository;

    @Autowired
    private SellerKpiRewardService sellerKpiRewardService;

    private Long buyerId;
    private Long ktvId;
    private Long adminId;
    private Long categoryId;

    @BeforeAll
    void setUpActors() {
        buyerId = createUser("r63_sched_buyer");
        ktvId = createUser("r63_sched_ktv");
        adminId = createUser("r63_sched_admin");
        grantRole(buyerId, "BUYER");
        grantRole(ktvId, "KTV");
        grantRole(adminId, "ADMIN");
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

    @Test
    @DisplayName("Monthly @Scheduled job queues PENDING_APPROVAL without granting coins; HTTP RBAC, unclosed/future cutoff rejection & idempotent approval verified")
    void liveMonthlySchedulerQueuesPending_httpKtvAdminApprove_sellerDenied_noDoubleCredit() throws Exception {
        YearMonth closedCycle = YearMonth.now(SellerKpiRewardService.VN_ZONE).minusMonths(1);
        YearMonth unclosedCycle = YearMonth.now(SellerKpiRewardService.VN_ZONE);
        String closedCycleStr = closedCycle.toString();
        String unclosedCycleStr = unclosedCycle.toString();
        Instant officialCutoff = SellerKpiRewardService.officialCutoffForCycle(closedCycle);
        Instant approved7MonthsAgo = officialCutoff.atZone(SellerKpiRewardService.VN_ZONE).minusMonths(7).toInstant();
        Instant deliveredInClosedCycle = closedCycle.atDay(15).atTime(10, 0).atZone(SellerKpiRewardService.VN_ZONE).toInstant();

        Long eligibleSellerId = transactionTemplate.execute(status -> {
            Long sid = createUser("r63_sched_seller");
            grantRole(sid, "BUYER");
            grantRole(sid, "SELLER");
            jdbcTemplate.update("""
                    INSERT INTO og_compat.seller_verifications(user_id, verification_method, status, submitted_at, reviewed_at, verified_by)
                    VALUES (?, 'MANUAL_ID_DOCUMENT', 'VERIFIED', ?, ?, ?)
                    """, sid, Timestamp.from(approved7MonthsAgo.minusSeconds(60)), Timestamp.from(approved7MonthsAgo), ktvId);

            Instant listingTime = approved7MonthsAgo.plusSeconds(3600);
            for (int i = 0; i < 5; i++) {
                Long pid = jdbcTemplate.queryForObject("""
                        INSERT INTO og_compat.products(seller_id, category_id, title, description, listed_price, condition, workflow_model, quantity_total, return_allowed, delivery_options, status, created_at, updated_at)
                        VALUES (?, ?, ?, 'Desc', 100000.00, 'GOOD', 'LEGACY_V14', 10, true, '["SELF_PICKUP"]'::jsonb, 'PENDING', ?, ?) RETURNING product_id
                        """, Long.class, sid, categoryId, "R63 Sched Product " + i, Timestamp.from(listingTime), Timestamp.from(listingTime));
                jdbcTemplate.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", pid, categoryId);
                jdbcTemplate.update("""
                        INSERT INTO og_compat.product_revisions(product_id, revision_no, provenance, state, listed_unit_price, quantity, content_snapshot, created_at)
                        VALUES (?, 1, 'LEGACY_MIGRATION', 'LEGACY', 100000.00, 10, '{}'::jsonb, ?)
                        """, pid, Timestamp.from(listingTime));
                jdbcTemplate.update("""
                        INSERT INTO og_compat.product_moderation_decisions(product_id, reviewer_id, decision, product_version, command_key, created_at, decision_content_revision)
                        VALUES (?, ?, 'APPROVED', 0, ?, ?, 1)
                        """, pid, ktvId, "R63_SCHED_MOD_" + UUID.randomUUID(), Timestamp.from(listingTime));
                jdbcTemplate.update("UPDATE public.products SET status = 'ACTIVE', updated_at = ? WHERE product_id = ?",
                        Timestamp.from(listingTime), pid);
            }

            for (int i = 0; i < 3; i++) {
                boolean completed = (i == 0);
                jdbcTemplate.update("""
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
                        )
                        """,
                        UUID.randomUUID(), buyerId, sid,
                        completed ? "COMPLETED" : "DELIVERED",
                        Timestamp.from(deliveredInClosedCycle),
                        completed ? Timestamp.from(deliveredInClosedCycle.plusSeconds(3600)) : null
                );
            }
            return sid;
        });

        // 1. Wait for Spring's real @Scheduled thread to evaluate eligibleSellerId into PENDING_APPROVAL (NO manual invocation!).
        Instant deadline = Instant.now().plusSeconds(240);
        UUID evaluationId = null;
        while (Instant.now().isBefore(deadline)) {
            List<UUID> ids = jdbcTemplate.query(
                    "SELECT evaluation_id FROM public.seller_kpi_evaluations WHERE seller_id = ? AND cycle_month = ? AND status = 'PENDING_APPROVAL'",
                    (rs, rowNum) -> rs.getObject("evaluation_id", UUID.class),
                    eligibleSellerId, closedCycleStr
            );
            if (!ids.isEmpty()) {
                evaluationId = ids.getFirst();
                break;
            }
            Thread.sleep(150);
        }

        assertThat(evaluationId).as("Monthly @Scheduled job must auto-populate PENDING_APPROVAL queue").isNotNull();

        // 2. Verify job NEVER auto-granted coins (wallet balance MUST still be 0!)
        assertThat(voucherWalletRepository.points(eligibleSellerId)).isZero();

        var sellerJwt = jwt().jwt(t -> t.subject(Long.toString(eligibleSellerId)))
                .authorities(new SimpleGrantedAuthority("ROLE_SELLER"));
        var ktvJwt = jwt().jwt(t -> t.subject(Long.toString(ktvId)))
                .authorities(new SimpleGrantedAuthority("ROLE_KTV"));
        var adminJwt = jwt().jwt(t -> t.subject(Long.toString(adminId)))
                .authorities(new SimpleGrantedAuthority("ROLE_ADMIN"));

        // 2b. HTTP Cutoff Enforcement:
        // (i) dryRun=false on unclosed current month -> 400 Bad Request, ZERO rows created in cycle_cutoffs / evaluations
        mockMvc.perform(post("/api/v1/commerce/seller-kpi-rewards/evaluate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sellerId\":" + eligibleSellerId + ",\"cycleMonth\":\"" + unclosedCycleStr + "\",\"dryRun\":false}")
                        .with(ktvJwt))
                .andExpect(status().isBadRequest());

        // (ii) Future cutoffAt (both dryRun=false and dryRun=true) -> 400 Bad Request
        Instant futureCutoff = Instant.now().plus(Duration.ofDays(2));
        mockMvc.perform(post("/api/v1/commerce/seller-kpi-rewards/evaluate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sellerId\":" + eligibleSellerId + ",\"cycleMonth\":\"" + unclosedCycleStr + "\",\"cutoffAt\":\"" + futureCutoff + "\",\"dryRun\":false}")
                        .with(ktvJwt))
                .andExpect(status().isBadRequest());
        mockMvc.perform(post("/api/v1/commerce/seller-kpi-rewards/evaluate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sellerId\":" + eligibleSellerId + ",\"cycleMonth\":\"" + unclosedCycleStr + "\",\"cutoffAt\":\"" + futureCutoff + "\",\"dryRun\":true}")
                        .with(ktvJwt))
                .andExpect(status().isBadRequest());

        // (iii) Preview (dryRun=true) on unclosed current month -> 200 OK, returns KPI details, writes ZERO rows!
        mockMvc.perform(post("/api/v1/commerce/seller-kpi-rewards/evaluate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sellerId\":" + eligibleSellerId + ",\"cycleMonth\":\"" + unclosedCycleStr + "\",\"dryRun\":true}")
                        .with(ktvJwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.dryRun").value(true))
                .andExpect(jsonPath("$.status").value("DRY_RUN"));

        Integer unclosedCutoffs = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM public.seller_kpi_cycle_cutoffs WHERE seller_id = ? AND cycle_month = ?",
                Integer.class, eligibleSellerId, unclosedCycleStr);
        Integer unclosedEvals = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM public.seller_kpi_evaluations WHERE seller_id = ? AND cycle_month = ?",
                Integer.class, eligibleSellerId, unclosedCycleStr);
        assertThat(unclosedCutoffs).isZero();
        assertThat(unclosedEvals).isZero();

        // 3. HTTP RBAC: Seller is DENIED (403) on queue list, detail, and approve
        mockMvc.perform(get("/api/v1/commerce/seller-kpi-rewards/evaluations")
                        .param("cycleMonth", closedCycleStr)
                        .param("status", "PENDING_APPROVAL")
                        .param("sellerId", eligibleSellerId.toString())
                        .with(sellerJwt))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v1/commerce/seller-kpi-rewards/evaluations/" + evaluationId + "/approve")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"approvalNote\":\"Seller self-approve attempt\"}")
                        .with(sellerJwt))
                .andExpect(status().isForbidden());
        assertThat(voucherWalletRepository.points(eligibleSellerId)).isZero();

        // 4. HTTP Queue inspection: KTV lists pending queue, Admin inspects evaluation evidence
        mockMvc.perform(get("/api/v1/commerce/seller-kpi-rewards/evaluations")
                        .param("cycleMonth", closedCycleStr)
                        .param("status", "PENDING_APPROVAL")
                        .param("sellerId", eligibleSellerId.toString())
                        .with(ktvJwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].evaluationId").value(evaluationId.toString()))
                .andExpect(jsonPath("$[0].status").value("PENDING_APPROVAL"))
                .andExpect(jsonPath("$[0].eligible").value(true))
                .andExpect(jsonPath("$[0].rewardCoins").value(10000))
                .andExpect(jsonPath("$[0].evidenceSnapshot.approvedListingsCount").value(5));

        mockMvc.perform(get("/api/v1/commerce/seller-kpi-rewards/evaluations/" + evaluationId)
                        .with(adminJwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.evaluationId").value(evaluationId.toString()))
                .andExpect(jsonPath("$.timezone").value("Asia/Ho_Chi_Minh"));

        // 5. HTTP Approval by KTV -> wallet increases to 10,000 coins with exact label
        mockMvc.perform(post("/api/v1/commerce/seller-kpi-rewards/evaluations/" + evaluationId + "/approve")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"approvalNote\":\"KTV verified KPI evidence\"}")
                        .with(ktvJwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.grantedAmount").value(10000))
                .andExpect(jsonPath("$.walletLabel").value("Thưởng hoạt động người bán"))
                .andExpect(jsonPath("$.idempotentReplay").value(false));

        assertThat(voucherWalletRepository.points(eligibleSellerId)).isEqualTo(10_000L);

        // 6. Duplicate HTTP Approval by Admin -> idempotent replay, wallet STILL 10,000 coins (no double credit!)
        mockMvc.perform(post("/api/v1/commerce/seller-kpi-rewards/evaluations/" + evaluationId + "/approve")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"approvalNote\":\"Admin duplicate approve\"}")
                        .with(adminJwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.idempotentReplay").value(true));

        assertThat(voucherWalletRepository.points(eligibleSellerId)).isEqualTo(10_000L);
        var history = voucherWalletRepository.pointsHistory(eligibleSellerId);
        assertThat(history).hasSize(1);
        assertThat(history.getFirst().reason()).isEqualTo("Thưởng hoạt động người bán");
        log.info("ROW63_LIVE_SCHEDULER_HTTP_EVIDENCE: sellerId={} evaluationId={} balance={} history={}",
                eligibleSellerId, evaluationId, voucherWalletRepository.points(eligibleSellerId), history);
    }

    @Test
    @DisplayName("HTTP Reconciliation Queue: KTV/Admin inspects NEEDS_RECONCILIATION reasons, approve is blocked (400), and existing granted ledger stays untouched")
    void httpReconciliationQueue_ktvAdminSeesReasons_cannotGrant_andExistingGrantLedgerUntouched() throws Exception {
        YearMonth closedCycle = YearMonth.now(SellerKpiRewardService.VN_ZONE).minusMonths(1);
        String closedCycleStr = closedCycle.toString();
        Instant officialCutoff = SellerKpiRewardService.officialCutoffForCycle(closedCycle);
        Instant approved7MonthsAgo = officialCutoff.atZone(SellerKpiRewardService.VN_ZONE).minusMonths(7).toInstant();
        Instant inClosedCycle = closedCycle.atDay(15).atTime(10, 0).atZone(SellerKpiRewardService.VN_ZONE).toInstant();
        Instant listingTime = approved7MonthsAgo.plusSeconds(3600);

        // Seller with 4 verified listings + 1 legacy listing missing moderation decision (ambiguous at threshold 5)
        Long sellerNeedsReconId = transactionTemplate.execute(status -> {
            Long sid = createUser("r63_http_recon_seller");
            grantRole(sid, "BUYER");
            grantRole(sid, "SELLER");
            jdbcTemplate.update("""
                    INSERT INTO og_compat.seller_verifications(user_id, verification_method, status, submitted_at, reviewed_at, verified_by)
                    VALUES (?, 'MANUAL_ID_DOCUMENT', 'VERIFIED', ?, ?, ?)
                    """, sid, Timestamp.from(approved7MonthsAgo.minusSeconds(60)), Timestamp.from(approved7MonthsAgo), ktvId);

            for (int i = 0; i < 4; i++) {
                Long pid = jdbcTemplate.queryForObject("""
                        INSERT INTO og_compat.products(seller_id, category_id, title, description, listed_price, condition, workflow_model, quantity_total, return_allowed, delivery_options, status, created_at, updated_at)
                        VALUES (?, ?, ?, 'Desc', 100000.00, 'GOOD', 'LEGACY_V14', 10, true, '["SELF_PICKUP"]'::jsonb, 'PENDING', ?, ?) RETURNING product_id
                        """, Long.class, sid, categoryId, "R63 Recon Valid " + i, Timestamp.from(listingTime), Timestamp.from(listingTime));
                jdbcTemplate.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", pid, categoryId);
                jdbcTemplate.update("""
                        INSERT INTO og_compat.product_revisions(product_id, revision_no, provenance, state, listed_unit_price, quantity, content_snapshot, created_at)
                        VALUES (?, 1, 'LEGACY_MIGRATION', 'LEGACY', 100000.00, 10, '{}'::jsonb, ?)
                        """, pid, Timestamp.from(listingTime));
                jdbcTemplate.update("""
                        INSERT INTO og_compat.product_moderation_decisions(product_id, reviewer_id, decision, product_version, command_key, created_at, decision_content_revision)
                        VALUES (?, ?, 'APPROVED', 0, ?, ?, 1)
                        """, pid, ktvId, "R63_HTTP_RECON_MOD_" + UUID.randomUUID(), Timestamp.from(listingTime));
                jdbcTemplate.update("UPDATE public.products SET status = 'ACTIVE', updated_at = ? WHERE product_id = ?",
                        Timestamp.from(listingTime), pid);
            }

            // 5th listing: pre-V68 style legacy product without moderation decision (insufficient historical proof)
            Long ambiguousPid = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.products(seller_id, category_id, title, description, listed_price, condition, workflow_model, quantity_total, return_allowed, delivery_options, status, created_at, updated_at)
                    VALUES (?, ?, 'Legacy Unverified 5th', 'Desc', 100000.00, 'GOOD', 'LEGACY_V14', 10, true, '["SELF_PICKUP"]'::jsonb, 'ACTIVE', ?, ?) RETURNING product_id
                    """, Long.class, sid, categoryId, Timestamp.from(listingTime), Timestamp.from(listingTime));
            jdbcTemplate.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", ambiguousPid, categoryId);

            for (int i = 0; i < 3; i++) {
                jdbcTemplate.update("""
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
                            CURRENT_TIMESTAMP + INTERVAL '1 hour', 'COMPLETED', 'LEGACY_V14', ?, ?,
                            0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
                        )
                        """,
                        UUID.randomUUID(), buyerId, sid,
                        Timestamp.from(inClosedCycle), Timestamp.from(inClosedCycle.plusSeconds(3600)));
            }
            return sid;
        });

        var ktvJwt = jwt().jwt(t -> t.subject(Long.toString(ktvId)))
                .authorities(new SimpleGrantedAuthority("ROLE_KTV"));
        var adminJwt = jwt().jwt(t -> t.subject(Long.toString(adminId)))
                .authorities(new SimpleGrantedAuthority("ROLE_ADMIN"));

        // 1. Official evaluation via HTTP -> status NEEDS_RECONCILIATION, eligible=false, lists ambiguous listing & reason
        String evalJson = mockMvc.perform(post("/api/v1/commerce/seller-kpi-rewards/evaluate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sellerId\":" + sellerNeedsReconId + ",\"cycleMonth\":\"" + closedCycleStr + "\",\"dryRun\":false}")
                        .with(ktvJwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("NEEDS_RECONCILIATION"))
                .andExpect(jsonPath("$.eligible").value(false))
                .andExpect(jsonPath("$.approvedListingsCount").value(4))
                .andExpect(jsonPath("$.evidenceSnapshot.listingsThresholdAmbiguous").value(true))
                .andExpect(jsonPath("$.evidenceSnapshot.listingsNeedingReconciliation[0].reason").isNotEmpty())
                .andReturn().getResponse().getContentAsString();

        String evalId = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(evalJson).get("evaluationId").asText();

        // 2. KTV/Admin sees the NEEDS_RECONCILIATION evaluation & reasons via existing queue endpoints
        mockMvc.perform(get("/api/v1/commerce/seller-kpi-rewards/evaluations")
                        .param("cycleMonth", closedCycleStr)
                        .param("status", "NEEDS_RECONCILIATION")
                        .param("sellerId", sellerNeedsReconId.toString())
                        .with(ktvJwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].evaluationId").value(evalId))
                .andExpect(jsonPath("$[0].status").value("NEEDS_RECONCILIATION"))
                .andExpect(jsonPath("$[0].failureReasons[0]").isNotEmpty())
                .andExpect(jsonPath("$[0].evidenceSnapshot.listingsNeedingReconciliation[0].productId").isNumber());

        mockMvc.perform(get("/api/v1/commerce/seller-kpi-rewards/evaluations/" + evalId)
                        .with(adminJwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("NEEDS_RECONCILIATION"))
                .andExpect(jsonPath("$.evidenceSnapshot.listingsNeedingReconciliation[0].reason").isNotEmpty());

        // 3. KTV/Admin CANNOT approve & grant coins from a NEEDS_RECONCILIATION evaluation -> HTTP 400 & wallet remains 0
        mockMvc.perform(post("/api/v1/commerce/seller-kpi-rewards/evaluations/" + evalId + "/approve")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"approvalNote\":\"Should be blocked\"}")
                        .with(adminJwt))
                .andExpect(status().isBadRequest());
        assertThat(voucherWalletRepository.points(sellerNeedsReconId)).isZero();
        log.info("ROW63_HTTP_RECONCILIATION_EVIDENCE: sellerId={} evalId={} walletBalance={}",
                sellerNeedsReconId, evalId, voucherWalletRepository.points(sellerNeedsReconId));
    }

    @Test
    @DisplayName("HTTP Stale V68 PENDING_APPROVAL at exact officialCutoff: blocked before & after job re-evaluation; only new V2 official eval approvable once")
    void httpStaleV68Evaluation_blockedBeforeAndAfterJobReEval_onlyNewOfficialApprovable() throws Exception {
        YearMonth closedCycle = YearMonth.now(SellerKpiRewardService.VN_ZONE).minusMonths(1);
        String closedCycleStr = closedCycle.toString();
        Instant officialCutoff = SellerKpiRewardService.officialCutoffForCycle(closedCycle);
        Instant approved7MonthsAgo = officialCutoff.atZone(SellerKpiRewardService.VN_ZONE).minusMonths(7).toInstant();
        Instant inClosedCycle = closedCycle.atDay(15).atTime(10, 0).atZone(SellerKpiRewardService.VN_ZONE).toInstant();
        Instant listingTime = approved7MonthsAgo.plusSeconds(3600);

        // Seller 1: ambiguous 5th listing + stale V68 PENDING_APPROVAL row at exact officialCutoff
        Long sellerAmbiguousId = createSellerWithOrdersAndListings(approved7MonthsAgo, inClosedCycle, listingTime, 4, true);
        UUID staleAmbiguousEvalId = insertStaleLegacyPreV69PendingEval(sellerAmbiguousId, closedCycleStr, officialCutoff, approved7MonthsAgo);

        // Seller 2: 5 valid listings + stale V68 PENDING_APPROVAL row at exact officialCutoff
        Long sellerValidId = createSellerWithOrdersAndListings(approved7MonthsAgo, inClosedCycle, listingTime, 5, false);
        UUID staleValidEvalId = insertStaleLegacyPreV69PendingEval(sellerValidId, closedCycleStr, officialCutoff, approved7MonthsAgo);

        var ktvJwt = jwt().jwt(t -> t.subject(Long.toString(ktvId)))
                .authorities(new SimpleGrantedAuthority("ROLE_KTV"));
        var adminJwt = jwt().jwt(t -> t.subject(Long.toString(adminId)))
                .authorities(new SimpleGrantedAuthority("ROLE_ADMIN"));

        // 1. BEFORE re-evaluation: HTTP approve on BOTH stale V68 rows MUST be rejected (400) and wallet stays 0!
        mockMvc.perform(post("/api/v1/commerce/seller-kpi-rewards/evaluations/" + staleAmbiguousEvalId + "/approve")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"approvalNote\":\"Attempt stale V68 ambiguous\"}")
                        .with(ktvJwt))
                .andExpect(status().isBadRequest());
        mockMvc.perform(post("/api/v1/commerce/seller-kpi-rewards/evaluations/" + staleValidEvalId + "/approve")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"approvalNote\":\"Attempt stale V68 valid\"}")
                        .with(adminJwt))
                .andExpect(status().isBadRequest());
        assertThat(voucherWalletRepository.points(sellerAmbiguousId)).isZero();
        assertThat(voucherWalletRepository.points(sellerValidId)).isZero();

        // 2. Monthly job re-evaluates BOTH sellers (does NOT skip them despite same officialCutoff!)
        sellerKpiRewardService.runMonthlyEvaluationBatch(closedCycle, null);

        // 3. Ambiguous seller: old V68 row SUPERSEDED, new row NEEDS_RECONCILIATION visible via HTTP, approve blocked, wallet = 0
        mockMvc.perform(get("/api/v1/commerce/seller-kpi-rewards/evaluations")
                        .param("cycleMonth", closedCycleStr)
                        .param("status", "NEEDS_RECONCILIATION")
                        .param("sellerId", sellerAmbiguousId.toString())
                        .with(ktvJwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].status").value("NEEDS_RECONCILIATION"))
                .andExpect(jsonPath("$[0].failureReasons[0]").isNotEmpty());
        mockMvc.perform(post("/api/v1/commerce/seller-kpi-rewards/evaluations/" + staleAmbiguousEvalId + "/approve")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"approvalNote\":\"Still blocked after re-eval\"}")
                        .with(ktvJwt))
                .andExpect(status().isBadRequest());
        assertThat(voucherWalletRepository.points(sellerAmbiguousId)).isZero();

        // 4. Valid seller: old V68 row SUPERSEDED (still blocked 400), new V2 PENDING_APPROVAL approvable ONCE (10,000 coins)
        mockMvc.perform(post("/api/v1/commerce/seller-kpi-rewards/evaluations/" + staleValidEvalId + "/approve")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"approvalNote\":\"Old V68 still blocked\"}")
                        .with(ktvJwt))
                .andExpect(status().isBadRequest());

        String validQueueJson = mockMvc.perform(get("/api/v1/commerce/seller-kpi-rewards/evaluations")
                        .param("cycleMonth", closedCycleStr)
                        .param("status", "PENDING_APPROVAL")
                        .param("sellerId", sellerValidId.toString())
                        .with(ktvJwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].status").value("PENDING_APPROVAL"))
                .andReturn().getResponse().getContentAsString();
        String newValidEvalId = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(validQueueJson).get(0).get("evaluationId").asText();
        assertThat(newValidEvalId).isNotEqualTo(staleValidEvalId.toString());

        mockMvc.perform(post("/api/v1/commerce/seller-kpi-rewards/evaluations/" + newValidEvalId + "/approve")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"approvalNote\":\"Approved new V2 eval\"}")
                        .with(adminJwt))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.grantedAmount").value(10000))
                .andExpect(jsonPath("$.idempotentReplay").value(false));
        assertThat(voucherWalletRepository.points(sellerValidId)).isEqualTo(10_000L);
        log.info("ROW63_HTTP_STALE_V68_EVIDENCE: ambiguousSeller={} bal={} validSeller={} oldEval={} newEval={} bal={}",
                sellerAmbiguousId, voucherWalletRepository.points(sellerAmbiguousId),
                sellerValidId, staleValidEvalId, newValidEvalId, voucherWalletRepository.points(sellerValidId));
    }

    private Long createSellerWithOrdersAndListings(
            Instant approvedAt, Instant inCycle, Instant listingTime, int validListings, boolean addUnverifiedFifth
    ) {
        return transactionTemplate.execute(status -> {
            Long sid = createUser("r63_stale_v68_seller");
            grantRole(sid, "BUYER");
            grantRole(sid, "SELLER");
            jdbcTemplate.update("""
                    INSERT INTO og_compat.seller_verifications(user_id, verification_method, status, submitted_at, reviewed_at, verified_by)
                    VALUES (?, 'MANUAL_ID_DOCUMENT', 'VERIFIED', ?, ?, ?)
                    """, sid, Timestamp.from(approvedAt.minusSeconds(60)), Timestamp.from(approvedAt), ktvId);

            for (int i = 0; i < validListings; i++) {
                Long pid = jdbcTemplate.queryForObject("""
                        INSERT INTO og_compat.products(seller_id, category_id, title, description, listed_price, condition, workflow_model, quantity_total, return_allowed, delivery_options, status, created_at, updated_at)
                        VALUES (?, ?, ?, 'Desc', 100000.00, 'GOOD', 'LEGACY_V14', 10, true, '["SELF_PICKUP"]'::jsonb, 'PENDING', ?, ?) RETURNING product_id
                        """, Long.class, sid, categoryId, "R63 V68 Valid " + i, Timestamp.from(listingTime), Timestamp.from(listingTime));
                jdbcTemplate.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", pid, categoryId);
                jdbcTemplate.update("""
                        INSERT INTO og_compat.product_revisions(product_id, revision_no, provenance, state, listed_unit_price, quantity, content_snapshot, created_at)
                        VALUES (?, 1, 'LEGACY_MIGRATION', 'LEGACY', 100000.00, 10, '{}'::jsonb, ?)
                        """, pid, Timestamp.from(listingTime));
                jdbcTemplate.update("""
                        INSERT INTO og_compat.product_moderation_decisions(product_id, reviewer_id, decision, product_version, command_key, created_at, decision_content_revision)
                        VALUES (?, ?, 'APPROVED', 0, ?, ?, 1)
                        """, pid, ktvId, "R63_STALE_MOD_" + UUID.randomUUID(), Timestamp.from(listingTime));
                jdbcTemplate.update("UPDATE public.products SET status = 'ACTIVE', updated_at = ? WHERE product_id = ?",
                        Timestamp.from(listingTime), pid);
            }
            if (addUnverifiedFifth) {
                Long pid = jdbcTemplate.queryForObject("""
                        INSERT INTO og_compat.products(seller_id, category_id, title, description, listed_price, condition, workflow_model, quantity_total, return_allowed, delivery_options, status, created_at, updated_at)
                        VALUES (?, ?, 'Unverified 5th', 'Desc', 100000.00, 'GOOD', 'LEGACY_V14', 10, true, '["SELF_PICKUP"]'::jsonb, 'ACTIVE', ?, ?) RETURNING product_id
                        """, Long.class, sid, categoryId, Timestamp.from(listingTime), Timestamp.from(listingTime));
                jdbcTemplate.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", pid, categoryId);
            }
            for (int i = 0; i < 3; i++) {
                jdbcTemplate.update("""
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
                            CURRENT_TIMESTAMP + INTERVAL '1 hour', 'COMPLETED', 'LEGACY_V14', ?, ?,
                            0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
                        )
                        """, UUID.randomUUID(), buyerId, sid, Timestamp.from(inCycle), Timestamp.from(inCycle.plusSeconds(3600)));
            }
            return sid;
        });
    }

    private UUID insertStaleLegacyPreV69PendingEval(Long sellerId, String cycleStr, Instant officialCutoff, Instant approvedAt) {
        UUID evalId = UUID.randomUUID();
        transactionTemplate.executeWithoutResult(st -> {
            jdbcTemplate.update("""
                    INSERT INTO public.seller_kpi_cycle_cutoffs(program_code, seller_id, cycle_month, timezone, cutoff_at)
                    VALUES ('SELLER_KPI_MONTHLY', ?, ?, 'Asia/Ho_Chi_Minh', ?)
                    ON CONFLICT DO NOTHING
                    """, sellerId, cycleStr, Timestamp.from(officialCutoff));
            jdbcTemplate.update("""
                    INSERT INTO public.seller_kpi_evaluations(
                        evaluation_id, program_code, seller_id, cycle_month, policy_version, evaluation_rule_version, timezone,
                        window_start_at, cutoff_at, seller_approved_at, tenure_months_met,
                        approved_listings_count, completed_orders_2m, delivered_orders_2m,
                        returned_orders_2m, return_rate_percent, verified_reports_2m,
                        eligible, reward_coins, failure_reasons, evidence_snapshot, status, evaluated_at
                    ) VALUES (
                        ?, 'SELLER_KPI_MONTHLY', ?, ?, 'SELLER_KPI_V1', 'LEGACY_PRE_V69', 'Asia/Ho_Chi_Minh',
                        ?, ?, ?, true,
                        5, 3, 3,
                        0, 0.0000, 0,
                        true, 10000, '[]'::jsonb, '{}'::jsonb, 'PENDING_APPROVAL', ?
                    )
                    """, evalId, sellerId, cycleStr,
                    Timestamp.from(officialCutoff.atZone(SellerKpiRewardService.VN_ZONE).minusMonths(2).toInstant()),
                    Timestamp.from(officialCutoff), Timestamp.from(approvedAt), Timestamp.from(officialCutoff.plusSeconds(60)));
        });
        return evalId;
    }
}
