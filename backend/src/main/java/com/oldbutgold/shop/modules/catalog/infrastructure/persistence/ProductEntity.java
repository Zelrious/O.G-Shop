package com.oldbutgold.shop.modules.catalog.infrastructure.persistence;

import com.oldbutgold.shop.modules.catalog.application.ProductStateConflictException;
import jakarta.persistence.Column;
import jakarta.persistence.CollectionTable;
import jakarta.persistence.ElementCollection;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.Table;
import jakarta.persistence.Version;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

@Entity
@Table(name = "products", schema = "og_compat")
// TASK-0156: tin nhiều món có bộ đếm quantity_held/sold do trigger DB cập nhật; chỉ ghi cột thực sự đổi để một lần
// sửa tin (đọc không khóa) không ghi đè bộ đếm bằng giá trị cũ.
@org.hibernate.annotations.DynamicUpdate
public class ProductEntity {
    public static final String CURRENCY_VND = "VND";
    public static final String STATUS_DRAFT = "DRAFT";
    public static final String STATUS_PENDING = "PENDING";
    public static final String STATUS_APPROVED_AWAITING_FEE = "APPROVED_AWAITING_FEE";
    public static final String STATUS_ACTIVE = "ACTIVE";
    public static final String STATUS_HIDDEN = "HIDDEN";
    public static final String STATUS_RESERVED = "RESERVED";
    public static final String STATUS_SOLD = "SOLD";
    public static final String STATUS_REJECTED = "REJECTED";

