package com.oldbutgold.shop.modules.catalog.application;

import com.oldbutgold.shop.modules.catalog.api.CatalogDtos;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.CategoryEntity;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.CategoryRepository;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductEntity;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductMediaEntity;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductMediaRepository;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductRepository;
import com.oldbutgold.shop.modules.identity.application.IdentityCatalogFacade;
import jakarta.persistence.criteria.Predicate;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import com.oldbutgold.shop.modules.communication.application.NegotiatedCheckoutFacade;
import org.springframework.beans.factory.annotation.Autowired;

@Service
@Transactional(readOnly = true)
public class CatalogService {
    private static final Set<String> ALLOWED_SORTS = Set.of("newest", "price_asc", "price_desc");

    private final CategoryRepository categoryRepository;
    private final ProductRepository productRepository;
    private final ProductMediaRepository productMediaRepository;
    private final IdentityCatalogFacade identityCatalogFacade;
    private final NegotiatedCheckoutFacade negotiatedCheckoutFacade;

    public CatalogService(CategoryRepository categoryRepository,
                          ProductRepository productRepository,
                          ProductMediaRepository productMediaRepository,
                          IdentityCatalogFacade identityCatalogFacade) {
        this(categoryRepository, productRepository, productMediaRepository, identityCatalogFacade, null);
    }

    @Autowired
    public CatalogService(CategoryRepository categoryRepository,
                          ProductRepository productRepository,
                          ProductMediaRepository productMediaRepository,
                          IdentityCatalogFacade identityCatalogFacade,
                          @Autowired(required = false) NegotiatedCheckoutFacade negotiatedCheckoutFacade) {
        this.categoryRepository = categoryRepository;
        this.productRepository = productRepository;
        this.productMediaRepository = productMediaRepository;
        this.identityCatalogFacade = identityCatalogFacade;
        this.negotiatedCheckoutFacade = negotiatedCheckoutFacade;
    }

    public List<CatalogDtos.CategoryResponse> getCategories() {
        return categoryRepository.findByActiveTrueOrderByDisplayOrderAscCategoryNameAsc().stream()
                .map(CatalogDtos.CategoryResponse::from)
                .toList();
    }

    public CatalogDtos.PageResponse<CatalogDtos.ProductSummaryResponse> searchProducts(
            String query,
            Long categoryId,
            String condition,
            BigDecimal minPrice,
            BigDecimal maxPrice,
            int page,
            int size,
            String sort
    ) {
        return searchProducts(query, categoryId, condition, minPrice, maxPrice, page, size, sort, null);
    }

    public CatalogDtos.PageResponse<CatalogDtos.ProductSummaryResponse> searchProducts(
            String query,
            Long categoryId,
            String condition,
            BigDecimal minPrice,
            BigDecimal maxPrice,
            int page,
            int size,
            String sort,
            Long buyerId
    ) {
        return searchProductsMulti(
                query,
                categoryId != null ? List.of(categoryId) : null,
                condition != null ? List.of(condition) : null,
                minPrice,
                maxPrice,
                page,
                size,
                sort,
                buyerId
        );
    }

    public CatalogDtos.PageResponse<CatalogDtos.ProductSummaryResponse> searchProductsMulti(
            String query,
            List<Long> filterCategoryIds,
            List<String> filterConditions,
            BigDecimal minPrice,
            BigDecimal maxPrice,
            int page,
            int size,
            String sort
    ) {
        return searchProductsMulti(query, filterCategoryIds, filterConditions, minPrice, maxPrice, page, size, sort, null);
    }

