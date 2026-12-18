package com.oldbutgold.shop.modules.catalog.application;

import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductEntity;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductMediaEntity;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductMediaRepository;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductRepository;
import com.oldbutgold.shop.modules.commerce.application.CartAvailabilityNotificationFacade;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Lazy;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

@Component
@Transactional
public class DefaultCatalogCommerceFacade implements CatalogCommerceFacade {
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(DefaultCatalogCommerceFacade.class);
    private final ProductRepository productRepository;
    private final ProductMediaRepository productMediaRepository;
    private CartAvailabilityNotificationFacade cartAvailabilityNotifications;

    @Autowired(required = false)
    public void setCartAvailabilityNotifications(@Lazy CartAvailabilityNotificationFacade cartAvailabilityNotifications) {
        this.cartAvailabilityNotifications = cartAvailabilityNotifications;
    }

    public DefaultCatalogCommerceFacade(ProductRepository productRepository,
                                        ProductMediaRepository productMediaRepository) {
        this.productRepository = productRepository;
        this.productMediaRepository = productMediaRepository;
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<CommerceProductSummary> getActiveProduct(long productId) {
        return productRepository.findByIdAndStatusAndDeletedAtIsNull(productId, ProductEntity.STATUS_ACTIVE)
                .filter(ProductEntity::isPubliclyListed)
                .map(product -> {
                    String thumb = findThumbnail(productId);
                    return new CommerceProductSummary(
                            product.getId(),
                            product.getSellerId(),
                            product.getTitle(),
                            product.getListedPrice(),
                            product.getCondition(),
                            product.getStatus(),
                            thumb,
                            product.isRequiresBuyerEkyc()
                    );
                });
    }

    @Override
    public CommerceProductDetail getProductForCheckoutLock(long productId) {
        ProductEntity product = productRepository.findByIdForUpdate(productId)
                .orElseThrow(() -> new ProductNotFoundException("Sản phẩm không tồn tại: " + productId));

        if (!ProductEntity.STATUS_ACTIVE.equals(product.getStatus())) {
            throw new ProductStateConflictException(
                    "Sản phẩm đang ở trạng thái '" + product.getStatus() + "' và không thể đặt mua."
            );
        }
        if (!product.isPubliclyListed()) {
            throw new ProductStateConflictException("Tin này chưa được mở bán công khai nên chưa thể đặt mua.");
        }

        String thumb = findThumbnail(productId);
        return new CommerceProductDetail(
                product.getId(),
                product.getSellerId(),
                product.getTitle(),
                product.getListedPrice(),
                product.getCondition(),
                product.getStatus(),
                thumb,
                product.isRequiresBuyerEkyc(),
                product.getVersion(),
                product.getWorkflowModel(),
                product.getPublicRevisionId(),
                product.getReturnAllowed()
        );
    }

    @Override
    @Transactional(readOnly = true)
    public int sellableQuantity(long productId) {
        return productRepository.findById(productId)
                .filter(ProductEntity::isPubliclyListed)
                .map(p -> p.isMultiQuantity() ? Math.max(0, p.getQuantityAvailable() != null ? p.getQuantityAvailable() : 0) : 1)
                .orElse(0);
    }

    @Override
    public void reserveProduct(long productId, long orderId, Instant reservedUntil, Instant now) {
        ProductEntity product = productRepository.findById(productId)
                .filter(p -> p.getDeletedAt() == null)
                .orElseThrow(() -> new ProductNotFoundException("Sản phẩm không tồn tại: " + productId));

        if ("UC83".equals(product.getWorkflowModel())) {
            int avail = product.getQuantityAvailable() != null ? product.getQuantityAvailable() : 0;
            if (!ProductEntity.STATUS_ACTIVE.equals(product.getStatus()) || avail < 1) {
                throw new ProductStateConflictException(
                        "Sản phẩm '" + product.getTitle() + "' hiện không còn số lượng khả dụng để đặt mua."
                );
            }
            product.setQuantityHeld(product.getQuantityHeld() + 1);
            product.touch(now);
            productRepository.saveAndFlush(product);
            notifyCartAvailability(productId, "FACADE_RESERVE", orderId);
            return;
        }

        product.reserve(orderId, reservedUntil, now);
        productRepository.saveAndFlush(product);
        notifyCartAvailability(productId, "FACADE_RESERVE", orderId);
    }

    @Override
    public void releaseProductReservation(long productId, long orderId, Instant now) {
        ProductEntity product = productRepository.findById(productId)
                .filter(p -> p.getDeletedAt() == null)
                .orElse(null);

        if (product != null) {
            if ("UC83".equals(product.getWorkflowModel())) {
                productRepository.releaseUc83Reservations(productId, orderId);
                notifyCartAvailability(productId, "FACADE_RELEASE", orderId);
                return;
            }
            product.releaseReservation(orderId, now);
            productRepository.saveAndFlush(product);
            notifyCartAvailability(productId, "FACADE_RELEASE", orderId);
        }
    }

    @Override
    public void markProductSold(long productId, long orderId, Instant now) {
        ProductEntity product = productRepository.findById(productId)
                .filter(p -> p.getDeletedAt() == null)
                .orElse(null);

        if (product != null) {
            if ("UC83".equals(product.getWorkflowModel())) {
                if (product.getQuantityHeld() > 0) {
                    product.setQuantityHeld(product.getQuantityHeld() - 1);
                }
                product.setQuantitySold(product.getQuantitySold() + 1);
                product.touch(now);
                productRepository.saveAndFlush(product);
                notifyCartAvailability(productId, "FACADE_SOLD", orderId);
                return;
            }
            product.markSold(orderId, now);
            productRepository.saveAndFlush(product);
            notifyCartAvailability(productId, "FACADE_SOLD", orderId);
        }
    }

    @Override
    public void restockCancelledSale(long productId, long orderId, int quantity, Instant now) {
        ProductEntity product = productRepository.findByIdForUpdate(productId).orElse(null);
        if (product == null) {
            log.warn("UC82: bỏ qua trả kho sản phẩm #{} của đơn #{} vì tin đã bị xóa", productId, orderId);
            return;
        }
        if ("UC83".equals(product.getWorkflowModel())) {
            int moved = Math.min(Math.max(quantity, 0), product.getQuantitySold());
            product.setQuantitySold(product.getQuantitySold() - moved);
        }
        product.reopenAfterCancelledSale(now);
        product.touch(now);
        productRepository.saveAndFlush(product);
        notifyCartAvailability(productId, "FACADE_RESTOCK", orderId);
    }

    @Override
    public void holdReturnedStockForInspection(long productId, long orderId, int quantity, Instant now) {
        ProductEntity product = productRepository.findByIdForUpdate(productId).orElse(null);
        if (product == null) {
            log.warn("UC82: bỏ qua giữ hàng hoàn về của sản phẩm #{} (đơn #{}) vì tin đã bị xóa", productId, orderId);
            return;
        }
        if (!"UC83".equals(product.getWorkflowModel())) {
            return; // LEGACY: tin giữ SOLD tới khi Người bán mở bán lại
        }
        int moved = Math.min(Math.max(quantity, 0), product.getQuantitySold());
        product.setQuantitySold(product.getQuantitySold() - moved);
        product.setQuantityUnavailable(product.getQuantityUnavailable() + moved);
        product.reopenAfterCancelledSale(now); // còn 0 món có thể bán thì vẫn hiện "Hết hàng"
        product.touch(now);
        productRepository.saveAndFlush(product);
    }

    @Override
    public void reopenInspectedStock(long productId, long orderId, int quantity, Instant now) {
        ProductEntity product = productRepository.findByIdForUpdate(productId).orElse(null);
        if (product == null) {
            throw new ProductStateConflictException("Tin đăng đã bị xóa nên không mở bán lại được.");
        }
        if ("UC83".equals(product.getWorkflowModel())) {
            int moved = Math.min(Math.max(quantity, 0), product.getQuantityUnavailable());
            product.setQuantityUnavailable(product.getQuantityUnavailable() - moved);
        }
        product.reopenAfterCancelledSale(now);
        product.touch(now);
        productRepository.saveAndFlush(product);
        notifyCartAvailability(productId, "FACADE_REOPEN", orderId);
    }

    private void notifyCartAvailability(long productId, String triggerSource, long orderId) {
        if (cartAvailabilityNotifications != null) {
            cartAvailabilityNotifications.onProductAvailabilityChanged(productId, triggerSource, String.valueOf(orderId));
        }
    }

    private String findThumbnail(long productId) {
        List<ProductMediaEntity> mediaList = productMediaRepository.findByProductIdOrderByDisplayOrderAscIdAsc(productId);
        return mediaList.stream()
                .filter(m -> "IMAGE".equalsIgnoreCase(m.getMediaType()))
                .map(ProductMediaEntity::getMediaUrl)
                .findFirst()
                .orElse(null);
    }
}
