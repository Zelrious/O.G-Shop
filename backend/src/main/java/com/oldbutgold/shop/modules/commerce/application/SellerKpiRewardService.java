package com.oldbutgold.shop.modules.commerce.application;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.commerce.application.SellerKpiRewardDtos.ClawbackResult;
import com.oldbutgold.shop.modules.commerce.application.SellerKpiRewardDtos.EvaluationQueueItem;
import com.oldbutgold.shop.modules.commerce.application.SellerKpiRewardDtos.EvaluationResult;
import com.oldbutgold.shop.modules.commerce.application.SellerKpiRewardDtos.GrantResult;
import com.oldbutgold.shop.modules.commerce.application.SellerKpiRewardDtos.MetricCheck;
import com.oldbutgold.shop.modules.commerce.application.SellerKpiRewardDtos.MonthlyBatchEvaluationResult;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Optional;
import java.util.UUID;

@Service
public class SellerKpiRewardService {

    public static final String TIMEZONE_ID = "Asia/Ho_Chi_Minh";
    public static final ZoneId VN_ZONE = ZoneId.of(TIMEZONE_ID);
    public static final String WALLET_LABEL = "Thưởng hoạt động người bán";
    public static final String ENTRY_CREDIT_SELLER_KPI = "CREDIT_SELLER_KPI";
    public static final String ENTRY_DEBIT_SELLER_KPI = "DEBIT_SELLER_KPI";

    public static final int MIN_TENURE_MONTHS = 6;
    public static final int MIN_APPROVED_LISTINGS = 5;
    public static final int MIN_COMPLETED_ORDERS_2M = 1;
    public static final int MIN_DELIVERED_ORDERS_FOR_RETURN_RATE = 3;
    public static final BigDecimal MAX_RETURN_RATE_PERCENT = new BigDecimal("20.00");
    public static final int MAX_VERIFIED_REPORTS_2M = 5;
    public static final long MONTHLY_CAP_COINS = 10_000L;
    public static final String CURRENT_EVALUATION_RULE_VERSION = "V2_LISTING_TIMELINE";

    private static final Logger log = LoggerFactory.getLogger(SellerKpiRewardService.class);

    private final JdbcTemplate jdbcTemplate;
    private final ObjectMapper objectMapper;
    private final Clock clock;
    private final String programCode;
    private final String policyVersion;
    private final long monthlyRewardCoins;
    private final boolean grantEnabled;
    private final boolean clawbackEnabled;
    private ObjectProvider<SellerKpiRewardService> selfProvider;

    @Autowired
    public SellerKpiRewardService(
            JdbcTemplate jdbcTemplate,
            ObjectMapper objectMapper,
            Clock clock,
            @Value("${app.rewards.seller-kpi.program-code:SELLER_KPI_MONTHLY}") String programCode,
            @Value("${app.rewards.seller-kpi.policy-version:SELLER_KPI_V1}") String policyVersion,
            @Value("${app.rewards.seller-kpi.monthly-reward-coins:10000}") long monthlyRewardCoins,
            @Value("${app.rewards.seller-kpi.grant-enabled:false}") boolean grantEnabled,
            @Value("${app.rewards.seller-kpi.clawback-enabled:false}") boolean clawbackEnabled,
            ObjectProvider<SellerKpiRewardService> selfProvider) {
        this.jdbcTemplate = jdbcTemplate;
        this.objectMapper = objectMapper;
        this.clock = clock;
        this.programCode = programCode;
        this.policyVersion = policyVersion;
        this.monthlyRewardCoins = Math.min(monthlyRewardCoins, MONTHLY_CAP_COINS);
        this.grantEnabled = grantEnabled;
        this.clawbackEnabled = clawbackEnabled;
        this.selfProvider = selfProvider;
    }

    public SellerKpiRewardService(
            JdbcTemplate jdbcTemplate,
            ObjectMapper objectMapper,
            Clock clock,
            String programCode,
            String policyVersion,
            long monthlyRewardCoins,
            boolean grantEnabled,
            boolean clawbackEnabled) {
        this(jdbcTemplate, objectMapper, clock, programCode, policyVersion, monthlyRewardCoins, grantEnabled,
                clawbackEnabled, null);
    }

    /**
     * Canonical official end-of-month boundary for a cycle in Asia/Ho_Chi_Minh:
     * start of next month (00:00:00+07:00), used as an exclusive upper bound [windowStartAt, officialCutoff)
     * so every microsecond up to the last day 23:59:59.999999+07:00 is included and 00:00:00+07:00 of the
     * next month is excluded with zero gap or double-counting across months.
     */
    public static Instant officialCutoffForCycle(YearMonth cycleMonth) {
        return cycleMonth.plusMonths(1).atDay(1).atStartOfDay(VN_ZONE).toInstant();
    }

    /**
     * Returns true iff the cycle month has officially ended in Asia/Ho_Chi_Minh.
     */
    public boolean isCycleClosed(YearMonth cycleMonth) {
        return !clock.instant().isBefore(officialCutoffForCycle(cycleMonth));
    }

    /**
     * Dry-run KPI evaluation (read-only preview).
     * Allowed for both in-progress and closed cycles. NEVER locks cutoffAt, NEVER writes
     * seller_kpi_cycle_cutoffs or seller_kpi_evaluations, and NEVER causes the monthly job to skip the seller.
     */
    @Transactional(readOnly = true)
    public EvaluationResult evaluateDryRun(Long sellerId, YearMonth cycleMonth, Instant explicitCutoffAt) {
        if (sellerId == null) {
            throw new IllegalArgumentException("sellerId không được để trống.");
        }
        YearMonth resolvedCycle = cycleMonth != null ? cycleMonth : YearMonth.now(clock.withZone(VN_ZONE));
        Instant previewCutoff = resolvePreviewCutoff(resolvedCycle, explicitCutoffAt);
        boolean exclusiveUpper = previewCutoff.equals(officialCutoffForCycle(resolvedCycle));
        return evaluateInternal(sellerId, resolvedCycle, previewCutoff, exclusiveUpper, true, this.policyVersion);
    }

    /**
     * Official KPI evaluation for a CLOSED cycle month.
     * Enforces backend-determined end-of-month cutoff in Asia/Ho_Chi_Minh, rejects unclosed cycles
     * and client-altered/future cutoffs, safely supersedes un-granted legacy early evaluations
     * (preserving history), and flags already-granted early records for reconciliation without
     * mutating reward_ledger.
     */
    @Transactional
    public EvaluationResult evaluateAndPersist(Long sellerId, YearMonth cycleMonth, Instant explicitCutoffAt) {
        return evaluateAndPersistWithPolicy(sellerId, cycleMonth, explicitCutoffAt, this.policyVersion);
    }

    @Transactional
    public EvaluationResult evaluateAndPersistWithPolicy(
            Long sellerId,
            YearMonth cycleMonth,
            Instant explicitCutoffAt,
            String effectivePolicyVersion) {
        if (sellerId == null) {
            throw new IllegalArgumentException("sellerId không được để trống.");
        }
        YearMonth resolvedCycle = cycleMonth != null
                ? cycleMonth
                : YearMonth.now(clock.withZone(VN_ZONE)).minusMonths(1);
        assertCycleClosed(resolvedCycle);
        Instant officialCutoff = validateOfficialCutoffInput(resolvedCycle, explicitCutoffAt);

        // Serialize per-seller evaluation & legacy cutoff upgrade
        jdbcTemplate.queryForObject("SELECT user_id FROM public.users WHERE user_id = ? FOR UPDATE", Long.class, sellerId);

        // Lock or upgrade canonical cutoff to the official end-of-month boundary
        lockOrUpgradeOfficialCutoff(sellerId, resolvedCycle, officialCutoff);

        EvaluationResult computed = evaluateInternal(sellerId, resolvedCycle, officialCutoff, true, false, effectivePolicyVersion);

        Optional<GrantResult> existingGrant = findGrantByKey(programCode, sellerId, resolvedCycle.toString());
        if (existingGrant.isPresent()) {
            GrantResult grant = existingGrant.get();
            Instant grantEvalCutoff = findEvaluationCutoff(grant.evaluationId());
            if ((grantEvalCutoff != null && grantEvalCutoff.isBefore(officialCutoff))
                    || "NEEDS_RECONCILIATION".equals(computed.status())
                    || !computed.eligible()) {
                return persistReconciliationForEarlyGrant(
                        computed,
                        grant,
                        grantEvalCutoff != null ? grantEvalCutoff : officialCutoff,
                        officialCutoff
                );
            }
        }

        String status = "NEEDS_RECONCILIATION".equals(computed.status())
                ? "NEEDS_RECONCILIATION"
                : (computed.eligible() ? "PENDING_APPROVAL" : "INELIGIBLE");
        UUID evaluationId = insertEvaluationRow(computed, status, computed.evidenceSnapshot());

        // Supersede any prior un-granted evaluations (early cutoff OR legacy pre-V69 rule version at same cutoff) while preserving history
        jdbcTemplate.update("""
                UPDATE public.seller_kpi_evaluations
                SET status = 'SUPERSEDED',
                    superseded_by_evaluation_id = ?
                WHERE program_code = ?
                  AND seller_id = ?
                  AND cycle_month = ?
                  AND evaluation_id <> ?
                  AND status IN ('PENDING_APPROVAL', 'INELIGIBLE')
                  AND (cutoff_at < ? OR evaluation_rule_version <> ?)
                """,
                evaluationId,
                programCode,
                sellerId,
                resolvedCycle.toString(),
                evaluationId,
                Timestamp.from(officialCutoff),
                CURRENT_EVALUATION_RULE_VERSION
        );

        return withPersistedIdentity(computed, evaluationId, status, computed.evidenceSnapshot());
    }

