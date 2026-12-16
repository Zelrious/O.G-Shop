package com.oldbutgold.shop.modules.catalog.api;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonIgnore;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.CategoryEntity;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductEntity;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductMediaEntity;
import com.oldbutgold.shop.modules.identity.application.IdentityCatalogFacade;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

public final class CatalogDtos {
    private CatalogDtos() {
    }

    public record CategoryResponse(
            long categoryId,
            String categoryName,
            String slug,
            String description,
            int displayOrder
    ) {
        public static CategoryResponse from(CategoryEntity entity) {
            return new CategoryResponse(
                    entity.getId(),
                    entity.getCategoryName(),
                    entity.getSlug(),
                    entity.getDescription(),
                    entity.getDisplayOrder()
            );
        }
    }

    public record SellerSummary(
            long sellerId,
            String displayName,
            String trustLabel
    ) {
        public static SellerSummary from(IdentityCatalogFacade.SellerPublicSummary s) {
            return new SellerSummary(s.sellerId(), s.displayName(), s.trustLabel());
        }
    }

    /**
     * {@code source}: PERSONALIZED (theo lịch sử của Buyer), POPULAR (Buyer chưa có lịch sử hoặc lịch sử chưa khớp tin nào —
     * món được nhiều người xem gần đây), SIMILAR (khối sản phẩm tương tự ở trang chi tiết). TASK-0142.
     */
    public record RecommendationResponse(
            List<ProductSummaryResponse> items,
            int total,
            String source,
            /** TASK-0146: mã lần trả danh sách, client gửi lại khi bấm; null nếu không ghi được lượt hiển thị. */
            String requestId
    ) {
        public static final String PERSONALIZED = "PERSONALIZED";
        public static final String POPULAR = "POPULAR";
        public static final String SIMILAR = "SIMILAR";

        public RecommendationResponse(List<ProductSummaryResponse> items, int total, String source) {
            this(items, total, source, null);
        }

        public RecommendationResponse(List<ProductSummaryResponse> items, int total) {
            this(items, total, PERSONALIZED);
        }

        public RecommendationResponse withRequestId(String id) {
            return new RecommendationResponse(items, total, source, id);
        }
    }

    /** TASK-0146: lượt bấm vào một món trong danh sách gợi ý. */
    public record RecommendationClickRequest(@jakarta.validation.constraints.NotNull @jakarta.validation.constraints.Positive Long productId) {
    }

    public record ProductMediaResponse(
            long mediaId,
            String mediaType,
            String mediaUrl,
            int displayOrder
    ) {
        public static ProductMediaResponse from(ProductMediaEntity entity) {
            return new ProductMediaResponse(
                    entity.getId(),
                    entity.getMediaType(),
                    entity.getMediaUrl(),
                    entity.getDisplayOrder()
            );
        }
    }

    public record ProductSummaryResponse(
            long productId,
            String title,
            BigDecimal listedPrice,
            String currency,
            String condition,
            String location,
            String thumbnailUrl,
            CategoryResponse category,
            SellerSummary seller,
            boolean requiresBuyerEkyc,
            Instant createdAt,
            List<CategoryResponse> categories,
            BigDecimal agreedPrice,
            Long acceptedOfferId,
            /** TASK-0155: tin công khai nhưng hết hàng; giao diện hiện nhãn "Hết hàng" và khóa mua. */
            boolean soldOut
    ) {
        public static ProductSummaryResponse from(ProductEntity product,
                                                  List<CategoryEntity> categories,
                                                  IdentityCatalogFacade.SellerPublicSummary seller,
                                                  String thumbnailUrl) {
            return from(product, categories, seller, thumbnailUrl, null, null);
        }

        public static ProductSummaryResponse from(ProductEntity product,
                                                  List<CategoryEntity> categories,
                                                  IdentityCatalogFacade.SellerPublicSummary seller,
                                                  String thumbnailUrl,
                                                  BigDecimal agreedPrice,
                                                  Long acceptedOfferId) {
            return new ProductSummaryResponse(
                    product.getId(),
                    product.getTitle(),
                    product.getListedPrice(),
                    product.getCurrency(),
                    product.getCondition(),
                    product.getLocation(),
                    thumbnailUrl,
                    CategoryResponse.from(categories.getFirst()),
                    SellerSummary.from(seller),
                    product.isRequiresBuyerEkyc(),
                    product.getCreatedAt(),
                    categories.stream().map(CategoryResponse::from).toList(),
                    agreedPrice,
                    acceptedOfferId,
                    product.isSoldOut()
            );
        }
    }

