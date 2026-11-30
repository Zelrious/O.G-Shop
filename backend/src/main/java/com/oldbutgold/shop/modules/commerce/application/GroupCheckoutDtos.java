package com.oldbutgold.shop.modules.commerce.application;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public class GroupCheckoutDtos {

    public record ShippingAddressDto(
            @NotBlank String recipientName,
            @NotBlank String phoneNumber,
            @NotBlank String province,
            @NotBlank String district,
            @NotBlank String ward,
            @NotBlank String detailAddress
    ) {}

    public record GroupCheckoutItemRequest(
            @NotNull Long productId,
            @Min(1) int quantity,
            Long acceptedOfferId,
            Boolean expectedReturnAllowed,
            BigDecimal expectedUnitPrice
    ) {
        public GroupCheckoutItemRequest(Long productId, int quantity, Long acceptedOfferId) {
            this(productId, quantity, acceptedOfferId, null, null);
        }
    }

    public record GroupCheckoutRequest(
            @NotBlank String commandKey,
            @NotNull @Valid ShippingAddressDto shippingAddress,
            @NotBlank String deliveryMethod,
            String carrier,
            @NotBlank String paymentMethod,
            String voucherCode,
            Long coinsRequested,
            @NotEmpty List<@Valid GroupCheckoutItemRequest> items,
            UUID quickAuthResultId,
            // Total the Buyer confirmed on screen; when present the order is refused if it no longer matches (UC24 6a).
            BigDecimal expectedTotal
    ) {
        public GroupCheckoutRequest(
                String commandKey,
                ShippingAddressDto shippingAddress,
                String deliveryMethod,
                String carrier,
                String paymentMethod,
                String voucherCode,
                Long coinsRequested,
                List<GroupCheckoutItemRequest> items,
                UUID quickAuthResultId
        ) {
            this(commandKey, shippingAddress, deliveryMethod, carrier, paymentMethod, voucherCode, coinsRequested, items, quickAuthResultId, null);
        }

        public GroupCheckoutRequest(
                String commandKey,
                ShippingAddressDto shippingAddress,
                String deliveryMethod,
                String carrier,
                String paymentMethod,
                String voucherCode,
                Long coinsRequested,
                List<GroupCheckoutItemRequest> items
        ) {
            this(commandKey, shippingAddress, deliveryMethod, carrier, paymentMethod, voucherCode, coinsRequested, items, null);
        }
    }

    public record OrderItemResponse(
            Long orderItemId,
            Long productId,
            String productTitle,
            int quantity,
            BigDecimal listedPrice,
            BigDecimal agreedPrice,
            BigDecimal voucherAllocation,
            BigDecimal pointsAllocation,
            BigDecimal buyerLineTotal,
            BigDecimal sellerLineProceeds,
            Long productRevisionId,
            Boolean returnAllowed
    ) {}

    public record OrderResponse(
            Long orderId,
            Long sellerId,
            Boolean returnAllowed,
            String deliveryMethod,
            String carrier,
            LocalDate handoverDay,
            BigDecimal subtotal,
            BigDecimal shippingFee,
            BigDecimal voucherDiscountAmount,
            BigDecimal pointsDiscountAmount,
            BigDecimal totalAmount,
            BigDecimal sellerProceeds,
            String status,
            List<OrderItemResponse> items
    ) {}

    public record GroupCheckoutResponse(
            UUID groupId,
            Long buyerId,
            String commandKey,
            String state,
            String deliveryMethod,
            String carrier,
            String paymentMethod,
            BigDecimal expectedTotal,
            BigDecimal groupSubtotal,
            BigDecimal groupShippingFee,
            BigDecimal groupVoucherDiscount,
            BigDecimal groupPointsDiscount,
            Long coinsUsed,
            Instant createdAt,
            Instant paymentDueAt,
            Long rewardPolicyId,
            List<OrderResponse> orders
    ) {}

    public record GroupCheckoutExecutionResult(
            GroupCheckoutResponse response,
            boolean isIdempotentReplay
    ) {}

    public record GroupCheckoutPreviewItemRequest(
            @NotNull Long productId,
            @Min(1) int quantity,
            Long acceptedOfferId,
            BigDecimal expectedUnitPrice,
            Boolean expectedReturnAllowed
    ) {}

    public record GroupCheckoutPreviewRequest(
            String deliveryMethod,
            String carrier,
            String voucherCode,
            Long coinsRequested,
            @NotEmpty List<@Valid GroupCheckoutPreviewItemRequest> items
    ) {}

    public record ItemIssueDto(
            Long productId,
            String productTitle,
            String code,
            String severity,
            String message,
            BigDecimal previousUnitPrice,
            BigDecimal currentUnitPrice,
            Integer requestedQuantity,
            Integer availableQuantity,
            Boolean previousReturnAllowed,
            Boolean currentReturnAllowed,
            Boolean requiresBuyerEkyc,
            Boolean buyerEkycVerified
    ) {}

    public record PreviewOrderItemDto(
            Long productId,
            String productTitle,
            Long sellerId,
            String sellerName,
            String thumbnailUrl,
            int quantity,
            int availableQuantity,
            BigDecimal listedPrice,
            BigDecimal agreedPrice,
            String priceSource,
            BigDecimal lineSubtotal,
            BigDecimal voucherAllocation,
            BigDecimal pointsAllocation,
            BigDecimal buyerLineTotal,
            Boolean returnAllowed,
            Boolean requiresBuyerEkyc,
            List<String> deliveryOptions
    ) {}

    public record PreviewOrderDto(
            Long sellerId,
            String sellerName,
            Boolean returnAllowed,
            String deliveryMethod,
            String carrier,
            BigDecimal subtotal,
            BigDecimal shippingFee,
            BigDecimal voucherDiscountAmount,
            BigDecimal shippingDiscountAmount,
            BigDecimal pointsDiscountAmount,
            BigDecimal pointsShippingDiscountAmount,
            BigDecimal totalAmount,
            List<PreviewOrderItemDto> items
    ) {}

    public record PaymentGroupPreviewDto(
            int groupIndex,
            String deliveryMethod,
            String carrier,
            boolean compatibleWithSelectedDelivery,
            boolean requiresQuickAuth,
            BigDecimal groupSubtotal,
            BigDecimal groupShippingFee,
            BigDecimal groupVoucherDiscount,
            BigDecimal groupShippingDiscount,
            BigDecimal groupPointsDiscount,
            Long coinsUsed,
            BigDecimal expectedTotal,
            boolean zeroAmount,
            List<PreviewOrderDto> orders
    ) {}

    public record GroupCheckoutPreviewResponse(
            boolean canCheckout,
            boolean requiresReconfirmation,
            boolean buyerEkycVerified,
            long buyerCoinBalance,
            long maxRedeemableCoins,
            boolean coinRedemptionEnabled,
            boolean coinsAdjusted,
            String voucherCode,
            String voucherError,
            BigDecimal grandTotalPayable,
            List<ItemIssueDto> issues,
            List<PaymentGroupPreviewDto> paymentGroups
    ) {}
}

