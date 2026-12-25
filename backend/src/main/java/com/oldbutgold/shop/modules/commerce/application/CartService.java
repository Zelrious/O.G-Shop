package com.oldbutgold.shop.modules.commerce.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductEntity;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductRepository;
import com.oldbutgold.shop.modules.commerce.api.CartDtos.*;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.CartRepository;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.CartAddAttemptRepository;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.CartAvailabilityNotificationRepository;
import com.oldbutgold.shop.modules.communication.application.NegotiatedCheckoutFacade;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.Clock;
import java.util.*;

@Service
@Transactional
public class CartService {
    private static final int MAX_ITEM_QUANTITY = 1000;

    private final CartRepository cartRepository;
    private final ProductRepository productRepository;
    private final ObjectMapper objectMapper;
    private NegotiatedCheckoutFacade negotiatedCheckoutFacade;
    private final CartAddAttemptRepository addAttempts;
    private final CartAvailabilityNotificationRepository availabilityRepository;
    private final TransactionTemplate addTransaction;
    private final Clock clock;

    public CartService(
            CartRepository cartRepository,
            ProductRepository productRepository,
            ObjectMapper objectMapper,
            CartAddAttemptRepository addAttempts,
            CartAvailabilityNotificationRepository availabilityRepository,
            PlatformTransactionManager transactions,
            Clock clock
    ) {
        this.cartRepository = cartRepository;
        this.productRepository = productRepository;
        this.objectMapper = objectMapper;
        this.addAttempts = addAttempts;
        this.availabilityRepository = availabilityRepository;
        this.addTransaction = new TransactionTemplate(transactions);
        this.clock = clock;
    }

    @Autowired(required = false)
    public void setNegotiatedCheckoutFacade(NegotiatedCheckoutFacade negotiatedCheckoutFacade) {
        this.negotiatedCheckoutFacade = negotiatedCheckoutFacade;
    }

    @Transactional(readOnly = true)
    public CartResponse getCart(long buyerId) {
        requireActiveBuyer(buyerId);
        Optional<CartRepository.CartHeader> headerOpt = cartRepository.findCartByUserId(buyerId);
        if (headerOpt.isEmpty()) {
            long version = cartRepository.currentCartVersion(buyerId);
            return new CartResponse(null, buyerId, version, 0, 0, BigDecimal.ZERO, false, null, List.of());
        }
        return buildCartResponse(headerOpt.get(), false);
    }

    /**
     * Adds quantity delta to an item in the buyer's persistent cart.
     * Accumulates quantity if the item is already present; validates live product visibility,
     * ownership, two-way block, and available stock without reserving inventory or fixing price.
     */
    @Transactional(propagation = Propagation.NEVER)
    public CartResponse addItem(long buyerId, AddCartItemRequest request) {
        // NEVER rejects ambient transactions instead of suspending their retained locks.
        // Expected rejection is DATA inside the transaction. Commit only its durable
        // notice/result, release all locks, then expose the HTTP error outside the tx.
        AddOutcome outcome;
        try {
            outcome = Objects.requireNonNull(addTransaction.execute(tx -> executeAdd(buyerId, request)));
        } catch (ResponseStatusException ex) {
            throw ex;
        } catch (RuntimeException ex) {
            org.slf4j.LoggerFactory.getLogger(CartService.class).warn("Cannot confirm cart addition", ex);
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Chưa thể xác nhận kết quả thêm giỏ lúc này. Vui lòng thử lại.");
        }
        if (outcome.rejection() != null) {
            throw new ResponseStatusException(HttpStatus.valueOf(outcome.rejection().status()), outcome.rejection().message());
        }
        return outcome.cart();
    }

    private record AddOutcome(CartResponse cart, CartAddAttemptRepository.Result rejection) {}