    private EvaluationResult persistReconciliationForEarlyGrant(
            EvaluationResult computed,
            GrantResult existingGrant,
            Instant earlyCutoffAt,
            Instant officialCutoff
    ) {
        Map<String, Object> reconciledEvidence = new LinkedHashMap<>(computed.evidenceSnapshot());
        reconciledEvidence.put("reconciliationRequired", true);
        reconciledEvidence.put("earlyGrantId", existingGrant.grantId().toString());
        reconciledEvidence.put("earlyGrantedAmount", existingGrant.grantedAmount());
        reconciledEvidence.put("earlyLedgerEntryId", existingGrant.ledgerEntryId().toString());
        reconciledEvidence.put("earlyCutoffAt", earlyCutoffAt.toString());
        reconciledEvidence.put("officialCutoffAt", officialCutoff.toString());
        reconciledEvidence.put("officialEligible", computed.eligible());

        String status = "NEEDS_RECONCILIATION";
        UUID evaluationId = insertEvaluationRow(computed, status, reconciledEvidence);

        String note = computed.eligible()
                ? "Hồ sơ đã cấp xu sớm tại " + earlyCutoffAt + "; đối soát chốt cuối tháng " + officialCutoff + " vẫn ĐẠT KPI (giữ nguyên bút toán)."
                : "Hồ sơ đã cấp xu sớm tại " + earlyCutoffAt + "; đối soát chốt cuối tháng " + officialCutoff
                + " KHÔNG ĐẠT KPI (" + String.join("; ", computed.failureReasons())
                + "). Giữ nguyên bút toán gốc và xử lý thu hồi qua quy trình clawbackGrant.";

        jdbcTemplate.update("""
                UPDATE public.seller_kpi_reward_grants
                SET reconciliation_required = true,
                    reconciliation_note = ?
                WHERE grant_id = ?
                """, note, existingGrant.grantId());

        return withPersistedIdentity(computed, evaluationId, status, reconciledEvidence);
    }

    private UUID insertEvaluationRow(EvaluationResult computed, String status, Map<String, Object> evidenceSnapshot) {
        UUID evaluationId = UUID.randomUUID();
        jdbcTemplate.update("""
                INSERT INTO public.seller_kpi_evaluations(
                    evaluation_id, program_code, seller_id, cycle_month, policy_version, evaluation_rule_version, timezone,
                    window_start_at, cutoff_at, seller_approved_at, tenure_months_met,
                    approved_listings_count, completed_orders_2m, delivered_orders_2m,
                    returned_orders_2m, return_rate_percent, verified_reports_2m,
                    eligible, reward_coins, failure_reasons, evidence_snapshot, status, evaluated_at
                ) VALUES (
                    ?, ?, ?, ?, ?, ?, ?,
                    ?, ?, ?, ?,
                    ?, ?, ?,
                    ?, ?, ?,
                    ?, ?, ?::jsonb, ?::jsonb, ?, ?
                )
                """,
                evaluationId,
                computed.programCode(),
                computed.sellerId(),
                computed.cycleMonth(),
                computed.policyVersion(),
                CURRENT_EVALUATION_RULE_VERSION,
                computed.timezone(),
                Timestamp.from(computed.windowStartAt()),
                Timestamp.from(computed.cutoffAt()),
                computed.sellerApprovedAt() != null ? Timestamp.from(computed.sellerApprovedAt()) : null,
                computed.tenureMet(),
                computed.approvedListingsCount(),
                computed.completedOrders2m(),
                computed.deliveredOrders2m(),
                computed.returnedOrders2m(),
                computed.returnRatePercent(),
                computed.verifiedReports2m(),
                computed.eligible(),
                computed.rewardCoins(),
                toJson(computed.failureReasons()),
                toJson(evidenceSnapshot),
                status,
                Timestamp.from(computed.evaluatedAt()));
        return evaluationId;
    }

    private EvaluationResult withPersistedIdentity(
            EvaluationResult computed,
            UUID evaluationId,
            String status,
            Map<String, Object> evidenceSnapshot
    ) {
        return new EvaluationResult(
                evaluationId,
                computed.programCode(),
                computed.sellerId(),
                computed.cycleMonth(),
                computed.policyVersion(),
                computed.timezone(),
                computed.windowStartAt(),
                computed.cutoffAt(),
                false,
                computed.sellerApprovedAt(),
                computed.tenureMet(),
                computed.approvedListingsCount(),
                computed.completedOrders2m(),
                computed.deliveredOrders2m(),
                computed.returnedOrders2m(),
                computed.returnRatePercent(),
                computed.verifiedReports2m(),
                computed.eligible(),
                computed.rewardCoins(),
                computed.walletLabel(),
                computed.metrics(),
                computed.failureReasons(),
                evidenceSnapshot,
                status,
                computed.evaluatedAt());
    }

