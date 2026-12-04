package com.oldbutgold.shop.modules.commerce.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductEntity;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.CartAvailabilityNotificationRepository;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.CartAvailabilityNotificationRepository.CartOwnerItemRow;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.CartAvailabilityNotificationRepository.ProductAvailabilityRow;
import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * UC36 — "Nhận thông báo mặt hàng trong giỏ hàng đã hết".
 * Runs inside the triggering business transaction (Propagation.MANDATORY) so:
 * - Committed business state transitions immediately persist durable in-app notifications in public.notifications.
 * - Rolled-back business transactions leave zero phantom notifications.
 * - Retries and concurrent triggers deduplicate via advisory lock + episode-scoped deterministic event_id.
 * - Re-availability advances the episode counter so future unavailability events notify again.
 * - Never deletes cart items, never creates orders, never touches coins or payments.
 */
@Service
public class CartAvailabilityNotificationService implements CartAvailabilityNotificationFacade {
    private final CartAvailabilityNotificationRepository repository;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public CartAvailabilityNotificationService(
            CartAvailabilityNotificationRepository repository,
            ObjectMapper objectMapper,
            Clock clock
    ) {
        this.repository = repository;
        this.objectMapper = objectMapper;
        this.clock = clock != null ? clock : Clock.systemUTC();
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void onProductAvailabilityChanged(long productId, String triggerSource, String triggerRef) {
        if (productId <= 0) {
            return;
        }
        Optional<ProductAvailabilityRow> productOpt = repository.findProductAvailability(productId);
        if (productOpt.isEmpty()) {
            return;
        }
        ProductAvailabilityRow product = productOpt.get();
        Optional<UnavailableReason> reasonOpt = classifyProductUnavailability(product);

        if (reasonOpt.isEmpty()) {
            // Product is buyable again -> advance episode marker if a prior unavailability was notified.
            repository.recordProductReavailableIfNeeded(productId, triggerSource, triggerRef);
            return;
        }

        UnavailableReason reason = reasonOpt.get();
        List<Long> recipients = repository.findActiveCartOwnersForProduct(productId);
        if (recipients.isEmpty()) {
            return;
        }

        repository.lockProductEpisode(productId);
        long episodeNo = repository.currentProductEpisode(productId);
        Instant now = clock.instant();

        for (Long recipientId : recipients) {
            if (recipientId == null || recipientId <= 0 || recipientId == product.sellerId()) {
                continue;
            }
            repository.lockRecipientProduct(recipientId, productId);
            String eventKey = "prod:" + productId + ":ep:" + episodeNo + ":reason:" + reason.name() + ":u:" + recipientId;
            String title = buildTitle(reason);
            String content = buildContent(product.title(), reason);
            String targetData = buildTargetData(productId, reason, episodeNo, null);
            repository.insertNotificationIfAbsent(recipientId, productId, eventKey, title, content, targetData, now);
        }
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void onPurchaseBlockChanged(long actorId, long targetId, boolean blocked, String scope, String triggerRef) {
        if (actorId <= 0 || targetId <= 0 || actorId == targetId) {
            return;
        }
        // ChatService has already locked both users in ascending order before writing
        // the block. Read the committed-in-this-transaction state of BOTH directions
        // under the episode lock; an individual unblock need not restore trading.
        repository.lockPairBlockEpisode(actorId, targetId);
        boolean purchaseBlocked = repository.isPairPurchaseBlocked(actorId, targetId);

        if (!purchaseBlocked) {
            // Unblocked or downgraded to CHAT-only -> advance block episode marker so a future PURCHASE/ALL block notifies again.
            repository.recordPairBlockClearedIfNeeded(actorId, targetId, triggerRef);
            return;
        }

        long episodeNo = repository.currentPairBlockEpisode(actorId, targetId);
        String pairKey = Math.min(actorId, targetId) + ":" + Math.max(actorId, targetId);
        Instant now = clock.instant();

        // Two-way check:
        // 1) targetId's cart contains actorId's products
        notifyBlockedCartItems(repository.findActiveBuyerCartItemsFromSeller(targetId, actorId), pairKey, episodeNo, now);
        // 2) actorId's cart contains targetId's products
        notifyBlockedCartItems(repository.findActiveBuyerCartItemsFromSeller(actorId, targetId), pairKey, episodeNo, now);
    }

    private void notifyBlockedCartItems(List<CartOwnerItemRow> affectedItems, String pairKey, long episodeNo, Instant now) {
        for (CartOwnerItemRow item : affectedItems) {
            repository.lockRecipientProduct(item.userId(), item.productId());
            String eventKey = "block:" + pairKey + ":ep:" + episodeNo + ":p:" + item.productId() + ":u:" + item.userId();
            String title = buildTitle(UnavailableReason.BLOCKED);
            String content = buildContent(item.title(), UnavailableReason.BLOCKED);
            String targetData = buildTargetData(item.productId(), UnavailableReason.BLOCKED, episodeNo, pairKey);
            repository.insertNotificationIfAbsent(item.userId(), item.productId(), eventKey, title, content, targetData, now);
        }
    }

    /**
     * Classifies unavailability using the platform's canonical buyability rules
     * (never relies solely on status name; inspects deletedAt, publicRevisionId, status, and inventory counters).
     */
    static Optional<UnavailableReason> classifyProductUnavailability(ProductAvailabilityRow p) {
        if (p.deletedAt() != null) {
            return Optional.of(UnavailableReason.HIDDEN_OR_UNAVAILABLE);
        }
        String status = p.status() != null ? p.status().trim().toUpperCase() : "";
        if (ProductEntity.STATUS_SOLD.equals(status)) {
            return Optional.of(UnavailableReason.SOLD);
        }
        if (ProductEntity.STATUS_RESERVED.equals(status)) {
            return Optional.of(UnavailableReason.RESERVED_HELD);
        }
        if (!ProductEntity.STATUS_ACTIVE.equals(status)) {
            // HIDDEN, DRAFT, PENDING, APPROVED_AWAITING_FEE, REJECTED, etc.
            return Optional.of(UnavailableReason.HIDDEN_OR_UNAVAILABLE);
        }
        if ("UC83".equalsIgnoreCase(p.workflowModel()) && p.publicRevisionId() == null) {
            return Optional.of(UnavailableReason.HIDDEN_OR_UNAVAILABLE);
        }
        if (p.quantityAvailable() <= 0) {
            if (p.quantityHeld() > 0) {
                return Optional.of(UnavailableReason.RESERVED_HELD);
            }
            if (p.quantityTotal() > 0 && p.quantitySold() >= p.quantityTotal()) {
                return Optional.of(UnavailableReason.SOLD);
            }
            return Optional.of(UnavailableReason.OUT_OF_STOCK);
        }
        return Optional.empty();
    }

    private String buildTitle(UnavailableReason reason) {
        return switch (reason) {
            case SOLD -> "Mặt hàng trong giỏ đã được bán hết";
            case RESERVED_HELD -> "Mặt hàng trong giỏ đang được giữ hàng";
            case OUT_OF_STOCK -> "Mặt hàng trong giỏ đã hết tồn kho";
            case HIDDEN_OR_UNAVAILABLE -> "Mặt hàng trong giỏ không còn mở bán";
            case BLOCKED -> "Mặt hàng trong giỏ không thể mua do bị chặn";
        };
    }

    private String buildContent(String productTitle, UnavailableReason reason) {
        String safeTitle = (productTitle == null || productTitle.isBlank()) ? "Sản phẩm trong giỏ" : productTitle.trim();
        return switch (reason) {
            case SOLD -> "Sản phẩm \"" + safeTitle + "\" trong giỏ hàng của bạn đã được bán hết. Món hàng vẫn được giữ trong giỏ để bạn xem lại hoặc gỡ bỏ.";
            case RESERVED_HELD -> "Sản phẩm \"" + safeTitle + "\" trong giỏ hàng của bạn hiện đang được giữ cho một lượt thanh toán khác và tạm thời không thể mua. Món hàng vẫn được giữ trong giỏ.";
            case OUT_OF_STOCK -> "Sản phẩm \"" + safeTitle + "\" trong giỏ hàng của bạn hiện đã hết số lượng khả dụng. Món hàng vẫn được giữ trong giỏ để bạn theo dõi hoặc gỡ bỏ.";
            case HIDDEN_OR_UNAVAILABLE -> "Sản phẩm \"" + safeTitle + "\" trong giỏ hàng của bạn đã bị ẩn, gỡ hoặc ngừng mở bán nên không thể đặt mua. Món hàng vẫn được giữ trong giỏ.";
            case BLOCKED -> "Sản phẩm \"" + safeTitle + "\" trong giỏ hàng của bạn hiện không thể đặt mua do có hạn chế chặn giao dịch giữa hai tài khoản. Món hàng vẫn được giữ trong giỏ.";
        };
    }

    private String buildTargetData(long productId, UnavailableReason reason, long episodeNo, String pairKey) {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("destination", PlatformNotificationFacade.Destination.CART_ITEM.name());
        data.put("referenceType", PlatformNotificationFacade.ReferenceType.PRODUCT.name());
        data.put("productId", productId);
        data.put("reason", reason.name());
        data.put("episode", episodeNo);
        if (pairKey != null) {
            data.put("pairKey", pairKey);
        }
        try {
            return objectMapper.writeValueAsString(data);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Failed to serialize UC36 notification target_data", ex);
        }
    }
}