    public static final Set<String> EDITABLE_STATUSES = Set.of(STATUS_DRAFT, STATUS_ACTIVE, STATUS_HIDDEN, STATUS_REJECTED);
    public static final Set<String> ALLOWED_CONDITIONS = Set.of("LIKE_NEW", "GOOD", "FAIR", "POOR", "FOR_PARTS");

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "product_id")
    private Long id;

    @Column(name = "seller_id", nullable = false)
    private Long sellerId;

    @Column(name = "category_id", nullable = false)
    private Long categoryId;

    @ElementCollection
    @CollectionTable(name = "product_categories", joinColumns = @JoinColumn(name = "product_id"))
    @Column(name = "category_id", nullable = false)
    @org.hibernate.annotations.BatchSize(size = 50)
    private Set<Long> categoryIds = new LinkedHashSet<>();

    @Column(nullable = false, length = 200)
    private String title;

    @Column(nullable = false, columnDefinition = "text")
    private String description;

    @Column(name = "listed_price", nullable = false, precision = 19, scale = 2)
    private BigDecimal listedPrice;

    @org.hibernate.annotations.JdbcTypeCode(java.sql.Types.CHAR)
    @Column(nullable = false, length = 3)
    private String currency = CURRENCY_VND;

    @Column(name = "condition", nullable = false, length = 20)
    private String condition;

    @Column(name = "usage_duration", length = 100)
    private String usageDuration;

    @Column(columnDefinition = "text")
    private String defects;

    @Column(name = "repair_history", columnDefinition = "text")
    private String repairHistory;

    @Column(name = "included_accessories", columnDefinition = "text")
    private String includedAccessories;

    @Column(length = 255)
    private String location;

    @Column(nullable = false, length = 40)
    private String status = STATUS_DRAFT;

    @Column(name = "reserved_until")
    private Instant reservedUntil;

    @Column(name = "reserved_order_id")
    private Long reservedOrderId;

    @Column(name = "requires_buyer_ekyc", nullable = false)
    private boolean requiresBuyerEkyc = false;

    @Column(name = "content_revision", nullable = false)
    private Long contentRevision = 1L;

    @Column(name = "quantity_total", nullable = false)
    private int quantityTotal = 1;

    @Column(name = "quantity_held", nullable = false)
    private int quantityHeld = 0;

    @Column(name = "quantity_sold", nullable = false)
    private int quantitySold = 0;

    @Column(name = "quantity_unavailable", nullable = false)
    private int quantityUnavailable = 0;

    @Column(name = "quantity_available", insertable = false, updatable = false)
    private Integer quantityAvailable;

    @Column(name = "workflow_model")
    private String workflowModel = "LEGACY_V14";

    public static final String WORKFLOW_MULTI_QUANTITY = "UC83";
    /** BR-UC15-16: form đăng tin chưa có lựa chọn giao hàng nên tin mới nhận mọi phương thức như tin cũ. */
    public static final String DEFAULT_DELIVERY_OPTIONS = "[\"CARRIER\",\"SELF_PICKUP\",\"SELF_DELIVERY\"]";
    public static final int MAX_QUANTITY = 999;

    @org.hibernate.annotations.JdbcTypeCode(org.hibernate.type.SqlTypes.JSON)
    @Column(name = "delivery_options", columnDefinition = "jsonb")
    private String deliveryOptions;

    @Column(name = "return_allowed")
    private Boolean returnAllowed = true;

    @Column(name = "current_revision_id")
    private Long currentRevisionId;

    @Column(name = "public_revision_id")
    private Long publicRevisionId;

    public int getQuantityTotal() { return quantityTotal; }
    public Long getCurrentRevisionId() { return currentRevisionId; }
    public void referenceReviewRevision(long revisionId) { currentRevisionId = revisionId; }
    public void approveAwaitingFee(Instant now) {
        if (!STATUS_PENDING.equals(status)) throw new ProductStateConflictException("Tin không còn chờ duyệt.");
        status = STATUS_APPROVED_AWAITING_FEE;
        updatedAt = now;
    }
    public void activatePaidListing(Instant now) {
        if (!Set.of(STATUS_PENDING, STATUS_APPROVED_AWAITING_FEE).contains(status))
            throw new ProductStateConflictException("Tin không còn ở trạng thái có thể mở bán.");
        publicRevisionId = currentRevisionId;
        status = STATUS_ACTIVE;
        updatedAt = now;
    }

    @Version
    @Column(nullable = false)
    private Long version = 0L;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "updated_at")
    private Instant updatedAt;

    @Column(name = "deleted_at")
    private Instant deletedAt;

    protected ProductEntity() {
    }

    public ProductEntity(Long sellerId, Long categoryId, String title, String description,
                         BigDecimal listedPrice, String condition, String usageDuration,
                         String defects, String repairHistory, String includedAccessories,
                         String location, Instant now) {
        this(sellerId, categoryId, title, description, listedPrice, condition, usageDuration,
                defects, repairHistory, includedAccessories, location, false, now);
    }

    public ProductEntity(Long sellerId, Long categoryId, String title, String description,
                         BigDecimal listedPrice, String condition, String usageDuration,
                         String defects, String repairHistory, String includedAccessories,
                         String location, boolean requiresBuyerEkyc, Instant now) {
        this.sellerId = sellerId;
        this.categoryId = categoryId;
        this.categoryIds.add(categoryId);
        this.title = title;
        this.description = description;
        this.listedPrice = listedPrice;
        this.currency = CURRENCY_VND;
        this.condition = condition;
        this.usageDuration = usageDuration;
        this.defects = defects;
        this.repairHistory = repairHistory;
        this.includedAccessories = includedAccessories;
        this.location = location;
        this.requiresBuyerEkyc = requiresBuyerEkyc;
        this.status = STATUS_DRAFT;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public void updateDetails(Long categoryId, String title, String description,
                              BigDecimal listedPrice, String condition, String usageDuration,
                              String defects, String repairHistory, String includedAccessories,
                              String location, Instant now) {
        updateDetails(categoryId, title, description, listedPrice, condition, usageDuration,
                defects, repairHistory, includedAccessories, location, this.requiresBuyerEkyc, now);
    }

    public void updateDetails(Long categoryId, String title, String description,
                              BigDecimal listedPrice, String condition, String usageDuration,
                              String defects, String repairHistory, String includedAccessories,
                              String location, boolean requiresBuyerEkyc, Instant now) {
        if (!EDITABLE_STATUSES.contains(this.status)) {
            throw new ProductStateConflictException(
                    "Không thể chỉnh sửa sản phẩm khi đang ở trạng thái: " + this.status
            );
        }
        this.categoryId = categoryId;
        this.title = title;
        this.description = description;
        this.listedPrice = listedPrice;
        this.condition = condition;
        this.usageDuration = usageDuration;
        this.defects = defects;
        this.repairHistory = repairHistory;
        this.includedAccessories = includedAccessories;
        this.location = location;
        this.requiresBuyerEkyc = requiresBuyerEkyc;
        this.updatedAt = now;
        this.contentRevision++;
        if (STATUS_ACTIVE.equals(this.status)) this.status = STATUS_HIDDEN;
    }

    /**
     * TASK-0156: tin mới bán theo mô hình nhiều món (bộ đếm giữ/đã bán, bán từng phần). Chỉ gọi khi tạo tin.
     */
    public void useMultiQuantityModel(int quantity) {
        if (id != null) throw new IllegalStateException("Chỉ chọn mô hình bán khi tạo tin.");
        validateQuantityRange(quantity);
        this.workflowModel = WORKFLOW_MULTI_QUANTITY;
        this.quantityTotal = quantity;
        if (this.returnAllowed == null) this.returnAllowed = true;
        this.deliveryOptions = DEFAULT_DELIVERY_OPTIONS;
    }

    public boolean isMultiQuantity() { return WORKFLOW_MULTI_QUANTITY.equals(workflowModel); }

    /**
     * TASK-0156: đổi số lượng đi cùng luồng sửa tin (gọi trước {@link #updateDetails}), nên tin đang bán bị ẩn và phải
     * gửi duyệt lại. Không cho giảm dưới số đã bán + đang giữ + chờ kiểm tra. Tin cũ chỉ bán 1 món.
     */
    public boolean changeQuantity(int quantity) {
        validateQuantityRange(quantity);
        if (quantity == quantityTotal) return false;
        if (!isMultiQuantity()) {
            throw new IllegalArgumentException("Tin đăng này chỉ bán 1 món. Hãy đăng tin mới để bán nhiều món.");
        }
        if (!EDITABLE_STATUSES.contains(this.status)) {
            throw new ProductStateConflictException("Không thể chỉnh sửa sản phẩm khi đang ở trạng thái: " + this.status);
        }
        int committed = quantityHeld + quantitySold + quantityUnavailable;
        if (quantity < committed) {
            throw new ProductStateConflictException("Không thể giảm số lượng xuống " + quantity + " vì đã có " + committed
                    + " món đã bán, đang được giữ cho đơn hoặc chờ kiểm tra.");
        }
        this.quantityTotal = quantity;
        return true;
    }

    private static void validateQuantityRange(int quantity) {
        if (quantity < 1 || quantity > MAX_QUANTITY) {
            throw new IllegalArgumentException("Số lượng phải từ 1 đến " + MAX_QUANTITY + ".");
        }
    }

    public String getDeliveryOptions() { return deliveryOptions; }

    public void submitForReview(Instant now) {
        if (STATUS_PENDING.equals(this.status)) {
            return; // idempotent
        }
        if (!STATUS_DRAFT.equals(this.status) && !STATUS_REJECTED.equals(this.status) && !STATUS_HIDDEN.equals(this.status)) {
            throw new ProductStateConflictException(
                    "Chỉ có thể gửi duyệt tin ở trạng thái DRAFT, HIDDEN hoặc REJECTED. Trạng thái hiện tại: " + this.status
            );
        }
        this.status = STATUS_PENDING;
        this.updatedAt = now;
    }

    public void replaceCategories(List<Long> selectedIds) {
        if (selectedIds == null || selectedIds.isEmpty()
                || selectedIds.stream().anyMatch(id -> id == null || id <= 0)) {
            throw new IllegalArgumentException("Vui lòng chọn ít nhất một danh mục hợp lệ.");
        }
        this.categoryId = selectedIds.getFirst();
        this.categoryIds.clear();
        this.categoryIds.addAll(selectedIds);
        this.contentRevision++;
    }

    public Set<Long> getCategoryIds() {
        Set<Long> result = new LinkedHashSet<>();
        result.add(categoryId);
        categoryIds.stream().sorted().forEach(result::add);
        return Collections.unmodifiableSet(result);
    }

    public void approve(Instant now) {
        if (STATUS_ACTIVE.equals(this.status)) {
            return; // idempotent
        }
        if (!STATUS_PENDING.equals(this.status)) {
            throw new ProductStateConflictException(
                    "Chỉ có thể phê duyệt tin ở trạng thái PENDING. Trạng thái hiện tại: " + this.status
            );
        }
        this.status = STATUS_ACTIVE;
        this.updatedAt = now;
    }

    public void reject(Instant now) {
        if (STATUS_REJECTED.equals(this.status)) {
            return; // idempotent
        }
        if (!STATUS_PENDING.equals(this.status)) {
            throw new ProductStateConflictException(
                    "Chỉ có thể từ chối tin ở trạng thái PENDING. Trạng thái hiện tại: " + this.status
            );
        }
        this.status = STATUS_REJECTED;
        this.updatedAt = now;
    }

    public void publish(Instant now) {
        if (STATUS_ACTIVE.equals(this.status)) {
            return; // idempotent
        }
        if (!STATUS_HIDDEN.equals(this.status)) {
            throw new ProductStateConflictException(
                    "Chỉ có thể đăng bán lại sản phẩm đang ở trạng thái HIDDEN. Trạng thái hiện tại: " + this.status +
                    ". Tin ở trạng thái DRAFT hoặc REJECTED cần được gửi duyệt (submit) để KTV kiểm tra trước khi công khai."
            );
        }
        this.status = STATUS_ACTIVE;
        this.updatedAt = now;
    }

    public void touch(Instant now) {
        this.updatedAt = now;
    }

    public void hide(Instant now) {
        if (STATUS_HIDDEN.equals(this.status)) {
            return; // idempotent
        }
        if (!STATUS_ACTIVE.equals(this.status)) {
            throw new ProductStateConflictException(
                    "Chỉ có thể ẩn sản phẩm khi đang ở trạng thái ACTIVE. Trạng thái hiện tại: " + this.status
            );
        }
        this.status = STATUS_HIDDEN;
        this.updatedAt = now;
    }

    public void reserve(Long orderId, Instant reservedUntil, Instant now) {
        if (!STATUS_ACTIVE.equals(this.status)) {
            throw new ProductStateConflictException(
                    "Chỉ có thể đặt mua sản phẩm ở trạng thái ACTIVE. Trạng thái hiện tại: " + this.status
            );
        }
        this.status = STATUS_RESERVED;
        this.reservedOrderId = orderId;
        this.reservedUntil = reservedUntil;
        this.updatedAt = now;
    }

    public void releaseReservation(Long orderId, Instant now) {
        if (!STATUS_RESERVED.equals(this.status)) {
            return; // idempotent release
        }
        if (this.reservedOrderId != null && !this.reservedOrderId.equals(orderId)) {
            throw new ProductStateConflictException(
                    "Không thể giải phóng sản phẩm đang được giữ bởi đơn hàng khác: " + this.reservedOrderId
            );
        }
        this.status = STATUS_ACTIVE;
        this.reservedOrderId = null;
        this.reservedUntil = null;
        this.updatedAt = now;
    }

    /**
     * UC82 (TASK-0157): đơn đã bán bị hủy nên tin mở bán lại. Chỉ đổi {@code SOLD} → {@code ACTIVE}; tin đã bị
     * ẩn/gỡ/xóa giữ nguyên trạng thái của nó.
     */
    public boolean reopenAfterCancelledSale(Instant now) {
        if (!STATUS_SOLD.equals(this.status) || this.deletedAt != null) return false;
        this.status = STATUS_ACTIVE;
        this.updatedAt = now;
        return true;
    }

    public void markSold(Long orderId, Instant now) {
        if (!STATUS_RESERVED.equals(this.status)) {
            throw new ProductStateConflictException(
                    "Chỉ có thể xác nhận bán sản phẩm đang ở trạng thái RESERVED. Trạng thái hiện tại: " + this.status
            );
        }
        if (this.reservedOrderId != null && !this.reservedOrderId.equals(orderId)) {
            throw new ProductStateConflictException(
                    "Sản phẩm đang được giữ cho đơn hàng khác: " + this.reservedOrderId
            );
        }
        this.status = STATUS_SOLD;
        this.reservedOrderId = null;
        this.reservedUntil = null;
        this.updatedAt = now;
    }

    public Long getId() { return id; }
    public Long getSellerId() { return sellerId; }
    public Long getCategoryId() { return categoryId; }
    public String getTitle() { return title; }
    public String getDescription() { return description; }
    public BigDecimal getListedPrice() { return listedPrice; }
    public String getCurrency() { return currency; }
    public String getCondition() { return condition; }
    public String getUsageDuration() { return usageDuration; }
    public String getDefects() { return defects; }
    public String getRepairHistory() { return repairHistory; }
    public String getIncludedAccessories() { return includedAccessories; }
    public String getLocation() { return location; }
    public String getStatus() { return status; }
    public Instant getReservedUntil() { return reservedUntil; }
    public Long getReservedOrderId() { return reservedOrderId; }
    public Long getVersion() { return version; }
    public Long getContentRevision() { return contentRevision; }
    public void bumpContentRevision() { this.contentRevision++; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
    public boolean isRequiresBuyerEkyc() { return requiresBuyerEkyc; }
    public Instant getDeletedAt() { return deletedAt; }
    public Long getPublicRevisionId() { return publicRevisionId; }

    /**
     * Tin được công khai và bán khi đang ACTIVE, chưa xóa và đã có phiên bản công khai do KTV duyệt
     * (V16: phiên bản LEGACY_MIGRATION không là bằng chứng nội dung khi thanh toán).
     * Mua ngay, giỏ hàng và gợi ý dùng định nghĩa này (cùng điều kiện còn hàng khi cần).
     */
    public boolean isPubliclyListed() {
        return STATUS_ACTIVE.equals(status) && deletedAt == null && publicRevisionId != null;
    }

    /**
     * TASK-0155 (BR-UC12-01, BR-UC13-01): tin đã công khai vẫn được tìm thấy và xem chi tiết khi hết hàng
     * (UC83 còn ACTIVE nhưng hết số lượng, hoặc LEGACY đang giữ/đã bán), kèm nhãn "Hết hàng".
     * Tin ẩn, chờ duyệt, bị gỡ hoặc đã xóa vẫn không công khai.
     */
    public boolean isPubliclyVisible() {
        return deletedAt == null && publicRevisionId != null && PUBLICLY_VISIBLE_STATUSES.contains(status);
    }

    public static final java.util.Set<String> PUBLICLY_VISIBLE_STATUSES = java.util.Set.of(STATUS_ACTIVE, STATUS_RESERVED, STATUS_SOLD);

    /** Hết hàng với người xem công khai: không còn ACTIVE hoặc không còn số lượng khả dụng. */
    public boolean isSoldOut() {
        Integer available = getQuantityAvailable();
        return !STATUS_ACTIVE.equals(status) || available == null || available <= 0;
    }

    /**
     * Số món người mua thực sự mua được. Tin cũ (không phải UC83) chỉ bán 1 món dù cột số lượng ghi nhiều hơn
     * (TASK-0137), nên không được lấy thẳng quantity_available để hiển thị.
     */
    public int getSellableQuantity() {
        if (isSoldOut()) return 0;
        return isMultiQuantity() ? getQuantityAvailable() : 1;
    }
    public void setPublicRevisionId(Long publicRevisionId) { this.publicRevisionId = publicRevisionId; }
    public String getWorkflowModel() { return workflowModel; }
    public void setWorkflowModel(String workflowModel) { this.workflowModel = workflowModel; }
    public Boolean getReturnAllowed() { return returnAllowed; }
    public void setReturnAllowed(Boolean returnAllowed) { this.returnAllowed = returnAllowed; }
    public int getQuantityHeld() { return quantityHeld; }
    public void setQuantityHeld(int quantityHeld) { this.quantityHeld = quantityHeld; }
    public int getQuantitySold() { return quantitySold; }
    public void setQuantitySold(int quantitySold) { this.quantitySold = quantitySold; }
    public int getQuantityUnavailable() { return quantityUnavailable; }
    public void setQuantityUnavailable(int quantityUnavailable) { this.quantityUnavailable = quantityUnavailable; }
    public Integer getQuantityAvailable() {
        if (quantityAvailable != null) return quantityAvailable;
        return quantityTotal - quantityHeld - quantitySold - quantityUnavailable;
    }
}
