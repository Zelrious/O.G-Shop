package com.oldbutgold.shop.modules.commerce.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.postgresql.ds.PGSimpleDataSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.YearMonth;
import java.time.ZonedDateTime;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * True multi-stage Flyway upgrade test on an isolated PostgreSQL 17 database:
 *   Stage 1: Migrate V1 -> V67 (NO V68 table or trigger exists yet!) and seed real pre-V68 fixtures.
 *   Stage 2: Upgrade V67 -> V68 (runs V68 backfill on populated pre-V68 rows) + create post-V68 trigger transitions.
 *   Stage 3: Upgrade V68 -> V69 (classifies V68_BACKFILL vs TRIGGER_UPDATE without altering V68 checksum).
 *   Stage 4: Evaluate Seller KPI for all upgrade scenarios (reliable history, missing history -> NEEDS_RECONCILIATION,
 *            late open currently ACTIVE, V68_BACKFILL detection, post-V68 trigger preservation, and pre-existing grant
 *            ledger preservation without auto-clawback).
 *
 * Opt-in via OGSHOP_UPGRADE_TEST_DB_URL pointing to a dedicated empty/isolated test DB (never dev/prod).
 */
@EnabledIfEnvironmentVariable(named = "OGSHOP_UPGRADE_TEST_DB_URL", matches = ".+")
@DisplayName("Row 63 True Pre-V68 -> V68 -> V69 Flyway Upgrade & Reconciliation Test on PostgreSQL")
class Row63PreV68UpgradeReconciliationPostgresTest {

    private static final Logger log = LoggerFactory.getLogger(Row63PreV68UpgradeReconciliationPostgresTest.class);

