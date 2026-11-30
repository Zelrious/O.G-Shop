package com.oldbutgold.shop.modules.payment.application;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public class GroupPaymentDtos {

    public record CreateGroupPaymentRequest(
            @NotNull UUID groupId
    ) {}

    public record GroupMockPaymentRequest(
            @NotNull UUID groupId,
            @NotBlank String outcome
    ) {}

    public record GroupPaymentOrderSummary(
            Long orderId,
            Long sellerId,
            Boolean returnAllowed,
            BigDecimal subtotal,
            BigDecimal shippingFee,
            BigDecimal voucherDiscountAmount,
            BigDecimal shippingDiscountAmount,
            BigDecimal pointsDiscountAmount,
            BigDecimal pointsShippingDiscountAmount,
            BigDecimal totalAmount,
            String status,
            int itemCount
    ) {}

    public record GroupPaymentInfoResponse(
            UUID groupId,
            String state,
            String deliveryMethod,
            String carrier,
            String paymentMethod,
            BigDecimal expectedTotal,
            BigDecimal groupSubtotal,
            BigDecimal groupShippingFee,
            BigDecimal groupVoucherDiscount,
            BigDecimal groupShippingDiscount,
            BigDecimal groupPointsDiscount,
            Long coinsUsed,
            Instant createdAt,
            Instant paymentDueAt,
            String latestAttemptStatus,
            String latestTxnRef,
            List<GroupPaymentOrderSummary> orders
    ) {}

    public record GroupMockPaymentResultResponse(
            UUID groupId,
            String groupState,
            String attemptStatus,
            String txnRef,
            BigDecimal amount,
            boolean alreadyConfirmed,
            String message,
            List<GroupPaymentOrderSummary> orders
    ) {}

    public record GroupPaymentResponse(
            UUID intentId,
            Long attemptId,
            String txnRef,
            BigDecimal amount,
            String currency,
            String paymentUrl,
            Instant expiresAt
    ) {}

    public record GroupPaymentIpnResult(
            String rspCode,
            String message,
            UUID intentId,
            String disposition
    ) {}
}

