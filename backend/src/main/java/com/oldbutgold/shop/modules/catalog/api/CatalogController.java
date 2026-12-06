package com.oldbutgold.shop.modules.catalog.api;

import com.oldbutgold.shop.modules.catalog.application.BuyerRecommendationService;
import com.oldbutgold.shop.modules.catalog.application.CatalogService;
import com.oldbutgold.shop.modules.catalog.application.InteractionEventRecorder;
import com.oldbutgold.shop.modules.catalog.application.RecommendationEventRecorder;
import jakarta.validation.Valid;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.math.BigDecimal;
import java.util.List;

@RestController
@RequestMapping("/api/v1")
public class CatalogController {
    private final CatalogService catalogService;
    private InteractionEventRecorder interactionEventRecorder;
    private BuyerRecommendationService buyerRecommendationService;
    private RecommendationEventRecorder recommendationEventRecorder;

    public CatalogController(CatalogService catalogService) {
        this.catalogService = catalogService;
    }

    @Autowired(required = false)
    public void setInteractionEventRecorder(InteractionEventRecorder interactionEventRecorder) {
        this.interactionEventRecorder = interactionEventRecorder;
    }

    @Autowired(required = false)
    public void setBuyerRecommendationService(BuyerRecommendationService buyerRecommendationService) {
        this.buyerRecommendationService = buyerRecommendationService;
    }

    @Autowired(required = false)
    public void setRecommendationEventRecorder(RecommendationEventRecorder recommendationEventRecorder) {
        this.recommendationEventRecorder = recommendationEventRecorder;
    }

    @GetMapping("/categories")
    public ResponseEntity<List<CatalogDtos.CategoryResponse>> getCategories() {
        return ResponseEntity.ok(catalogService.getCategories());
    }