    @Test
    @DisplayName("Pre-V68 fixtures -> upgrade V67->V68 -> post-V68 transitions -> upgrade V68->V69 -> verify all reconstruction & reconciliation cases")
    void preV68Fixtures_upgradeThroughV68AndV69_reconstructsEvidenceAndFlagsReconciliation() {
        String url = System.getenv("OGSHOP_UPGRADE_TEST_DB_URL");
        if (url == null || !url.matches("jdbc:postgresql://(127\\.0\\.0\\.1|localhost):[0-9]+/ogshop_upgrade_v67_test")) {
            throw new IllegalStateException("Dedicated isolated upgrade test DB (ogshop_upgrade_v67_test) required, got: " + url);
        }
        String user = System.getenv("OGSHOP_TEST_DB_USER");
        String password = System.getenv("OGSHOP_TEST_DB_PASSWORD");

        PGSimpleDataSource ds = new PGSimpleDataSource();
        ds.setURL(url);
        ds.setUser(user);
        ds.setPassword(password);
        ds.setCurrentSchema("og_compat,public");

        // =====================================================================
        // STAGE 1: Migrate strictly to V67 (V68 product_status_history DOES NOT EXIST)
        // =====================================================================
        Flyway.configure()
                .dataSource(ds)
                .defaultSchema("public")
                .locations("classpath:db/migration")
                .target("67")
                .load()
                .migrate();

        JdbcTemplate jdbc = new JdbcTemplate(ds);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
        Boolean hasHistoryAtV67 = jdbc.queryForObject(
                "SELECT to_regclass('public.product_status_history') IS NOT NULL", Boolean.class);
        assertThat(hasHistoryAtV67).isFalse();

        Long buyerId = createUser(jdbc, "upg_buyer");
        Long ktvId = createUser(jdbc, "upg_ktv");
        Long adminId = createUser(jdbc, "upg_admin");
        grantRole(jdbc, buyerId, "BUYER");
        grantRole(jdbc, ktvId, "KTV");
        grantRole(jdbc, adminId, "ADMIN");
        Long categoryId = jdbc.queryForObject("SELECT min(category_id) FROM og_compat.categories", Long.class);

        YearMonth oldCycle = YearMonth.of(2026, 10);
        Instant oldCutoff = SellerKpiRewardService.officialCutoffForCycle(oldCycle); // 2026-11-01T00:00:00+07:00
        Instant dec02 = ZonedDateTime.of(2026, 12, 2, 9, 0, 0, 0, SellerKpiRewardService.VN_ZONE).toInstant();
        Instant approved7mAgo = oldCutoff.atZone(SellerKpiRewardService.VN_ZONE).minusMonths(7).toInstant();
        Instant inOldWindow = oldCutoff.minus(Duration.ofDays(10));

        // --- Seller A (Pre-V68): 4 valid fee-paid listings + 5th open at cutoff, HIDDEN AFTER cutoff & BEFORE V68 WITH audit_logs proof ---
        Long sellerA = createEligibleSellerBase(jdbc, tx, buyerId, ktvId, categoryId, approved7mAgo, inOldWindow, 4);
        Long fifthA = createManualV27FeePaidListing(jdbc, tx, ktvId, categoryId, sellerA,
                oldCutoff.minus(Duration.ofDays(5)),
                oldCutoff.minus(Duration.ofDays(4)),
                oldCutoff.minus(Duration.ofDays(3)));
        Instant hideTimeA = oldCutoff.plus(Duration.ofDays(3));
        jdbc.update("UPDATE public.products SET status = 'HIDDEN', updated_at = ? WHERE product_id = ?",
                Timestamp.from(hideTimeA), fifthA);
        jdbc.update("""
                INSERT INTO og_compat.audit_logs(user_id, action, entity_type, entity_id, old_values, new_values, created_at)
                VALUES (?, 'HIDE_PRODUCT', 'PRODUCT', ?, '{"status":"ACTIVE"}'::jsonb, '{"status":"HIDDEN"}'::jsonb, ?)
                """, sellerA, fifthA, Timestamp.from(hideTimeA));

        // --- Seller B (Pre-V68): 4 valid fee-paid listings + 5th open at cutoff, HIDDEN BEFORE V68 WITHOUT any audit_logs/history ---
        Long sellerB = createEligibleSellerBase(jdbc, tx, buyerId, ktvId, categoryId, approved7mAgo, inOldWindow, 4);
        Long fifthB = createManualV27FeePaidListing(jdbc, tx, ktvId, categoryId, sellerB,
                oldCutoff.minus(Duration.ofDays(5)),
                oldCutoff.minus(Duration.ofDays(4)),
                oldCutoff.minus(Duration.ofDays(3)));
        jdbc.update("UPDATE public.products SET status = 'HIDDEN', updated_at = ? WHERE product_id = ?",
                Timestamp.from(oldCutoff.plus(Duration.ofDays(2))), fifthB);

        // --- Seller C (Pre-V68): 4 valid listings + 5th created BEFORE cutoff, fee receipt confirmed AFTER cutoff, currently ACTIVE at V68 ---
        Long sellerC = createEligibleSellerBase(jdbc, tx, buyerId, ktvId, categoryId, approved7mAgo, inOldWindow, 4);
        createManualV27FeePaidListing(jdbc, tx, ktvId, categoryId, sellerC,
                oldCutoff.minus(Duration.ofDays(5)),
                oldCutoff.minus(Duration.ofDays(1)),
                oldCutoff.plus(Duration.ofHours(6))); // opened AFTER cutoff, currently ACTIVE

        // --- Seller D (Pre-V68): 4 valid listings + 5th legacy approved before cutoff, NO fee assessment, NO audit/order, currently ACTIVE at V68 ---
        Long sellerD = createEligibleSellerBase(jdbc, tx, buyerId, ktvId, categoryId, approved7mAgo, inOldWindow, 4);
        Long fifthD = tx.execute(st -> {
            Long pid = jdbc.queryForObject("""
                    INSERT INTO og_compat.products(
                        seller_id, category_id, title, description, listed_price, condition,
                        workflow_model, quantity_total, return_allowed, delivery_options,
                        status, created_at, updated_at
                    ) VALUES (
                        ?, ?, 'Pre-V68 Legacy Ambiguous Open', 'Desc', 100000.00, 'GOOD',
                        'LEGACY_V14', 1, true, '["SELF_PICKUP"]'::jsonb,
                        'ACTIVE', ?, ?
                    ) RETURNING product_id
                    """, Long.class, sellerD, categoryId,
                    Timestamp.from(oldCutoff.minus(Duration.ofDays(5))),
                    Timestamp.from(oldCutoff.plus(Duration.ofDays(2))));
            jdbc.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", pid, categoryId);
            jdbc.update("""
                    INSERT INTO og_compat.product_revisions(product_id, revision_no, provenance, state, listed_unit_price, quantity, content_snapshot, created_at)
                    VALUES (?, 1, 'LEGACY_MIGRATION', 'LEGACY', 100000.00, 1, '{}'::jsonb, ?)
                    """, pid, Timestamp.from(oldCutoff.minus(Duration.ofDays(5))));
            jdbc.update("""
                    INSERT INTO og_compat.product_moderation_decisions(product_id, reviewer_id, decision, product_version, command_key, created_at, decision_content_revision)
                    VALUES (?, ?, 'APPROVED', 0, ?, ?, 1)
                    """, pid, ktvId, "UPG_D_MOD_" + UUID.randomUUID(), Timestamp.from(oldCutoff.minus(Duration.ofDays(4))));
            return pid;
        });

        // --- Seller E (Pre-V68): Already granted 10,000 coins in V67 with ambiguous 5th listing -> ledger MUST stay untouched! ---
        Long sellerE = createEligibleSellerBase(jdbc, tx, buyerId, ktvId, categoryId, approved7mAgo, inOldWindow, 4);
        Long fifthE = createManualV27FeePaidListing(jdbc, tx, ktvId, categoryId, sellerE,
                oldCutoff.minus(Duration.ofDays(5)),
                oldCutoff.minus(Duration.ofDays(4)),
                oldCutoff.minus(Duration.ofDays(3)));
        jdbc.update("UPDATE public.products SET status = 'HIDDEN', updated_at = ? WHERE product_id = ?",
                Timestamp.from(oldCutoff.plus(Duration.ofDays(2))), fifthE);

        UUID evalEId = UUID.randomUUID();
        UUID grantEId = UUID.randomUUID();
        UUID ledgerEId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO public.seller_kpi_cycle_cutoffs(program_code, seller_id, cycle_month, timezone, cutoff_at)
                VALUES ('SELLER_KPI_MONTHLY', ?, '2026-10', 'Asia/Ho_Chi_Minh', ?)
                """, sellerE, Timestamp.from(oldCutoff));
        jdbc.update("""
                INSERT INTO public.seller_kpi_evaluations(
                    evaluation_id, program_code, seller_id, cycle_month, policy_version, timezone,
                    window_start_at, cutoff_at, seller_approved_at, tenure_months_met,
                    approved_listings_count, completed_orders_2m, delivered_orders_2m,
                    returned_orders_2m, return_rate_percent, verified_reports_2m,
                    eligible, reward_coins, failure_reasons, evidence_snapshot, status, evaluated_at, approved_by, approved_at
                ) VALUES (
                    ?, 'SELLER_KPI_MONTHLY', ?, '2026-10', 'SELLER_KPI_V1', 'Asia/Ho_Chi_Minh',
                    ?, ?, ?, true,
                    5, 3, 3,
                    0, 0.0000, 0,
                    true, 10000, '[]'::jsonb, '{}'::jsonb, 'APPROVED_GRANTED', ?, ?, ?
                )
                """, evalEId, sellerE,
                Timestamp.from(oldCutoff.atZone(SellerKpiRewardService.VN_ZONE).minusMonths(2).toInstant()),
                Timestamp.from(oldCutoff), Timestamp.from(approved7mAgo),
                Timestamp.from(oldCutoff.plusSeconds(60)), ktvId, Timestamp.from(oldCutoff.plusSeconds(120)));
        jdbc.update("INSERT INTO og_compat.reward_accounts(user_id) VALUES (?) ON CONFLICT DO NOTHING", sellerE);
        jdbc.update("""
                INSERT INTO og_compat.reward_ledger(entry_id, user_id, entry_type, points_delta, actor_id, reason, created_at, command_key)
                VALUES (?, ?, 'CREDIT_SELLER_KPI', 10000, ?, 'Thưởng hoạt động người bán', ?, ?)
                """, ledgerEId, sellerE, ktvId, Timestamp.from(oldCutoff.plusSeconds(120)),
                "SELLER_KPI:GRANT:SELLER_KPI_MONTHLY:" + sellerE + ":2026-10");
        jdbc.update("""
                INSERT INTO public.seller_kpi_reward_grants(
                    grant_id, evaluation_id, program_code, seller_id, cycle_month, policy_version,
                    granted_amount, clawed_back_amount, unrecovered_amount, wallet_label,
                    ledger_entry_id, approved_by, approval_note, status, granted_at
                ) VALUES (?, ?, 'SELLER_KPI_MONTHLY', ?, '2026-10', 'SELLER_KPI_V1',
                          10000, 0, 0, 'Thưởng hoạt động người bán', ?, ?, 'Pre-V68 grant', 'GRANTED', ?)
                """, grantEId, evalEId, sellerE, ledgerEId, ktvId, Timestamp.from(oldCutoff.plusSeconds(120)));

        // --- Seller G (Pre-V68): 4 valid listings + 5th opened Oct 20, HIDDEN Oct 28 (before cutoff), RE-OPENED Nov 2 (after cutoff) ---
        // Old cycle (2026-10) MUST count 4 (INELIGIBLE); next cycle (2026-11) MUST count 5 (PENDING_APPROVAL)!
        Long sellerG = createEligibleSellerBase(jdbc, tx, buyerId, ktvId, categoryId, approved7mAgo, inOldWindow, 4);
        Long fifthG = createManualV27FeePaidListing(jdbc, tx, ktvId, categoryId, sellerG,
                oldCutoff.minus(Duration.ofDays(12)),
                oldCutoff.minus(Duration.ofDays(11)),
                oldCutoff.minus(Duration.ofDays(10))); // Oct 22 ACTIVE
        Instant hideTimeG = oldCutoff.minus(Duration.ofDays(3)); // Oct 29 HIDDEN (before cutoff!)
        Instant reopenTimeG = oldCutoff.plus(Duration.ofDays(2)); // Nov 3 ACTIVE (after cutoff!)
        jdbc.update("UPDATE public.products SET status = 'HIDDEN', updated_at = ? WHERE product_id = ?",
                Timestamp.from(hideTimeG), fifthG);
        jdbc.update("""
                INSERT INTO og_compat.audit_logs(user_id, action, entity_type, entity_id, old_values, new_values, created_at)
                VALUES (?, 'HIDE_PRODUCT', 'PRODUCT', ?, '{"status":"ACTIVE"}'::jsonb, '{"status":"HIDDEN"}'::jsonb, ?)
                """, sellerG, fifthG, Timestamp.from(hideTimeG));
        jdbc.update("UPDATE public.products SET status = 'ACTIVE', updated_at = ? WHERE product_id = ?",
                Timestamp.from(reopenTimeG), fifthG);
        jdbc.update("""
                INSERT INTO og_compat.audit_logs(user_id, action, entity_type, entity_id, old_values, new_values, created_at)
                VALUES (?, 'REOPEN_PRODUCT', 'PRODUCT', ?, '{"status":"HIDDEN"}'::jsonb, '{"status":"ACTIVE"}'::jsonb, ?)
                """, sellerG, fifthG, Timestamp.from(reopenTimeG));

        // --- Seller H (Pre-V68): Reverse order — opened Oct 20, HIDDEN Oct 25, RE-OPENED Oct 29 (ALL BEFORE cutoff) -> old cycle counts 5! ---
        Long sellerH = createEligibleSellerBase(jdbc, tx, buyerId, ktvId, categoryId, approved7mAgo, inOldWindow, 4);
        Long fifthH = createManualV27FeePaidListing(jdbc, tx, ktvId, categoryId, sellerH,
                oldCutoff.minus(Duration.ofDays(12)),
                oldCutoff.minus(Duration.ofDays(11)),
                oldCutoff.minus(Duration.ofDays(10)));
        Instant hideTimeH = oldCutoff.minus(Duration.ofDays(6)); // Oct 26 HIDDEN
        Instant reopenTimeH = oldCutoff.minus(Duration.ofDays(2)); // Oct 30 ACTIVE (before cutoff!)
        jdbc.update("UPDATE public.products SET status = 'HIDDEN', updated_at = ? WHERE product_id = ?",
                Timestamp.from(hideTimeH), fifthH);
        jdbc.update("""
                INSERT INTO og_compat.audit_logs(user_id, action, entity_type, entity_id, old_values, new_values, created_at)
                VALUES (?, 'HIDE_PRODUCT', 'PRODUCT', ?, '{"status":"ACTIVE"}'::jsonb, '{"status":"HIDDEN"}'::jsonb, ?)
                """, sellerH, fifthH, Timestamp.from(hideTimeH));
        jdbc.update("UPDATE public.products SET status = 'ACTIVE', updated_at = ? WHERE product_id = ?",
                Timestamp.from(reopenTimeH), fifthH);
        jdbc.update("""
                INSERT INTO og_compat.audit_logs(user_id, action, entity_type, entity_id, old_values, new_values, created_at)
                VALUES (?, 'REOPEN_PRODUCT', 'PRODUCT', ?, '{"status":"HIDDEN"}'::jsonb, '{"status":"ACTIVE"}'::jsonb, ?)
                """, sellerH, fifthH, Timestamp.from(reopenTimeH));

        // =====================================================================
        // STAGE 2: Upgrade V67 -> V68 (triggers V68 backfill on Seller A..H!)
        // =====================================================================
        Flyway.configure()
                .dataSource(ds)
                .defaultSchema("public")
                .locations("classpath:db/migration")
                .target("68")
                .load()
                .migrate();

        // Create Seller F AFTER V68 is installed (genuine trigger transitions PENDING -> ACTIVE -> HIDDEN)
        Long sellerF = createEligibleSellerBase(jdbc, tx, buyerId, ktvId, categoryId, approved7mAgo, inOldWindow, 4);
        Long fifthF = createManualV27FeePaidListing(jdbc, tx, ktvId, categoryId, sellerF,
                oldCutoff.minus(Duration.ofDays(5)),
                oldCutoff.minus(Duration.ofDays(4)),
                oldCutoff.minus(Duration.ofDays(3)));
        jdbc.update("UPDATE public.products SET status = 'HIDDEN', updated_at = ? WHERE product_id = ?",
                Timestamp.from(oldCutoff.plus(Duration.ofDays(4))), fifthF);

        // Create V68 PENDING_APPROVAL rows at EXACT officialCutoff BEFORE V69/V70!
        // - v68EvalB for Seller B (ambiguous 5th listing -> must become NEEDS_RECONCILIATION, old row blocked & superseded)
        // - v68EvalF for Seller F (valid 5 listings -> re-eval still eligible, old row blocked & superseded, ONLY new row approvable)
        UUID v68EvalB = insertLegacyV68PendingEval(jdbc, sellerB, oldCutoff, approved7mAgo);
        UUID v68EvalF = insertLegacyV68PendingEval(jdbc, sellerF, oldCutoff, approved7mAgo);

        // =====================================================================
        // STAGE 3: Upgrade V68 -> V69 -> V70 (provenance + evaluation_rule_version)
        // =====================================================================
        Flyway.configure()
                .dataSource(ds)
                .defaultSchema("public")
                .locations("classpath:db/migration")
                .target("70")
                .load()
                .migrate();

        // Verify V69 provenance classification:
        String fifthDSource = jdbc.queryForObject(
                "SELECT source FROM public.product_status_history WHERE product_id = ? ORDER BY history_id ASC LIMIT 1",
                String.class, fifthD);
        assertThat(fifthDSource).isEqualTo("V68_BACKFILL");

        Integer fifthFTriggerUpdates = jdbc.queryForObject(
                "SELECT count(*) FROM public.product_status_history WHERE product_id = ? AND source = 'TRIGGER_UPDATE'",
                Integer.class, fifthF);
        assertThat(fifthFTriggerUpdates).isGreaterThanOrEqualTo(2);

        // =====================================================================
        // STAGE 4: Run SellerKpiRewardService on ALL upgraded sellers (A..H)
        // =====================================================================
        ObjectMapper mapper = new ObjectMapper().registerModule(new JavaTimeModule());
        SellerKpiRewardService service = new SellerKpiRewardService(
                jdbc, mapper, Clock.fixed(dec02, SellerKpiRewardService.VN_ZONE),
                "SELLER_KPI_MONTHLY", "SELLER_KPI_V1", 10_000L, true, true);

        // BEFORE re-evaluation: BOTH V68 PENDING_APPROVAL rows at exact officialCutoff MUST be BLOCKED immediately!
        assertThatThrownBy(() -> service.approveAndGrant(v68EvalB, ktvId, "Should block stale V68 eval B"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("LEGACY_PRE_V69");
        assertThatThrownBy(() -> service.approveAndGrant(v68EvalF, ktvId, "Should block stale V68 eval F"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("LEGACY_PRE_V69");
        assertThat(service.getWalletBalance(sellerB)).isZero();
        assertThat(service.getWalletBalance(sellerF)).isZero();

        // Run monthly batch job -> MUST NOT skip Seller B or Seller F despite existing V68 PENDING_APPROVAL at officialCutoff!
        service.runMonthlyEvaluationBatch(oldCycle, null);

        // Seller A: pre-V68 hidden AFTER cutoff WITH audit_logs proof -> counts 5, PENDING_APPROVAL!
        var resA = service.listEvaluations("2026-10", "PENDING_APPROVAL", sellerA);
        assertThat(resA).hasSize(1);
        assertThat(resA.getFirst().approvedListingsCount()).isEqualTo(5);

        // Seller B: V68 PENDING_APPROVAL superseded by new NEEDS_RECONCILIATION; BOTH old & new blocked from grant!
        var resBList = service.listEvaluations("2026-10", "NEEDS_RECONCILIATION", sellerB);
        assertThat(resBList).hasSize(1);
        assertThat(resBList.getFirst().approvedListingsCount()).isEqualTo(4);
        Map<String, Object> oldRowB = jdbc.queryForMap(
                "SELECT status, superseded_by_evaluation_id FROM public.seller_kpi_evaluations WHERE evaluation_id = ?", v68EvalB);
        assertThat(oldRowB.get("status")).isEqualTo("SUPERSEDED");
        assertThat(oldRowB.get("superseded_by_evaluation_id")).isEqualTo(resBList.getFirst().evaluationId());
        assertThatThrownBy(() -> service.approveAndGrant(v68EvalB, ktvId, "Blocked superseded"))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> service.approveAndGrant(resBList.getFirst().evaluationId(), ktvId, "Blocked recon"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("NEEDS_RECONCILIATION");
        assertThat(service.getWalletBalance(sellerB)).isZero();

        // Seller C: pre-V68 created before cutoff, fee receipt confirmed AFTER cutoff, currently ACTIVE -> counts 4, INELIGIBLE!
        var resCList = service.listEvaluations("2026-10", "INELIGIBLE", sellerC);
        assertThat(resCList).hasSize(1);
        assertThat(resCList.getFirst().approvedListingsCount()).isEqualTo(4);

        // Seller D: pre-V68 legacy approved before cutoff, V68_BACKFILL ACTIVE without open proof -> counts 4 + NEEDS_RECONCILIATION!
        var resDList = service.listEvaluations("2026-10", "NEEDS_RECONCILIATION", sellerD);
        assertThat(resDList).hasSize(1);
        assertThat(resDList.getFirst().approvedListingsCount()).isEqualTo(4);

        // Seller E: pre-existing V67 grant -> ledger untouched (balance still 10,000, 1 ledger row), grant flagged reconciliation_required=true, NO auto-clawback!
        var resEList = service.listEvaluations("2026-10", "NEEDS_RECONCILIATION", sellerE);
        assertThat(resEList).hasSize(1);
        assertThat(service.getWalletBalance(sellerE)).isEqualTo(10_000L);
        Integer ledgerCountE = jdbc.queryForObject(
                "SELECT count(*) FROM public.reward_ledger WHERE user_id = ?", Integer.class, sellerE);
        assertThat(ledgerCountE).isEqualTo(1);
        Map<String, Object> grantE = jdbc.queryForMap(
                "SELECT reconciliation_required, status FROM public.seller_kpi_reward_grants WHERE grant_id = ?", grantEId);
        assertThat(grantE.get("reconciliation_required")).isEqualTo(true);
        assertThat(grantE.get("status")).isEqualTo("GRANTED");

        // Seller F: V68 PENDING_APPROVAL superseded by new V2_LISTING_TIMELINE PENDING_APPROVAL; old blocked, ONLY new approvable ONCE!
        var resFList = service.listEvaluations("2026-10", "PENDING_APPROVAL", sellerF);
        assertThat(resFList).hasSize(1);
        UUID newEvalF = resFList.getFirst().evaluationId();
        assertThat(newEvalF).isNotEqualTo(v68EvalF);
        Map<String, Object> oldRowF = jdbc.queryForMap(
                "SELECT status, superseded_by_evaluation_id FROM public.seller_kpi_evaluations WHERE evaluation_id = ?", v68EvalF);
        assertThat(oldRowF.get("status")).isEqualTo("SUPERSEDED");
        assertThat(oldRowF.get("superseded_by_evaluation_id")).isEqualTo(newEvalF);
        assertThatThrownBy(() -> service.approveAndGrant(v68EvalF, ktvId, "Old V68 still blocked"))
                .isInstanceOf(IllegalStateException.class);
        var grantF = service.approveAndGrant(newEvalF, ktvId, "Approved new V2 eval");
        assertThat(grantF.grantedAmount()).isEqualTo(10_000L);
        assertThat(service.getWalletBalance(sellerF)).isEqualTo(10_000L);

        // Seller G (Fix #2): hidden Oct 29 (before cutoff), re-opened Nov 3 (after cutoff) -> Oct counts 4 (INELIGIBLE), Nov counts 5 (PENDING_APPROVAL)!
        var resGOld = service.listEvaluations("2026-10", "INELIGIBLE", sellerG);
        assertThat(resGOld).hasSize(1);
        assertThat(resGOld.getFirst().approvedListingsCount()).isEqualTo(4);
        var resGNext = service.evaluateAndPersist(sellerG, YearMonth.of(2026, 11), null);
        assertThat(resGNext.approvedListingsCount()).isEqualTo(5);
        assertThat(resGNext.eligible()).isTrue();
        assertThat(resGNext.status()).isEqualTo("PENDING_APPROVAL");

        // Seller H (Fix #2 reverse): hidden Oct 26, re-opened Oct 30 (before cutoff) -> Oct counts 5 (PENDING_APPROVAL)!
        var resHOld = service.listEvaluations("2026-10", "PENDING_APPROVAL", sellerH);
        assertThat(resHOld).hasSize(1);
        assertThat(resHOld.getFirst().approvedListingsCount()).isEqualTo(5);

        log.info("ROW63_PREV68_UPGRADE_EVIDENCE: A=5/PENDING B=4/{} C=4/INELIGIBLE D=4/RECON E=RECON/bal={} F=5/GRANTED(10000) G_oct={}/G_nov={} H_oct={}",
                resBList.getFirst().status(),
                service.getWalletBalance(sellerE),
                resGOld.getFirst().approvedListingsCount(),
                resGNext.approvedListingsCount(),
                resHOld.getFirst().approvedListingsCount());
    }

    private UUID insertLegacyV68PendingEval(JdbcTemplate jdbc, Long sellerId, Instant officialCutoff, Instant approvedAt) {
        UUID evalId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO public.seller_kpi_cycle_cutoffs(program_code, seller_id, cycle_month, timezone, cutoff_at)
                VALUES ('SELLER_KPI_MONTHLY', ?, '2026-10', 'Asia/Ho_Chi_Minh', ?)
                ON CONFLICT DO NOTHING
                """, sellerId, Timestamp.from(officialCutoff));
        jdbc.update("""
                INSERT INTO public.seller_kpi_evaluations(
                    evaluation_id, program_code, seller_id, cycle_month, policy_version, timezone,
                    window_start_at, cutoff_at, seller_approved_at, tenure_months_met,
                    approved_listings_count, completed_orders_2m, delivered_orders_2m,
                    returned_orders_2m, return_rate_percent, verified_reports_2m,
                    eligible, reward_coins, failure_reasons, evidence_snapshot, status, evaluated_at
                ) VALUES (
                    ?, 'SELLER_KPI_MONTHLY', ?, '2026-10', 'SELLER_KPI_V1', 'Asia/Ho_Chi_Minh',
                    ?, ?, ?, true,
                    5, 3, 3,
                    0, 0.0000, 0,
                    true, 10000, '[]'::jsonb, '{}'::jsonb, 'PENDING_APPROVAL', ?
                )
                """, evalId, sellerId,
                Timestamp.from(officialCutoff.atZone(SellerKpiRewardService.VN_ZONE).minusMonths(2).toInstant()),
                Timestamp.from(officialCutoff),
                Timestamp.from(approvedAt),
                Timestamp.from(officialCutoff.plusSeconds(60)));
        return evalId;
    }

    private Long createUser(JdbcTemplate jdbc, String prefix) {
        return jdbc.queryForObject(
                "INSERT INTO og_compat.users(email, password_hash, full_name, status) VALUES (?, 'fixture_pass', ?, 'ACTIVE') RETURNING user_id",
                Long.class,
                prefix + "_" + UUID.randomUUID() + "@example.test",
                "User " + prefix
        );
    }

    private void grantRole(JdbcTemplate jdbc, Long userId, String roleName) {
        jdbc.update("""
                INSERT INTO og_compat.user_roles(user_id, role_id)
                SELECT ?, role_id FROM og_compat.roles WHERE role_name = ?
                ON CONFLICT DO NOTHING
                """, userId, roleName);
    }

    private Long createEligibleSellerBase(
            JdbcTemplate jdbc, TransactionTemplate tx, Long buyerId, Long ktvId, Long categoryId,
            Instant approvedAt, Instant inWindow, int validListingsCount
    ) {
        Long sid = createUser(jdbc, "upg_seller");
        grantRole(jdbc, sid, "BUYER");
        grantRole(jdbc, sid, "SELLER");
        jdbc.update("""
                INSERT INTO og_compat.seller_verifications(user_id, verification_method, status, submitted_at, reviewed_at, verified_by)
                VALUES (?, 'MANUAL_ID_DOCUMENT', 'VERIFIED', ?, ?, ?)
                """, sid, Timestamp.from(approvedAt.minusSeconds(60)), Timestamp.from(approvedAt), ktvId);

        Instant listTime = approvedAt.plusSeconds(3600);
        for (int i = 0; i < validListingsCount; i++) {
            createManualV27FeePaidListing(jdbc, tx, ktvId, categoryId, sid, listTime, listTime.plusSeconds(60), listTime.plusSeconds(120));
        }
        for (int i = 0; i < 3; i++) {
            jdbc.update("""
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
                    """, UUID.randomUUID(), buyerId, sid, Timestamp.from(inWindow), Timestamp.from(inWindow.plusSeconds(3600)));
        }
        return sid;
    }

    private Long createManualV27FeePaidListing(
            JdbcTemplate jdbc, TransactionTemplate tx, Long ktvId, Long categoryId, Long sellerId,
            Instant createdAt, Instant approvedAt, Instant publishedAt
    ) {
        return tx.execute(st -> {
            Long pid = jdbc.queryForObject("""
                    INSERT INTO og_compat.products(
                        seller_id, category_id, title, description, listed_price, condition,
                        workflow_model, quantity_total, return_allowed, delivery_options,
                        status, created_at, updated_at
                    ) VALUES (
                        ?, ?, ?, 'Desc', 100000.00, 'GOOD',
                        'LEGACY_V14', 1, true, '["SELF_PICKUP"]'::jsonb,
                        'PENDING', ?, ?
                    ) RETURNING product_id
                    """, Long.class, sellerId, categoryId, "UPG V27 " + UUID.randomUUID(),
                    Timestamp.from(createdAt), Timestamp.from(createdAt));
            jdbc.update("UPDATE public.products SET manual_listing_fee_required = true WHERE product_id = ?", pid);
            jdbc.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", pid, categoryId);

            Long revId = jdbc.queryForObject("""
                    INSERT INTO og_compat.product_revisions(
                        product_id, revision_no, provenance, state, listed_unit_price, quantity,
                        content_snapshot, created_at, submitted_at
                    ) VALUES (
                        ?, 1, 'MANUAL_V27', 'SUBMITTED', 100000.00, 1,
                        '{"contentRevision":1,"version":0,"title":"V27","description":"Desc","media":[]}'::jsonb,
                        ?, ?
                    ) RETURNING revision_id
                    """, Long.class, pid, Timestamp.from(createdAt), Timestamp.from(createdAt));
            jdbc.update("UPDATE public.products SET current_revision_id = ? WHERE product_id = ?", revId, pid);

            Long policyId = jdbc.queryForObject("""
                    SELECT policy_id FROM og_compat.listing_fee_policies
                    WHERE effective_from <= CURRENT_TIMESTAMP
                      AND (effective_until IS NULL OR effective_until > CURRENT_TIMESTAMP)
                    LIMIT 1
                    """, Long.class);

            Long decisionId = jdbc.queryForObject("""
                    INSERT INTO og_compat.product_moderation_decisions(
                        product_id, reviewer_id, decision, product_version, command_key,
                        created_at, decision_content_revision, revision_id
                    ) VALUES (?, ?, 'APPROVED', 0, ?, ?, 1, ?) RETURNING decision_id
                    """, Long.class, pid, ktvId, "UPG_DEC_" + UUID.randomUUID(), Timestamp.from(approvedAt), revId);

            Long assessmentId = jdbc.queryForObject("""
                    INSERT INTO og_compat.listing_fee_assessments(
                        product_id, revision_id, decision_id, policy_id,
                        listed_total, computed_fee, cumulative_before, amount_due, assessed_at, command_key
                    ) VALUES (?, ?, ?, ?, 100000.00, 0, 0, 0, ?, ?) RETURNING assessment_id
                    """, Long.class, pid, revId, decisionId, policyId, Timestamp.from(approvedAt), "UPG_ASSESS_" + UUID.randomUUID());

            BigDecimal amountDue = jdbc.queryForObject(
                    "SELECT amount_due FROM og_compat.listing_fee_assessments WHERE assessment_id = ?",
                    BigDecimal.class, assessmentId);

            if (amountDue != null && amountDue.signum() > 0) {
                jdbc.update("UPDATE public.products SET status = 'APPROVED_AWAITING_FEE', updated_at = ? WHERE product_id = ?",
                        Timestamp.from(approvedAt), pid);
                UUID chargeId = UUID.randomUUID();
                jdbc.update("""
                        INSERT INTO og_compat.listing_fee_charges(charge_id, assessment_id, amount, state, created_at, command_key)
                        VALUES (?, ?, ?, 'PENDING', ?, ?)
                        """, chargeId, assessmentId, amountDue, Timestamp.from(approvedAt), "UPG_CHG_" + UUID.randomUUID());
                jdbc.update("""
                        INSERT INTO og_compat.listing_fee_receipts(receipt_id, charge_id, provider, provider_transaction_id, amount, confirmed_at)
                        VALUES (?, ?, 'MOCK_GATEWAY', ?, ?, ?)
                        """, UUID.randomUUID(), chargeId, "UPG_TXN_" + UUID.randomUUID(), amountDue, Timestamp.from(publishedAt));
                jdbc.update("UPDATE og_compat.listing_fee_charges SET state = 'CONFIRMED' WHERE charge_id = ?", chargeId);
            }

            jdbc.update("UPDATE public.products SET status = 'ACTIVE', public_revision_id = ?, updated_at = ? WHERE product_id = ?",
                    revId, Timestamp.from(publishedAt), pid);
            return pid;
        });
    }
}

