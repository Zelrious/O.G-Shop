package com.oldbutgold.shop.modules.platform.application;

import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
@DisplayName("PR2 Admin Reports Real Data PostgreSQL Acceptance (UC78-UC81)")
class Pr2AdminReportsPostgresTest {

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

    @Autowired private JdbcTemplate jdbcTemplate;
    @Autowired private TransactionTemplate transactionTemplate;
    @Autowired private MockMvc mockMvc;
    @Autowired private AdminDashboardService adminDashboardService;
    @Autowired private com.oldbutgold.shop.modules.trustsafety.application.SystemIssueGovernanceService systemIssueGovernanceService;

    private Long adminId;
    private Long ktvId;
    private Long sellerId;
    private Long buyerId;

    @BeforeAll
    void setUpBaseActors() {
        adminId = createTestUser("pr2_admin");
        ktvId = createTestUser("pr2_ktv");
        sellerId = createTestUser("pr2_seller");
        buyerId = createTestUser("pr2_buyer");

        grantRole(adminId, "ADMIN");
        grantRole(ktvId, "KTV");
        grantRole(buyerId, "BUYER");
        provisionSeller(sellerId, ktvId);
    }

    private Long createTestUser(String prefix) {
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

    private void provisionSeller(Long sellerUserId, Long reviewerKtvId) {
        transactionTemplate.executeWithoutResult(status -> {
            grantRole(sellerUserId, "BUYER");
            grantRole(sellerUserId, "SELLER");
            jdbcTemplate.update("UPDATE og_compat.users SET identity_workflow = 'UC83' WHERE user_id = ?", sellerUserId);

            Long ekycId = jdbcTemplate.queryForObject(
                    "INSERT INTO og_compat.ekyc_profiles(user_id, revision_no) VALUES (?, 1) RETURNING profile_id",
                    Long.class, sellerUserId
            );
            String hDigest = UUID.randomUUID().toString().replace("-", "") + UUID.randomUUID().toString().replace("-", "");
            jdbcTemplate.update(
                    "INSERT INTO og_compat.identity_document_registry(document_digest, digest_key_version, user_id, first_profile_id) VALUES (?, 'TEST-HMAC', ?, ?)",
                    hDigest, sellerUserId, ekycId
            );
            for (String type : new String[]{"CARD_FRONT", "CARD_BACK", "LIVE_FRAME", "REFERENCE"}) {
                jdbcTemplate.update(
                        "INSERT INTO og_compat.ekyc_private_assets(profile_id, asset_type, object_key, content_digest, expires_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP + INTERVAL '2 months')",
                        ekycId, type, "p/" + type, hDigest
                );
            }
            jdbcTemplate.update("UPDATE og_compat.ekyc_profiles SET document_digest = ?, state = 'PENDING', submitted_at = CURRENT_TIMESTAMP WHERE profile_id = ?", hDigest, ekycId);
            jdbcTemplate.update("INSERT INTO og_compat.ekyc_decisions(profile_id, reviewed_by, outcome, command_key) VALUES (?, ?, 'VERIFIED', ?)", ekycId, reviewerKtvId, "PR2_EKYC_" + UUID.randomUUID());

            Long addrId = jdbcTemplate.queryForObject(
                    "INSERT INTO og_compat.addresses(user_id, recipient_name, phone_number, province, district, ward, detail_address) VALUES (?, 'Seller', '0900000000', 'P', 'D', 'W', 'A') RETURNING address_id",
                    Long.class, sellerUserId
            );
            Long spId = jdbcTemplate.queryForObject(
                    "INSERT INTO og_compat.seller_profiles(user_id, state, ekyc_profile_id, pickup_address_id, bank_snapshot) VALUES (?, 'PENDING_REVIEW', ?, ?, '{\"bank_name\":\"Mock\",\"account_number\":\"FAKE\",\"account_holder\":\"Seller\"}'::jsonb) RETURNING seller_profile_id",
                    Long.class, sellerUserId, ekycId, addrId
            );
            jdbcTemplate.update("INSERT INTO og_compat.seller_profile_decisions(seller_profile_id, revision_no, reviewed_by, outcome, profile_snapshot, command_key) VALUES (?, 1, ?, 'APPROVED', '{}'::jsonb, ?)", spId, reviewerKtvId, "PR2_SPD_" + UUID.randomUUID());
        });
    }

    private Long createCategory(String name) {
        return jdbcTemplate.queryForObject(
                "INSERT INTO og_compat.categories(category_name, slug, is_active) VALUES (?, ?, true) RETURNING category_id",
                Long.class, name, "slug-" + UUID.randomUUID().toString().substring(0, 8)
        );
    }

    private Long createActiveProduct(Long seller, Long primaryCatId, String title, BigDecimal price, Instant createdAt) {
        return transactionTemplate.execute(st -> {
            Long pid = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.products(
                        seller_id, category_id, title, description, listed_price, condition, workflow_model,
                        quantity_total, return_allowed, requires_buyer_ekyc, delivery_options, created_at
                    ) VALUES (?, ?, ?, 'PR2 report test item', ?, 'GOOD', 'UC83', 5, true, false, '["CARRIER","SELF_PICKUP"]'::jsonb, ?)
                    RETURNING product_id
                    """, Long.class, seller, primaryCatId, title, price, Timestamp.from(createdAt));
            jdbcTemplate.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", pid, primaryCatId);

            Long rid = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.product_revisions(
                        product_id, revision_no, provenance, listed_unit_price, quantity, return_allowed, delivery_options, content_snapshot
                    ) VALUES (?, 1, 'UC83', ?, 5, true, '["CARRIER","SELF_PICKUP"]'::jsonb, '{}'::jsonb)
                    RETURNING revision_id
                    """, Long.class, pid, price);
            jdbcTemplate.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'IMAGE', 'p/i', repeat('a',64), 100, 10, 0)", rid);
            jdbcTemplate.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'VIDEO', 'p/v', repeat('a',64), 100, 10, 1)", rid);
            jdbcTemplate.update("UPDATE og_compat.product_revisions SET state='SUBMITTED', submitted_at=? WHERE revision_id=?", Timestamp.from(createdAt), rid);
            jdbcTemplate.update("UPDATE og_compat.products SET status='PENDING', current_revision_id=? WHERE product_id=?", rid, pid);

            Long decId = jdbcTemplate.queryForObject(
                    "INSERT INTO og_compat.product_moderation_decisions(product_id, revision_id, reviewer_id, decision, product_version, command_key) VALUES (?, ?, ?, 'APPROVED', (SELECT version FROM og_compat.products WHERE product_id=?), ?) RETURNING decision_id",
                    Long.class, pid, rid, ktvId, pid, "PR2_MD_" + UUID.randomUUID());

            Long assessId = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.listing_fee_assessments(product_id, revision_id, decision_id, policy_id, listed_total, computed_fee, cumulative_before, amount_due, command_key)
                    SELECT ?, ?, ?, policy_id, 1, 0, 0, 0, ? FROM og_compat.listing_fee_policies WHERE effective_until IS NULL RETURNING assessment_id
                    """, Long.class, pid, rid, decId, "PR2_LFA_" + UUID.randomUUID());

            BigDecimal due = jdbcTemplate.queryForObject("SELECT amount_due FROM og_compat.listing_fee_assessments WHERE assessment_id=?", BigDecimal.class, assessId);
            if (due != null && due.compareTo(BigDecimal.ZERO) > 0) {
                UUID chg = UUID.randomUUID();
                jdbcTemplate.update("INSERT INTO og_compat.listing_fee_charges(charge_id, assessment_id, amount, command_key) VALUES (?, ?, ?, ?)", chg, assessId, due, "PR2_CHG_" + UUID.randomUUID());
                jdbcTemplate.update("INSERT INTO og_compat.listing_fee_receipts(receipt_id, charge_id, provider, provider_transaction_id, amount, confirmed_at) VALUES (?, ?, 'BANK_TRANSFER_MOCK', ?, ?, ?)",
                        UUID.randomUUID(), chg, "PR2_LFR_" + UUID.randomUUID(), due, Timestamp.from(createdAt));
            }

            jdbcTemplate.update("""
                    UPDATE og_compat.products
                    SET status='ACTIVE', public_revision_id=?, listed_price=?, quantity_total=5, quantity_available=5
                    WHERE product_id=?
                    """, rid, price, pid);
            return pid;
        });
    }

    @Test
    @DisplayName("1. UC78 Active Users: dual-role Buyer+Seller counted once, inactive excluded, time series & CSV match")
    void uc78_activeUsers_dualRoleCountedOnceAndInactiveExcluded() throws Exception {
        LocalDate todayVn = LocalDate.now(java.time.ZoneId.of("Asia/Ho_Chi_Minh"));
        LocalDate from = todayVn.withDayOfMonth(1);
        LocalDate to = todayVn;
        Instant cutoffBefore = Instant.now().plusSeconds(1);

        var before = adminDashboardService.getUsersReport(from, to, "Asia/Ho_Chi_Minh", "MONTH", cutoffBefore);

        Long uBuyer = insertUser("pr2_u_buyer_" + UUID.randomUUID() + "@test.local", "ACTIVE");
        grantRole(uBuyer, "BUYER");

        Long uSeller = insertUser("pr2_u_seller_" + UUID.randomUUID() + "@test.local", "ACTIVE");
        grantRole(uSeller, "SELLER");

        Long uBoth = insertUser("pr2_u_both_" + UUID.randomUUID() + "@test.local", "ACTIVE");
        grantRole(uBoth, "BUYER");
        grantRole(uBoth, "SELLER");

        Long uInactive = insertUser("pr2_u_inactive_" + UUID.randomUUID() + "@test.local", "SUSPENDED");
        grantRole(uInactive, "BUYER");

        Instant cutoffAfter = Instant.now().plusSeconds(60);
        var after = adminDashboardService.getUsersReport(from, to, "Asia/Ho_Chi_Minh", "MONTH", cutoffAfter);

        // Dual-role account counted ONCE -> +3 active users (NOT +4!), +1 inactive
        assertThat(after.totalActiveUsers() - before.totalActiveUsers()).isEqualTo(3L);
        assertThat(after.newActiveUsersInPeriod() - before.newActiveUsersInPeriod()).isEqualTo(3L);
        assertThat(after.buyerOnlyCount() - before.buyerOnlyCount()).isEqualTo(1L);
        assertThat(after.sellerOnlyCount() - before.sellerOnlyCount()).isEqualTo(1L);
        assertThat(after.bothBuyerAndSellerCount() - before.bothBuyerAndSellerCount()).isEqualTo(1L);
        assertThat(after.inactiveOrSuspendedCount() - before.inactiveOrSuspendedCount()).isEqualTo(1L);
        assertThat(after.historyLimitationNote()).isNotBlank();

        // HTTP + CSV match & contain no email/PII
        mockMvc.perform(get("/api/v1/admin/dashboard/users-report")
                        .param("fromDate", from.toString())
                        .param("toDate", to.toString())
                        .param("timezone", "Asia/Ho_Chi_Minh")
                        .param("granularity", "MONTH")
                        .param("cutoffAt", cutoffAfter.toString())
                        .with(jwt().jwt(t -> t.subject(String.valueOf(adminId))).authorities(new SimpleGrantedAuthority("ROLE_ADMIN"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalActiveUsers").value(after.totalActiveUsers()))
                .andExpect(jsonPath("$.bothBuyerAndSellerCount").value(after.bothBuyerAndSellerCount()));

        byte[] csvBytes = mockMvc.perform(get("/api/v1/admin/dashboard/export/users")
                        .param("fromDate", from.toString())
                        .param("toDate", to.toString())
                        .param("timezone", "Asia/Ho_Chi_Minh")
                        .param("granularity", "MONTH")
                        .param("cutoffAt", cutoffAfter.toString())
                        .with(jwt().jwt(t -> t.subject(String.valueOf(adminId))).authorities(new SimpleGrantedAuthority("ROLE_ADMIN"))))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();

        String csv = new String(csvBytes, 3, csvBytes.length - 3, StandardCharsets.UTF_8);
        assertThat(csv).contains(String.valueOf(after.totalActiveUsers()));
        assertThat(csv).doesNotContain("@test.local");
    }

    private Long insertUser(String email, String status) {
        return jdbcTemplate.queryForObject(
                "INSERT INTO og_compat.users(email, password_hash, full_name, status) VALUES (?, 'fixture_pass', 'PR2 User', ?) RETURNING user_id",
                Long.class, email, status
        );
    }

    @Test
    @DisplayName("2. UC79 Revenue: initial + supplementary receipts only, excludes pending/failed & escrow, respects day/timezone boundary")
    void uc79_revenue_initialAndSupplementaryOnlyAndRespectsDayBoundary() throws Exception {
        Long catId = createCategory("PR2_Rev_" + UUID.randomUUID().toString().substring(0, 6));
        Instant createdEarlier = Instant.parse("2025-05-01T00:00:00Z");

        // Create a fresh product in DRAFT (no receipt yet) so revision 1 produces a real initial fee assessment (cumulative_before = 0)
        // and subsequent revisions with higher listed_unit_price produce real supplementary fee assessments (cumulative_before > 0).
        Long pid = transactionTemplate.execute(st -> {
            Long id = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.products(
                        seller_id, category_id, title, description, listed_price, condition, workflow_model,
                        quantity_total, return_allowed, requires_buyer_ekyc, delivery_options, created_at
                    ) VALUES (?, ?, 'PR2 Fee Product', 'PR2 report test item', 1000000, 'GOOD', 'UC83', 1, true, false, '["CARRIER"]'::jsonb, ?)
                    RETURNING product_id
                    """, Long.class, sellerId, catId, Timestamp.from(createdEarlier));
            jdbcTemplate.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", id, catId);
            return id;
        });

        Instant cutoffVnMay10 = Instant.parse("2025-05-11T16:59:59Z");
        var beforeVn = adminDashboardService.getRevenueReport(
                LocalDate.of(2025, 5, 10), LocalDate.of(2025, 5, 10), "Asia/Ho_Chi_Minh", "DAY", cutoffVnMay10
        );
        var beforeUtc = adminDashboardService.getRevenueReport(
                LocalDate.of(2025, 5, 10), LocalDate.of(2025, 5, 10), "UTC", "DAY", cutoffVnMay10
        );

        long initialFee = submitRevisionAndFee(pid, 1, new BigDecimal("1000000"), "CONFIRMED", Instant.parse("2025-05-10T03:00:00Z"));
        long suppFeeMay10Vn = submitRevisionAndFee(pid, 2, new BigDecimal("2000000"), "CONFIRMED", Instant.parse("2025-05-10T16:30:00Z")); // 23:30 +07
        long suppFeeMay11Vn = submitRevisionAndFee(pid, 3, new BigDecimal("3000000"), "CONFIRMED", Instant.parse("2025-05-10T17:30:00Z")); // 00:30 +07 next day, 17:30 UTC same day
        long pendingFee = submitRevisionAndFee(pid, 4, new BigDecimal("4000000"), "PENDING", null);

        Long pidFailed = transactionTemplate.execute(st -> {
            Long id = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.products(
                        seller_id, category_id, title, description, listed_price, condition, workflow_model,
                        quantity_total, return_allowed, requires_buyer_ekyc, delivery_options, created_at
                    ) VALUES (?, ?, 'PR2 Failed Fee Product', 'PR2 report test item', 1000000, 'GOOD', 'UC83', 1, true, false, '["CARRIER"]'::jsonb, ?)
                    RETURNING product_id
                    """, Long.class, sellerId, catId, Timestamp.from(createdEarlier));
            jdbcTemplate.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", id, catId);
            return id;
        });
        long failedFee = submitRevisionAndFee(pidFailed, 1, new BigDecimal("1000000"), "CANCELLED", null);

        assertThat(initialFee).isPositive();
        assertThat(suppFeeMay10Vn).isPositive();
        assertThat(suppFeeMay11Vn).isPositive();
        assertThat(pendingFee).isPositive();
        assertThat(failedFee).isPositive();

        var reportMay10Vn = adminDashboardService.getRevenueReport(
                LocalDate.of(2025, 5, 10), LocalDate.of(2025, 5, 10), "Asia/Ho_Chi_Minh", "DAY", cutoffVnMay10
        );
        // On 2025-05-10 Asia/Ho_Chi_Minh: ONLY initialFee + suppFeeMay10Vn (excludes May 11 VN, PENDING, and CANCELLED!)
        assertThat(reportMay10Vn.initialFeeRevenueVnd() - beforeVn.initialFeeRevenueVnd()).isEqualTo(initialFee);
        assertThat(reportMay10Vn.supplementaryFeeRevenueVnd() - beforeVn.supplementaryFeeRevenueVnd()).isEqualTo(suppFeeMay10Vn);
        assertThat(reportMay10Vn.totalFeeRevenueVnd() - beforeVn.totalFeeRevenueVnd()).isEqualTo(initialFee + suppFeeMay10Vn);
        assertThat(reportMay10Vn.receiptCount() - beforeVn.receiptCount()).isEqualTo(2L);

        // Same date 2025-05-10 in UTC includes 17:30Z too -> proves timezone boundary!
        var reportMay10Utc = adminDashboardService.getRevenueReport(
                LocalDate.of(2025, 5, 10), LocalDate.of(2025, 5, 10), "UTC", "DAY", cutoffVnMay10
        );
        assertThat(reportMay10Utc.totalFeeRevenueVnd() - beforeUtc.totalFeeRevenueVnd()).isEqualTo(initialFee + suppFeeMay10Vn + suppFeeMay11Vn);
        assertThat(reportMay10Utc.receiptCount() - beforeUtc.receiptCount()).isEqualTo(3L);

        // Empty future period returns 0 (never fake baseline!)
        var emptyReport = adminDashboardService.getRevenueReport(
                LocalDate.of(2029, 1, 1), LocalDate.of(2029, 1, 31), "Asia/Ho_Chi_Minh", "MONTH", null
        );
        assertThat(emptyReport.totalFeeRevenueVnd()).isZero();
        assertThat(emptyReport.receiptCount()).isZero();
        // TASK-0154: cutoffAt ở tương lai không tái lập được nên bị từ chối.
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> adminDashboardService.getRevenueReport(
                LocalDate.of(2029, 1, 1), LocalDate.of(2029, 1, 31), "Asia/Ho_Chi_Minh", "MONTH", Instant.parse("2029-02-01T00:00:00Z")
        )).isInstanceOf(IllegalArgumentException.class);

        // HTTP & CSV parity
        byte[] csvBytes = mockMvc.perform(get("/api/v1/admin/dashboard/export/revenue")
                        .param("fromDate", "2025-05-10")
                        .param("toDate", "2025-05-10")
                        .param("timezone", "Asia/Ho_Chi_Minh")
                        .param("granularity", "DAY")
                        .param("cutoffAt", cutoffVnMay10.toString())
                        .with(jwt().jwt(t -> t.subject(String.valueOf(adminId))).authorities(new SimpleGrantedAuthority("ROLE_ADMIN"))))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();
        String csv = new String(csvBytes, 3, csvBytes.length - 3, StandardCharsets.UTF_8);
        assertThat(csv).contains("2025-05-10," + reportMay10Vn.initialFeeRevenueVnd() + "," + reportMay10Vn.supplementaryFeeRevenueVnd() + "," + reportMay10Vn.totalFeeRevenueVnd() + "," + reportMay10Vn.receiptCount() + ",");
    }

    private long submitRevisionAndFee(Long pid, int revNo, BigDecimal unitPrice, String chargeState, Instant confirmedAt) {
        return transactionTemplate.execute(st -> {
            Long revId = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.product_revisions(
                        product_id, revision_no, provenance, listed_unit_price, quantity, return_allowed, delivery_options, content_snapshot
                    ) VALUES (?, ?, 'UC83', ?, 1, true, '["CARRIER"]'::jsonb, '{}'::jsonb)
                    RETURNING revision_id
                    """, Long.class, pid, revNo, unitPrice);
            jdbcTemplate.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'IMAGE', 'p/i', repeat('a',64), 100, 10, 0)", revId);
            jdbcTemplate.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'VIDEO', 'p/v', repeat('a',64), 100, 10, 1)", revId);
            jdbcTemplate.update("UPDATE og_compat.product_revisions SET state='SUBMITTED', submitted_at=CURRENT_TIMESTAMP WHERE revision_id=?", revId);
            jdbcTemplate.update("UPDATE og_compat.products SET status='PENDING', current_revision_id=? WHERE product_id=?", revId, pid);
            Long decId = jdbcTemplate.queryForObject(
                    "INSERT INTO og_compat.product_moderation_decisions(product_id, revision_id, reviewer_id, decision, product_version, command_key) VALUES (?, ?, ?, 'APPROVED', (SELECT version FROM og_compat.products WHERE product_id=?), ?) RETURNING decision_id",
                    Long.class, pid, revId, ktvId, pid, "PR2_REV_MD_" + UUID.randomUUID()
            );
            Long assessId = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.listing_fee_assessments(
                        product_id, revision_id, decision_id, policy_id, listed_total, computed_fee, cumulative_before, amount_due, command_key
                    ) SELECT ?, ?, ?, policy_id, 1, 0, 0, 0, ? FROM og_compat.listing_fee_policies WHERE effective_until IS NULL LIMIT 1
                    RETURNING assessment_id
                    """, Long.class, pid, revId, decId, "PR2_REV_A_" + UUID.randomUUID());
            BigDecimal due = jdbcTemplate.queryForObject(
                    "SELECT amount_due FROM og_compat.listing_fee_assessments WHERE assessment_id = ?",
                    BigDecimal.class, assessId
            );
            UUID chargeId = UUID.randomUUID();
            jdbcTemplate.update(
                    "INSERT INTO og_compat.listing_fee_charges(charge_id, assessment_id, amount, state, command_key) VALUES (?, ?, ?, ?, ?)",
                    chargeId, assessId, due, "CONFIRMED".equals(chargeState) ? "PENDING" : chargeState, "PR2_REV_C_" + UUID.randomUUID()
            );
            if ("CONFIRMED".equals(chargeState) && confirmedAt != null) {
                jdbcTemplate.update(
                        "INSERT INTO og_compat.listing_fee_receipts(receipt_id, charge_id, provider, provider_transaction_id, amount, confirmed_at) VALUES (?, ?, 'BANK_TRANSFER_MOCK', ?, ?, ?)",
                        UUID.randomUUID(), chargeId, "PR2_REV_R_" + UUID.randomUUID(), due, Timestamp.from(confirmedAt)
                );
            }
            return due != null ? due.longValue() : 0L;
        });
    }

    @Test
    @DisplayName("3. UC80 Item Demand: separate Search/Interaction/Purchase rankings, 0-count in Least, multi-category counted once")
    void uc80_itemDemand_separateMetricsZeroCountAndMultiCategoryDedup() throws Exception {
        String catAlpha = "PR2_Dem_Alpha_" + UUID.randomUUID().toString().substring(0, 6);
        String catBeta = "PR2_Dem_Beta_" + UUID.randomUUID().toString().substring(0, 6);
        Long catAlphaId = createCategory(catAlpha);
        Long catBetaId = createCategory(catBeta);

        Instant now = Instant.now();
        LocalDate todayVn = LocalDate.now(java.time.ZoneId.of("Asia/Ho_Chi_Minh"));
        Instant baseTs = now.minusSeconds(300);
        Long pMultiSearchTop = createActiveProduct(sellerId, catAlphaId, "PR2 MultiCat SearchTop", new BigDecimal("100000"), baseTs);
        // Attach pMultiSearchTop to BOTH Alpha and Beta categories
        jdbcTemplate.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", pMultiSearchTop, catBetaId);

        Long pViewTop = createActiveProduct(sellerId, catAlphaId, "PR2 ViewTop", new BigDecimal("120000"), baseTs);
        Long pBuyTop = createActiveProduct(sellerId, catBetaId, "PR2 BuyTop", new BigDecimal("150000"), baseTs);
        Long pZero = createActiveProduct(sellerId, catAlphaId, "PR2 ZeroItem", new BigDecimal("80000"), baseTs);

        Instant evTs = now.minusSeconds(60);
        // Search: pMultiSearchTop=5, pBuyTop=2, pViewTop=1, pZero=0
        insertEvents(pMultiSearchTop, "SEARCH", 5, evTs);
        insertEvents(pBuyTop, "SEARCH", 2, evTs);
        insertEvents(pViewTop, "SEARCH", 1, evTs);

        // View (Interaction): pViewTop=6, pBuyTop=2, pMultiSearchTop=1, pZero=0
        insertEvents(pViewTop, "VIEW", 6, evTs);
        insertEvents(pBuyTop, "VIEW", 2, evTs);
        insertEvents(pMultiSearchTop, "VIEW", 1, evTs);

        // Purchase (confirmed paid orders): pBuyTop=4, pViewTop=1, pMultiSearchTop=0, pZero=0
        insertPaidOrderItem(pBuyTop, 4, new BigDecimal("600000"), evTs);
        insertPaidOrderItem(pViewTop, 1, new BigDecimal("120000"), evTs);

        Instant cutoff = Instant.now().plusSeconds(60);
        var report = adminDashboardService.getItemDemandReport(
                todayVn.minusDays(1), todayVn, "Asia/Ho_Chi_Minh",
                List.of(catAlpha, catBeta), 10, cutoff
        );

        // Distinct rankings per metric!
        assertThat(report.mostSearched().getFirst().productId()).isEqualTo(pMultiSearchTop);
        assertThat(report.mostSearched().getFirst().searchCount()).isEqualTo(5L); // NOT 10 (no multi-category duplication!)
        assertThat(report.mostSearched()).extracting("productId").containsOnlyOnce(pMultiSearchTop);

        assertThat(report.mostInteracted().getFirst().productId()).isEqualTo(pViewTop);
        assertThat(report.mostInteracted().getFirst().interactionCount()).isEqualTo(6L);

        assertThat(report.mostPurchased().getFirst().productId()).isEqualTo(pBuyTop);
        assertThat(report.mostPurchased().getFirst().purchaseCount()).isEqualTo(4L);

        // 0-count product included in Least group
        assertThat(report.leastSearched()).anyMatch(r -> r.productId() == pZero && r.searchCount() == 0L);
        assertThat(report.leastPurchased()).anyMatch(r -> r.productId() == pZero && r.purchaseCount() == 0L);

        // Live CatalogController search & view endpoints record real interaction_events
        mockMvc.perform(get("/api/v1/products/{id}", pZero)
                        .with(jwt().jwt(t -> t.subject(String.valueOf(buyerId))).authorities(new SimpleGrantedAuthority("ROLE_BUYER"))))
                .andExpect(status().isOk());
        Integer liveViews = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM og_compat.interaction_events WHERE product_id = ? AND event_type = 'VIEW'",
                Integer.class, pZero);
        assertThat(liveViews).isGreaterThanOrEqualTo(1);
    }

    @Test
    @DisplayName("3b. UC80 SOLD products: in-period SOLD keeps exact purchase count/rank (no multi-cat dup), out-of-period SOLD excluded, ACTIVE 0-count preserved")
    void uc80_soldProductsInPeriodIncluded_outOfPeriodExcluded_activeZeroPreserved() throws Exception {
        String catAlpha = "PR2_SoldA_" + UUID.randomUUID().toString().substring(0, 6);
        String catBeta = "PR2_SoldB_" + UUID.randomUUID().toString().substring(0, 6);
        Long catAlphaId = createCategory(catAlpha);
        Long catBetaId = createCategory(catBeta);

        Instant now = Instant.now();
        LocalDate todayVn = LocalDate.now(java.time.ZoneId.of("Asia/Ho_Chi_Minh"));
        Instant createdEarlier = now.minus(java.time.Duration.ofDays(10));

        // 1. Multi-category product (catAlpha + catBeta) that will transition ACTIVE -> SOLD after full qty=5 is consumed
        Long pSoldInPeriod = createActiveProduct(sellerId, catAlphaId, "UC80 Sold In Period", new BigDecimal("110000"), createdEarlier);
        jdbcTemplate.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", pSoldInPeriod, catBetaId);

        // 2. ACTIVE runner-up with qty=2 purchased in period
        Long pActiveRunnerUp = createActiveProduct(sellerId, catAlphaId, "UC80 Active RunnerUp", new BigDecimal("120000"), createdEarlier);

        // 3. ACTIVE 0-purchase product
        Long pActiveZero = createActiveProduct(sellerId, catAlphaId, "UC80 Active Zero", new BigDecimal("90000"), createdEarlier);

        // Create PAID_HELD orders (reservation FUNDED, NOT yet CONSUMED -> pSoldInPeriod is still ACTIVE!)
        Instant paidAt = now.minusSeconds(30);
        Long soldOrderId = insertPaidHeldOrderWithoutConsuming(pSoldInPeriod, 5, paidAt);
        insertPaidHeldOrderWithoutConsuming(pActiveRunnerUp, 2, paidAt);

        String statusBefore = jdbcTemplate.queryForObject("SELECT status FROM og_compat.products WHERE product_id = ?", String.class, pSoldInPeriod);
        assertThat(statusBefore).isEqualTo("ACTIVE");

        Instant cutoff = Instant.now().plusSeconds(120);
        // Query while pSoldInPeriod is still ACTIVE
        var reportWhileActive = adminDashboardService.getItemDemandReport(
                todayVn, todayVn, "Asia/Ho_Chi_Minh", List.of(catAlpha, catBeta), 10, cutoff);
        assertThat(reportWhileActive.mostPurchased()).hasSize(2);
        assertThat(reportWhileActive.mostPurchased().get(0).productId()).isEqualTo(pSoldInPeriod);
        assertThat(reportWhileActive.mostPurchased().get(0).purchaseCount()).isEqualTo(5L);
        assertThat(reportWhileActive.mostPurchased().get(1).productId()).isEqualTo(pActiveRunnerUp);
        assertThat(reportWhileActive.mostPurchased().get(1).purchaseCount()).isEqualTo(2L);

        // Legitimately transition pSoldInPeriod from ACTIVE -> SOLD via SELLER_CONFIRMED + reservation CONSUMED
        transactionTemplate.executeWithoutResult(st -> {
            jdbcTemplate.update("UPDATE og_compat.orders SET status = 'SELLER_CONFIRMED' WHERE order_id = ?", soldOrderId);
            jdbcTemplate.update("""
                    UPDATE og_compat.inventory_reservations
                    SET state = 'CONSUMED'
                    WHERE order_item_id IN (SELECT order_item_id FROM og_compat.order_items WHERE order_id = ?)
                    """, soldOrderId);
        });
        String statusAfter = jdbcTemplate.queryForObject("SELECT status FROM og_compat.products WHERE product_id = ?", String.class, pSoldInPeriod);
        assertThat(statusAfter).isEqualTo("SOLD");

        // Re-query same period, filters, and cutoffAt -> pSoldInPeriod MUST keep exact count=5, rank #1, and appear only once!
        var reportAfterSold = adminDashboardService.getItemDemandReport(
                todayVn, todayVn, "Asia/Ho_Chi_Minh", List.of(catAlpha, catBeta), 10, cutoff);
        assertThat(reportAfterSold.mostPurchased()).hasSize(2);
        assertThat(reportAfterSold.mostPurchased()).extracting("productId").containsExactly(pSoldInPeriod, pActiveRunnerUp);
        assertThat(reportAfterSold.mostPurchased().get(0).purchaseCount()).isEqualTo(5L);
        assertThat(reportAfterSold.mostPurchased().get(1).purchaseCount()).isEqualTo(2L);

        // Search & Interaction rankings remain independent (only ACTIVE products)
        assertThat(reportAfterSold.leastSearched()).extracting("productId").doesNotContain(pSoldInPeriod);
        assertThat(reportAfterSold.leastInteracted()).extracting("productId").doesNotContain(pSoldInPeriod);

        // ACTIVE 0-purchase product remains in leastPurchased
        assertThat(reportAfterSold.leastPurchased()).anyMatch(r -> r.productId() == pActiveZero && r.purchaseCount() == 0L);

        // Out-of-period check: query [todayVn - 5d, todayVn - 2d] -> SOLD product has NO in-period purchases so MUST be excluded,
        // while ACTIVE 0-count product created 10 days ago MUST still appear in leastPurchased!
        var outOfPeriodReport = adminDashboardService.getItemDemandReport(
                todayVn.minusDays(5), todayVn.minusDays(2), "Asia/Ho_Chi_Minh", List.of(catAlpha, catBeta), 10, cutoff);
        assertThat(outOfPeriodReport.mostPurchased()).isEmpty();
        assertThat(outOfPeriodReport.leastPurchased()).extracting("productId").doesNotContain(pSoldInPeriod);
        assertThat(outOfPeriodReport.leastPurchased()).anyMatch(r -> r.productId() == pActiveZero && r.purchaseCount() == 0L);

        // HTTP API & CSV parity check for the in-period report (same productId, purchaseCount, and rank order)
        mockMvc.perform(get("/api/v1/admin/dashboard/item-demand-report")
                        .param("fromDate", todayVn.toString())
                        .param("toDate", todayVn.toString())
                        .param("timezone", "Asia/Ho_Chi_Minh")
                        .param("categories", catAlpha, catBeta)
                        .param("limit", "10")
                        .param("cutoffAt", cutoff.toString())
                        .with(jwt().jwt(t -> t.subject(String.valueOf(adminId))).authorities(new SimpleGrantedAuthority("ROLE_ADMIN"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mostPurchased[0].productId").value(pSoldInPeriod))
                .andExpect(jsonPath("$.mostPurchased[0].purchaseCount").value(5))
                .andExpect(jsonPath("$.mostPurchased[1].productId").value(pActiveRunnerUp))
                .andExpect(jsonPath("$.mostPurchased[1].purchaseCount").value(2));

        byte[] csvBytes = mockMvc.perform(get("/api/v1/admin/dashboard/export/searches")
                        .param("fromDate", todayVn.toString())
                        .param("toDate", todayVn.toString())
                        .param("timezone", "Asia/Ho_Chi_Minh")
                        .param("categories", catAlpha, catBeta)
                        .param("limit", "10")
                        .param("cutoffAt", cutoff.toString())
                        .with(jwt().jwt(t -> t.subject(String.valueOf(adminId))).authorities(new SimpleGrantedAuthority("ROLE_ADMIN"))))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();
        String csv = new String(csvBytes, 3, csvBytes.length - 3, StandardCharsets.UTF_8);
        String soldCsvLine = "NHIỀU NHẤT,MUA," + pSoldInPeriod + ",";
        String runnerCsvLine = "NHIỀU NHẤT,MUA," + pActiveRunnerUp + ",";
        assertThat(csv).contains(soldCsvLine);
        assertThat(csv).contains(runnerCsvLine);
        assertThat(csv.indexOf(soldCsvLine)).isLessThan(csv.indexOf(runnerCsvLine));
    }

    private Long insertPaidHeldOrderWithoutConsuming(Long productId, int qty, Instant paidAt) {
        return transactionTemplate.execute(st -> {
            BigDecimal unitPrice = jdbcTemplate.queryForObject(
                    "SELECT listed_price FROM og_compat.products WHERE product_id = ?",
                    BigDecimal.class, productId);
            BigDecimal totalAmount = unitPrice.multiply(BigDecimal.valueOf(qty));
            UUID gid = UUID.randomUUID();
            Instant dueAt = paidAt.plusSeconds(3600);
            jdbcTemplate.update("""
                    INSERT INTO og_compat.checkout_groups(group_id, buyer_id, command_key, request_digest, address_snapshot, delivery_method, payment_method, expected_total, created_at, payment_due_at)
                    VALUES (?, ?, ?, repeat('a', 64), '{"recipient_name":"Buyer","phone_number":"0900000000","province":"P","district":"D","ward":"W","detail_address":"A"}'::jsonb, 'SELF_PICKUP', 'BANK_TRANSFER_MOCK', ?, ?, ?)
                    """, gid, buyerId, "PR2_CG_" + UUID.randomUUID(), totalAmount, Timestamp.from(paidAt), Timestamp.from(dueAt));
            Long orderId = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.orders(
                        checkout_group_id, group_id, buyer_id, seller_id,
                        subtotal, shipping_fee, total_amount, buyer_system_fee, seller_system_fee, seller_proceeds,
                        shipping_recipient_name, shipping_phone_number, shipping_province, shipping_district, shipping_ward, shipping_detail_address,
                        payment_due_at, workflow_model, return_allowed, delivery_method, handover_day, voucher_discount_amount,
                        created_at
                    ) VALUES (
                        ?, ?, ?, ?,
                        ?, 0, ?, 0, 0, ?,
                        'Buyer', '0900000000', 'P', 'D', 'W', 'A',
                        ?, 'UC83', true, 'SELF_PICKUP', CURRENT_DATE, 0,
                        ?
                    ) RETURNING order_id
                    """, Long.class, gid, gid, buyerId, sellerId, totalAmount, totalAmount, totalAmount,
                    Timestamp.from(dueAt), Timestamp.from(paidAt));
            Long revId = jdbcTemplate.queryForObject("SELECT current_revision_id FROM og_compat.products WHERE product_id = ?", Long.class, productId);
            Long itemId = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.order_items(
                        order_id, product_id, product_title, quantity, listed_price, agreed_price,
                        buyer_system_fee, seller_system_fee, buyer_line_total, seller_line_proceeds,
                        workflow_model, product_revision_id, return_allowed, voucher_allocation
                    ) VALUES (?, ?, 'Item', ?, ?, ?, 0, 0, ?, ?, 'UC83', ?, true, 0)
                    RETURNING order_item_id
                    """, Long.class, orderId, productId, qty, unitPrice, unitPrice, totalAmount, totalAmount, revId);
            UUID resId = UUID.randomUUID();
            jdbcTemplate.update("""
                    INSERT INTO og_compat.inventory_reservations(reservation_id, order_item_id, product_id, quantity, expires_at, command_key)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """, resId, itemId, productId, qty, Timestamp.from(dueAt), "PR2_RES_" + UUID.randomUUID());
            UUID intentId = UUID.randomUUID();
            jdbcTemplate.update("""
                    INSERT INTO og_compat.payment_intents(intent_id, purpose, group_id, expected_amount, payment_method, deadline, command_key)
                    VALUES (?, 'CHECKOUT_GROUP', ?, ?, 'BANK_TRANSFER_MOCK', ?, ?)
                    """, intentId, gid, totalAmount, Timestamp.from(dueAt), "PR2_PI_" + UUID.randomUUID());
            Long attId = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.payment_attempts(intent_id, txn_ref, amount, provider)
                    VALUES (?, ?, ?, 'BANK_TRANSFER_MOCK') RETURNING attempt_id
                    """, Long.class, intentId, "PR2_TXN_" + UUID.randomUUID(), totalAmount);
            UUID confId = UUID.randomUUID();
            jdbcTemplate.update("""
                    INSERT INTO og_compat.payment_confirmations(confirmation_id, intent_id, attempt_id, provider, provider_transaction_id, amount)
                    VALUES (?, ?, ?, 'BANK_TRANSFER_MOCK', ?, ?)
                    """, confId, intentId, attId, "PR2_PROV_" + UUID.randomUUID(), totalAmount);
            UUID allocId = UUID.randomUUID();
            jdbcTemplate.update("""
                    INSERT INTO og_compat.payment_allocations(allocation_id, intent_id, confirmation_id, order_id, amount)
                    VALUES (?, ?, ?, ?, ?)
                    """, allocId, intentId, confId, orderId, totalAmount);
            jdbcTemplate.update("""
                    UPDATE og_compat.orders SET status = 'PAID_HELD',
                        paid_confirmed_at = (SELECT confirmed_at FROM og_compat.payment_confirmations WHERE confirmation_id = ?),
                        seller_accept_due_at = (SELECT confirmed_at + INTERVAL '2 days' FROM og_compat.payment_confirmations WHERE confirmation_id = ?)
                    WHERE order_id = ?
                    """, confId, confId, orderId);
            jdbcTemplate.update("UPDATE og_compat.inventory_reservations SET state = 'FUNDED' WHERE reservation_id = ?", resId);
            jdbcTemplate.update("UPDATE og_compat.checkout_groups SET state = 'PAID' WHERE group_id = ?", gid);
            return orderId;
        });
    }

    private void insertEvents(Long productId, String type, int count, Instant at) {
        for (int i = 0; i < count; i++) {
            jdbcTemplate.update(
                    "INSERT INTO og_compat.interaction_events(event_id, user_id, event_type, product_id, query_text, occurred_at, source_key) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    UUID.randomUUID(), buyerId, type, productId, "SEARCH".equals(type) ? "vintage" : null,
                    Timestamp.from(at.plusSeconds(i)), "PR2_EV_" + type + "_" + productId + "_" + UUID.randomUUID()
            );
        }
    }

    private record OrderLineSpec(Long productId, int qty) {}

    private Long insertPaidOrderItem(Long productId, int qty, BigDecimal ignoredTotal, Instant paidAt) {
        return insertPaidOrderItems(List.of(new OrderLineSpec(productId, qty)), paidAt);
    }

    private Long insertPaidOrderItems(List<OrderLineSpec> lines, Instant paidAt) {
        return transactionTemplate.execute(st -> {
            BigDecimal totalAmount = BigDecimal.ZERO;
            for (OrderLineSpec line : lines) {
                BigDecimal unitPrice = jdbcTemplate.queryForObject(
                        "SELECT listed_price FROM og_compat.products WHERE product_id = ?",
                        BigDecimal.class, line.productId());
                totalAmount = totalAmount.add(unitPrice.multiply(BigDecimal.valueOf(line.qty())));
            }
            UUID gid = UUID.randomUUID();
            Instant dueAt = paidAt.plusSeconds(3600);
            jdbcTemplate.update("""
                    INSERT INTO og_compat.checkout_groups(group_id, buyer_id, command_key, request_digest, address_snapshot, delivery_method, payment_method, expected_total, created_at, payment_due_at)
                    VALUES (?, ?, ?, repeat('a', 64), '{"recipient_name":"Buyer","phone_number":"0900000000","province":"P","district":"D","ward":"W","detail_address":"A"}'::jsonb, 'SELF_PICKUP', 'BANK_TRANSFER_MOCK', ?, ?, ?)
                    """, gid, buyerId, "PR2_CG_" + UUID.randomUUID(), totalAmount, Timestamp.from(paidAt), Timestamp.from(dueAt));
            Long orderId = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.orders(
                        checkout_group_id, group_id, buyer_id, seller_id,
                        subtotal, shipping_fee, total_amount, buyer_system_fee, seller_system_fee, seller_proceeds,
                        shipping_recipient_name, shipping_phone_number, shipping_province, shipping_district, shipping_ward, shipping_detail_address,
                        payment_due_at, workflow_model, return_allowed, delivery_method, handover_day, voucher_discount_amount,
                        created_at
                    ) VALUES (
                        ?, ?, ?, ?,
                        ?, 0, ?, 0, 0, ?,
                        'Buyer', '0900000000', 'P', 'D', 'W', 'A',
                        ?, 'UC83', true, 'SELF_PICKUP', CURRENT_DATE, 0,
                        ?
                    ) RETURNING order_id
                    """, Long.class, gid, gid, buyerId, sellerId, totalAmount, totalAmount, totalAmount,
                    Timestamp.from(dueAt), Timestamp.from(paidAt));
            List<UUID> resIds = new java.util.ArrayList<>();
            for (OrderLineSpec line : lines) {
                Long revId = jdbcTemplate.queryForObject("SELECT current_revision_id FROM og_compat.products WHERE product_id = ?", Long.class, line.productId());
                BigDecimal unitPrice = jdbcTemplate.queryForObject("SELECT listed_price FROM og_compat.products WHERE product_id = ?", BigDecimal.class, line.productId());
                BigDecimal lineTotal = unitPrice.multiply(BigDecimal.valueOf(line.qty()));
                Long itemId = jdbcTemplate.queryForObject("""
                        INSERT INTO og_compat.order_items(
                            order_id, product_id, product_title, quantity, listed_price, agreed_price,
                            buyer_system_fee, seller_system_fee, buyer_line_total, seller_line_proceeds,
                            workflow_model, product_revision_id, return_allowed, voucher_allocation
                        ) VALUES (?, ?, 'Item', ?, ?, ?, 0, 0, ?, ?, 'UC83', ?, true, 0)
                        RETURNING order_item_id
                        """, Long.class, orderId, line.productId(), line.qty(), unitPrice, unitPrice, lineTotal, lineTotal, revId);
                UUID resId = UUID.randomUUID();
                jdbcTemplate.update("""
                        INSERT INTO og_compat.inventory_reservations(reservation_id, order_item_id, product_id, quantity, expires_at, command_key)
                        VALUES (?, ?, ?, ?, ?, ?)
                        """, resId, itemId, line.productId(), line.qty(), Timestamp.from(dueAt), "PR2_RES_" + UUID.randomUUID());
                resIds.add(resId);
            }
            UUID intentId = UUID.randomUUID();
            jdbcTemplate.update("""
                    INSERT INTO og_compat.payment_intents(intent_id, purpose, group_id, expected_amount, payment_method, deadline, command_key)
                    VALUES (?, 'CHECKOUT_GROUP', ?, ?, 'BANK_TRANSFER_MOCK', ?, ?)
                    """, intentId, gid, totalAmount, Timestamp.from(dueAt), "PR2_PI_" + UUID.randomUUID());
            Long attId = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.payment_attempts(intent_id, txn_ref, amount, provider)
                    VALUES (?, ?, ?, 'BANK_TRANSFER_MOCK') RETURNING attempt_id
                    """, Long.class, intentId, "PR2_TXN_" + UUID.randomUUID(), totalAmount);
            UUID confId = UUID.randomUUID();
            jdbcTemplate.update("""
                    INSERT INTO og_compat.payment_confirmations(confirmation_id, intent_id, attempt_id, provider, provider_transaction_id, amount)
                    VALUES (?, ?, ?, 'BANK_TRANSFER_MOCK', ?, ?)
                    """, confId, intentId, attId, "PR2_PROV_" + UUID.randomUUID(), totalAmount);
            UUID allocId = UUID.randomUUID();
            jdbcTemplate.update("""
                    INSERT INTO og_compat.payment_allocations(allocation_id, intent_id, confirmation_id, order_id, amount)
                    VALUES (?, ?, ?, ?, ?)
                    """, allocId, intentId, confId, orderId, totalAmount);
            jdbcTemplate.update("""
                    UPDATE og_compat.orders SET status = 'PAID_HELD',
                        paid_confirmed_at = (SELECT confirmed_at FROM og_compat.payment_confirmations WHERE confirmation_id = ?),
                        seller_accept_due_at = (SELECT confirmed_at + INTERVAL '2 days' FROM og_compat.payment_confirmations WHERE confirmation_id = ?)
                    WHERE order_id = ?
                    """, confId, confId, orderId);
            for (UUID resId : resIds) {
                jdbcTemplate.update("UPDATE og_compat.inventory_reservations SET state = 'FUNDED' WHERE reservation_id = ?", resId);
            }
            jdbcTemplate.update("UPDATE og_compat.checkout_groups SET state = 'PAID' WHERE group_id = ?", gid);
            jdbcTemplate.update("UPDATE og_compat.orders SET status = 'SELLER_CONFIRMED' WHERE order_id = ?", orderId);
            for (UUID resId : resIds) {
                jdbcTemplate.update("UPDATE og_compat.inventory_reservations SET state = 'CONSUMED' WHERE reservation_id = ?", resId);
            }
            Long shipId = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.shipments(order_id, carrier, status, workflow_model, delivery_method, fee_snapshot, fee_payer, initiated_at)
                    VALUES (?, 'SELF_PICKUP', 'PENDING', 'UC83', 'SELF_PICKUP', 0, 'BUYER', ?) RETURNING shipment_id
                    """, Long.class, orderId, Timestamp.from(paidAt));
            jdbcTemplate.update("""
                    INSERT INTO og_compat.handover_confirmations(confirmation_id, shipment_id, party, user_id, outcome, confirmed_at, command_key)
                    VALUES (?, ?, 'BUYER', ?, 'SUCCESS', ?, ?),
                           (?, ?, 'SELLER', ?, 'SUCCESS', ?, ?)
                    """, UUID.randomUUID(), shipId, buyerId, Timestamp.from(paidAt), "PR2_HCB_" + UUID.randomUUID(),
                    UUID.randomUUID(), shipId, sellerId, Timestamp.from(paidAt), "PR2_HCS_" + UUID.randomUUID());
            jdbcTemplate.queryForObject("SELECT og_confirm_direct_handover(?)", Boolean.class, shipId);
            return orderId;
        });
    }

    @Test
    @DisplayName("4. UC81 Returns & Complaints: 2-round case counted once, multi-category order matches either & counts once in total, open separated")
    void uc81_returnsAndComplaints_multiCategoryDedupAndOutcomeClassification() throws Exception {
        String catA = "PR2_RetA_" + UUID.randomUUID().toString().substring(0, 6);
        String catB = "PR2_RetB_" + UUID.randomUUID().toString().substring(0, 6);
        Long catAId = createCategory(catA);
        Long catBId = createCategory(catB);

        Instant ts = Instant.now().minusSeconds(120);
        LocalDate todayVn = LocalDate.now(java.time.ZoneId.of("Asia/Ho_Chi_Minh"));
        Long pA = createActiveProduct(sellerId, catAId, "PR2 Ret Prod A", new BigDecimal("100000"), ts.minusSeconds(300));
        Long pB = createActiveProduct(sellerId, catBId, "PR2 Ret Prod B", new BigDecimal("100000"), ts.minusSeconds(300));

        // Multi-category order containing BOTH pA (catA) and pB (catB)
        Long multiOrderId = insertPaidOrderItems(List.of(new OrderLineSpec(pA, 1), new OrderLineSpec(pB, 1)), ts.minusSeconds(60));

        // Case 1: 2-round RETURN case (Round 1: SELLER_DECLINED + APPROVE_RETURN, Round 2: FULL_GOODS_REFUND) on multiOrderId
        Long caseRefund = insertReturnCase(multiOrderId, ts);
        Long r1Refund = insertOpenRound(caseRefund, 1, "RETURN_APPROVAL", null);
        insertDecision(r1Refund, sellerId, "SELLER_DECLINED", false);
        insertDecision(r1Refund, ktvId, "APPROVE_RETURN", true);
        confirmReturnShipment(multiOrderId, caseRefund);
        Long r2Refund = insertOpenRound(caseRefund, 2, "POST_RETURN_RESOLUTION", null);
        insertDecision(r2Refund, ktvId, "FULL_GOODS_REFUND", true);

        // Case 2: EXEMPT_GOODS_REFUND on catA order
        Long orderA2 = insertPaidOrderItem(pA, 1, new BigDecimal("100000"), ts.minusSeconds(60));
        Long caseExempt = insertReturnCase(orderA2, ts);
        Long r1Exempt = insertOpenRound(caseExempt, 1, "RETURN_APPROVAL", null);
        insertDecision(r1Exempt, ktvId, "APPROVE_RETURN", true);
        confirmReturnShipment(orderA2, caseExempt);
        Long r2Exempt = insertOpenRound(caseExempt, 2, "POST_RETURN_RESOLUTION", Instant.now());
        insertDecision(r2Exempt, ktvId, "EXEMPT_GOODS_REFUND", true);

        // Case 3: Open RETURN case (not closed) on catA order
        Long orderA3 = insertPaidOrderItem(pA, 1, new BigDecimal("100000"), ts.minusSeconds(60));
        insertReturnCase(orderA3, ts);

        // Case 4: SYSTEM_ISSUE confirmed via real SystemIssueGovernanceService
        var sysCreated = systemIssueGovernanceService.createSystemIssue(buyerId,
                new com.oldbutgold.shop.modules.trustsafety.application.ReturnCaseDtos.CreateSystemIssueRequest(
                        null, null, null, null, "PR2 System Issue for UC81 report test",
                        List.of(), "PR2_SYS_" + UUID.randomUUID()
                ));
        systemIssueGovernanceService.decideSystemIssue(ktvId, false, sysCreated.caseId(),
                new com.oldbutgold.shop.modules.trustsafety.application.ReturnCaseDtos.SystemIssueDecisionRequest(
                        "CONFIRM_ISSUE", "PR2 confirmed system issue", null, null, "PR2_SYS_DEC_" + UUID.randomUUID()
                ));

        Instant cutoff = Instant.now().plusSeconds(60);

        // Filter by catA -> sees caseRefund + caseExempt (2 resolved) + 1 open
        var repA = adminDashboardService.getReturnsReport(
                todayVn.minusDays(1), todayVn, "Asia/Ho_Chi_Minh", "ALL", List.of(catA), cutoff);
        assertThat(repA.totalResolvedCases()).isEqualTo(2L);
        assertThat(repA.returnRefundedCount()).isEqualTo(1L);
        assertThat(repA.returnExemptNoRefundCount()).isEqualTo(1L);
        assertThat(repA.openPendingCount()).isEqualTo(1L);

        // Filter by catB -> sees caseRefund (1 resolved, 0 open)
        var repB = adminDashboardService.getReturnsReport(
                todayVn.minusDays(1), todayVn, "Asia/Ho_Chi_Minh", "ALL", List.of(catB), cutoff);
        assertThat(repB.totalResolvedCases()).isEqualTo(1L);
        assertThat(repB.returnRefundedCount()).isEqualTo(1L);

        // Select BOTH catA & catB -> caseRefund counted ONLY ONCE in totalResolvedCases (= 2, NOT 3!)
        var repBoth = adminDashboardService.getReturnsReport(
                todayVn.minusDays(1), todayVn, "Asia/Ho_Chi_Minh", "ALL", List.of(catA, catB), cutoff);
        assertThat(repBoth.totalResolvedCases()).isEqualTo(2L);
        assertThat(repBoth.returnRefundedCount()).isEqualTo(1L);
        assertThat(repBoth.returnExemptNoRefundCount()).isEqualTo(1L);
        assertThat(repBoth.openPendingCount()).isEqualTo(1L);
        assertThat(repBoth.multiCategoryBreakdownNote()).isNotBlank();

        // System issue filter sees our confirmed system issue
        var repSys = adminDashboardService.getReturnsReport(
                todayVn.minusDays(1), todayVn, "Asia/Ho_Chi_Minh", "SYSTEM_ISSUE", null, cutoff);
        assertThat(repSys.systemIssueConfirmedCount()).isGreaterThanOrEqualTo(1L);
    }

    private Long insertReturnCase(Long orderId, Instant createdAt) {
        return jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.cases(order_id, case_type, state, created_by, description, created_at, command_key)
                VALUES (?, 'RETURN', 'OPEN', ?, 'PR2 Return', ?, ?) RETURNING case_id
                """, Long.class, orderId, buyerId, Timestamp.from(createdAt), "PR2_RC_" + UUID.randomUUID());
    }

    private void confirmReturnShipment(Long orderId, Long caseId) {
        transactionTemplate.executeWithoutResult(st -> {
            Instant now = Instant.now();
            Long retShipId = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.shipments(order_id, return_case_id, leg, carrier, status, workflow_model, delivery_method, fee_snapshot, fee_payer, initiated_at)
                    VALUES (?, ?, 'RETURN', 'SELF_PICKUP', 'PENDING', 'UC83', 'SELF_PICKUP', 0, 'BUYER', ?) RETURNING shipment_id
                    """, Long.class, orderId, caseId, Timestamp.from(now));
            jdbcTemplate.update("""
                    INSERT INTO og_compat.handover_confirmations(confirmation_id, shipment_id, party, user_id, outcome, confirmed_at, command_key)
                    VALUES (?, ?, 'BUYER', ?, 'SUCCESS', ?, ?),
                           (?, ?, 'SELLER', ?, 'SUCCESS', ?, ?)
                    """, UUID.randomUUID(), retShipId, buyerId, Timestamp.from(now), "PR2_RHCB_" + UUID.randomUUID(),
                    UUID.randomUUID(), retShipId, sellerId, Timestamp.from(now), "PR2_RHCS_" + UUID.randomUUID());
            jdbcTemplate.queryForObject("SELECT og_confirm_direct_handover(?)", Boolean.class, retShipId);
        });
    }

    private Long insertOpenRound(Long caseId, int roundNo, String stage, Instant validDamageRequestAt) {
        return jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.case_rounds(case_id, round_no, stage, state, valid_damage_request_at)
                VALUES (?, ?, ?, 'OPEN', ?) RETURNING round_id
                """, Long.class, caseId, roundNo, stage, validDamageRequestAt != null ? Timestamp.from(validDamageRequestAt) : null);
    }

    private void insertDecision(Long roundId, Long reviewerId, String outcome, boolean isFinal) {
        jdbcTemplate.update("""
                INSERT INTO og_compat.case_decisions(round_id, reviewed_by, outcome, is_final, reason, command_key)
                VALUES (?, ?, ?, ?, 'PR2 decision', ?)
                """, roundId, reviewerId, outcome, isFinal, "PR2_DEC_" + UUID.randomUUID());
    }

    @Test
    @DisplayName("6. HTTP RBAC: Admin allowed (200), Buyer/Seller/KTV forbidden (403), unauthenticated unauthorized (401)")
    void rbac_adminAllowed_nonAdminForbidden_unauthenticatedRejected() throws Exception {
        List<String> endpoints = List.of(
                "/api/v1/admin/dashboard/users-report",
                "/api/v1/admin/dashboard/revenue-report",
                "/api/v1/admin/dashboard/item-demand-report",
                "/api/v1/admin/dashboard/returns-report",
                "/api/v1/admin/dashboard/export/users",
                "/api/v1/admin/dashboard/export/revenue",
                "/api/v1/admin/dashboard/export/searches",
                "/api/v1/admin/dashboard/export/returns"
        );

        for (String ep : endpoints) {
            mockMvc.perform(get(ep)).andExpect(status().isUnauthorized());

            mockMvc.perform(get(ep).with(jwt().jwt(t -> t.subject(String.valueOf(buyerId))).authorities(new SimpleGrantedAuthority("ROLE_BUYER"))))
                    .andExpect(status().isForbidden());
            mockMvc.perform(get(ep).with(jwt().jwt(t -> t.subject(String.valueOf(sellerId))).authorities(new SimpleGrantedAuthority("ROLE_SELLER"))))
                    .andExpect(status().isForbidden());
            mockMvc.perform(get(ep).with(jwt().jwt(t -> t.subject(String.valueOf(ktvId))).authorities(new SimpleGrantedAuthority("ROLE_KTV"))))
                    .andExpect(status().isForbidden());

            mockMvc.perform(get(ep).with(jwt().jwt(t -> t.subject(String.valueOf(adminId))).authorities(new SimpleGrantedAuthority("ROLE_ADMIN"))))
                    .andExpect(status().isOk());
        }
    }
}