    public CatalogDtos.PageResponse<CatalogDtos.ProductSummaryResponse> searchProductsMulti(
            String query,
            List<Long> filterCategoryIds,
            List<String> filterConditions,
            BigDecimal minPrice,
            BigDecimal maxPrice,
            int page,
            int size,
            String sort,
            Long buyerId
    ) {
        if (minPrice != null && maxPrice != null && minPrice.compareTo(maxPrice) > 0) {
            throw new IllegalArgumentException("Giá tối thiểu (minPrice) không được lớn hơn giá tối đa (maxPrice).");
        }

        if (filterConditions != null) {
            for (String cond : filterConditions) {
                if (cond != null && !cond.isBlank() && !ProductEntity.ALLOWED_CONDITIONS.contains(cond.trim())) {
                    throw new IllegalArgumentException("Tình trạng sản phẩm không hợp lệ: " + cond);
                }
            }
        }

        String sortKey = (sort == null || sort.isBlank()) ? "newest" : sort.trim().toLowerCase();
        if (!ALLOWED_SORTS.contains(sortKey)) {
            throw new IllegalArgumentException("Tùy chọn sắp xếp không hợp lệ: " + sort);
        }

        int clampedPage = Math.max(page, 0);
        int clampedSize = Math.min(Math.max(size, 1), 48);
        // Thứ tự đặt trong spec (cần biểu thức CASE); Sort trong Pageable sẽ ghi đè nên để trống.
        Pageable pageable = PageRequest.of(clampedPage, clampedSize);

        Set<Long> hiddenSellerIds = Set.of();
        if (buyerId != null && negotiatedCheckoutFacade != null) {
            try {
                hiddenSellerIds = negotiatedCheckoutFacade.findPurchaseBlockedSellerIdsForBuyer(buyerId);
            } catch (Exception ignored) {
            }
        }
        // TASK-0158: tin của Người bán chưa có/hết hạn eKYC tạm ẩn khỏi chợ, tự hiện lại khi eKYC được duyệt lại.
        Set<Long> suspendedSellerIds = identityCatalogFacade.findSuspendedSellerIds();
        if (suspendedSellerIds != null && !suspendedSellerIds.isEmpty()) {
            Set<Long> merged = new java.util.HashSet<>(hiddenSellerIds);
            merged.addAll(suspendedSellerIds);
            hiddenSellerIds = merged;
        }
        Set<Long> finalHiddenSellerIds = hiddenSellerIds;

        Specification<ProductEntity> spec = (root, q, cb) -> {
            List<Predicate> predicates = new ArrayList<>();
            // TASK-0155: tin hết hàng (giữ/đã bán) vẫn hiện, kèm nhãn; xem ProductEntity.isPubliclyVisible().
            predicates.add(root.get("status").in(ProductEntity.PUBLICLY_VISIBLE_STATUSES));
            predicates.add(cb.isNull(root.get("deletedAt")));
            predicates.add(cb.isNotNull(root.get("publicRevisionId")));
            if (!finalHiddenSellerIds.isEmpty()) {
                predicates.add(cb.not(root.get("sellerId").in(finalHiddenSellerIds)));
            }

            if (query != null && !query.isBlank()) {
                predicates.add(cb.like(cb.lower(root.get("title")),
                        "%" + com.oldbutgold.shop.shared.persistence.SqlLikePatterns.escape(query.trim().toLowerCase()) + "%", '\\'));
            }
            if (filterCategoryIds != null && !filterCategoryIds.isEmpty()) {
                predicates.add(cb.or(
                        filterCategoryIds.stream()
                                .map(cid -> cb.isMember(cid, root.<Set<Long>>get("categoryIds")))
                                .toArray(Predicate[]::new)
                ));
            }
            if (filterConditions != null && !filterConditions.isEmpty()) {
                List<String> validConds = filterConditions.stream()
                        .filter(c -> c != null && !c.isBlank())
                        .map(String::trim)
                        .toList();
                if (!validConds.isEmpty()) {
                    predicates.add(root.get("condition").in(validConds));
                }
            }
            if (minPrice != null) {
                predicates.add(cb.greaterThanOrEqualTo(root.get("listedPrice"), minPrice));
            }
            if (maxPrice != null) {
                predicates.add(cb.lessThanOrEqualTo(root.get("listedPrice"), maxPrice));
            }

            // Câu đếm tổng không cần thứ tự.
            if (q != null && ProductEntity.class.equals(q.getResultType())) {
                // Món hết hàng luôn xuống cuối, đúng định nghĩa ProductEntity.isSoldOut(); trong mỗi nhóm giữ thứ tự người dùng chọn.
                var soldOutLast = cb.<Integer>selectCase()
                        .when(cb.and(cb.equal(root.get("status"), ProductEntity.STATUS_ACTIVE),
                                cb.greaterThan(root.<Integer>get("quantityAvailable"), 0)), 0)
                        .otherwise(1);
                q.orderBy(switch (sortKey) {
                    case "price_asc" -> List.of(cb.asc(soldOutLast), cb.asc(root.get("listedPrice")), cb.asc(root.get("id")));
                    case "price_desc" -> List.of(cb.asc(soldOutLast), cb.desc(root.get("listedPrice")), cb.desc(root.get("id")));
                    default -> List.of(cb.asc(soldOutLast), cb.desc(root.get("createdAt")), cb.desc(root.get("id")));
                });
            }
            return cb.and(predicates.toArray(new Predicate[0]));
        };

        Page<ProductEntity> productPage = productRepository.findAll(spec, pageable);
        List<ProductEntity> products = productPage.getContent();

        if (products.isEmpty()) {
            return new CatalogDtos.PageResponse<>(
                    List.of(), productPage.getNumber(), productPage.getSize(),
                    productPage.getTotalElements(), productPage.getTotalPages(), productPage.hasNext()
            );
        }

        Set<Long> categoryIds = products.stream().flatMap(p -> p.getCategoryIds().stream()).collect(Collectors.toSet());
        Map<Long, CategoryEntity> categoryMap = categoryRepository.findAllById(categoryIds).stream()
                .collect(Collectors.toMap(CategoryEntity::getId, c -> c));

        Set<Long> sellerIds = products.stream().map(ProductEntity::getSellerId).collect(Collectors.toSet());
        Map<Long, IdentityCatalogFacade.SellerPublicSummary> sellerMap =
                identityCatalogFacade.getSellerSummaries(sellerIds);

        Set<Long> productIds = products.stream().map(ProductEntity::getId).collect(Collectors.toSet());
        List<ProductMediaEntity> allMedia = productMediaRepository.findByProductIdInOrderByDisplayOrderAscIdAsc(productIds);
        Map<Long, String> thumbnailMap = allMedia.stream()
                .filter(m -> "IMAGE".equalsIgnoreCase(m.getMediaType()))
                .collect(Collectors.toMap(
                        ProductMediaEntity::getProductId,
                        ProductMediaEntity::getMediaUrl,
                        (first, replacement) -> first
                ));

        Map<Long, NegotiatedCheckoutFacade.Agreement> agreedMap = Map.of();
        if (buyerId != null && negotiatedCheckoutFacade != null) {
            try {
                agreedMap = negotiatedCheckoutFacade.findActiveAcceptedOffersForBuyer(buyerId);
            } catch (Exception ignored) {
            }
        }
        Map<Long, NegotiatedCheckoutFacade.Agreement> finalAgreedMap = agreedMap;

        List<CatalogDtos.ProductSummaryResponse> items = products.stream().map(p -> {
            IdentityCatalogFacade.SellerPublicSummary seller = sellerMap.getOrDefault(
                    p.getSellerId(),
                    new IdentityCatalogFacade.SellerPublicSummary(p.getSellerId(), "Người bán", "Người bán")
            );
            String thumbnail = thumbnailMap.get(p.getId());
            BigDecimal agreedPrice = null;
            Long acceptedOfferId = null;
            if (buyerId != null && !Long.valueOf(p.getSellerId()).equals(buyerId)) {
                NegotiatedCheckoutFacade.Agreement agreement = finalAgreedMap.get(p.getId());
                if (agreement != null) {
                    agreedPrice = agreement.price();
                    acceptedOfferId = agreement.offerId();
                }
            }
            return CatalogDtos.ProductSummaryResponse.from(p, CategoryRepository.orderedForProduct(p, categoryMap), seller, thumbnail, agreedPrice, acceptedOfferId);
        }).toList();

        return new CatalogDtos.PageResponse<>(
                items,
                productPage.getNumber(),
                productPage.getSize(),
                productPage.getTotalElements(),
                productPage.getTotalPages(),
                productPage.hasNext()
        );
    }

