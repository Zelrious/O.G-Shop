package com.oldbutgold.shop.modules.commerce.api;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

public final class CartDtos {
    private CartDtos() {}

    public record CartItemResponse(
            long productId,
            String title,
            BigDecimal listedPrice,
            /** Giá Người bán đã chấp nhận cho Người mua này, chỉ áp cho 1 món; null khi không có. */
            BigDecimal agreedPrice,
            Long acceptedOfferId,
            int quantity,
            int quantityAvailable,
            Boolean returnAllowed,
            String thumbnailUrl,
            String condition,
            long sellerId,
            String sellerName,
            String location,
            boolean requiresBuyerEkyc,
            String productStatus,
            String workflowModel,
            String availabilityStatus,
            String availabilityMessage,
            long itemVersion,
            Instant addedAt
    ) {}

    public record CartResponse(
            Long cartId,
            long ownerUserId,
            long cartVersion,
            int totalItems,
            int totalQuantity,
            BigDecimal referenceTotalAmount,
            boolean replayed,
            Instant updatedAt,
            List<CartItemResponse> items
    ) {}

    public record AddCartItemRequest(
            @NotNull(message = "Mã sản phẩm không được để trống")
            Long productId,
            @NotNull(message = "Số lượng không được để trống")
            @Min(value = 1, message = "Số lượng phải là số nguyên dương")
            @Max(value = 1000, message = "Số lượng vượt quá giới hạn cho phép")
            Integer quantity,
            @Size(max = 100, message = "commandKey tối đa 100 ký tự")
            String commandKey
    ) {}

    public record UpdateCartItemQuantityRequest(
            @NotNull(message = "Số lượng không được để trống")
            @Min(value = 1, message = "Số lượng phải là số nguyên dương")
            @Max(value = 1000, message = "Số lượng vượt quá giới hạn cho phép")
            Integer quantity,
            Long expectedItemVersion,
            @Size(max = 100, message = "commandKey tối đa 100 ký tự")
            String commandKey
    ) {}

    public record ImportCartItemInput(
            @NotNull(message = "Mã sản phẩm không được để trống")
            Long productId,
            @NotNull(message = "Số lượng không được để trống")
            @Min(value = 1, message = "Số lượng phải là số nguyên dương")
            @Max(value = 1000, message = "Số lượng vượt quá giới hạn cho phép")
            Integer quantity
    ) {}

    public record ImportCartRequest(
            @NotBlank(message = "importKey là bắt buộc để chống nhập trùng")
            @Size(max = 100, message = "importKey tối đa 100 ký tự")
            String importKey,
            @NotEmpty(message = "Danh sách sản phẩm cần nhập không được để trống")
            @Size(max = 100, message = "Tối đa 100 sản phẩm mỗi lần nhập")
            List<@Valid ImportCartItemInput> items
    ) {}

    public record ImportItemOutcome(
            long productId,
            int requestedQuantity,
            int appliedQuantity,
            String status,
            String code,
            String message
    ) {}

    public record ImportCartResponse(
            String importKey,
            boolean replayed,
            int importedCount,
            int adjustedCount,
            int rejectedCount,
            List<ImportItemOutcome> outcomes,
            CartResponse cart
    ) {}
}

