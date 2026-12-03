package com.oldbutgold.shop.modules.catalog.application;

import com.oldbutgold.shop.modules.catalog.api.CatalogDtos;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.CategoryEntity;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.CategoryRepository;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductEntity;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductMediaEntity;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductMediaRepository;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductRepository;
import com.oldbutgold.shop.modules.communication.application.NegotiatedCheckoutFacade;
import com.oldbutgold.shop.modules.identity.application.IdentityCatalogFacade;
import jakarta.persistence.criteria.Predicate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * UC14 — Gợi ý sản phẩm cho Buyer đã đăng nhập.
 * Chỉ dùng lịch sử VIEW/SEARCH của chính Buyer, tái sử dụng quy tắc hiển thị catalog,
 * loại tin của chính Buyer, lọc chặn hai chiều PURCHASE/ALL theo V71 và loại trùng theo productId.
 */
@Service
@Transactional(readOnly = true)
public class BuyerRecommendationService {

    static final int MAX_EVENTS = 60;
    static final int MAX_KEYWORDS = 10;
    static final int MAX_CANDIDATES = 200;
    static final int DEFAULT_LIMIT = 8;
    static final int MAX_LIMIT = 24;

    private final JdbcTemplate jdbcTemplate;
    private final ProductRepository productRepository;
    private final CategoryRepository categoryRepository;
    private final ProductMediaRepository productMediaRepository;
    private final IdentityCatalogFacade identityCatalogFacade;
    private final NegotiatedCheckoutFacade negotiatedCheckoutFacade;

    @Autowired
    public BuyerRecommendationService(
            JdbcTemplate jdbcTemplate,
            ProductRepository productRepository,
            CategoryRepository categoryRepository,
            ProductMediaRepository productMediaRepository,
            IdentityCatalogFacade identityCatalogFacade,
            @Autowired(required = false) NegotiatedCheckoutFacade negotiatedCheckoutFacade
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.productRepository = productRepository;
        this.categoryRepository = categoryRepository;
        this.productMediaRepository = productMediaRepository;
        this.identityCatalogFacade = identityCatalogFacade;
        this.negotiatedCheckoutFacade = negotiatedCheckoutFacade;
    }

    private record InteractionRow(String eventType, Long productId, String queryText) {
    }

    private record KeywordSignal(String phrase, List<String> tokens, double weight) {
    }

    private record ScoredProduct(ProductEntity product, double score) {
    }