    @GetMapping("/products")
    public ResponseEntity<CatalogDtos.PageResponse<CatalogDtos.ProductSummaryResponse>> getProducts(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(required = false) String query,
            @RequestParam(required = false) Long categoryId,
            @RequestParam(required = false) List<Long> categoryIds,
            @RequestParam(required = false) String condition,
            @RequestParam(required = false) List<String> conditions,
            @RequestParam(required = false) BigDecimal minPrice,
            @RequestParam(required = false) BigDecimal maxPrice,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "12") int size,
            @RequestParam(defaultValue = "newest") String sort,
            HttpServletRequest httpRequest
    ) {
        Long buyerId = jwt != null ? Long.parseLong(jwt.getSubject()) : null;
        List<Long> targetCategoryIds = new java.util.ArrayList<>();
        if (categoryIds != null) {
            targetCategoryIds.addAll(categoryIds);
        }
        if (categoryId != null && !targetCategoryIds.contains(categoryId)) {
            targetCategoryIds.add(categoryId);
        }

        List<String> targetConditions = new java.util.ArrayList<>();
        if (conditions != null) {
            targetConditions.addAll(conditions);
        }
        if (condition != null && !condition.isBlank() && !targetConditions.contains(condition.trim())) {
            targetConditions.add(condition.trim());
        }

        CatalogDtos.PageResponse<CatalogDtos.ProductSummaryResponse> response;
        if (targetCategoryIds.size() <= 1 && targetConditions.size() <= 1) {
            response = catalogService.searchProducts(
                    query,
                    targetCategoryIds.isEmpty() ? null : targetCategoryIds.get(0),
                    targetConditions.isEmpty() ? null : targetConditions.get(0),
                    minPrice, maxPrice, page, size, sort, buyerId
            );
        } else {
            response = catalogService.searchProductsMulti(
                    query,
                    targetCategoryIds.isEmpty() ? null : targetCategoryIds,
                    targetConditions.isEmpty() ? null : targetConditions,
                    minPrice, maxPrice, page, size, sort, buyerId
            );
        }

        if (interactionEventRecorder != null && query != null && !query.isBlank() && page == 0) {
            List<Long> matchedIds = response.items() != null
                    ? response.items().stream().map(CatalogDtos.ProductSummaryResponse::productId).toList()
                    : List.of();
            interactionEventRecorder.recordProductSearch(buyerId, guestFingerprint(httpRequest), query, matchedIds);
        }

        return ResponseEntity.ok(response);
    }

    @GetMapping("/products/{productId}")
    public ResponseEntity<CatalogDtos.ProductDetailResponse> getProductDetail(
            @PathVariable long productId,
            @AuthenticationPrincipal Jwt jwt,
            HttpServletRequest httpRequest,
            @RequestParam(name = "track", defaultValue = "true") boolean track
    ) {
        Long buyerId = jwt != null ? Long.parseLong(jwt.getSubject()) : null;
        CatalogDtos.ProductDetailResponse detail = catalogService.getProductDetail(productId, buyerId);
        // track=false: giỏ hàng / kiểm tra tình trạng trước khi mở trang không được tính là lượt xem (TASK-0142)
        if (track && interactionEventRecorder != null) {
            interactionEventRecorder.recordProductView(buyerId, guestFingerprint(httpRequest), productId);
        }
        return ResponseEntity.ok(detail);
    }

    /** TASK-0142: sản phẩm tương tự ở trang chi tiết; khách xem được, người đã đăng nhập được lọc chặn/tin của mình. */
    @GetMapping("/products/{productId}/similar")
    public ResponseEntity<CatalogDtos.RecommendationResponse> getSimilarProducts(
            @PathVariable long productId,
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(defaultValue = "8") int limit
    ) {
        Long viewerId = jwt != null ? Long.parseLong(jwt.getSubject()) : null;
        CatalogDtos.RecommendationResponse response = buyerRecommendationService != null
                ? buyerRecommendationService.similarProducts(productId, viewerId, limit)
                : new CatalogDtos.RecommendationResponse(List.of(), 0, CatalogDtos.RecommendationResponse.SIMILAR);
        response = withRecommendationRequestId(response, RecommendationEventRecorder.SURFACE_PRODUCT_DETAIL, viewerId, productId);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore().cachePrivate())
                .body(response);
    }

    @GetMapping("/catalog/recommendations")
    public ResponseEntity<CatalogDtos.RecommendationResponse> getRecommendations(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(defaultValue = "8") int limit
    ) {
        long buyerId = Long.parseLong(jwt.getSubject());
        CatalogDtos.RecommendationResponse response = buyerRecommendationService != null
                ? buyerRecommendationService.recommendForBuyer(buyerId, limit)
                : new CatalogDtos.RecommendationResponse(List.of(), 0);
        response = withRecommendationRequestId(response, RecommendationEventRecorder.SURFACE_HOME, buyerId, null);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore().cachePrivate())
                .body(response);
    }

    @PostMapping("/catalog/recommendations/{requestId}/impressions")
    public ResponseEntity<Void> confirmRecommendationImpressions(
            @PathVariable String requestId,
            @AuthenticationPrincipal Jwt jwt
    ) {
        if (recommendationEventRecorder != null) {
            Long viewerId = jwt != null ? Long.parseLong(jwt.getSubject()) : null;
            recommendationEventRecorder.confirmImpressions(requestId, viewerId);
        }
        return ResponseEntity.noContent().build();
    }

    /**
     * TASK-0146: lượt bấm vào một món trong danh sách gợi ý. Chỉ nhận khi món đó có trong danh sách
     * đã trả cho requestId và người bấm khớp người đã xem; ngược lại trả 404. Bấm lặp vẫn 204.
     */
    @PostMapping("/catalog/recommendations/{requestId}/clicks")
    public ResponseEntity<Void> recordRecommendationClick(
            @PathVariable String requestId,
            @AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody CatalogDtos.RecommendationClickRequest request
    ) {
        if (recommendationEventRecorder == null) {
            return ResponseEntity.notFound().build();
        }
        Long viewerId = jwt != null ? Long.parseLong(jwt.getSubject()) : null;
        RecommendationEventRecorder.ClickResult result =
                recommendationEventRecorder.recordClick(requestId, request.productId(), viewerId);
        return result == RecommendationEventRecorder.ClickResult.NOT_FOUND
                ? ResponseEntity.notFound().build()
                : ResponseEntity.noContent().build();
    }

    private CatalogDtos.RecommendationResponse withRecommendationRequestId(CatalogDtos.RecommendationResponse response,
                                                               String surface, Long viewerId, Long anchorProductId) {
        return recommendationEventRecorder != null
                ? recommendationEventRecorder.recordDelivery(response, surface, viewerId, anchorProductId)
                : response;
    }

    private static String guestFingerprint(HttpServletRequest req) {
        if (req == null) return "anonymous";
        String ip = req.getRemoteAddr() != null ? req.getRemoteAddr() : "";
        String ua = req.getHeader("User-Agent") != null ? req.getHeader("User-Agent") : "";
        return ip + "|" + ua;
    }
}