    /**
     * KTV/Admin approves an eligible KPI evaluation and grants coins atomically in
     * the same transaction
     * with reward_ledger. Enforces DB uniqueness on (program_code, seller_id,
     * cycle_month) even across
     * policy versions, replays, or concurrent workers.
     */
    @Transactional
    public GrantResult approveAndGrant(UUID evaluationId, Long actorId, String approvalNote) {
        if (!grantEnabled) {
            throw new IllegalStateException(
                    "Chế độ cấp xu thưởng KPI người bán đang tắt theo cấu hình (dry-run only).");
        }
        assertAuthorizedReviewer(actorId);

        if (evaluationId == null) {
            throw new IllegalArgumentException("evaluationId không được để trống.");
        }

        // Lookup seller_id first and acquire locks in the same order as evaluateAndPersistWithPolicy
        // (users FOR UPDATE -> seller_kpi_evaluations FOR UPDATE) to serialize concurrent re-evaluation vs approval without deadlocks.
        List<Long> sellerIds = jdbcTemplate.query(
                "SELECT seller_id FROM public.seller_kpi_evaluations WHERE evaluation_id = ?",
                (rs, rowNum) -> rs.getLong("seller_id"),
                evaluationId
        );
        if (sellerIds.isEmpty()) {
            throw new NoSuchElementException("Không tìm thấy kết quả xét KPI #" + evaluationId);
        }
        Long sellerId = sellerIds.getFirst();
        jdbcTemplate.queryForObject("SELECT user_id FROM public.users WHERE user_id = ? FOR UPDATE", Long.class, sellerId);

        List<Map<String, Object>> rows = jdbcTemplate.queryForList("""
                SELECT evaluation_id, program_code, seller_id, cycle_month, policy_version,
                       evaluation_rule_version, cutoff_at, eligible, reward_coins, status
                FROM public.seller_kpi_evaluations
                WHERE evaluation_id = ?
                FOR UPDATE
                """, evaluationId);

        if (rows.isEmpty()) {
            throw new NoSuchElementException("Không tìm thấy kết quả xét KPI #" + evaluationId);
        }

        Map<String, Object> eval = rows.getFirst();
        String evalProgram = (String) eval.get("program_code");
        String cycleMonth = (String) eval.get("cycle_month");
        String evalPolicyVersion = (String) eval.get("policy_version");
        String evalRuleVersion = (String) eval.get("evaluation_rule_version");
        Instant evalCutoffAt = ((Timestamp) eval.get("cutoff_at")).toInstant();
        String evalStatus = (String) eval.get("status");
        boolean eligible = Boolean.TRUE.equals(eval.get("eligible"));
        long rewardCoins = ((Number) eval.get("reward_coins")).longValue();

        YearMonth parsedCycle = YearMonth.parse(cycleMonth);
        if (!isCycleClosed(parsedCycle)) {
            throw new IllegalStateException("Kỳ xét " + cycleMonth + " chưa kết thúc theo múi giờ " + TIMEZONE_ID + "; không thể duyệt cấp xu.");
        }
        Instant officialCutoff = officialCutoffForCycle(parsedCycle);
        if (!evalCutoffAt.equals(officialCutoff)) {
            throw new IllegalStateException(
                    "Hồ sơ xét KPI #" + evaluationId + " được chốt sớm (" + evalCutoffAt
                            + ") không khớp mốc cuối tháng chính thức (" + officialCutoff
                            + "); vui lòng xét lại theo mốc chính thức trước khi duyệt.");
        }

        if ("APPROVED_GRANTED".equals(evalStatus)) {
            Optional<GrantResult> existingGrant = findGrantByKey(evalProgram, sellerId, cycleMonth);
            if (existingGrant.isPresent()) {
                return withIdempotentReplay(existingGrant.get());
            }
        }
        if ("SUPERSEDED".equals(evalStatus)) {
            throw new IllegalStateException("Hồ sơ xét KPI #" + evaluationId + " đã bị thay thế bởi kết quả chốt cuối tháng chính thức (SUPERSEDED).");
        }
        if ("NEEDS_RECONCILIATION".equals(evalStatus)) {
            throw new IllegalStateException("Hồ sơ xét KPI #" + evaluationId + " thuộc diện cần đối soát (NEEDS_RECONCILIATION); không thể duyệt cấp xu mới.");
        }
        if (!CURRENT_EVALUATION_RULE_VERSION.equals(evalRuleVersion)) {
            throw new IllegalStateException(
                    "Hồ sơ xét KPI #" + evaluationId + " được tạo theo quy tắc cũ (" + evalRuleVersion
                            + ") và không còn hiệu lực duyệt; vui lòng xét lại theo quy tắc hiện hành ("
                            + CURRENT_EVALUATION_RULE_VERSION + ").");
        }
        if (!"PENDING_APPROVAL".equals(evalStatus)) {
            throw new IllegalStateException("Hồ sơ xét KPI #" + evaluationId + " đang ở trạng thái " + evalStatus + ", không thể duyệt cấp xu.");
        }

        if (!eligible || rewardCoins <= 0) {
            throw new IllegalStateException("Hồ sơ xét KPI #" + evaluationId + " không đạt điều kiện để duyệt cấp xu.");
        }
        if (rewardCoins > MONTHLY_CAP_COINS) {
            throw new IllegalStateException("Mức thưởng vượt trần " + MONTHLY_CAP_COINS + " xu/tháng.");
        }

        // Idempotency check across replays & policy versions for the same (program,
        // seller, cycle_month)
        Optional<GrantResult> existingGrant = findGrantByKey(evalProgram, sellerId, cycleMonth);
        if (existingGrant.isPresent()) {
            return withIdempotentReplay(existingGrant.get());
        }

        Instant now = clock.instant();
        UUID ledgerEntryId = UUID.randomUUID();
        UUID grantId = UUID.randomUUID();
        String ledgerCommandKey = "SELLER_KPI:GRANT:" + evalProgram + ":" + sellerId + ":" + cycleMonth;

        ensureRewardAccountExists(sellerId);

        // 1. Insert into reward_ledger first (FK on seller_kpi_reward_grants references
        // ledger_entry_id)
        jdbcTemplate.update("""
                INSERT INTO og_compat.reward_ledger(
                    entry_id, user_id, entry_type, points_delta, actor_id, reason, created_at, command_key
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                ledgerEntryId,
                sellerId,
                ENTRY_CREDIT_SELLER_KPI,
                rewardCoins,
                actorId,
                WALLET_LABEL,
                Timestamp.from(now),
                ledgerCommandKey);

        // 2. Insert grant row (DB UNIQUE constraint
        // uq_seller_kpi_grant_program_seller_month prevents duplicates)
        try {
            jdbcTemplate.update("""
                    INSERT INTO public.seller_kpi_reward_grants(
                        grant_id, evaluation_id, program_code, seller_id, cycle_month, policy_version,
                        granted_amount, clawed_back_amount, unrecovered_amount, wallet_label,
                        ledger_entry_id, approved_by, approval_note, status, granted_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, 'GRANTED', ?)
                    """,
                    grantId,
                    evaluationId,
                    evalProgram,
                    sellerId,
                    cycleMonth,
                    evalPolicyVersion,
                    rewardCoins,
                    WALLET_LABEL,
                    ledgerEntryId,
                    actorId,
                    approvalNote,
                    Timestamp.from(now));
        } catch (DataIntegrityViolationException dive) {
            throw new IllegalStateException(
                    "Khoản thưởng cho người bán #" + sellerId + " kỳ " + cycleMonth + " đã được cấp trước đó.", dive);
        }

        // 3. Mark evaluation approved & granted in the same transaction
        jdbcTemplate.update("""
                UPDATE public.seller_kpi_evaluations
                SET status = 'APPROVED_GRANTED',
                    approved_by = ?,
                    approved_at = ?,
                    approval_note = ?
                WHERE evaluation_id = ?
                """, actorId, Timestamp.from(now), approvalNote, evaluationId);

        return new GrantResult(
                grantId,
                evaluationId,
                evalProgram,
                sellerId,
                cycleMonth,
                evalPolicyVersion,
                rewardCoins,
                0L,
                0L,
                WALLET_LABEL,
                ledgerEntryId,
                actorId,
                approvalNote,
                "GRANTED",
                now,
                false);
    }

    /**
     * KTV/Admin revokes/claws back a granted Seller KPI reward on confirmed fraud
     * or eligibility adjustment.
     * Inserts an immutable offsetting entry in reward_ledger (never modifies
     * original grant row),
     * enforces 0-coin floor (never negative wallet, never auto-deducts future
     * balance), and records
     * any unrecovered remainder for authorized follow-up.
     */
    @Transactional
    public ClawbackResult clawbackGrant(
            UUID grantId,
            Long actorId,
            Long requestedAmount,
            String reason,
            String commandKey) {
        if (!clawbackEnabled) {
            throw new IllegalStateException("Chế độ thu hồi xu thưởng KPI người bán đang tắt theo cấu hình.");
        }
        assertAuthorizedReviewer(actorId);

        if (grantId == null) {
            throw new IllegalArgumentException("grantId không được để trống.");
        }
        if (reason == null || reason.isBlank()) {
            throw new IllegalArgumentException("Lý do thu hồi xu không được để trống.");
        }
        String normalizedReason = reason.trim();
        String effectiveCommandKey = (commandKey != null && !commandKey.isBlank())
                ? commandKey.trim()
                : "SELLER_KPI:CLAWBACK:" + grantId + ":" + UUID.randomUUID();

        // Lock grant row FOR UPDATE
        List<Map<String, Object>> grantRows = jdbcTemplate.queryForList("""
                SELECT grant_id, seller_id, granted_amount, clawed_back_amount, unrecovered_amount,
                       ledger_entry_id, status
                FROM public.seller_kpi_reward_grants
                WHERE grant_id = ?
                FOR UPDATE
                """, grantId);

        if (grantRows.isEmpty()) {
            throw new NoSuchElementException("Không tìm thấy khoản thưởng KPI #" + grantId);
        }

        Map<String, Object> grant = grantRows.getFirst();
        Long sellerId = ((Number) grant.get("seller_id")).longValue();
        long grantedAmount = ((Number) grant.get("granted_amount")).longValue();
        long alreadyClawedBack = ((Number) grant.get("clawed_back_amount")).longValue();
        long existingUnrecovered = ((Number) grant.get("unrecovered_amount")).longValue();
        UUID originalLedgerEntryId = (UUID) grant.get("ledger_entry_id");

        // Lock seller user row to serialize balance calculation & ledger writes
        jdbcTemplate.queryForObject("SELECT user_id FROM public.users WHERE user_id = ? FOR UPDATE", Long.class,
                sellerId);

        // Idempotency check on command_key
        Optional<ClawbackResult> existingClawback = findClawbackByCommandKey(effectiveCommandKey, sellerId);
        if (existingClawback.isPresent()) {
            return existingClawback.get();
        }

        long remainingClawbackable = grantedAmount - alreadyClawedBack - existingUnrecovered;
        if (remainingClawbackable <= 0) {
            throw new IllegalStateException(
                    "Khoản thưởng KPI #" + grantId + " đã được xử lý thu hồi toàn bộ trước đó.");
        }

        long targetAmount;
        if (requestedAmount != null) {
            if (requestedAmount <= 0) {
                throw new IllegalArgumentException("Số xu yêu cầu thu hồi phải lớn hơn 0.");
            }
            targetAmount = Math.min(requestedAmount, remainingClawbackable);
        } else {
            targetAmount = remainingClawbackable;
        }

        long currentBalance = getWalletBalance(sellerId);
        long availableForClawback = Math.max(0L, currentBalance);
        long recoveredAmount = Math.min(targetAmount, availableForClawback);
        long unrecoveredAmount = targetAmount - recoveredAmount;

        Instant now = clock.instant();
        UUID clawbackId = UUID.randomUUID();
        UUID offsettingLedgerEntryId = null;

        if (recoveredAmount > 0) {
            offsettingLedgerEntryId = UUID.randomUUID();
            String ledgerReason = "Thu hồi " + WALLET_LABEL + ": " + normalizedReason;
            jdbcTemplate.update("""
                    INSERT INTO og_compat.reward_ledger(
                        entry_id, user_id, entry_type, points_delta, actor_id, reason, created_at, command_key
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    offsettingLedgerEntryId,
                    sellerId,
                    ENTRY_DEBIT_SELLER_KPI,
                    -recoveredAmount,
                    actorId,
                    ledgerReason,
                    Timestamp.from(now),
                    "SELLER_KPI:CLAWBACK_LEDGER:" + clawbackId);
        }

        jdbcTemplate.update("""
                INSERT INTO public.seller_kpi_reward_clawbacks(
                    clawback_id, grant_id, seller_id, original_ledger_entry_id, offsetting_ledger_entry_id,
                    requested_amount, recovered_amount, unrecovered_amount, reason, actor_id, command_key, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                clawbackId,
                grantId,
                sellerId,
                originalLedgerEntryId,
                offsettingLedgerEntryId,
                targetAmount,
                recoveredAmount,
                unrecoveredAmount,
                normalizedReason,
                actorId,
                effectiveCommandKey,
                Timestamp.from(now));

        long newClawedBackTotal = alreadyClawedBack + recoveredAmount;
        long newUnrecoveredTotal = existingUnrecovered + unrecoveredAmount;
        String newGrantStatus = (newClawedBackTotal >= grantedAmount && newUnrecoveredTotal == 0)
                ? "CLAWED_BACK"
                : "PARTIALLY_CLAWED_BACK";

        jdbcTemplate.update("""
                UPDATE public.seller_kpi_reward_grants
                SET clawed_back_amount = ?,
                    unrecovered_amount = ?,
                    status = ?
                WHERE grant_id = ?
                """, newClawedBackTotal, newUnrecoveredTotal, newGrantStatus, grantId);

        long balanceAfter = getWalletBalance(sellerId);

        return new ClawbackResult(
                clawbackId,
                grantId,
                sellerId,
                originalLedgerEntryId,
                offsettingLedgerEntryId,
                targetAmount,
                recoveredAmount,
                unrecoveredAmount,
                balanceAfter,
                normalizedReason,
                actorId,
                effectiveCommandKey,
                newGrantStatus,
                now,
                false);
    }

    /**
     * Monthly batch evaluation job for all approved sellers (Row 63).
     * ONLY evaluates closed cycles using the official end-of-month cutoff in Asia/Ho_Chi_Minh.
     * Evaluates sellers who only ran previews AND safely re-evaluates/reconciles legacy early-locked rows.
     * NEVER auto-grants coins (KTV/Admin approval is mandatory).
     * Intentionally non-transactional at batch level so each seller runs in an
     * isolated transaction.
     */
    public MonthlyBatchEvaluationResult runMonthlyEvaluationBatch(YearMonth cycleMonth, Instant explicitCutoffAt) {
        YearMonth resolvedCycle = cycleMonth != null
                ? cycleMonth
                : YearMonth.now(clock.withZone(VN_ZONE)).minusMonths(1);
        assertCycleClosed(resolvedCycle);
        Instant officialCutoff = validateOfficialCutoffInput(resolvedCycle, explicitCutoffAt);

        List<Long> sellerIds = jdbcTemplate.query("""
                SELECT DISTINCT s.seller_id FROM (
                    SELECT sp.user_id AS seller_id
                    FROM og_compat.seller_profiles sp
                    JOIN og_compat.seller_profile_decisions spd ON spd.seller_profile_id = sp.seller_profile_id
                    WHERE spd.outcome = 'APPROVED'
                    UNION
                    SELECT sv.user_id AS seller_id
                    FROM og_compat.seller_verifications sv
                    WHERE sv.status = 'VERIFIED'
                ) s
                WHERE NOT EXISTS (
                    SELECT 1 FROM public.seller_kpi_evaluations e
                    WHERE e.program_code = ?
                      AND e.seller_id = s.seller_id
                      AND e.cycle_month = ?
                      AND e.cutoff_at = ?
                      AND e.evaluation_rule_version = ?
                      AND e.status IN ('PENDING_APPROVAL', 'INELIGIBLE', 'APPROVED_GRANTED', 'NEEDS_RECONCILIATION')
                )
                ORDER BY s.seller_id DESC
                LIMIT 100
                """, (rs, rowNum) -> rs.getLong("seller_id"),
                programCode, resolvedCycle.toString(), Timestamp.from(officialCutoff), CURRENT_EVALUATION_RULE_VERSION);

        int eligiblePending = 0;
        int ineligible = 0;
        int alreadyEvaluated = 0;
        int failed = 0;

        SellerKpiRewardService proxy = (selfProvider != null && selfProvider.getIfAvailable() != null)
                ? selfProvider.getIfAvailable()
                : this;

        for (Long sellerId : sellerIds) {
            try {
                Integer existingCount = jdbcTemplate.queryForObject("""
                        SELECT count(*) FROM public.seller_kpi_evaluations
                        WHERE program_code = ? AND seller_id = ? AND cycle_month = ?
                          AND cutoff_at = ?
                          AND evaluation_rule_version = ?
                          AND status IN ('PENDING_APPROVAL', 'INELIGIBLE', 'APPROVED_GRANTED', 'NEEDS_RECONCILIATION')
                        """, Integer.class, programCode, sellerId, resolvedCycle.toString(),
                        Timestamp.from(officialCutoff), CURRENT_EVALUATION_RULE_VERSION);
                if (existingCount != null && existingCount > 0) {
                    alreadyEvaluated++;
                    continue;
                }
                EvaluationResult res = proxy.evaluateAndPersist(sellerId, resolvedCycle, officialCutoff);
                if ("PENDING_APPROVAL".equals(res.status())) {
                    eligiblePending++;
                } else if ("NEEDS_RECONCILIATION".equals(res.status())) {
                    alreadyEvaluated++;
                } else {
                    ineligible++;
                }
            } catch (Exception ex) {
                log.error("Monthly Seller KPI evaluation failed for seller #{} cycle {}: {}",
                        sellerId, resolvedCycle, ex.getMessage(), ex);
                failed++;
            }
        }

        return new MonthlyBatchEvaluationResult(
                resolvedCycle.toString(),
                sellerIds.size(),
                eligiblePending,
                ineligible,
                alreadyEvaluated,
                failed);
    }

    @Transactional(readOnly = true)
    public List<EvaluationQueueItem> listEvaluations(String cycleMonth, String status, Long sellerId) {
        StringBuilder sql = new StringBuilder("""
                SELECT evaluation_id, program_code, seller_id, cycle_month, policy_version, timezone,
                       window_start_at, cutoff_at, seller_approved_at, tenure_months_met,
                       approved_listings_count, completed_orders_2m, delivered_orders_2m,
                       returned_orders_2m, return_rate_percent, verified_reports_2m,
                       eligible, reward_coins, failure_reasons, evidence_snapshot,
                       status, evaluated_at, approved_by, approved_at, approval_note
                FROM public.seller_kpi_evaluations
                WHERE program_code = ?
                """);
        List<Object> params = new ArrayList<>();
        params.add(programCode);

        if (cycleMonth != null && !cycleMonth.isBlank()) {
            sql.append(" AND cycle_month = ?");
            params.add(cycleMonth.trim());
        }
        if (status != null && !status.isBlank()) {
            sql.append(" AND status = ?");
            params.add(status.trim().toUpperCase());
        }
        if (sellerId != null) {
            sql.append(" AND seller_id = ?");
            params.add(sellerId);
        }
        sql.append(" ORDER BY evaluated_at DESC");

        return jdbcTemplate.query(sql.toString(), (rs, rowNum) -> mapEvaluationQueueItem(rs), params.toArray());
    }

    @Transactional(readOnly = true)
    public EvaluationQueueItem getEvaluationDetail(UUID evaluationId) {
        List<EvaluationQueueItem> items = jdbcTemplate.query("""
                SELECT evaluation_id, program_code, seller_id, cycle_month, policy_version, timezone,
                       window_start_at, cutoff_at, seller_approved_at, tenure_months_met,
                       approved_listings_count, completed_orders_2m, delivered_orders_2m,
                       returned_orders_2m, return_rate_percent, verified_reports_2m,
                       eligible, reward_coins, failure_reasons, evidence_snapshot,
                       status, evaluated_at, approved_by, approved_at, approval_note
                FROM public.seller_kpi_evaluations
                WHERE evaluation_id = ?
                """, (rs, rowNum) -> mapEvaluationQueueItem(rs), evaluationId);
        if (items.isEmpty()) {
            throw new NoSuchElementException("Không tìm thấy hồ sơ xét KPI #" + evaluationId);
        }
        return items.getFirst();
    }

    private EvaluationQueueItem mapEvaluationQueueItem(java.sql.ResultSet rs) throws java.sql.SQLException {
        Timestamp approvedTs = rs.getTimestamp("seller_approved_at");
        Timestamp decisionTs = rs.getTimestamp("approved_at");
        Object approvedByObj = rs.getObject("approved_by");
        return new EvaluationQueueItem(
                rs.getObject("evaluation_id", UUID.class),
                rs.getString("program_code"),
                rs.getLong("seller_id"),
                rs.getString("cycle_month"),
                rs.getString("policy_version"),
                rs.getString("timezone"),
                rs.getTimestamp("window_start_at").toInstant(),
                rs.getTimestamp("cutoff_at").toInstant(),
                approvedTs != null ? approvedTs.toInstant() : null,
                rs.getBoolean("tenure_months_met"),
                rs.getInt("approved_listings_count"),
                rs.getInt("completed_orders_2m"),
                rs.getInt("delivered_orders_2m"),
                rs.getInt("returned_orders_2m"),
                rs.getBigDecimal("return_rate_percent"),
                rs.getInt("verified_reports_2m"),
                rs.getBoolean("eligible"),
                rs.getLong("reward_coins"),
                WALLET_LABEL,
                fromJsonList(rs.getString("failure_reasons")),
                fromJsonMap(rs.getString("evidence_snapshot")),
                rs.getString("status"),
                rs.getTimestamp("evaluated_at").toInstant(),
                approvedByObj != null ? ((Number) approvedByObj).longValue() : null,
                decisionTs != null ? decisionTs.toInstant() : null,
                rs.getString("approval_note"));
    }

    private List<String> fromJsonList(String json) {
        if (json == null || json.isBlank())
            return List.of();
        try {
            return objectMapper.readValue(json, new TypeReference<>() {
            });
        } catch (Exception e) {
            return List.of();
        }
    }

    private Map<String, Object> fromJsonMap(String json) {
        if (json == null || json.isBlank())
            return Map.of();
        try {
            return objectMapper.readValue(json, new TypeReference<>() {
            });
        } catch (Exception e) {
            return Map.of();
        }
    }

    @Transactional(readOnly = true)
    public List<GrantResult> getGrantHistory(Long sellerId) {
        return jdbcTemplate.query("""
                SELECT grant_id, evaluation_id, program_code, seller_id, cycle_month, policy_version,
                       granted_amount, clawed_back_amount, unrecovered_amount, wallet_label,
                       ledger_entry_id, approved_by, approval_note, status, granted_at
                FROM public.seller_kpi_reward_grants
                WHERE seller_id = ?
                ORDER BY granted_at DESC
                """,
                (rs, rowNum) -> new GrantResult(
                        rs.getObject("grant_id", UUID.class),
                        rs.getObject("evaluation_id", UUID.class),
                        rs.getString("program_code"),
                        rs.getLong("seller_id"),
                        rs.getString("cycle_month"),
                        rs.getString("policy_version"),
                        rs.getLong("granted_amount"),
                        rs.getLong("clawed_back_amount"),
                        rs.getLong("unrecovered_amount"),
                        rs.getString("wallet_label"),
                        rs.getObject("ledger_entry_id", UUID.class),
                        rs.getLong("approved_by"),
                        rs.getString("approval_note"),
                        rs.getString("status"),
                        rs.getTimestamp("granted_at").toInstant(),
                        false),
                sellerId);
    }

    @Transactional(readOnly = true)
    public long getWalletBalance(Long userId) {
        Long balance = jdbcTemplate.queryForObject(
                "SELECT COALESCE(SUM(points_delta), 0) FROM public.reward_ledger WHERE user_id = ?",
                Long.class,
                userId);
        return balance != null ? balance : 0L;
    }

    private EvaluationResult evaluateInternal(
            Long sellerId,
            YearMonth resolvedCycle,
            Instant cutoffAt,
            boolean exclusiveUpperBound,
            boolean dryRun,
            String effectivePolicyVersion) {
        // 2-month window in Asia/Ho_Chi_Minh:
        // Official closed cycle: [cutoffAt - 2 calendar months, cutoffAt) where cutoffAt = nextMonthStart (00:00:00+07:00)
        // Mid-month dry-run preview: [cutoffAt - 2 calendar months, cutoffAt]
        ZonedDateTime cutoffVn = cutoffAt.atZone(VN_ZONE);
        Instant windowStartAt = cutoffVn.minusMonths(2).toInstant();
        Instant evaluatedAt = clock.instant();

        // 1. Seller tenure: >= 6 calendar months in Asia/Ho_Chi_Minh since seller
        // approval
        Instant sellerApprovedAt = querySellerApprovedAt(sellerId, cutoffAt, exclusiveUpperBound);
        boolean tenureMet = sellerApprovedAt != null
                && !sellerApprovedAt.atZone(VN_ZONE).plusMonths(MIN_TENURE_MONTHS).toInstant().isAfter(cutoffAt);

        // 2. Approved listings at cutoff: >= 5 distinct product_ids with reliable approval + publication + status evidence
        ApprovedListingsAssessment listingsAssessment = assessApprovedListingsAtCutoff(sellerId, cutoffAt, exclusiveUpperBound);
        int approvedListingsCount = listingsAssessment.verifiedCount();
        List<ListingReconciliationItem> listingsNeedingReconciliation = listingsAssessment.needsReconciliation();
        boolean listingsThresholdAmbiguous = approvedListingsCount < MIN_APPROVED_LISTINGS
                && (approvedListingsCount + listingsNeedingReconciliation.size()) >= MIN_APPROVED_LISTINGS;
        boolean listingsMet = approvedListingsCount >= MIN_APPROVED_LISTINGS;

        // 3. Valid completed orders in last 2 months: >= 1
        int completedOrders2m = queryCompletedOrdersCount(sellerId, windowStartAt, cutoffAt, exclusiveUpperBound);
        boolean completedMet = completedOrders2m >= MIN_COMPLETED_ORDERS_2M;

        // 4. Return rate: <= 20% over >= 3 valid delivered orders in last 2 months
        // (count each order_id once)
        int deliveredOrders2m = queryDeliveredOrdersCount(sellerId, windowStartAt, cutoffAt, exclusiveUpperBound);
        int returnedOrders2m = queryReturnedOrRefundedAmongDeliveredCount(sellerId, windowStartAt, cutoffAt, exclusiveUpperBound);
        BigDecimal returnRatePercent = deliveredOrders2m > 0
                ? BigDecimal.valueOf(returnedOrders2m)
                        .multiply(BigDecimal.valueOf(100))
                        .divide(BigDecimal.valueOf(deliveredOrders2m), 4, RoundingMode.HALF_UP)
                : null;
        boolean returnRateMet = deliveredOrders2m >= MIN_DELIVERED_ORDERS_FOR_RETURN_RATE
                && (returnedOrders2m * 5L <= deliveredOrders2m);

        // 5. Verified Seller violation reports by KTV in last 2 months: <= 5
        // (deduplicated)
        int verifiedReports2m = queryVerifiedReportsCount(sellerId, windowStartAt, cutoffAt, exclusiveUpperBound);
        boolean reportsMet = verifiedReports2m <= MAX_VERIFIED_REPORTS_2M;

        List<MetricCheck> metrics = new ArrayList<>();
        List<String> failureReasons = new ArrayList<>();

        String tenureReason = tenureMet ? "Đạt thâm niên >= 6 tháng"
                : (sellerApprovedAt == null ? "Chưa có mốc duyệt hồ sơ Seller hợp lệ"
                        : "Thâm niên Seller chưa đủ 6 tháng tại mốc chốt");
        metrics.add(new MetricCheck("TENURE_6M", "Thâm niên Seller >= 6 tháng", sellerApprovedAt,
                ">= 6 tháng (Asia/Ho_Chi_Minh)", tenureMet, tenureReason));
        if (!tenureMet)
            failureReasons.add(tenureReason);

        String listingsReason;
        if (listingsMet) {
            listingsReason = "Đạt tối thiểu 5 bài đăng đã duyệt";
        } else if (listingsThresholdAmbiguous) {
            String ids = listingsNeedingReconciliation.stream()
                    .map(item -> "#" + item.productId())
                    .reduce((a, b) -> a + ", " + b)
                    .orElse("");
            listingsReason = "Cần đối soát lịch sử bài đăng cũ tại mốc chốt: đã xác minh " + approvedListingsCount
                    + "/5 bài và có " + listingsNeedingReconciliation.size()
                    + " bài thiếu căn cứ lịch sử (" + ids + ") có thể làm thay đổi kết quả ở ngưỡng 5 bài";
        } else {
            listingsReason = "Số bài đăng đã duyệt (" + approvedListingsCount + ") chưa đạt tối thiểu 5";
        }
        metrics.add(new MetricCheck("APPROVED_LISTINGS_5", "Bài đăng đã duyệt (ACTIVE + SOLD)", approvedListingsCount,
                ">= 5 bài (mỗi product_id 1 lần)", listingsMet, listingsReason));
        if (!listingsMet)
            failureReasons.add(listingsReason);

        String completedReason = completedMet ? "Đạt tối thiểu 1 đơn hoàn tất trong 2 tháng"
                : "Chưa có đơn hoàn tất hợp lệ trong cửa sổ 2 tháng";
        metrics.add(new MetricCheck("COMPLETED_ORDERS_1", "Đơn hoàn tất hợp lệ trong 2 tháng", completedOrders2m,
                ">= 1 đơn", completedMet, completedReason));
        if (!completedMet)
            failureReasons.add(completedReason);

        String returnRateReason;
        if (deliveredOrders2m < MIN_DELIVERED_ORDERS_FOR_RETURN_RATE) {
            returnRateReason = "Số đơn giao thành công trong 2 tháng (" + deliveredOrders2m
                    + ") chưa đạt tối thiểu 3 đơn để tính tỷ lệ hoàn trả";
        } else if (!returnRateMet) {
            returnRateReason = "Tỷ lệ hoàn trả " + returnRatePercent + "% (" + returnedOrders2m + "/"
                    + deliveredOrders2m + ") vượt ngưỡng 20%";
        } else {
            returnRateReason = "Đạt tỷ lệ hoàn trả <= 20% (" + returnedOrders2m + "/" + deliveredOrders2m + ")";
        }
        metrics.add(new MetricCheck("RETURN_RATE_20PCT", "Tỷ lệ hoàn trả <= 20% trên >= 3 đơn giao",
                returnedOrders2m + "/" + deliveredOrders2m, "<= 20% và >= 3 đơn giao", returnRateMet,
                returnRateReason));
        if (!returnRateMet)
            failureReasons.add(returnRateReason);

        String reportsReason = reportsMet ? "Đạt tối đa 5 báo cáo vi phạm đã xác minh"
                : "Số báo cáo vi phạm đã xác minh (" + verifiedReports2m + ") vượt tối đa 5";
        metrics.add(new MetricCheck("VERIFIED_REPORTS_5", "Báo cáo vi phạm KTV xác minh trong 2 tháng",
                verifiedReports2m, "<= 5 báo cáo (không đếm lặp)", reportsMet, reportsReason));
        if (!reportsMet)
            failureReasons.add(reportsReason);

        boolean eligible = tenureMet && listingsMet && completedMet && returnRateMet && reportsMet;
        boolean requiresReconciliation = !eligible && listingsThresholdAmbiguous
                && tenureMet && completedMet && returnRateMet && reportsMet;
        long rewardCoins = eligible ? monthlyRewardCoins : 0L;

        Map<String, Object> evidence = new LinkedHashMap<>();
        evidence.put("timezone", TIMEZONE_ID);
        evidence.put("cycleMonth", resolvedCycle.toString());
        evidence.put("windowDefinition", exclusiveUpperBound
                ? "[cutoffAt - 2 calendar months in Asia/Ho_Chi_Minh, cutoffAt)"
                : "[cutoffAt - 2 calendar months in Asia/Ho_Chi_Minh, cutoffAt]");
        evidence.put("windowStartAt", windowStartAt.toString());
        evidence.put("cutoffAt", cutoffAt.toString());
        evidence.put("policyVersion", effectivePolicyVersion);
        evidence.put("sellerApprovedAt", sellerApprovedAt != null ? sellerApprovedAt.toString() : null);
        evidence.put("approvedListingsCount", approvedListingsCount);
        evidence.put("approvedListingsNeedingReconciliationCount", listingsNeedingReconciliation.size());
        evidence.put("listingsThresholdAmbiguous", listingsThresholdAmbiguous);
        if (!listingsNeedingReconciliation.isEmpty()) {
            evidence.put("listingsNeedingReconciliation", listingsNeedingReconciliation.stream().map(item -> {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("productId", item.productId());
                m.put("currentStatus", item.currentStatus());
                m.put("reason", item.reason());
                return m;
            }).toList());
        }
        evidence.put("completedOrders2m", completedOrders2m);
        evidence.put("deliveredOrders2m", deliveredOrders2m);
        evidence.put("returnedOrders2m", returnedOrders2m);
        evidence.put("returnRatePercent", returnRatePercent);
        evidence.put("verifiedReports2m", verifiedReports2m);

        String computedStatus;
        if (dryRun) {
            computedStatus = requiresReconciliation ? "DRY_RUN_NEEDS_RECONCILIATION" : "DRY_RUN";
        } else if (requiresReconciliation) {
            computedStatus = "NEEDS_RECONCILIATION";
        } else {
            computedStatus = eligible ? "PENDING_APPROVAL" : "INELIGIBLE";
        }

        return new EvaluationResult(
                null,
                programCode,
                sellerId,
                resolvedCycle.toString(),
                effectivePolicyVersion,
                TIMEZONE_ID,
                windowStartAt,
                cutoffAt,
                dryRun,
                sellerApprovedAt,
                tenureMet,
                approvedListingsCount,
                completedOrders2m,
                deliveredOrders2m,
                returnedOrders2m,
                returnRatePercent,
                verifiedReports2m,
                eligible,
                rewardCoins,
                WALLET_LABEL,
                metrics,
                failureReasons,
                evidence,
                computedStatus,
                evaluatedAt);
    }

    private void assertCycleClosed(YearMonth cycleMonth) {
        if (!isCycleClosed(cycleMonth)) {
            throw new IllegalArgumentException(
                    "Kỳ xét " + cycleMonth + " chưa kết thúc theo múi giờ " + TIMEZONE_ID
                            + "; chỉ được xem thử (dryRun=true) và không được lưu kết quả chính thức.");
        }
    }

    private Instant validateOfficialCutoffInput(YearMonth cycleMonth, Instant explicitCutoffAt) {
        Instant officialCutoff = officialCutoffForCycle(cycleMonth);
        Instant now = clock.instant();
        if (explicitCutoffAt != null) {
            if (explicitCutoffAt.isAfter(now)) {
                throw new IllegalArgumentException("Mốc chốt cutoffAt không được ở tương lai.");
            }
            if (!explicitCutoffAt.equals(officialCutoff)) {
                throw new IllegalArgumentException(
                        "Mốc chốt chính thức của kỳ " + cycleMonth + " do hệ thống xác định là "
                                + officialCutoff.atZone(VN_ZONE) + " (" + TIMEZONE_ID
                                + "); không cho phép thay đổi hoặc khóa mốc giữa tháng.");
            }
        }
        return officialCutoff;
    }

    private Instant resolvePreviewCutoff(YearMonth cycleMonth, Instant explicitCutoffAt) {
        Instant now = clock.instant();
        Instant officialCutoff = officialCutoffForCycle(cycleMonth);
        YearMonth currentMonthVn = YearMonth.now(clock.withZone(VN_ZONE));
        if (cycleMonth.isAfter(currentMonthVn)) {
            throw new IllegalArgumentException("Không thể xem thử kỳ tương lai " + cycleMonth + ".");
        }
        if (explicitCutoffAt != null) {
            if (explicitCutoffAt.isAfter(now)) {
                throw new IllegalArgumentException("Mốc xem thử cutoffAt không được ở tương lai.");
            }
            YearMonth cutoffMonthVn = YearMonth.from(explicitCutoffAt.atZone(VN_ZONE));
            if (!explicitCutoffAt.equals(officialCutoff) && !cutoffMonthVn.equals(cycleMonth)) {
                throw new IllegalArgumentException(
                        "Mốc xem thử cutoffAt (" + explicitCutoffAt.atZone(VN_ZONE)
                                + ") phải thuộc đúng kỳ xét " + cycleMonth + " theo múi giờ " + TIMEZONE_ID + ".");
            }
            return explicitCutoffAt;
        }
        return isCycleClosed(cycleMonth) ? officialCutoff : now;
    }

    /**
     * Atomically locks the official end-of-month cutoff in seller_kpi_cycle_cutoffs.
     * If a legacy early mid-month cutoff (< officialCutoff) exists, upgrades it to officialCutoff.
     */
    private void lockOrUpgradeOfficialCutoff(Long sellerId, YearMonth cycleMonth, Instant officialCutoff) {
        jdbcTemplate.update("""
                INSERT INTO public.seller_kpi_cycle_cutoffs(program_code, seller_id, cycle_month, timezone, cutoff_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (program_code, seller_id, cycle_month)
                DO UPDATE SET cutoff_at = EXCLUDED.cutoff_at
                WHERE public.seller_kpi_cycle_cutoffs.cutoff_at < EXCLUDED.cutoff_at
                """,
                programCode, sellerId, cycleMonth.toString(), TIMEZONE_ID, Timestamp.from(officialCutoff)
        );
    }

    private Instant findEvaluationCutoff(UUID evaluationId) {
        List<Timestamp> rows = jdbcTemplate.query(
                "SELECT cutoff_at FROM public.seller_kpi_evaluations WHERE evaluation_id = ?",
                (rs, rowNum) -> rs.getTimestamp("cutoff_at"),
                evaluationId
        );
        return (!rows.isEmpty() && rows.getFirst() != null) ? rows.getFirst().toInstant() : null;
    }

    private Instant querySellerApprovedAt(Long sellerId, Instant cutoffAt, boolean exclusiveUpperBound) {
        String op = exclusiveUpperBound ? "<" : "<=";
        Timestamp ts = jdbcTemplate.queryForObject("""
                SELECT LEAST(
                    (SELECT MIN(spd.decided_at)
                     FROM og_compat.seller_profile_decisions spd
                     JOIN og_compat.seller_profiles sp ON sp.seller_profile_id = spd.seller_profile_id
                     WHERE sp.user_id = ? AND spd.outcome = 'APPROVED' AND spd.decided_at %s ?),
                    (SELECT MIN(sv.reviewed_at)
                     FROM og_compat.seller_verifications sv
                     WHERE sv.user_id = ? AND sv.status = 'VERIFIED' AND sv.reviewed_at IS NOT NULL AND sv.reviewed_at %s ?)
                )
                """.formatted(op, op), Timestamp.class, sellerId, Timestamp.from(cutoffAt), sellerId, Timestamp.from(cutoffAt));
        return ts != null ? ts.toInstant() : null;
    }

    private record ListingReconciliationItem(long productId, String currentStatus, String reason) {}

    private record ApprovedListingsAssessment(int verifiedCount, List<ListingReconciliationItem> needsReconciliation) {}

    private record ListingTimelineEvent(Instant eventTime, int eventRank, long sourceId, String status, String eventSource) {}

    /**
     * Reconstructs approved & published (ACTIVE/SOLD, not deleted) listings as of cutoffAt using
     * a unified chronological timeline of trustworthy historical events per product_id:
     *   - Real trigger transitions (product_status_history WHERE source IN ('TRIGGER_INSERT','TRIGGER_UPDATE'))
     *   - Product audit_logs status transitions (entity_type='PRODUCT' with new_values->>'status')
     *   - Confirmed listing fee receipts (listing_fee_receipts.confirmed_at)
     *   - Zero-fee assessment approvals (product_moderation_decisions.created_at where amount_due = 0)
     *   - Orders placed on the listing (orders.created_at via order_items)
     *   - Soft-delete timestamp (products.deleted_at)
     *
     * Events are ordered deterministically by (eventTime ASC, eventRank ASC, sourceId ASC):
     *   TRIGGER_INSERT (10) < ZERO_FEE_OPEN (11) < FEE_RECEIPT_OPEN (12) < ORDER_ACTIVE (13)
     *   < AUDIT_STATUS (15) < TRIGGER_UPDATE (20) < SOFT_DELETE (25).
     *
     * Never infers eligibility from p.created_at, current p.status, or V68_BACKFILL rows alone.
     * Pre-V68 listings hidden before cutoff and re-opened after cutoff resolve to HIDDEN at cutoff
     * (excluded from old cycle, eligible in next cycle). Missing or contradictory history at the
     * 5-listing threshold is flagged for reconciliation.
     */
    private ApprovedListingsAssessment assessApprovedListingsAtCutoff(
            Long sellerId,
            Instant cutoffAt,
            boolean exclusiveUpperBound
    ) {
        String opBefore = exclusiveUpperBound ? "<" : "<=";
        Timestamp cutoffTs = Timestamp.from(cutoffAt);

        List<Map<String, Object>> productRows = jdbcTemplate.queryForList("""
                SELECT
                    p.product_id,
                    p.status AS current_status,
                    p.created_at,
                    p.deleted_at,
                    EXISTS (
                        SELECT 1
                        FROM og_compat.product_moderation_decisions d
                        WHERE d.product_id = p.product_id
                          AND d.decision = 'APPROVED'
                          AND d.created_at %1$s ?
                    ) AS approved_before_cutoff,
                    EXISTS (
                        SELECT 1
                        FROM og_compat.product_moderation_decisions d
                        WHERE d.product_id = p.product_id
                          AND d.decision = 'APPROVED'
                    ) AS approved_any,
                    EXISTS (
                        SELECT 1
                        FROM og_compat.product_moderation_decisions d
                        JOIN og_compat.listing_fee_assessments a ON a.decision_id = d.decision_id
                        WHERE d.product_id = p.product_id
                          AND d.decision = 'APPROVED'
                          AND d.created_at %1$s ?
                    ) AS has_fee_assessment_before_cutoff,
                    EXISTS (
                        SELECT 1
                        FROM og_compat.product_moderation_decisions d
                        JOIN og_compat.listing_fee_assessments a ON a.decision_id = d.decision_id
                        WHERE d.product_id = p.product_id
                          AND d.decision = 'APPROVED'
                          AND d.created_at %1$s ?
                          AND (
                              a.amount_due = 0
                              OR EXISTS (
                                  SELECT 1
                                  FROM og_compat.listing_fee_charges c
                                  JOIN og_compat.listing_fee_receipts r ON r.charge_id = c.charge_id
                                  WHERE c.assessment_id = a.assessment_id
                                    AND c.state = 'CONFIRMED'
                                    AND r.confirmed_at %1$s ?
                              )
                          )
                    ) AS fee_paid_or_zero_before_cutoff,
                    EXISTS (
                        SELECT 1
                        FROM public.product_status_history h
                        WHERE h.product_id = p.product_id
                          AND h.source IN ('TRIGGER_INSERT', 'TRIGGER_UPDATE')
                          AND h.changed_at %1$s ?
                    ) AS has_trigger_before_cutoff,
                    EXISTS (
                        SELECT 1
                        FROM public.product_status_history h
                        WHERE h.product_id = p.product_id
                          AND h.source = 'TRIGGER_UPDATE'
                          AND h.old_status IN ('ACTIVE', 'SOLD')
                          AND h.changed_at >= ?
                    ) AS trigger_left_active_at_or_after_cutoff
                FROM og_compat.products p
                WHERE p.seller_id = ?
                ORDER BY p.product_id ASC
                """.formatted(opBefore),
                cutoffTs, cutoffTs, cutoffTs, cutoffTs, cutoffTs, cutoffTs, sellerId);

        if (productRows.isEmpty()) {
            return new ApprovedListingsAssessment(0, List.of());
        }

        // Load all trustworthy chronological status events for this seller's products in one query
        List<Map<String, Object>> eventRows = jdbcTemplate.queryForList("""
                SELECT product_id, event_time, event_rank, source_id, status, event_source FROM (
                    -- 1. Real trigger transitions in product_status_history (never V68_BACKFILL!)
                    SELECT h.product_id,
                           h.changed_at AS event_time,
                           CASE WHEN h.source = 'TRIGGER_INSERT' THEN 10 ELSE 20 END AS event_rank,
                           h.history_id AS source_id,
                           CASE WHEN h.new_deleted_at IS NOT NULL THEN 'DELETED' ELSE UPPER(h.new_status) END AS status,
                           h.source AS event_source
                    FROM public.product_status_history h
                    JOIN og_compat.products p ON p.product_id = h.product_id
                    WHERE p.seller_id = ?
                      AND h.source IN ('TRIGGER_INSERT', 'TRIGGER_UPDATE')

                    UNION ALL

                    -- 2. Zero-fee assessment publication (immediate open at approval)
                    SELECT d.product_id,
                           d.created_at AS event_time,
                           11 AS event_rank,
                           a.assessment_id AS source_id,
                           'ACTIVE' AS status,
                           'ZERO_FEE_OPEN' AS event_source
                    FROM og_compat.product_moderation_decisions d
                    JOIN og_compat.listing_fee_assessments a ON a.decision_id = d.decision_id
                    JOIN og_compat.products p ON p.product_id = d.product_id
                    WHERE p.seller_id = ?
                      AND d.decision = 'APPROVED'
                      AND a.amount_due = 0

                    UNION ALL

                    -- 3. Confirmed listing fee receipt publication
                    SELECT a.product_id,
                           r.confirmed_at AS event_time,
                           12 AS event_rank,
                           a.assessment_id AS source_id,
                           'ACTIVE' AS status,
                           'FEE_RECEIPT_OPEN' AS event_source
                    FROM og_compat.listing_fee_assessments a
                    JOIN og_compat.listing_fee_charges c ON c.assessment_id = a.assessment_id AND c.state = 'CONFIRMED'
                    JOIN og_compat.listing_fee_receipts r ON r.charge_id = c.charge_id
                    JOIN og_compat.products p ON p.product_id = a.product_id
                    WHERE p.seller_id = ?

                    UNION ALL

                    -- 4. Order placed on product (proves listing was open at order creation)
                    SELECT oi.product_id,
                           o.created_at AS event_time,
                           13 AS event_rank,
                           o.order_id AS source_id,
                           'ACTIVE' AS status,
                           'ORDER_ACTIVE' AS event_source
                    FROM og_compat.order_items oi
                    JOIN og_compat.orders o ON o.order_id = oi.order_id
                    JOIN og_compat.products p ON p.product_id = oi.product_id
                    WHERE p.seller_id = ?

                    UNION ALL

                    -- 5. Product audit_logs status transitions (e.g. PAY_LISTING_FEE_MOCK, HIDE_PRODUCT, REOPEN_PRODUCT)
                    SELECT al.entity_id AS product_id,
                           al.created_at AS event_time,
                           15 AS event_rank,
                           al.log_id AS source_id,
                           UPPER(al.new_values->>'status') AS status,
                           'AUDIT_LOG' AS event_source
                    FROM og_compat.audit_logs al
                    JOIN og_compat.products p ON p.product_id = al.entity_id
                    WHERE p.seller_id = ?
                      AND al.entity_type = 'PRODUCT'
                      AND al.new_values IS NOT NULL
                      AND NULLIF(btrim(al.new_values->>'status'), '') IS NOT NULL

                    UNION ALL

                    -- 6. Soft-delete timestamp
                    SELECT p.product_id,
                           p.deleted_at AS event_time,
                           25 AS event_rank,
                           p.product_id AS source_id,
                           'DELETED' AS status,
                           'SOFT_DELETE' AS event_source
                    FROM og_compat.products p
                    WHERE p.seller_id = ?
                      AND p.deleted_at IS NOT NULL
                ) ev
                ORDER BY product_id ASC, event_time ASC, event_rank ASC, source_id ASC
                """, sellerId, sellerId, sellerId, sellerId, sellerId, sellerId);

        Map<Long, List<ListingTimelineEvent>> eventsByProduct = new LinkedHashMap<>();
        for (Map<String, Object> er : eventRows) {
            long pid = ((Number) er.get("product_id")).longValue();
            Timestamp ts = (Timestamp) er.get("event_time");
            if (ts == null) continue;
            eventsByProduct.computeIfAbsent(pid, k -> new ArrayList<>()).add(new ListingTimelineEvent(
                    ts.toInstant(),
                    ((Number) er.get("event_rank")).intValue(),
                    ((Number) er.get("source_id")).longValue(),
                    (String) er.get("status"),
                    (String) er.get("event_source")
            ));
        }

        int verifiedCount = 0;
        List<ListingReconciliationItem> needsReconciliation = new ArrayList<>();

        for (Map<String, Object> row : productRows) {
            long productId = ((Number) row.get("product_id")).longValue();
            String currentStatus = (String) row.get("current_status");
            Timestamp createdTs = (Timestamp) row.get("created_at");
            Instant createdAt = createdTs != null ? createdTs.toInstant() : null;

            boolean approvedBeforeCutoff = Boolean.TRUE.equals(row.get("approved_before_cutoff"));
            boolean approvedAny = Boolean.TRUE.equals(row.get("approved_any"));
            boolean hasFeeAssessmentBeforeCutoff = Boolean.TRUE.equals(row.get("has_fee_assessment_before_cutoff"));
            boolean feePaidOrZeroBeforeCutoff = Boolean.TRUE.equals(row.get("fee_paid_or_zero_before_cutoff"));
            boolean hasTriggerBeforeCutoff = Boolean.TRUE.equals(row.get("has_trigger_before_cutoff"));
            boolean triggerLeftActiveAtOrAfterCutoff = Boolean.TRUE.equals(row.get("trigger_left_active_at_or_after_cutoff"));

            boolean createdBeforeCutoff = createdAt != null && isBeforeCutoff(createdAt, cutoffAt, exclusiveUpperBound);

            // 1. Approval proof before cutoff
            if (!approvedBeforeCutoff) {
                if (approvedAny) {
                    // Definitively approved at/after cutoff -> excluded from old cycle
                    continue;
                }
                if (createdBeforeCutoff && ("ACTIVE".equals(currentStatus) || "SOLD".equals(currentStatus) || "HIDDEN".equals(currentStatus))) {
                    needsReconciliation.add(new ListingReconciliationItem(
                            productId,
                            currentStatus,
                            "Bài cũ thiếu quyết định duyệt (product_moderation_decisions) trước mốc chốt; không suy đoán từ ngày tạo hoặc trạng thái hiện tại."
                    ));
                }
                continue;
            }

            // 2. Fee payment proof before cutoff (for fee-assessed listings)
            if (hasFeeAssessmentBeforeCutoff && !feePaidOrZeroBeforeCutoff) {
                // Fee required and not confirmed before cutoff -> definitively NOT published before cutoff
                continue;
            }

            // 3. Reconstruct point-in-time status at cutoff from the unified chronological timeline
            List<ListingTimelineEvent> timeline = eventsByProduct.getOrDefault(productId, List.of());
            List<ListingTimelineEvent> beforeEvents = new ArrayList<>();
            List<ListingTimelineEvent> atOrAfterEvents = new ArrayList<>();
            for (ListingTimelineEvent ev : timeline) {
                if (isBeforeCutoff(ev.eventTime(), cutoffAt, exclusiveUpperBound)) {
                    beforeEvents.add(ev);
                } else {
                    atOrAfterEvents.add(ev);
                }
            }

            if (beforeEvents.isEmpty()) {
                // No trustworthy open/status event before cutoff
                boolean openedAtOrAfter = atOrAfterEvents.stream()
                        .anyMatch(e -> "ACTIVE".equals(e.status()) || "SOLD".equals(e.status()));
                if (openedAtOrAfter
                        || "DRAFT".equals(currentStatus)
                        || "PENDING".equals(currentStatus)
                        || "APPROVED_AWAITING_FEE".equals(currentStatus)) {
                    // Proven opened at/after cutoff or never opened
                    continue;
                }
                needsReconciliation.add(new ListingReconciliationItem(
                        productId,
                        currentStatus,
                        "Bài đã duyệt trước mốc chốt nhưng chỉ có trạng thái hiện tại/backfill V68, thiếu căn cứ lịch sử mở bán thực tế trước mốc chốt."
                ));
                continue;
            }

            ListingTimelineEvent latestBeforeCutoff = beforeEvents.getLast();
            boolean activeOrSoldAtCutoff = "ACTIVE".equals(latestBeforeCutoff.status())
                    || "SOLD".equals(latestBeforeCutoff.status());

            if (!activeOrSoldAtCutoff) {
                // Latest trustworthy event before cutoff was HIDDEN / DELETED / REJECTED / PENDING / etc.
                // Even if re-opened after cutoff (currentStatus == ACTIVE), it was NOT open at cutoff!
                continue;
            }

            // Latest trustworthy event before cutoff IS ACTIVE or SOLD.
            // If real trigger history covers the listing before cutoff, latestBeforeCutoff is authoritative.
            if (hasTriggerBeforeCutoff) {
                verifiedCount++;
                continue;
            }

            // Pre-V68 listing (no trigger row before cutoff): cross-check against current status to detect
            // untracked pre-V68 hides/removals whose transition timestamp is unknown.
            if ("ACTIVE".equals(currentStatus) || "SOLD".equals(currentStatus)) {
                verifiedCount++;
                continue;
            }

            // Currently HIDDEN/REJECTED/etc. (pre-V68): only count if a trustworthy event at/after cutoff
            // explains leaving ACTIVE/SOLD (e.g., audit_logs HIDE_PRODUCT >= cutoff or TRIGGER_UPDATE from ACTIVE >= cutoff).
            boolean explainedAfterCutoff = triggerLeftActiveAtOrAfterCutoff
                    || atOrAfterEvents.stream().anyMatch(e ->
                            currentStatus.equals(e.status()) || "HIDDEN".equals(e.status())
                                    || "REJECTED".equals(e.status()) || "DELETED".equals(e.status()));
            if (explainedAfterCutoff) {
                verifiedCount++;
                continue;
            }

            needsReconciliation.add(new ListingReconciliationItem(
                    productId,
                    currentStatus,
                    "Bài đã duyệt và mở bán trước mốc chốt nhưng đã chuyển sang trạng thái " + currentStatus
                            + " trước khi nâng cấp V68; thiếu lịch sử chuyển trạng thái để xác định thời điểm đổi trạng thái so với mốc chốt."
            ));
        }

        return new ApprovedListingsAssessment(verifiedCount, needsReconciliation);
    }

    private static boolean isBeforeCutoff(Instant ts, Instant cutoffAt, boolean exclusiveUpperBound) {
        return exclusiveUpperBound ? ts.isBefore(cutoffAt) : !ts.isAfter(cutoffAt);
    }

    private int queryCompletedOrdersCount(Long sellerId, Instant windowStartAt, Instant cutoffAt, boolean exclusiveUpperBound) {
        String op = exclusiveUpperBound ? "<" : "<=";
        Integer count = jdbcTemplate.queryForObject("""
                SELECT COUNT(DISTINCT o.order_id)
                FROM og_compat.orders o
                WHERE o.seller_id = ?
                  AND o.status = 'COMPLETED'
                  AND o.completed_at IS NOT NULL
                  AND o.completed_at >= ?
                  AND o.completed_at %s ?
                """.formatted(op), Integer.class, sellerId, Timestamp.from(windowStartAt), Timestamp.from(cutoffAt));
        return count != null ? count : 0;
    }

    private int queryDeliveredOrdersCount(Long sellerId, Instant windowStartAt, Instant cutoffAt, boolean exclusiveUpperBound) {
        String op = exclusiveUpperBound ? "<" : "<=";
        Integer count = jdbcTemplate.queryForObject("""
                SELECT COUNT(DISTINCT o.order_id)
                FROM og_compat.orders o
                WHERE o.seller_id = ?
                  AND o.valid_delivered_at IS NOT NULL
                  AND o.valid_delivered_at >= ?
                  AND o.valid_delivered_at %s ?
                """.formatted(op), Integer.class, sellerId, Timestamp.from(windowStartAt), Timestamp.from(cutoffAt));
        return count != null ? count : 0;
    }

    private int queryReturnedOrRefundedAmongDeliveredCount(Long sellerId, Instant windowStartAt, Instant cutoffAt, boolean exclusiveUpperBound) {
        // Chỉ tính đơn thuộc đúng tập giao thành công hợp lệ trong 2 tháng VÀ đã trả hàng hợp lệ (valid_returned_at < cutoffAt)
        // HOẶC đã có phán quyết hoàn tiền cuối FULL_GOODS_REFUND < cutoffAt
        // HOẶC đã có bút toán hoàn tiền người mua được xác nhận (REFUND_BUYER CONFIRMED < cutoffAt).
        // APPROVE_RETURN ở Vòng 1 chỉ cho phép gửi trả, KHÔNG được tính riêng vào tử số.
        String op = exclusiveUpperBound ? "<" : "<=";
        Integer count = jdbcTemplate.queryForObject("""
                SELECT COUNT(DISTINCT o.order_id)
                FROM og_compat.orders o
                WHERE o.seller_id = ?
                  AND o.valid_delivered_at IS NOT NULL
                  AND o.valid_delivered_at >= ?
                  AND o.valid_delivered_at %s ?
                  AND (
                      EXISTS (
                          SELECT 1
                          FROM og_compat.cases c
                          WHERE c.order_id = o.order_id
                            AND c.case_type = 'RETURN'
                            AND (
                                (c.valid_returned_at IS NOT NULL AND c.valid_returned_at %s ?)
                                OR EXISTS (
                                    SELECT 1
                                    FROM og_compat.case_rounds cr
                                    JOIN og_compat.case_decisions cd ON cd.round_id = cr.round_id
                                    WHERE cr.case_id = c.case_id
                                      AND cd.is_final = true
                                      AND cd.outcome = 'FULL_GOODS_REFUND'
                                      AND cd.decided_at %s ?
                                )
                            )
                      )
                      OR EXISTS (
                          SELECT 1
                          FROM og_compat.order_fund_components ofc
                          JOIN og_compat.settlement_operations so ON so.component_id = ofc.component_id
                          WHERE ofc.order_id = o.order_id
                            AND so.operation_type = 'REFUND_BUYER'
                            AND so.state = 'CONFIRMED'
                            AND COALESCE(so.confirmed_at, so.requested_at) %s ?
                      )
                  )
                """.formatted(op, op, op, op), Integer.class, sellerId, Timestamp.from(windowStartAt), Timestamp.from(cutoffAt),
                Timestamp.from(cutoffAt), Timestamp.from(cutoffAt), Timestamp.from(cutoffAt));
        return count != null ? count : 0;
    }

    private int queryVerifiedReportsCount(Long sellerId, Instant windowStartAt, Instant cutoffAt, boolean exclusiveUpperBound) {
        String op = exclusiveUpperBound ? "<" : "<=";
        Integer count = jdbcTemplate.queryForObject("""
                SELECT COUNT(DISTINCT COALESCE(NULLIF(btrim(r.incident_key), ''), 'REPORT:' || r.report_id))
                FROM og_compat.reports r
                WHERE r.reported_user_id = ?
                  AND r.status = 'RESOLVED'
                  AND r.resolved_by IS NOT NULL
                  AND og_has_role(r.resolved_by, 'KTV')
                  -- Ledger-only reports created by DisputeRepository.recordPenalty() to satisfy the
                  -- penalty_ledger FK/trigger are not user reports; the dispute itself is already
                  -- reflected by the refund/dispute KPI criteria, so counting them would double-penalize.
                  AND NOT starts_with(COALESCE(r.incident_key, ''), 'DISPUTE_PENALTY:')
                  AND r.resolved_at IS NOT NULL
                  AND r.resolved_at >= ?
                  AND r.resolved_at %s ?
                """.formatted(op), Integer.class, sellerId, Timestamp.from(windowStartAt), Timestamp.from(cutoffAt));
        return count != null ? count : 0;
    }

    private void assertAuthorizedReviewer(Long actorId) {
        if (actorId == null) {
            throw new AccessDeniedException("Yêu cầu tài khoản KTV hoặc Admin để thực hiện thao tác này.");
        }
        Boolean authorized = jdbcTemplate.queryForObject(
                "SELECT (og_has_role(?, 'KTV') OR og_has_role(?, 'ADMIN'))",
                Boolean.class, actorId, actorId);
        if (!Boolean.TRUE.equals(authorized)) {
            throw new AccessDeniedException("Tài khoản #" + actorId + " không có quyền KTV hoặc Admin.");
        }
    }

    private void ensureRewardAccountExists(Long userId) {
        Integer count = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM og_compat.reward_accounts WHERE user_id = ?",
                Integer.class, userId);
        if (count == null || count == 0) {
            jdbcTemplate.update("INSERT INTO og_compat.reward_accounts(user_id) VALUES (?)", userId);
        }
    }

    private Optional<GrantResult> findGrantByKey(String prog, Long sellerId, String cycleMonth) {
        List<GrantResult> results = jdbcTemplate.query("""
                SELECT grant_id, evaluation_id, program_code, seller_id, cycle_month, policy_version,
                       granted_amount, clawed_back_amount, unrecovered_amount, wallet_label,
                       ledger_entry_id, approved_by, approval_note, status, granted_at
                FROM public.seller_kpi_reward_grants
                WHERE program_code = ? AND seller_id = ? AND cycle_month = ?
                """,
                (rs, rowNum) -> new GrantResult(
                        rs.getObject("grant_id", UUID.class),
                        rs.getObject("evaluation_id", UUID.class),
                        rs.getString("program_code"),
                        rs.getLong("seller_id"),
                        rs.getString("cycle_month"),
                        rs.getString("policy_version"),
                        rs.getLong("granted_amount"),
                        rs.getLong("clawed_back_amount"),
                        rs.getLong("unrecovered_amount"),
                        rs.getString("wallet_label"),
                        rs.getObject("ledger_entry_id", UUID.class),
                        rs.getLong("approved_by"),
                        rs.getString("approval_note"),
                        rs.getString("status"),
                        rs.getTimestamp("granted_at").toInstant(),
                        false),
                prog, sellerId, cycleMonth);
        return results.stream().findFirst();
    }

    private Optional<ClawbackResult> findClawbackByCommandKey(String commandKey, Long sellerId) {
        List<ClawbackResult> results = jdbcTemplate.query("""
                SELECT c.clawback_id, c.grant_id, c.seller_id, c.original_ledger_entry_id, c.offsetting_ledger_entry_id,
                       c.requested_amount, c.recovered_amount, c.unrecovered_amount, c.reason, c.actor_id,
                       c.command_key, c.created_at, g.status AS grant_status
                FROM public.seller_kpi_reward_clawbacks c
                JOIN public.seller_kpi_reward_grants g ON g.grant_id = c.grant_id
                WHERE c.command_key = ?
                """,
                (rs, rowNum) -> new ClawbackResult(
                        rs.getObject("clawback_id", UUID.class),
                        rs.getObject("grant_id", UUID.class),
                        rs.getLong("seller_id"),
                        rs.getObject("original_ledger_entry_id", UUID.class),
                        rs.getObject("offsetting_ledger_entry_id", UUID.class),
                        rs.getLong("requested_amount"),
                        rs.getLong("recovered_amount"),
                        rs.getLong("unrecovered_amount"),
                        getWalletBalance(sellerId),
                        rs.getString("reason"),
                        rs.getLong("actor_id"),
                        rs.getString("command_key"),
                        rs.getString("grant_status"),
                        rs.getTimestamp("created_at").toInstant(),
                        true),
                commandKey);
        return results.stream().findFirst();
    }

    private GrantResult withIdempotentReplay(GrantResult g) {
        return new GrantResult(
                g.grantId(), g.evaluationId(), g.programCode(), g.sellerId(), g.cycleMonth(), g.policyVersion(),
                g.grantedAmount(), g.clawedBackAmount(), g.unrecoveredAmount(), g.walletLabel(),
                g.ledgerEntryId(), g.approvedBy(), g.approvalNote(), g.status(), g.grantedAt(), true);
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception e) {
            throw new IllegalStateException("Không thể tuần tự hóa dữ liệu KPI sang JSON.", e);
        }
    }
}