    public CatalogDtos.RecommendationResponse recommendForBuyer(long buyerId, int requestedLimit) {
        int limit = Math.min(Math.max(requestedLimit, 1), MAX_LIMIT);

        List<InteractionRow> events = jdbcTemplate.query(
                """
                SELECT event_type, product_id, query_text
                FROM og_compat.interaction_events
                WHERE user_id = ?
                  AND event_type IN ('VIEW', 'SEARCH')
                ORDER BY occurred_at DESC, event_id DESC
                LIMIT ?
                """,
                (rs, rowNum) -> new InteractionRow(
                        rs.getString(1),
                        rs.getObject(2) != null ? rs.getLong(2) : null,
                        rs.getString(3)
                ),
                buyerId,
                MAX_EVENTS
        );

        if (events.isEmpty()) {
            return new CatalogDtos.RecommendationResponse(List.of(), 0);
        }

        // Load categories for all products referenced in VIEW/SEARCH events
        Set<Long> historyProductIds = events.stream()
                .map(InteractionRow::productId)
                .filter(id -> id != null && id > 0)
                .collect(Collectors.toCollection(LinkedHashSet::new));
        Map<Long, Set<Long>> productCategoriesMap = loadProductCategories(historyProductIds);

        Map<Long, Double> categoryScores = new HashMap<>();
        Map<String, KeywordSignal> keywordSignals = new LinkedHashMap<>();

        for (int i = 0; i < events.size(); i++) {
            InteractionRow ev = events.get(i);
            double decay = 1.0 / (1.0 + 0.1 * i);

            if ("VIEW".equalsIgnoreCase(ev.eventType()) && ev.productId() != null) {
                Set<Long> cats = productCategoriesMap.getOrDefault(ev.productId(), Set.of());
                for (Long catId : cats) {
                    categoryScores.merge(catId, 3.0 * decay, Double::sum);
                }
            } else if ("SEARCH".equalsIgnoreCase(ev.eventType())) {
                if (ev.productId() != null) {
                    Set<Long> cats = productCategoriesMap.getOrDefault(ev.productId(), Set.of());
                    for (Long catId : cats) {
                        categoryScores.merge(catId, 1.5 * decay, Double::sum);
                    }
                }
                if (ev.queryText() != null && !ev.queryText().isBlank()) {
                    String normalized = normalizeQuery(ev.queryText());
                    if (!normalized.isBlank() && keywordSignals.size() < MAX_KEYWORDS) {
                        List<String> tokens = extractTokens(normalized);
                        keywordSignals.merge(
                                normalized,
                                new KeywordSignal(normalized, tokens, 4.0 * decay),
                                (existing, incoming) -> new KeywordSignal(
                                        existing.phrase(),
                                        existing.tokens(),
                                        existing.weight() + incoming.weight()
                                )
                        );
                    }
                }
            }
        }

        if (categoryScores.isEmpty() && keywordSignals.isEmpty()) {
            return new CatalogDtos.RecommendationResponse(List.of(), 0);
        }

        if (negotiatedCheckoutFacade == null) {
            throw new RecommendationUnavailableException(
                    "Không thể kiểm tra bộ lọc chặn người dùng lúc này. Vui lòng thử lại sau."
            );
        }
        Set<Long> blockedSellerIds;
        try {
            blockedSellerIds = negotiatedCheckoutFacade.findPurchaseBlockedSellerIdsForBuyer(buyerId);
            if (blockedSellerIds == null) {
                throw new IllegalStateException("V71 block filter returned null");
            }
        } catch (Exception ex) {
            throw new RecommendationUnavailableException(
                    "Không thể kiểm tra bộ lọc chặn người dùng lúc này. Vui lòng thử lại sau.",
                    ex
            );
        }

        Set<Long> targetCategoryIds = categoryScores.keySet();
        List<KeywordSignal> keywords = List.copyOf(keywordSignals.values());
        Set<Long> finalBlockedSellerIds = blockedSellerIds;

        Specification<ProductEntity> spec = (root, query, cb) -> {
            if (query != null) {
                query.distinct(true);
            }
            List<Predicate> basePredicates = new ArrayList<>();
            // Reuse catalog public visibility rules: ACTIVE & not soft-deleted
            basePredicates.add(cb.equal(root.get("status"), ProductEntity.STATUS_ACTIVE));
            basePredicates.add(cb.isNull(root.get("deletedAt")));
            // Exclude buyer's own listings
            basePredicates.add(cb.notEqual(root.get("sellerId"), buyerId));
            // Exclude V71 bidirectional PURCHASE/ALL blocked sellers
            if (!finalBlockedSellerIds.isEmpty()) {
                basePredicates.add(cb.not(root.get("sellerId").in(finalBlockedSellerIds)));
            }

            List<Predicate> signalPredicates = new ArrayList<>();
            if (!targetCategoryIds.isEmpty()) {
                for (Long catId : targetCategoryIds) {
                    signalPredicates.add(cb.isMember(catId, root.<Set<Long>>get("categoryIds")));
                }
                signalPredicates.add(root.get("categoryId").in(targetCategoryIds));
            }
            for (KeywordSignal kw : keywords) {
                String phraseLike = "%" + kw.phrase() + "%";
                signalPredicates.add(cb.like(cb.lower(root.get("title")), phraseLike));
                signalPredicates.add(cb.like(cb.lower(root.get("description")), phraseLike));
                for (String token : kw.tokens()) {
                    String tokenLike = "%" + token + "%";
                    signalPredicates.add(cb.like(cb.lower(root.get("title")), tokenLike));
                }
            }

            basePredicates.add(cb.or(signalPredicates.toArray(new Predicate[0])));
            return cb.and(basePredicates.toArray(new Predicate[0]));
        };

        List<ProductEntity> rawCandidates = productRepository.findAll(
                spec,
                PageRequest.of(0, MAX_CANDIDATES, Sort.by(Sort.Direction.DESC, "createdAt").and(Sort.by(Sort.Direction.DESC, "id")))
        ).getContent();

        if (rawCandidates.isEmpty()) {
            return new CatalogDtos.RecommendationResponse(List.of(), 0);
        }

        // Deduplicate by productId (BR-UC14-01: multi-category product appears at most once)
        Map<Long, ProductEntity> uniqueCandidates = new LinkedHashMap<>();
        for (ProductEntity p : rawCandidates) {
            uniqueCandidates.putIfAbsent(p.getId(), p);
        }

        List<ScoredProduct> ranked = new ArrayList<>();
        for (ProductEntity product : uniqueCandidates.values()) {
            double score = computeScore(product, categoryScores, keywords);
            if (score > 0.0) {
                ranked.add(new ScoredProduct(product, score));
            }
        }

        if (ranked.isEmpty()) {
            return new CatalogDtos.RecommendationResponse(List.of(), 0);
        }

        // Deterministic stable sort: score DESC -> createdAt DESC -> productId DESC
        ranked.sort(
                Comparator.comparingDouble((ScoredProduct sp) -> Math.round(sp.score() * 1_000_000.0) / 1_000_000.0)
                        .reversed()
                        .thenComparing(
                                sp -> sp.product().getCreatedAt() != null ? sp.product().getCreatedAt() : Instant.EPOCH,
                                Comparator.reverseOrder()
                        )
                        .thenComparing(sp -> sp.product().getId(), Comparator.reverseOrder())
        );

        List<ProductEntity> selected = ranked.stream()
                .limit(limit)
                .map(ScoredProduct::product)
                .toList();

        List<CatalogDtos.ProductSummaryResponse> items = hydrateSummaries(selected, buyerId);
        return new CatalogDtos.RecommendationResponse(items, items.size());
    }