    public CatalogDtos.ProductDetailResponse getProductDetail(long productId) {
        return getProductDetail(productId, null);
    }

    public CatalogDtos.ProductDetailResponse getProductDetail(long productId, Long buyerId) {
        ProductEntity product = productRepository.findById(productId)
                .filter(ProductEntity::isPubliclyVisible)
                .orElseThrow(ProductNotFoundException::new);
        if (buyerId != null && !Long.valueOf(product.getSellerId()).equals(buyerId) && negotiatedCheckoutFacade != null) {
            try {
                if (negotiatedCheckoutFacade.findPurchaseBlockedSellerIdsForBuyer(buyerId).contains(product.getSellerId())) {
                    throw new ProductNotFoundException();
                }
            } catch (ProductNotFoundException ex) {
                throw ex;
            } catch (Exception ignored) {
            }
        }

        List<CategoryEntity> categories = categoryRepository.findForProduct(product);

        IdentityCatalogFacade.SellerPublicSummary seller = identityCatalogFacade.getSellerSummary(product.getSellerId())
                .orElse(new IdentityCatalogFacade.SellerPublicSummary(product.getSellerId(), "Người bán", "Người bán"));

        List<ProductMediaEntity> mediaList =
                productMediaRepository.findByProductIdOrderByDisplayOrderAscIdAsc(productId);

        BigDecimal agreedPrice = null;
        Long acceptedOfferId = null;
        if (buyerId != null && negotiatedCheckoutFacade != null && !Long.valueOf(product.getSellerId()).equals(buyerId)) {
            try {
                var agreementOpt = negotiatedCheckoutFacade.findActiveAcceptedOffer(buyerId, productId);
                if (agreementOpt.isPresent()) {
                    agreedPrice = agreementOpt.get().price();
                    acceptedOfferId = agreementOpt.get().offerId();
                }
            } catch (Exception ignored) {
            }
        }

        return CatalogDtos.ProductDetailResponse.from(product, categories, seller, mediaList, agreedPrice, acceptedOfferId)
                .withSellerSuspended(identityCatalogFacade.isSellerEkycSuspended(product.getSellerId()));
    }
}