    private AddOutcome executeAdd(long buyerId, AddCartItemRequest request) {
        requireActiveBuyer(buyerId);
        if (negotiatedCheckoutFacade == null) throw new IllegalStateException("Purchase permissions are unavailable");
        if (request == null || request.productId() == null || request.productId() <= 0
                || request.quantity() == null || request.quantity() < 1 || request.quantity() > MAX_ITEM_QUANTITY) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Số lượng phải là số nguyên dương.");
        }
        int deltaQty = request.quantity();
        long productId = request.productId();
        String cmdKey = normalizeKey(request.commandKey());
        if (cmdKey == null) cmdKey = "UC37-" + UUID.randomUUID();
        if (cmdKey.length() > 100) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Mã lệnh quá dài.");

        cartRepository.lockCart(buyerId);
        Optional<CartAddAttemptRepository.Result> prior = addAttempts.find(buyerId, cmdKey);
        if (prior.isPresent()) {
            var saved = prior.get();
            if (saved.productId() != productId || saved.quantity() != deltaQty) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "COMMAND_KEY_CONFLICT: Mã lệnh đã dùng cho nội dung khác.");
            }
            if (saved.status() != 200) {
                // Never replay a historical title/count after visibility or block permissions changed.
                ProductEntity current = productRepository.findById(productId).orElse(null);
                if (current == null || current.getDeletedAt() != null || !ProductEntity.STATUS_ACTIVE.equals(current.getStatus())
                        || current.getPublicRevisionId() == null) return unavailableResult(productId, deltaQty);
                if (isBlocked(buyerId, current.getSellerId())) return blockedResult(productId, deltaQty);
                return new AddOutcome(null, saved);
            }
            return new AddOutcome(buildCartResponse(cartRepository.ensureCart(buyerId), true), null);
        }

        if (cartRepository.hasExecutedCommand(buyerId, cmdKey)) {
            if (!addAttempts.matchesLegacyAdd(buyerId, cmdKey, productId, deltaQty)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "COMMAND_KEY_CONFLICT: Mã lệnh đã dùng cho thao tác khác.");
            }
            return new AddOutcome(buildCartResponse(cartRepository.ensureCart(buyerId), true), null);
        }

        ProductEntity product = productRepository.findById(productId).orElse(null);
        if (product != null && Objects.equals(product.getSellerId(), buyerId)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "OWN_PRODUCT: Bạn không thể thêm sản phẩm của chính mình vào giỏ hàng.");
        }
        if (product != null && isBlocked(buyerId, product.getSellerId())) {
            var outcome = blockedResult(productId, deltaQty);
            addAttempts.record(buyerId, cmdKey, outcome.rejection());
            return outcome;
        }
        if (product == null || product.getDeletedAt() != null
                || (!ProductEntity.STATUS_ACTIVE.equals(product.getStatus()) && !ProductEntity.STATUS_RESERVED.equals(product.getStatus())
                    && !ProductEntity.STATUS_SOLD.equals(product.getStatus())) || product.getPublicRevisionId() == null) {
            var outcome = unavailableResult(productId, deltaQty);
            // Same requested id + same listing state => one notice, whatever commandKey the click used.
            String noticeKey = addAttempts.rejectionNoticeKey(buyerId, productId, "PRODUCT_UNAVAILABLE", 0L);
            addAttempts.notifyRejected(buyerId, noticeKey, null, outcome.rejection().message().replaceFirst("^[A-Z_]+: ", ""), clock.instant());
            addAttempts.record(buyerId, cmdKey, outcome.rejection());
            return outcome;
        }
        Optional<CartRepository.CartHeader> header = cartRepository.findCartByUserId(buyerId);
        int existingQty = header.map(c -> cartRepository.findItemQuantity(c.cartId(), productId).orElse(0)).orElse(0);
        int targetQty = existingQty + deltaQty;
        if (targetQty > MAX_ITEM_QUANTITY) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Số lượng sản phẩm trong giỏ vượt giới hạn cho phép.");
        }
        int available = sellableQuantity(product);
        if (available <= 0 || targetQty > available || !ProductEntity.STATUS_ACTIVE.equals(product.getStatus())) {
            String reason = available > 0 ? "INSUFFICIENT_STOCK" : "OUT_OF_STOCK";
            var availability = availabilityRepository.findProductAvailability(productId).orElseThrow();
            var classified = CartAvailabilityNotificationService.classifyProductUnavailability(availability);
            String message;
            if (classified.orElse(null) == CartAvailabilityNotificationFacade.UnavailableReason.RESERVED_HELD) {
                reason = "RESERVED_HELD";
                message = "Mặt hàng đang được giữ cho một lượt thanh toán khác. Vui lòng tìm mặt hàng khác hoặc thử lại sau.";
            } else if (available <= 0 || ProductEntity.STATUS_SOLD.equals(product.getStatus())) {
                reason = "OUT_OF_STOCK";
                message = "Mặt hàng đã hết số lượng khả dụng. Vui lòng tìm mặt hàng khác.";
            } else {
                message = "Chỉ còn " + available + " sản phẩm khả dụng; giỏ hiện có " + existingQty + ". Chưa thể thêm số lượng yêu cầu.";
            }
            var rejected = new CartAddAttemptRepository.Result(productId, deltaQty, 409, reason + ": " + message);
            long episode = availabilityRepository.currentProductEpisode(productId);
            boolean reuseUc36 = existingQty > 0 && classified.isPresent()
                    && addAttempts.alreadyNotifiedByUc36(buyerId, productId, classified.get().name(), episode);
            if (!reuseUc36) {
                String notice = ProductEntity.STATUS_ACTIVE.equals(product.getStatus())
                        ? "Sản phẩm \"" + product.getTitle() + "\": " + message : message;
                // Dedupe per (buyer, product, reason, cart qty, stock state) instead of per commandKey,
                // so repeated clicks on a sold-out item do not flood the buyer's notifications.
                String noticeKey = addAttempts.rejectionNoticeKey(buyerId, productId, reason + ":cart" + existingQty, episode);
                addAttempts.notifyRejected(buyerId, noticeKey, productId, notice, clock.instant());
            }
            addAttempts.record(buyerId, cmdKey, rejected);
            return new AddOutcome(null, rejected);
        }

        CartRepository.CartHeader cart = cartRepository.ensureCart(buyerId);
        if (existingQty > 0) {
            cartRepository.updateCartItemQuantity(cart.cartId(), productId, targetQty);
        } else {
            cartRepository.insertCartItem(cart.cartId(), productId, targetQty);
        }
        cartRepository.touchCart(cart.cartId());
        cartRepository.recordCommand(
                buyerId,
                "CART_ADD",
                productId,
                cmdKey,
                toJson(Map.of("productId", productId, "delta", deltaQty, "quantity", targetQty))
        );
        addAttempts.record(buyerId, cmdKey, new CartAddAttemptRepository.Result(productId, deltaQty, 200, "OK"));
        return new AddOutcome(buildCartResponse(cart, false), null);
    }

    /**
     * TASK-0137: LEGACY_V14 listings are a single item whose reserve/sale only changes status,
     * never the quantity counters (some rows carry quantity_total > 1), so their stock comes from status.
     * Keep in sync with CartRepository.findCartItemsWithLiveProduct.
     */
    static int sellableQuantity(ProductEntity product) {
        if ("LEGACY_V14".equals(product.getWorkflowModel())) {
            return ProductEntity.STATUS_ACTIVE.equals(product.getStatus()) ? 1 : 0;
        }
        Integer available = product.getQuantityAvailable();
        return available != null ? available : 0;
    }
    private AddOutcome unavailableResult(long productId, int quantity) {
        return new AddOutcome(null, new CartAddAttemptRepository.Result(productId, quantity, 409,
                "PRODUCT_UNAVAILABLE: Không tìm thấy tin đang mở bán. Tin có thể chưa mở bán, đã bị ẩn hoặc không còn công khai. Vui lòng tìm mặt hàng khác."));
    }

    private AddOutcome blockedResult(long productId, int quantity) {
        return new AddOutcome(null, new CartAddAttemptRepository.Result(productId, quantity, 403,
                "SELLER_BLOCKED: Không thể thêm mặt hàng do có hạn chế giao dịch giữa hai tài khoản."));
    }

    /**
     * Sets absolute quantity for one item in the buyer's persistent cart.
     * Supports optimistic concurrency via expectedItemVersion to prevent stale/out-of-order
     * overwrites from another device, and idempotency via commandKey.
     */
    public CartResponse updateItemQuantity(long buyerId, long productId, UpdateCartItemQuantityRequest request) {
        requireActiveBuyer(buyerId);
        if (request == null || request.quantity() == null || request.quantity() < 1) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Số lượng phải là số nguyên dương.");
        }
        int targetQty = request.quantity();
        String cmdKey = normalizeKey(request.commandKey());

        cartRepository.lockCart(buyerId);
        CartRepository.CartHeader cart = cartRepository.ensureCart(buyerId);

        if (cmdKey != null && cartRepository.hasExecutedCommand(buyerId, cmdKey)) {
            return buildCartResponse(cart, true);
        }

        Optional<Integer> existingOpt = cartRepository.findItemQuantity(cart.cartId(), productId);
        if (existingOpt.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Sản phẩm không còn trong giỏ hàng.");
        }

        if (request.expectedItemVersion() != null) {
            long currentItemVer = cartRepository.currentItemVersion(buyerId, productId);
            if (!request.expectedItemVersion().equals(currentItemVer)) {
                throw new ResponseStatusException(
                        HttpStatus.CONFLICT,
                        "CART_VERSION_CONFLICT: Món hàng đã được cập nhật mới hơn trên thiết bị khác. Vui lòng tải lại giỏ hàng."
                );
            }
        }

        ProductEntity product = requireBuyableProduct(buyerId, productId);
        int available = sellableQuantity(product);
        if (available <= 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "OUT_OF_STOCK: Sản phẩm \"" + product.getTitle() + "\" đã hết hàng.");
        }
        if (targetQty > available) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT,
                    "INSUFFICIENT_STOCK: Sản phẩm \"" + product.getTitle() + "\" chỉ còn " + available + " sản phẩm khả dụng."
            );
        }

        cartRepository.updateCartItemQuantity(cart.cartId(), productId, targetQty);
        cartRepository.touchCart(cart.cartId());
        cartRepository.recordCommand(
                buyerId,
                "CART_SET_QTY",
                productId,
                cmdKey,
                toJson(Map.of("productId", productId, "quantity", targetQty))
        );
        return buildCartResponse(cart, false);
    }

    public CartResponse removeItem(long buyerId, long productId, String commandKey) {
        requireActiveBuyer(buyerId);
        String cmdKey = normalizeKey(commandKey);

        cartRepository.lockCart(buyerId);
        CartRepository.CartHeader cart = cartRepository.ensureCart(buyerId);

        if (cmdKey != null && cartRepository.hasExecutedCommand(buyerId, cmdKey)) {
            return buildCartResponse(cart, true);
        }

        int deleted = cartRepository.deleteCartItem(cart.cartId(), productId);
        if (deleted > 0 || cmdKey != null) {
            cartRepository.touchCart(cart.cartId());
            cartRepository.recordCommand(
                    buyerId,
                    "CART_REMOVE",
                    productId,
                    cmdKey,
                    toJson(Map.of("productId", productId, "deleted", deleted))
            );
        }
        return buildCartResponse(cart, false);
    }

    public CartResponse clearCart(long buyerId, String commandKey) {
        requireActiveBuyer(buyerId);
        String cmdKey = normalizeKey(commandKey);

        cartRepository.lockCart(buyerId);
        CartRepository.CartHeader cart = cartRepository.ensureCart(buyerId);

        if (cmdKey != null && cartRepository.hasExecutedCommand(buyerId, cmdKey)) {
            return buildCartResponse(cart, true);
        }

        List<Long> clearedProductIds = cartRepository.findCartProductIds(cart.cartId());
        int deleted = cartRepository.clearCartItems(cart.cartId());
        if (deleted > 0 || cmdKey != null) {
            cartRepository.touchCart(cart.cartId());
            for (Long clearedProductId : clearedProductIds) {
                cartRepository.recordCommand(
                        buyerId,
                        "CART_CLEAR_ITEM",
                        clearedProductId,
                        null,
                        toJson(Map.of("productId", clearedProductId))
                );
            }
            cartRepository.recordCommand(
                    buyerId,
                    "CART_CLEAR",
                    null,
                    cmdKey,
                    toJson(Map.of("deleted", deleted))
            );
        }
        return buildCartResponse(cart, false);
    }

    /**
     * One-time idempotent import of legacy owner-scoped local cart items into the buyer's DB cart.
     * Re-validates every item against live product state, ownership, two-way blocks, and stock.
     */
    public ImportCartResponse importLocalItems(long buyerId, ImportCartRequest request) {
        requireActiveBuyer(buyerId);
        if (request == null || request.importKey() == null || request.importKey().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "importKey là bắt buộc.");
        }
        String importKey = request.importKey().trim();

        cartRepository.lockCart(buyerId);
        CartRepository.CartHeader cart = cartRepository.ensureCart(buyerId);

        Optional<String> existingImport = cartRepository.findImportResultJson(buyerId, importKey);
        if (existingImport.isPresent()) {
            StoredImportSummary saved = parseImportSummary(existingImport.get());
            CartResponse currentCart = buildCartResponse(cart, true);
            return new ImportCartResponse(
                    importKey,
                    true,
                    saved.importedCount(),
                    saved.adjustedCount(),
                    saved.rejectedCount(),
                    saved.outcomes(),
                    currentCart
            );
        }

        // Collapse duplicate productIds in the incoming payload
        Map<Long, Integer> mergedInput = new LinkedHashMap<>();
        for (ImportCartItemInput item : request.items()) {
            if (item == null || item.productId() == null || item.quantity() == null || item.quantity() < 1) {
                continue;
            }
            mergedInput.merge(item.productId(), item.quantity(), Integer::sum);
        }

        List<ImportItemOutcome> outcomes = new ArrayList<>();
        int importedCount = 0;
        int adjustedCount = 0;
        int rejectedCount = 0;
        boolean anyMutated = false;

        for (Map.Entry<Long, Integer> entry : mergedInput.entrySet()) {
            long productId = entry.getKey();
            int requestedQty = entry.getValue();
            Optional<ProductEntity> productOpt = productRepository.findById(productId);
            if (productOpt.isEmpty()) {
                rejectedCount++;
                outcomes.add(new ImportItemOutcome(productId, requestedQty, 0, "REJECTED", "PRODUCT_NOT_FOUND", "Sản phẩm không còn tồn tại."));
                continue;
            }
            ProductEntity product = productOpt.get();
            if (product.getDeletedAt() != null
                    || !ProductEntity.STATUS_ACTIVE.equals(product.getStatus())
                    || product.getPublicRevisionId() == null) {
                rejectedCount++;
                outcomes.add(new ImportItemOutcome(productId, requestedQty, 0, "REJECTED", "PRODUCT_UNAVAILABLE", "Sản phẩm đã ngừng bán hoặc không còn công khai."));
                continue;
            }
            if (Objects.equals(product.getSellerId(), buyerId)) {
                rejectedCount++;
                outcomes.add(new ImportItemOutcome(productId, requestedQty, 0, "REJECTED", "OWN_PRODUCT", "Không thể thêm sản phẩm của chính bạn vào giỏ."));
                continue;
            }
            if (isBlocked(buyerId, product.getSellerId())) {
                rejectedCount++;
                outcomes.add(new ImportItemOutcome(productId, requestedQty, 0, "REJECTED", "SELLER_BLOCKED", "Không thể mua sản phẩm do có quan hệ chặn giữa hai tài khoản."));
                continue;
            }
            int available = sellableQuantity(product);
            if (available <= 0) {
                rejectedCount++;
                outcomes.add(new ImportItemOutcome(productId, requestedQty, 0, "REJECTED", "OUT_OF_STOCK", "Sản phẩm đã hết hàng."));
                continue;
            }

            int existingQty = cartRepository.findItemQuantity(cart.cartId(), productId).orElse(0);
            int remainingCapacity = Math.max(0, Math.min(MAX_ITEM_QUANTITY, available) - existingQty);
            if (remainingCapacity <= 0) {
                rejectedCount++;
                outcomes.add(new ImportItemOutcome(
                        productId, requestedQty, 0, "REJECTED", "INSUFFICIENT_STOCK",
                        "Giỏ hàng trên tài khoản đã đạt tối đa tồn khả dụng (" + available + ")."
                ));
                continue;
            }

            int appliedQty = Math.min(requestedQty, remainingCapacity);
            int finalQty = existingQty + appliedQty;
            if (existingQty > 0) {
                cartRepository.updateCartItemQuantity(cart.cartId(), productId, finalQty);
            } else {
                cartRepository.insertCartItem(cart.cartId(), productId, finalQty);
            }
            cartRepository.recordCommand(
                    buyerId,
                    "CART_IMPORT_ITEM",
                    productId,
                    null,
                    toJson(Map.of("importKey", importKey, "productId", productId, "applied", appliedQty, "quantity", finalQty))
            );
            anyMutated = true;

            if (appliedQty < requestedQty) {
                adjustedCount++;
                outcomes.add(new ImportItemOutcome(
                        productId, requestedQty, appliedQty, "ADJUSTED", "QUANTITY_ADJUSTED",
                        "Đã điều chỉnh số lượng nhập xuống " + appliedQty + " theo tồn khả dụng (" + available + ")."
                ));
            } else {
                importedCount++;
                outcomes.add(new ImportItemOutcome(
                        productId, requestedQty, appliedQty, "IMPORTED", "OK",
                        "Đã nhập vào giỏ hàng."
                ));
            }
        }

        if (anyMutated) {
            cartRepository.touchCart(cart.cartId());
        }
        StoredImportSummary summary = new StoredImportSummary(importedCount, adjustedCount, rejectedCount, outcomes);
        cartRepository.recordImportResult(buyerId, cart.cartId(), importKey, toJson(summary));

        return new ImportCartResponse(
                importKey,
                false,
                importedCount,
                adjustedCount,
                rejectedCount,
                outcomes,
                buildCartResponse(cart, false)
        );
    }

    /**
     * Called inside the GroupCheckoutService / CheckoutService.buyNow transaction after orders are successfully created.
     * Deducts only the purchased quantities (removing items whose remaining quantity <= 0)
     * while preserving any other items or extra quantity added concurrently from another device.
     */
    public void deductPurchasedItems(long buyerId, Map<Long, Integer> purchasedQuantities, String checkoutCommandKey) {
        if (purchasedQuantities == null || purchasedQuantities.isEmpty()) {
            return;
        }
        String cmdKey = normalizeKey(checkoutCommandKey);
        cartRepository.lockCart(buyerId);
        Optional<CartRepository.CartHeader> cartOpt = cartRepository.findCartByUserId(buyerId);
        if (cartOpt.isEmpty()) {
            return;
        }
        CartRepository.CartHeader cart = cartOpt.get();
        if (cmdKey != null && cartRepository.hasExecutedCommand(buyerId, cmdKey)) {
            return;
        }

        boolean mutated = false;
        for (Map.Entry<Long, Integer> entry : purchasedQuantities.entrySet()) {
            long productId = entry.getKey();
            int boughtQty = entry.getValue() != null ? entry.getValue() : 0;
            if (boughtQty <= 0) {
                continue;
            }
            Optional<Integer> currentOpt = cartRepository.findItemQuantity(cart.cartId(), productId);
            if (currentOpt.isEmpty()) {
                continue;
            }
            int currentQty = currentOpt.get();
            int remainingQty;
            if (currentQty <= boughtQty) {
                cartRepository.deleteCartItem(cart.cartId(), productId);
                remainingQty = 0;
            } else {
                remainingQty = currentQty - boughtQty;
                cartRepository.updateCartItemQuantity(cart.cartId(), productId, remainingQty);
            }
            cartRepository.recordCommand(
                    buyerId,
                    "CART_CHECKOUT_DEDUCT_ITEM",
                    productId,
                    null,
                    toJson(Map.of(
                            "checkoutCommandKey", cmdKey != null ? cmdKey : "",
                            "productId", productId,
                            "bought", boughtQty,
                            "remaining", remainingQty
                    ))
            );
            mutated = true;
        }

        if (mutated || cmdKey != null) {
            cartRepository.touchCart(cart.cartId());
            cartRepository.recordCommand(
                    buyerId,
                    "CART_CHECKOUT_DEDUCT",
                    null,
                    cmdKey,
                    toJson(Map.of("purchased", purchasedQuantities))
            );
        }
    }

    private void requireActiveBuyer(long buyerId) {
        if (!cartRepository.isActiveBuyerAccount(buyerId)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Tài khoản không còn hoạt động để sử dụng giỏ hàng.");
        }
    }

    private ProductEntity requireBuyableProduct(long buyerId, long productId) {
        ProductEntity product = productRepository.findById(productId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Sản phẩm không tồn tại."));
        if (product.getDeletedAt() != null
                || !ProductEntity.STATUS_ACTIVE.equals(product.getStatus())
                || product.getPublicRevisionId() == null) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT,
                    "PRODUCT_UNAVAILABLE: Sản phẩm \"" + product.getTitle() + "\" đã ngừng bán hoặc không còn công khai."
            );
        }
        if (Objects.equals(product.getSellerId(), buyerId)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "OWN_PRODUCT: Bạn không thể thêm sản phẩm của chính mình vào giỏ hàng.");
        }
        if (isBlocked(buyerId, product.getSellerId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "SELLER_BLOCKED: Không thể thêm sản phẩm do có quan hệ chặn giữa hai tài khoản.");
        }
        return product;
    }

    private boolean isBlocked(long buyerId, long sellerId) {
        if (negotiatedCheckoutFacade == null || sellerId <= 0) {
            return false;
        }
        return negotiatedCheckoutFacade.isPurchaseBlockedBetween(buyerId, sellerId);
    }

    private CartResponse buildCartResponse(CartRepository.CartHeader cart, boolean replayed) {
        List<CartRepository.CartItemRow> rows = cartRepository.findCartItemsWithLiveProduct(cart.cartId());
        long cartVersion = cartRepository.currentCartVersion(cart.userId());
        Map<Long, Long> itemVersions = cartRepository.currentItemVersions(cart.userId());
        Set<Long> blockedSellers = negotiatedCheckoutFacade != null
                ? negotiatedCheckoutFacade.findPurchaseBlockedSellerIdsForBuyer(cart.userId())
                : Set.of();

        // Cùng nguồn giá đã chốt với chợ và trang chi tiết (chỉ đề nghị còn hiệu lực, chưa dùng cho đơn nào).
        Map<Long, NegotiatedCheckoutFacade.Agreement> agreements = negotiatedCheckoutFacade != null && !rows.isEmpty()
                ? negotiatedCheckoutFacade.findActiveAcceptedOffersForBuyer(cart.userId())
                : Map.of();

        List<CartItemResponse> items = new ArrayList<>(rows.size());
        int totalQty = 0;
        BigDecimal referenceTotal = BigDecimal.ZERO;

        for (CartRepository.CartItemRow row : rows) {
            String availabilityStatus;
            String availabilityMessage;

            if (row.productDeletedAt() != null
                    || !"ACTIVE".equals(row.productStatus())
                    || row.publicRevisionId() == null) {
                availabilityStatus = "UNAVAILABLE";
                availabilityMessage = "Sản phẩm đã ngừng bán hoặc không còn công khai.";
            } else if (row.sellerId() == cart.userId()) {
                availabilityStatus = "UNAVAILABLE";
                availabilityMessage = "Bạn không thể tự mua sản phẩm của chính mình.";
            } else if (blockedSellers.contains(row.sellerId()) || isBlocked(cart.userId(), row.sellerId())) {
                availabilityStatus = "BLOCKED";
                availabilityMessage = "Không thể mua do có quan hệ chặn giữa hai tài khoản.";
            } else if (row.quantityAvailable() <= 0) {
                availabilityStatus = "OUT_OF_STOCK";
                availabilityMessage = "Sản phẩm hiện đã hết hàng.";
            } else if (row.quantity() > row.quantityAvailable()) {
                availabilityStatus = "INSUFFICIENT_STOCK";
                availabilityMessage = "Chỉ còn " + row.quantityAvailable() + " sản phẩm khả dụng.";
            } else {
                availabilityStatus = "OK";
                availabilityMessage = null;
            }

            long itemVersion = itemVersions.getOrDefault(row.productId(), 0L);
            BigDecimal listedPrice = row.listedPrice() != null ? row.listedPrice() : BigDecimal.ZERO;
            NegotiatedCheckoutFacade.Agreement agreement = agreements.get(row.productId());
            // TASK-0156: giá thỏa thuận chỉ áp cho 1 món; từ 2 món tính lại theo giá niêm yết.
            BigDecimal unitPrice = agreement != null && row.quantity() == 1 ? agreement.price() : listedPrice;
            if ("OK".equals(availabilityStatus) || "INSUFFICIENT_STOCK".equals(availabilityStatus)) {
                int effectiveQty = Math.min(row.quantity(), Math.max(0, row.quantityAvailable()));
                referenceTotal = referenceTotal.add(unitPrice.multiply(BigDecimal.valueOf(effectiveQty)));
            }
            totalQty += row.quantity();

            items.add(new CartItemResponse(
                    row.productId(),
                    row.title(),
                    listedPrice,
                    agreement != null ? agreement.price() : null,
                    agreement != null ? agreement.offerId() : null,
                    row.quantity(),
                    row.quantityAvailable(),
                    row.returnAllowed(),
                    row.thumbnailUrl(),
                    row.condition(),
                    row.sellerId(),
                    row.sellerName(),
                    row.location(),
                    row.requiresBuyerEkyc(),
                    row.productStatus(),
                    row.workflowModel(),
                    availabilityStatus,
                    availabilityMessage,
                    itemVersion,
                    row.addedAt()
            ));
        }

        Instant latestUpdated = cartRepository.findCartByUserId(cart.userId())
                .map(CartRepository.CartHeader::updatedAt)
                .orElse(cart.updatedAt());

        return new CartResponse(
                cart.cartId(),
                cart.userId(),
                cartVersion,
                items.size(),
                totalQty,
                referenceTotal,
                replayed,
                latestUpdated,
                items
        );
    }

    private String normalizeKey(String key) {
        if (key == null || key.isBlank()) {
            return null;
        }
        return key.trim();
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            return "{}";
        }
    }

    private StoredImportSummary parseImportSummary(String rawJson) {
        try {
            return objectMapper.readValue(rawJson, StoredImportSummary.class);
        } catch (Exception e) {
            return new StoredImportSummary(0, 0, 0, List.of());
        }
    }

    private record StoredImportSummary(
            int importedCount,
            int adjustedCount,
            int rejectedCount,
            List<ImportItemOutcome> outcomes
    ) {}
}

