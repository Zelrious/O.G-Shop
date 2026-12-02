package com.oldbutgold.shop.modules.commerce.api;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

public final class AdminSystemFeeDtos {
    private AdminSystemFeeDtos() {}

    public record ListingFeePolicyResponse(
            Long policyId,
            String policyCode,
            BigDecimal thresholdAmount,
            BigDecimal fixedBelow,
            BigDecimal rateAtOrAbove,
            Instant effectiveFrom,
            Instant effectiveUntil,
            Long createdBy,
            String createdByName,
            String phase // ACTIVE, SCHEDULED, EXPIRED
    ) {}

    public record TransactionFeePolicyResponse(
            Long feePolicyId,
            String policyCode,
            String policyName,
            BigDecimal buyerFeeRate,
            BigDecimal buyerFixedFee,
            BigDecimal sellerFeeRate,
            BigDecimal sellerFixedFee,
            BigDecimal minimumBuyerFee,
            BigDecimal maximumBuyerFee,
            BigDecimal minimumSellerFee,
            BigDecimal maximumSellerFee,
            String currency,
            String status,
            int version,
            Instant effectiveFrom,
            Instant effectiveTo,
            Instant createdAt,
            Long createdBy,
            String createdByName
    ) {}

    public record SystemFeesOverviewResponse(
            ListingFeePolicyResponse activeListingPolicy,
            List<ListingFeePolicyResponse> listingPolicies,
            TransactionFeePolicyResponse activeTransactionPolicy,
            List<TransactionFeePolicyResponse> transactionPolicies
    ) {}

    public record CreateListingFeePolicyRequest(
            @NotBlank(message = "Mã biểu phí đăng tin không được để trống.")
            @Size(max = 60, message = "Mã biểu phí tối đa 60 ký tự.")
            String policyCode,
            @NotNull(message = "Ngưỡng giá niêm yết không được để trống.")
            @DecimalMin(value = "1", message = "Ngưỡng giá niêm yết phải lớn hơn 0.")
            BigDecimal thresholdAmount,
            @NotNull(message = "Mức phí cố định dưới ngưỡng không được để trống.")
            @DecimalMin(value = "0", message = "Mức phí cố định phải >= 0.")
            BigDecimal fixedBelow,
            @NotNull(message = "Tỷ lệ phí từ ngưỡng trở lên không được để trống.")
            @DecimalMin(value = "0", message = "Tỷ lệ phí phải từ 0 đến 1.")
            @DecimalMax(value = "1", message = "Tỷ lệ phí phải từ 0 đến 1.")
            BigDecimal rateAtOrAbove,
            @NotNull(message = "Thời điểm bắt đầu hiệu lực không được để trống.")
            Instant effectiveFrom
    ) {}

    public record CreateTransactionFeePolicyRequest(
            @NotBlank(message = "Mã biểu phí giao dịch không được để trống.")
            @Size(max = 50, message = "Mã biểu phí tối đa 50 ký tự.")
            String policyCode,
            @NotBlank(message = "Tên biểu phí giao dịch không được để trống.")
            @Size(max = 120, message = "Tên biểu phí tối đa 120 ký tự.")
            String policyName,
            @NotNull(message = "Tỷ lệ phí người mua không được để trống.")
            @DecimalMin(value = "0", message = "Tỷ lệ phí người mua phải từ 0 đến 1.")
            @DecimalMax(value = "1", message = "Tỷ lệ phí người mua phải từ 0 đến 1.")
            BigDecimal buyerFeeRate,
            @NotNull(message = "Phí cố định người mua không được để trống.")
            @DecimalMin(value = "0", message = "Phí cố định người mua phải >= 0.")
            BigDecimal buyerFixedFee,
            @NotNull(message = "Tỷ lệ phí người bán không được để trống.")
            @DecimalMin(value = "0", message = "Tỷ lệ phí người bán phải từ 0 đến 1.")
            @DecimalMax(value = "1", message = "Tỷ lệ phí người bán phải từ 0 đến 1.")
            BigDecimal sellerFeeRate,
            @NotNull(message = "Phí cố định người bán không được để trống.")
            @DecimalMin(value = "0", message = "Phí cố định người bán phải >= 0.")
            BigDecimal sellerFixedFee,
            BigDecimal minimumBuyerFee,
            BigDecimal maximumBuyerFee,
            BigDecimal minimumSellerFee,
            BigDecimal maximumSellerFee
    ) {}
}