    public record ProductDetailResponse(
            long productId,
            String title,
            String description,
            BigDecimal listedPrice,
            String currency,
            String condition,
            String usageDuration,
            String defects,
            String repairHistory,
            String includedAccessories,
            String location,
            String thumbnailUrl,
            CategoryResponse category,
            SellerSummary seller,
            List<ProductMediaResponse> media,
            boolean requiresBuyerEkyc,
            Instant createdAt,
            List<CategoryResponse> categories,
            BigDecimal agreedPrice,
            Long acceptedOfferId,
            Boolean returnAllowed,
            Integer quantityAvailable,
            /** TASK-0155: xem ProductSummaryResponse.soldOut. */
            boolean soldOut,
            // TASK-0158: Người bán đang tạm ngưng bán (eKYC hết hạn); trang chi tiết vẫn mở qua liên kết trực tiếp
            // nhưng không mua được.
            boolean sellerSuspended
    ) {
        public ProductDetailResponse withSellerSuspended(boolean suspended) {
            return new ProductDetailResponse(productId, title, description, listedPrice, currency, condition, usageDuration,
                    defects, repairHistory, includedAccessories, location, thumbnailUrl, category, seller, media,
                    requiresBuyerEkyc, createdAt, categories, agreedPrice, acceptedOfferId, returnAllowed,
                    quantityAvailable, soldOut, suspended);
        }

        public static ProductDetailResponse from(ProductEntity product,
                                                 List<CategoryEntity> categories,
                                                 IdentityCatalogFacade.SellerPublicSummary seller,
                                                 List<ProductMediaEntity> mediaList) {
            return from(product, categories, seller, mediaList, null, null);
        }

        public static ProductDetailResponse from(ProductEntity product,
                                                 List<CategoryEntity> categories,
                                                 IdentityCatalogFacade.SellerPublicSummary seller,
                                                 List<ProductMediaEntity> mediaList,
                                                 BigDecimal agreedPrice,
                                                 Long acceptedOfferId) {
            String thumbnail = mediaList.stream()
                    .filter(m -> "IMAGE".equalsIgnoreCase(m.getMediaType()))
                    .map(ProductMediaEntity::getMediaUrl)
                    .findFirst()
                    .orElse(null);

            return new ProductDetailResponse(
                    product.getId(),
                    product.getTitle(),
                    product.getDescription(),
                    product.getListedPrice(),
                    product.getCurrency(),
                    product.getCondition(),
                    product.getUsageDuration(),
                    product.getDefects(),
                    product.getRepairHistory(),
                    product.getIncludedAccessories(),
                    product.getLocation(),
                    thumbnail,
                    CategoryResponse.from(categories.getFirst()),
                    SellerSummary.from(seller),
                    mediaList.stream().map(ProductMediaResponse::from).toList(),
                    product.isRequiresBuyerEkyc(),
                    product.getCreatedAt(),
                    categories.stream().map(CategoryResponse::from).toList(),
                    agreedPrice,
                    acceptedOfferId,
                    product.getReturnAllowed(),
                    // Tin LEGACY đang giữ có thể chưa ghi quantity_held: khi hết hàng luôn báo 0 khả dụng.
                    product.isSoldOut() ? Integer.valueOf(0) : product.getQuantityAvailable(),
                    product.isSoldOut(),
                    false
            );
        }
    }

    public record SellerProductSummaryResponse(
            long productId,
            String title,
            BigDecimal listedPrice,
            String currency,
            String condition,
            String location,
            String status,
            String thumbnailUrl,
            CategoryResponse category,
            boolean requiresBuyerEkyc,
            long version,
            Instant createdAt,
            Instant updatedAt,
            List<CategoryResponse> categories,
            String rejectionReason,
            Instant reviewedAt,
            // TASK-0156: số lượng của tin (tin cũ luôn 1).
            int quantityTotal,
            int quantitySold,
            Integer quantityAvailable
    ) {
        public static SellerProductSummaryResponse from(ProductEntity product,
                                                        List<CategoryEntity> categories,
                                                        String thumbnailUrl) {
            return from(product, categories, thumbnailUrl, null, null);
        }

        public static SellerProductSummaryResponse from(ProductEntity product,
                                                        List<CategoryEntity> categories,
                                                        String thumbnailUrl,
                                                        String rejectionReason,
                                                        Instant reviewedAt) {
            return new SellerProductSummaryResponse(
                    product.getId(),
                    product.getTitle(),
                    product.getListedPrice(),
                    product.getCurrency(),
                    product.getCondition(),
                    product.getLocation(),
                    product.getStatus(),
                    thumbnailUrl,
                    CategoryResponse.from(categories.getFirst()),
                    product.isRequiresBuyerEkyc(),
                    product.getVersion(),
                    product.getCreatedAt(),
                    product.getUpdatedAt(),
                    categories.stream().map(CategoryResponse::from).toList(),
                    rejectionReason,
                    reviewedAt,
                    product.getQuantityTotal(),
                    product.getQuantitySold(),
                    product.getQuantityAvailable()
            );
        }
    }

