package com.oldbutgold.shop.modules.commerce.application;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public final class SellerKpiRewardDtos {

    private SellerKpiRewardDtos() {}

    public record MetricCheck(
            String metricCode,
            String description,
            Object actualValue,
            String requiredRule,
            boolean passed,
            String reason
    ) {}

    public record EvaluationResult(
            UUID evaluationId,
            String programCode,
            Long sellerId,
            String cycleMonth,
            String policyVersion,
            String timezone,
            Instant windowStartAt,
            Instant cutoffAt,
            boolean dryRun,
            Instant sellerApprovedAt,
            boolean tenureMet,
            int approvedListingsCount,
            int completedOrders2m,
            int deliveredOrders2m,
            int returnedOrders2m,
            BigDecimal returnRatePercent,
            int verifiedReports2m,
            boolean eligible,
            long rewardCoins,
            String walletLabel,
            List<MetricCheck> metrics,
            List<String> failureReasons,
            Map<String, Object> evidenceSnapshot,
            String status,
            Instant evaluatedAt
    ) {}

    public record GrantResult(
            UUID grantId,
            UUID evaluationId,
            String programCode,
            Long sellerId,
            String cycleMonth,
            String policyVersion,
            long grantedAmount,
            long clawedBackAmount,
            long unrecoveredAmount,
            String walletLabel,
            UUID ledgerEntryId,
            Long approvedBy,
            String approvalNote,
            String status,
            Instant grantedAt,
            boolean idempotentReplay
    ) {}

    public record ClawbackResult(
            UUID clawbackId,
            UUID grantId,
            Long sellerId,
            UUID originalLedgerEntryId,
            UUID offsettingLedgerEntryId,
            long requestedAmount,
            long recoveredAmount,
            long unrecoveredAmount,
            long sellerWalletBalanceAfter,
            String reason,
            Long actorId,
            String commandKey,
            String grantStatusAfter,
            Instant createdAt,
            boolean idempotentReplay
    ) {}

    public record EvaluateRequest(
            Long sellerId,
            String cycleMonth,
            Instant cutoffAt,
            Boolean dryRun
    ) {}

    public record ApproveGrantRequest(
            String approvalNote
    ) {}

    public record ClawbackRequest(
            Long amount,
            String reason,
            String commandKey
    ) {}

    public record EvaluationQueueItem(
            UUID evaluationId,
            String programCode,
            Long sellerId,
            String cycleMonth,
            String policyVersion,
            String timezone,
            Instant windowStartAt,
            Instant cutoffAt,
            Instant sellerApprovedAt,
            boolean tenureMet,
            int approvedListingsCount,
            int completedOrders2m,
            int deliveredOrders2m,
            int returnedOrders2m,
            BigDecimal returnRatePercent,
            int verifiedReports2m,
            boolean eligible,
            long rewardCoins,
            String walletLabel,
            List<String> failureReasons,
            Map<String, Object> evidenceSnapshot,
            String status,
            Instant evaluatedAt,
            Long approvedBy,
            Instant approvedAt,
            String approvalNote
    ) {}

    public record MonthlyBatchEvaluationResult(
            String cycleMonth,
            int totalScanned,
            int eligiblePendingCount,
            int ineligibleCount,
            int alreadyEvaluatedCount,
            int failedCount
    ) {}
}