    private double computeScore(ProductEntity product, Map<Long, Double> categoryScores, List<KeywordSignal> keywords) {
        double score = 0.0;

        Set<Long> productCats = new HashSet<>(product.getCategoryIds());
        if (product.getCategoryId() != null) {
            productCats.add(product.getCategoryId());
        }
        for (Long catId : productCats) {
            score += categoryScores.getOrDefault(catId, 0.0);
        }

        String titleLower = product.getTitle() != null ? product.getTitle().toLowerCase(Locale.ROOT) : "";
        String descLower = product.getDescription() != null ? product.getDescription().toLowerCase(Locale.ROOT) : "";

        for (KeywordSignal kw : keywords) {
            if (titleLower.contains(kw.phrase())) {
                score += kw.weight();
            } else {
                int matchedTokens = 0;
                for (String token : kw.tokens()) {
                    if (titleLower.contains(token)) {
                        matchedTokens++;
                    }
                }
                if (matchedTokens > 0) {
                    score += (kw.weight() * 0.4) * ((double) matchedTokens / Math.max(1, kw.tokens().size()));
                }
            }
            if (descLower.contains(kw.phrase())) {
                score += kw.weight() * 0.25;
            }
        }
        return score;
    }

    private Map<Long, Set<Long>> loadProductCategories(Set<Long> productIds) {
        if (productIds.isEmpty()) {
            return Map.of();
        }
        Map<Long, Set<Long>> map = new HashMap<>();
        String placeholders = productIds.stream().map(id -> "?").collect(Collectors.joining(","));
        Object[] args = productIds.toArray();

        jdbcTemplate.query(
                "SELECT product_id, category_id FROM og_compat.product_categories WHERE product_id IN (" + placeholders + ")",
                rs -> {
                    map.computeIfAbsent(rs.getLong(1), k -> new LinkedHashSet<>()).add(rs.getLong(2));
                },
                args
        );
        jdbcTemplate.query(
                "SELECT product_id, category_id FROM og_compat.products WHERE product_id IN (" + placeholders + ")",
                rs -> {
                    long cid = rs.getLong(2);
                    if (!rs.wasNull()) {
                        map.computeIfAbsent(rs.getLong(1), k -> new LinkedHashSet<>()).add(cid);
                    }
                },
                args
        );
        return map;
    }

    private List<CatalogDtos.ProductSummaryResponse> hydrateSummaries(List<ProductEntity> products, long buyerId) {
        Set<Long> categoryIds = products.stream()
                .flatMap(p -> p.getCategoryIds().stream())
                .collect(Collectors.toSet());
        products.stream().map(ProductEntity::getCategoryId).filter(id -> id != null).forEach(categoryIds::add);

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
        if (negotiatedCheckoutFacade != null) {
            try {
                agreedMap = negotiatedCheckoutFacade.findActiveAcceptedOffersForBuyer(buyerId);
            } catch (Exception ignored) {
            }
        }
        Map<Long, NegotiatedCheckoutFacade.Agreement> finalAgreedMap = agreedMap;

        return products.stream().map(p -> {
            IdentityCatalogFacade.SellerPublicSummary seller = sellerMap.getOrDefault(
                    p.getSellerId(),
                    new IdentityCatalogFacade.SellerPublicSummary(p.getSellerId(), "Người bán", "Người bán")
            );
            String thumbnail = thumbnailMap.get(p.getId());
            BigDecimal agreedPrice = null;
            Long acceptedOfferId = null;
            NegotiatedCheckoutFacade.Agreement agreement = finalAgreedMap.get(p.getId());
            if (agreement != null) {
                agreedPrice = agreement.price();
                acceptedOfferId = agreement.offerId();
            }
            return CatalogDtos.ProductSummaryResponse.from(
                    p,
                    CategoryRepository.orderedForProduct(p, categoryMap),
                    seller,
                    thumbnail,
                    agreedPrice,
                    acceptedOfferId
            );
        }).toList();
    }

    private static String normalizeQuery(String raw) {
        return raw.trim().toLowerCase(Locale.ROOT).replaceAll("\\s+", " ");
    }

    private static List<String> extractTokens(String normalized) {
        List<String> tokens = new ArrayList<>();
        for (String part : normalized.split("\\s+")) {
            String cleaned = part.replaceAll("[^\\p{L}\\p{N}]", "");
            if (cleaned.length() >= 2 && !tokens.contains(cleaned)) {
                tokens.add(cleaned);
            }
        }
        return tokens;
    }
}