    public record SellerProductDetailResponse(
            long productId,
            String title,
            String description,
            BigDecimal listedPrice,
            String currency,
            String condition,
            String usageDuration,
            String defects,
            String repairHistory,
            String includedAccessories,
            String location,
            String status,
            String thumbnailUrl,
            CategoryResponse category,
            List<ProductMediaResponse> media,
            boolean requiresBuyerEkyc,
            long version,
            Instant createdAt,
            Instant updatedAt,
            List<CategoryResponse> categories,
            String rejectionReason,
            Instant reviewedAt,
            int quantityTotal,
            int quantitySold,
            Integer quantityAvailable,
            // TASK-0156: tin bán theo nhiều món (tin cũ chỉ bán 1 món, không đổi số lượng được).
            boolean multiQuantity
    ) {
        public static SellerProductDetailResponse from(ProductEntity product,
                                                       List<CategoryEntity> categories,
                                                       List<ProductMediaEntity> mediaList) {
            return from(product, categories, mediaList, null, null);
        }

        public static SellerProductDetailResponse from(ProductEntity product,
                                                       List<CategoryEntity> categories,
                                                       List<ProductMediaEntity> mediaList,
                                                       String rejectionReason,
                                                       Instant reviewedAt) {
            String thumbnail = mediaList.stream()
                    .filter(m -> "IMAGE".equalsIgnoreCase(m.getMediaType()))
                    .map(ProductMediaEntity::getMediaUrl)
                    .findFirst()
                    .orElse(null);

            return new SellerProductDetailResponse(
                    product.getId(),
                    product.getTitle(),
                    product.getDescription(),
                    product.getListedPrice(),
                    product.getCurrency(),
                    product.getCondition(),
                    product.getUsageDuration(),
                    product.getDefects(),
                    product.getRepairHistory(),
                    product.getIncludedAccessories(),
                    product.getLocation(),
                    product.getStatus(),
                    thumbnail,
                    CategoryResponse.from(categories.getFirst()),
                    mediaList.stream().map(ProductMediaResponse::from).toList(),
                    product.isRequiresBuyerEkyc(),
                    product.getVersion(),
                    product.getCreatedAt(),
                    product.getUpdatedAt(),
                    categories.stream().map(CategoryResponse::from).toList(),
                    rejectionReason,
                    reviewedAt,
                    product.getQuantityTotal(),
                    product.getQuantitySold(),
                    product.getQuantityAvailable(),
                    product.isMultiQuantity()
            );
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record CreateOrUpdateProductRequest(
            @Positive(message = "Danh mục phải là ID hợp lệ")
            Long categoryId,

            @NotBlank(message = "Tiêu đề không được để trống")
            @Size(max = 200, message = "Tiêu đề không được vượt quá 200 ký tự")
            String title,

            @NotBlank(message = "Mô tả sản phẩm không được để trống")
            @Size(max = 5000, message = "Mô tả sản phẩm không được vượt quá 5000 ký tự")
            String description,

            @NotNull(message = "Giá niêm yết không được để trống")
            @DecimalMin(value = "1.00", message = "Giá niêm yết phải lớn hơn 0")
            BigDecimal listedPrice,

            @NotBlank(message = "Tình trạng sản phẩm không được để trống")
            @Pattern(
                    regexp = "LIKE_NEW|GOOD|FAIR|POOR|FOR_PARTS",
                    message = "Tình trạng phải là: LIKE_NEW, GOOD, FAIR, POOR, FOR_PARTS"
            )
            String condition,

            @Size(max = 100, message = "Thời gian sử dụng không được vượt quá 100 ký tự")
            String usageDuration,

            @Size(max = 2000, message = "Mô tả lỗi không được vượt quá 2000 ký tự")
            String defects,

            @Size(max = 2000, message = "Lịch sử sửa chữa không được vượt quá 2000 ký tự")
            String repairHistory,

            @Size(max = 2000, message = "Phụ kiện đi kèm không được vượt quá 2000 ký tự")
            String includedAccessories,

            @Size(max = 255, message = "Địa điểm không được vượt quá 255 ký tự")
            String location,

            Boolean requiresBuyerEkyc,

            Long version,

            @Size(min = 1, message = "Vui lòng chọn ít nhất một danh mục")
            List<@NotNull @Positive Long> categoryIds,

            // TASK-0156 (BR-UC15-01): số lượng hàng có thực, mặc định 1 khi client cũ không gửi.
            @Min(value = 1, message = "Số lượng phải là số nguyên dương")
            @Max(value = 999, message = "Số lượng tối đa 999")
            Integer quantity
    ) {
        public CreateOrUpdateProductRequest(Long categoryId, String title, String description,
                BigDecimal listedPrice, String condition, String usageDuration, String defects,
                String repairHistory, String includedAccessories, String location,
                Boolean requiresBuyerEkyc, Long version) {
            this(categoryId, title, description, listedPrice, condition, usageDuration, defects,
                    repairHistory, includedAccessories, location, requiresBuyerEkyc, version, null, null);
        }

        public CreateOrUpdateProductRequest(Long categoryId, String title, String description,
                BigDecimal listedPrice, String condition, String usageDuration, String defects,
                String repairHistory, String includedAccessories, String location,
                Boolean requiresBuyerEkyc, Long version, List<Long> categoryIds) {
            this(categoryId, title, description, listedPrice, condition, usageDuration, defects,
                    repairHistory, includedAccessories, location, requiresBuyerEkyc, version, categoryIds, null);
        }

        @AssertTrue(message = "Vui lòng chọn ít nhất một danh mục")
        @JsonIgnore
        public boolean isCategorySelectionValid() {
            return categoryIds != null ? !categoryIds.isEmpty() : categoryId != null;
        }
    }

    public record MediaUploadResponse(
            long mediaId,
            long productId,
            String mediaType,
            String mediaUrl,
            int displayOrder,
            String thumbnailUrl,
            Integer durationSeconds,
            Long fileSizeBytes
    ) {
        public static MediaUploadResponse from(ProductMediaEntity entity) {
            return new MediaUploadResponse(
                    entity.getId(),
                    entity.getProductId(),
                    entity.getMediaType(),
                    entity.getMediaUrl(),
                    entity.getDisplayOrder(),
                    entity.getThumbnailUrl(),
                    entity.getDurationSeconds(),
                    entity.getFileSizeBytes()
            );
        }
    }

    public record ModerationProductResponse(
            long productId,
            String title,
            String description,
            BigDecimal listedPrice,
            String condition,
            String status,
            Long sellerId,
            CategoryResponse category,
            List<ProductMediaResponse> media,
            boolean requiresBuyerEkyc,
            Instant createdAt,
            List<CategoryResponse> categories,
            long version,
            Instant updatedAt,
            String currency,
            String usageDuration,
            String defects,
            String repairHistory,
            String includedAccessories,
            String location,
            int quantity,
            String sellerName,
            List<ModerationHistory> history
    ) {
        public ModerationProductResponse(long productId, String title, String description, BigDecimal listedPrice,
            String condition, String status, Long sellerId, CategoryResponse category, List<ProductMediaResponse> media,
            boolean requiresBuyerEkyc, Instant createdAt, List<CategoryResponse> categories, long version, Instant updatedAt) {
            this(productId,title,description,listedPrice,condition,status,sellerId,category,media,requiresBuyerEkyc,
                createdAt,categories,version,updatedAt,"VND",null,null,null,null,null,1,null,List.of());
        }
        public ModerationProductResponse(
                long productId, String title, String description, BigDecimal listedPrice,
                String condition, String status, Long sellerId, CategoryResponse category,
                List<ProductMediaResponse> media, boolean requiresBuyerEkyc, Instant createdAt,
                List<CategoryResponse> categories
        ) {
            this(productId, title, description, listedPrice, condition, status, sellerId,
                    category, media, requiresBuyerEkyc, createdAt, categories, 0L, createdAt);
        }
    }

    public record ModerationHistory(Long decisionId,Long reviewerId,String decision,String reason,
                                    Long contentRevision,Instant reviewedAt) {}

    public record ApproveProductRequest(
            @NotNull(message = "expectedVersion là bắt buộc")
            @Min(value = 0, message = "expectedVersion phải >= 0")
            Long expectedVersion,

            @NotBlank(message = "commandKey là bắt buộc")
            @Size(max = 100, message = "commandKey tối đa 100 ký tự")
            String commandKey
    ) {}

    public record RejectProductRequest(
            @NotBlank(message = "Lý do từ chối không được để trống")
            @Size(max = 500, message = "Lý do tối đa 500 ký tự")
            String reason,

            @NotNull(message = "expectedVersion là bắt buộc")
            @Min(value = 0, message = "expectedVersion phải >= 0")
            Long expectedVersion,

            @NotBlank(message = "commandKey là bắt buộc")
            @Size(max = 100, message = "commandKey tối đa 100 ký tự")
            String commandKey
    ) {
        public RejectProductRequest(String reason, Long expectedVersion, String commandKey) {
            this.reason = reason;
            this.expectedVersion = expectedVersion;
            this.commandKey = commandKey;
        }
    }

    public record ActionResponse(
            long productId,
            String status,
            String message
    ) {}

    public record PageResponse<T>(
            List<T> items,
            int page,
            int size,
            long totalElements,
            int totalPages,
            boolean hasNext
    ) {
    }
}
