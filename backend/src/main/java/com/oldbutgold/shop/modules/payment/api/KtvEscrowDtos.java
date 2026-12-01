package com.oldbutgold.shop.modules.payment.api;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class KtvEscrowDtos {

    private KtvEscrowDtos() {}

    public enum EscrowMonitorStatus {
        HELD,
        BLOCKED_BY_CASE,
        PENDING_CONFIRMATION,
        SETTLEMENT_FAILED,
        RELEASED,
        REFUNDED
    }

    public record EscrowSummaryStats(
            long totalOrdersCount,
            long totalHeldAmountVnd,
            long totalBlockedByCaseAmountVnd,
            long totalPendingConfirmationAmountVnd,
            long totalFailedAmountVnd,
            long totalReleasedSimulatedAmountVnd,
            long totalRefundedAmountVnd
    ) {}

    public record EscrowOrderItemSummary(
            long orderId,
            String orderCode,
            UUID checkoutGroupId,
            int groupOrderCount,
            String orderStatus,
            EscrowMonitorStatus escrowStatus,
            long buyerId,
            String buyerName,
            long sellerId,
            String sellerName,
            String primaryProductTitle,
            int itemCount,
            long goodsSubtotalVnd,
            long buyerPaidGoodsVnd,
            long shippingFeeVnd,
            long buyerPaidShippingVnd,
            long voucherSubsidyVnd,
            long pointsSubsidyVnd,
            long platformGoodsSubsidyVnd,
            long platformShippingSubsidyVnd,
            long heldAmountVnd,
            long pendingConfirmationAmountVnd,
            long failedOperationAmountVnd,
            long releasedSimulatedAmountVnd,
            long refundedAmountVnd,
            Instant paidConfirmedAt,
            Instant validDeliveredAt,
            Instant releaseDeadlineAt,
            Instant earlyCompletedAt,
            Instant completedAt,
            String holdReasonCode,
            String holdReasonLabel,
            boolean hasOpenBlockingCase,
            Long openCaseId,
            String openCaseType,
            String openCaseState,
            String openCaseSource,
            boolean hasReleaseDecision,
            boolean releaseConfirmed,
            Instant updatedAt
    ) {}

    public record EscrowListResponse(
            EscrowSummaryStats summary,
            List<EscrowOrderItemSummary> items,
            int page,
            int size,
            long totalElements,
            int totalPages,
            boolean hasNext
    ) {}

    public record FundComponentLedgerDto(
            UUID componentId,
            String componentType,
            long confirmedAmountVnd,
            long reservedAmountVnd,
            long refundedAmountVnd,
            long releasedAmountVnd,
            long remainingHeldVnd,
            String fundingReference,
            Instant confirmedAt
    ) {}

    public record SettlementOperationLedgerDto(
            UUID operationId,
            UUID componentId,
            String componentType,
            String operationType,
            String causeType,
            String state,
            long amountVnd,
            Long recipientUserId,
            String provider,
            String providerOperationId,
            String failureReason,
            Long caseDecisionId,
            Instant requestedAt,
            Instant confirmedAt,
            String commandKey
    ) {}

    public record MoneyHoldDto(
            UUID holdId,
            UUID componentId,
            String componentType,
            String sourceKey,
            String reason,
            Instant openedAt,
            Instant closedAt
    ) {}

    public record RelatedCaseDto(
            long caseId,
            String source,
            String caseType,
            String state,
            Instant createdAt,
            Instant closedAt,
            String latestDecisionOutcome,
            String summary
    ) {}

    public record OrderLineSummaryDto(
            long productId,
            String productTitle,
            int quantity,
            long agreedPriceVnd,
            long voucherAllocationVnd,
            long pointsAllocationVnd,
            long buyerLineTotalVnd,
            long sellerLineProceedsVnd
    ) {}

    public record EscrowOrderDetailResponse(
            EscrowOrderItemSummary order,
            List<Long> siblingOrderIds,
            List<OrderLineSummaryDto> orderLines,
            List<FundComponentLedgerDto> fundComponents,
            List<SettlementOperationLedgerDto> settlementOperations,
            List<MoneyHoldDto> activeHolds,
            List<RelatedCaseDto> relatedCases,
            String reconciliationNote
    ) {}
}

