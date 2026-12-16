package com.oldbutgold.shop.modules.catalog.application;

import com.oldbutgold.shop.modules.catalog.api.CatalogDtos;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.CategoryEntity;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.CategoryRepository;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductEntity;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductMediaEntity;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductMediaRepository;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductRepository;
import com.oldbutgold.shop.modules.commerce.application.RecommendationSignalFacade;
import com.oldbutgold.shop.modules.communication.application.NegotiatedCheckoutFacade;
import com.oldbutgold.shop.modules.identity.application.IdentityCatalogFacade;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * UC14 — Gợi ý sản phẩm cho Buyer đã đăng nhập.
 * Chỉ dùng lịch sử VIEW/SEARCH của chính Buyer, tái sử dụng quy tắc hiển thị catalog,
 * loại tin của chính Buyer, lọc chặn hai chiều PURCHASE/ALL theo V71 và loại trùng theo productId.
 *
 * <p>TASK-0141: tín hiệu được gom khi đọc (một lần tìm = một tín hiệu, một món đã xem = một tín hiệu),
 * điểm giảm theo thời gian thật, món đã xem bị loại, ứng viên được chấm điểm sơ bộ trong SQL
 * trước khi cắt và danh sách cuối được đa dạng hóa theo người bán/danh mục.
 */
@Service
@Transactional(readOnly = true)
public class BuyerRecommendationService {

    static final int MAX_SIGNALS = 60;
    private static final int MAX_STRONG_SIGNALS_PER_SOURCE = 50;
    static final Duration SIGNAL_WINDOW = Duration.ofDays(90);
    static final double HALF_LIFE_DAYS = 7.0;
    static final int MAX_KEYWORDS = 10;
    static final int MAX_CANDIDATES = 200;
    static final int DEFAULT_LIMIT = 8;
    static final int MAX_LIMIT = 24;
    static final int MAX_PER_SELLER = 2;
    static final int MAX_PER_CATEGORY = 3;

    private static final double VIEW_CATEGORY_WEIGHT = 3.0;
    private static final double SEARCH_CATEGORY_WEIGHT = 3.0;
    private static final double SEARCH_KEYWORD_WEIGHT = 4.0;
    // TASK-0142: tín hiệu mạnh hơn lượt xem
    private static final double CART_CATEGORY_WEIGHT = 5.0;
    private static final double PURCHASE_CATEGORY_WEIGHT = 4.0;
    private static final double OFFER_CATEGORY_WEIGHT = 6.0;
    static final Duration POPULAR_WINDOW = Duration.ofDays(30);
    private static final Set<String> TITLE_STOPWORDS = Set.of(
            "seed", "cho", "của", "và", "với", "các", "những", "một", "còn", "mới", "cũ", "đã", "dùng", "size", "màu");

    private static final Logger log = LoggerFactory.getLogger(BuyerRecommendationService.class);

    private final JdbcTemplate jdbcTemplate;
    private final ProductRepository productRepository;
    private final CategoryRepository categoryRepository;
    private final ProductMediaRepository productMediaRepository;
    private final IdentityCatalogFacade identityCatalogFacade;
    private final NegotiatedCheckoutFacade negotiatedCheckoutFacade;
    private RecommendationSignalFacade recommendationSignalFacade;
    private SemanticRecommendationSupport semanticRecommendationSupport;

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

    /**
     * Một tín hiệu đã gom. VIEW: productId + số lượt xem. SEARCH: cụm từ khóa đã chuẩn hóa,
     * số lần tìm và các sản phẩm khớp ở trang đầu của những lần tìm đó.
     */
    private record Signal(String kind, Long productId, String phrase, Instant lastAt, long hits, List<Long> matchedIds) {
    }

    /** Tín hiệu mạnh (giỏ, đã mua, trả giá) — trọng số danh mục riêng, giảm theo thời gian. */
    private record StrongSignal(long productId, Instant at, double categoryWeight) {
    }

    @Autowired(required = false)
    void setRecommendationSignalFacade(RecommendationSignalFacade recommendationSignalFacade) {
        this.recommendationSignalFacade = recommendationSignalFacade;
    }

    @Autowired(required = false)
    void setSemanticRecommendationSupport(SemanticRecommendationSupport semanticRecommendationSupport) {
        this.semanticRecommendationSupport = semanticRecommendationSupport;
    }

    private record KeywordSignal(String phrase, List<String> tokens, double weight) {
    }

    private record ScoredProduct(ProductEntity product, double score) {
    }

    public CatalogDtos.RecommendationResponse recommendForBuyer(long buyerId, int requestedLimit) {
        int limit = Math.min(Math.max(requestedLimit, 1), MAX_LIMIT);
        Instant now = Instant.now();
        Instant since = now.minus(SIGNAL_WINDOW);

        List<Signal> signals = loadSignals(buyerId, since);
        Set<Long> excludedProductIds = loadViewedProductIds(buyerId, since);
        List<StrongSignal> strong = loadStrongSignals(buyerId, since, excludedProductIds);

        // Giới hạn lịch sử dùng để chấm điểm độc lập với tập sản phẩm cần loại.
        Set<Long> historyProductIds = new LinkedHashSet<>();
        for (Signal s : signals) {
            if (s.productId() != null) {
                excludedProductIds.add(s.productId());
                historyProductIds.add(s.productId());
            }
            historyProductIds.addAll(s.matchedIds());
        }
        for (StrongSignal s : strong) {
            historyProductIds.add(s.productId());
        }
        Map<Long, Set<Long>> productCategoriesMap = loadProductCategories(historyProductIds);

        Map<Long, Double> categoryScores = new HashMap<>();
        Map<String, KeywordSignal> keywordSignals = new LinkedHashMap<>();
        List<SemanticRecommendationSupport.WeightedItem> historyItems = new ArrayList<>();

        for (StrongSignal s : strong) {
            double weight = s.categoryWeight() * timeDecay(s.at(), now);
            historyItems.add(new SemanticRecommendationSupport.WeightedItem(s.productId(), s.categoryWeight(), s.at()));
            for (Long catId : productCategoriesMap.getOrDefault(s.productId(), Set.of())) {
                categoryScores.merge(catId, weight, Double::sum);
            }
        }

        for (Signal s : signals) {
            double boost = frequencyBoost(s.hits());
            double weight = timeDecay(s.lastAt(), now) * boost;
            if ("VIEW".equals(s.kind())) {
                if (s.productId() != null) {
                    historyItems.add(new SemanticRecommendationSupport.WeightedItem(
                            s.productId(), VIEW_CATEGORY_WEIGHT * boost, s.lastAt()));
                }
                for (Long catId : productCategoriesMap.getOrDefault(s.productId(), Set.of())) {
                    categoryScores.merge(catId, VIEW_CATEGORY_WEIGHT * weight, Double::sum);
                }
                continue;
            }
            // SEARCH: tổng điểm danh mục của một lần tìm được chia đều cho các món khớp,
            // để 12 món cùng danh mục không lấn át cả lịch sử xem.
            List<Long> matched = s.matchedIds();
            if (!matched.isEmpty()) {
                double share = SEARCH_CATEGORY_WEIGHT * weight / matched.size();
                double baseShare = SEARCH_CATEGORY_WEIGHT * boost / matched.size();
                for (Long pid : matched) {
                    historyItems.add(new SemanticRecommendationSupport.WeightedItem(pid, baseShare, s.lastAt()));
                    for (Long catId : productCategoriesMap.getOrDefault(pid, Set.of())) {
                        categoryScores.merge(catId, share, Double::sum);
                    }
                }
            }
            String normalized = s.phrase();
            if (normalized != null && !normalized.isBlank()
                    && (keywordSignals.containsKey(normalized) || keywordSignals.size() < MAX_KEYWORDS)) {
                keywordSignals.merge(
                        normalized,
                        new KeywordSignal(normalized, extractTokens(normalized), SEARCH_KEYWORD_WEIGHT * weight),
                        (existing, incoming) -> new KeywordSignal(
                                existing.phrase(), existing.tokens(), existing.weight() + incoming.weight())
                );
            }
        }

        Set<Long> blockedSellerIds = withSuspendedSellers(resolveBlockedSellers(buyerId));
        List<KeywordSignal> keywords = List.copyOf(keywordSignals.values());
        Map<Long, Double> semanticSimilarities = resolvePersonalizedSemanticSimilarities(
                buyerId, blockedSellerIds, excludedProductIds, historyItems, now);

        List<ProductEntity> selected = rankAndSelect(buyerId, blockedSellerIds, excludedProductIds,
                categoryScores, keywords, semanticSimilarities, limit);
        if (!selected.isEmpty()) {
            List<CatalogDtos.ProductSummaryResponse> items = hydrateSummaries(selected, buyerId);
            return new CatalogDtos.RecommendationResponse(items, items.size(), CatalogDtos.RecommendationResponse.PERSONALIZED);
        }

        // UC14 3a (sửa theo TASK-0142): chưa đủ thông tin để gợi ý -> món được nhiều người xem gần đây.
        List<ProductEntity> popular = popularProducts(buyerId, blockedSellerIds, excludedProductIds, now, limit);
        List<CatalogDtos.ProductSummaryResponse> items = hydrateSummaries(popular, buyerId);
        return new CatalogDtos.RecommendationResponse(items, items.size(), CatalogDtos.RecommendationResponse.POPULAR);
    }

    /**
     * Sản phẩm tương tự cho trang chi tiết (khách cũng xem được). Dựa trên danh mục và từ khóa trong tiêu đề
     * của món đang xem; bỏ chính món đó, tin của người xem và người bán bị chặn (khi đã đăng nhập).
     */
    public CatalogDtos.RecommendationResponse similarProducts(long productId, Long viewerId, int requestedLimit) {
        int limit = Math.min(Math.max(requestedLimit, 1), MAX_LIMIT);
        // TASK-0155: trang chi tiết tin hết hàng vẫn gợi ý món thay thế; món được gợi ý thì phải còn mua được.
        ProductEntity source = productRepository
                .findById(productId)
                .filter(ProductEntity::isPubliclyVisible)
                .orElse(null);
        if (source == null) {
            return new CatalogDtos.RecommendationResponse(List.of(), 0, CatalogDtos.RecommendationResponse.SIMILAR);
        }

        Map<Long, Double> categoryScores = new HashMap<>();
        Set<Long> sourceCats = new LinkedHashSet<>(source.getCategoryIds());
        if (source.getCategoryId() != null) {
            sourceCats.add(source.getCategoryId());
        }
        for (Long catId : sourceCats) {
            categoryScores.put(catId, VIEW_CATEGORY_WEIGHT);
        }
        List<KeywordSignal> keywords = new ArrayList<>();
        String title = source.getTitle() == null ? "" : source.getTitle().toLowerCase(Locale.ROOT);
        List<String> tokens = extractTokens(title).stream()
                .filter(t -> !t.chars().allMatch(Character::isDigit))
                .filter(t -> !TITLE_STOPWORDS.contains(t))
                .limit(8)
                .toList();
        if (!tokens.isEmpty()) {
            // Cụm = cả tiêu đề (hiếm khi trùng hẳn); điểm chủ yếu đến từ số từ khóa trùng trong tiêu đề.
            keywords.add(new KeywordSignal(title.trim(), tokens, SEARCH_KEYWORD_WEIGHT));
        }

        long viewer = viewerId != null ? viewerId : -1L;
        Set<Long> blockedSellerIds = withSuspendedSellers(viewerId != null ? resolveBlockedSellers(viewerId) : Set.of());
        if (viewerId != null && blockedSellerIds.contains(source.getSellerId())) {
            return new CatalogDtos.RecommendationResponse(List.of(), 0, CatalogDtos.RecommendationResponse.SIMILAR);
        }
        Map<Long, Double> semanticSimilarities = resolveSimilarSemanticSimilarities(
                productId, viewer, blockedSellerIds);
        List<ProductEntity> selected = rankAndSelect(viewer, blockedSellerIds, Set.of(productId),
                categoryScores, keywords, semanticSimilarities, limit);
        List<CatalogDtos.ProductSummaryResponse> items = hydrateSummaries(selected, viewerId);
        return new CatalogDtos.RecommendationResponse(items, items.size(), CatalogDtos.RecommendationResponse.SIMILAR);
    }

    private Map<Long, Double> resolveSimilarSemanticSimilarities(
            long sourceProductId,
            long viewerId,
            Set<Long> blockedSellerIds
    ) {
        if (semanticRecommendationSupport == null || !semanticRecommendationSupport.isEnabled()) {
            return Map.of();
        }
        try {
            Map<Long, Double> result = semanticRecommendationSupport.findSimilarNeighbors(
                    sourceProductId, viewerId, blockedSellerIds);
            return result != null ? result : Map.of();
        } catch (RuntimeException ex) {
            log.debug("Tự lùi về heuristic cho sản phẩm tương tự {}: {}", sourceProductId, ex.getMessage());
            return Map.of();
        }
    }

    private Map<Long, Double> resolvePersonalizedSemanticSimilarities(
            long buyerId,
            Set<Long> blockedSellerIds,
            Set<Long> excludedProductIds,
            List<SemanticRecommendationSupport.WeightedItem> historyItems,
            Instant now
    ) {
        if (semanticRecommendationSupport == null || !semanticRecommendationSupport.isEnabled() || historyItems.isEmpty()) {
            return Map.of();
        }
        try {
            Map<Long, Double> result = semanticRecommendationSupport.findPersonalizedNeighbors(
                    buyerId, blockedSellerIds, excludedProductIds, historyItems, now);
            return result != null ? result : Map.of();
        } catch (RuntimeException ex) {
            log.debug("Tự lùi về heuristic cho gợi ý cá nhân buyer {}: {}", buyerId, ex.getMessage());
            return Map.of();
        }
    }

    private List<ProductEntity> rankAndSelect(long viewerId, Set<Long> blockedSellerIds, Set<Long> excludedProductIds,
                                              Map<Long, Double> categoryScores, List<KeywordSignal> keywords,
                                              Map<Long, Double> semanticSimilarities, int limit) {
        boolean useSemantic = semanticSimilarities != null && !semanticSimilarities.isEmpty()
                && semanticRecommendationSupport != null && semanticRecommendationSupport.isEnabled();
        if (categoryScores.isEmpty() && keywords.isEmpty() && !useSemantic) {
            return List.of();
        }
        List<Long> heuristicIds = (categoryScores.isEmpty() && keywords.isEmpty())
                ? List.of()
                : findCandidateIds(viewerId, blockedSellerIds, excludedProductIds, categoryScores, keywords);

        Set<Long> mergedCandidateIds = new LinkedHashSet<>(heuristicIds);
        if (useSemantic) {
            mergedCandidateIds.addAll(semanticSimilarities.keySet());
        }
        if (mergedCandidateIds.isEmpty()) {
            return List.of();
        }
        List<Long> candidateIds = new ArrayList<>(mergedCandidateIds);
        // Nạp lại entity và áp lại quy tắc công khai ở tầng Java để không phụ thuộc hoàn toàn vào SQL thô.
        Map<Long, ProductEntity> byId = productRepository.findAllById(candidateIds).stream()
                .collect(Collectors.toMap(ProductEntity::getId, Function.identity()));
        List<ScoredProduct> ranked = new ArrayList<>();
        if (!useSemantic) {
            for (Long id : candidateIds) {
                ProductEntity product = byId.get(id);
                if (!isRecommendable(product, viewerId, blockedSellerIds, excludedProductIds)) {
                    continue;
                }
                double score = computeScore(product, categoryScores, keywords);
                if (score > 0.0) {
                    ranked.add(new ScoredProduct(product, score));
                }
            }
        } else {
            List<ProductEntity> recommendable = new ArrayList<>();
            Map<Long, Double> heuristicScores = new HashMap<>();
            double maxHeuristic = 0.0;
            for (Long id : candidateIds) {
                ProductEntity product = byId.get(id);
                if (!isRecommendable(product, viewerId, blockedSellerIds, excludedProductIds)) {
                    continue;
                }
                recommendable.add(product);
                double heuristic = computeScore(product, categoryScores, keywords);
                heuristicScores.put(id, heuristic);
                if (heuristic > maxHeuristic) {
                    maxHeuristic = heuristic;
                }
            }
            double semanticWeight = semanticRecommendationSupport.getSemanticWeight();
            for (ProductEntity product : recommendable) {
                double heuristic = heuristicScores.getOrDefault(product.getId(), 0.0);
                double sim = semanticSimilarities.getOrDefault(product.getId(), 0.0);
                double blended = SemanticRecommendationSupport.blendScore(heuristic, maxHeuristic, sim, semanticWeight);
                if (blended > 0.0) {
                    ranked.add(new ScoredProduct(product, blended));
                }
            }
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
        return diversify(ranked, limit);
    }

    private static boolean isRecommendable(ProductEntity product, long viewerId, Set<Long> blockedSellerIds,
                                           Set<Long> excludedProductIds) {
        return product != null
                && product.isPubliclyListed()
                && !product.isSoldOut()
                && product.getSellerId() != viewerId
                && !blockedSellerIds.contains(product.getSellerId())
                && !excludedProductIds.contains(product.getId());
    }

    /**
     * Món được nhiều người khác nhau xem trong POPULAR_WINDOW; thiếu thì bù bằng tin mới đăng.
     * Không dùng dữ liệu cá nhân của ai: chỉ đếm số người xem.
     */
    private List<ProductEntity> popularProducts(long buyerId, Set<Long> blockedSellerIds, Set<Long> excludedProductIds,
                                                Instant now, int limit) {
        StringBuilder where = new StringBuilder(
                "p.status = 'ACTIVE' AND p.deleted_at IS NULL AND p.public_revision_id IS NOT NULL AND p.quantity_available > 0 AND p.seller_id <> ?");
        List<Object> args = new ArrayList<>();
        args.add(Timestamp.from(now.minus(POPULAR_WINDOW)));
        args.add(buyerId);
        if (!blockedSellerIds.isEmpty()) {
            where.append(" AND p.seller_id NOT IN (")
                    .append(blockedSellerIds.stream().map(id -> "?").collect(Collectors.joining(",")))
                    .append(")");
            args.addAll(blockedSellerIds);
        }
        if (!excludedProductIds.isEmpty()) {
            where.append(" AND p.product_id <> ALL (?::bigint[])");
            args.add(excludedIdsArray(excludedProductIds));
        }
        args.add(MAX_CANDIDATES);
        String sql = """
                SELECT p.product_id, COALESCE(v.viewers, 0) AS viewers
                FROM og_compat.products p
                LEFT JOIN (
                    SELECT product_id, COUNT(DISTINCT COALESCE('U' || user_id::text, 'G' || guest_session_digest)) AS viewers
                    FROM og_compat.interaction_events
                    WHERE event_type = 'VIEW' AND product_id IS NOT NULL AND occurred_at >= ?
                    GROUP BY product_id
                ) v ON v.product_id = p.product_id
                WHERE %s
                ORDER BY viewers DESC, p.created_at DESC, p.product_id DESC
                LIMIT ?
                """.formatted(where);
        Map<Long, Long> viewersById = new LinkedHashMap<>();
        jdbcTemplate.query(sql, rs -> {
            viewersById.put(rs.getLong(1), rs.getLong(2));
        }, args.toArray());
        if (viewersById.isEmpty()) {
            return List.of();
        }
        Map<Long, ProductEntity> byId = productRepository.findAllById(viewersById.keySet()).stream()
                .collect(Collectors.toMap(ProductEntity::getId, Function.identity()));
        List<ScoredProduct> ranked = new ArrayList<>();
        for (Map.Entry<Long, Long> e : viewersById.entrySet()) {
            ProductEntity product = byId.get(e.getKey());
            if (isRecommendable(product, buyerId, blockedSellerIds, excludedProductIds)) {
                ranked.add(new ScoredProduct(product, e.getValue()));
            }
        }
        return diversify(ranked, limit);
    }

    static String excludedIdsArray(Set<Long> ids) {
        return ids.stream().map(String::valueOf).collect(Collectors.joining(",", "{", "}"));
    }

    private Set<Long> loadViewedProductIds(long buyerId, Instant since) {
        Set<Long> ids = new LinkedHashSet<>();
        jdbcTemplate.query("""
                SELECT DISTINCT product_id
                FROM og_compat.interaction_events
                WHERE user_id = ? AND event_type = 'VIEW' AND product_id IS NOT NULL AND occurred_at >= ?
                """, rs -> {
            ids.add(rs.getLong(1));
        }, buyerId, Timestamp.from(since));
        return ids;
    }

    /** Tín hiệu từ giỏ, đơn đã mua và trả giá được đọc qua facade của commerce và communication. */
    private List<StrongSignal> loadStrongSignals(long buyerId, Instant since, Set<Long> excludedProductIds) {
        List<StrongSignal> out = new ArrayList<>();
        if (recommendationSignalFacade != null) {
            try {
                addStrongSignals(out, excludedProductIds, recommendationSignalFacade.cartProducts(buyerId),
                        CART_CATEGORY_WEIGHT);
                addStrongSignals(out, excludedProductIds, recommendationSignalFacade.purchasedProducts(buyerId, since),
                        PURCHASE_CATEGORY_WEIGHT);
            } catch (RuntimeException ex) {
                log.warn("Could not load cart/order recommendation signals for buyer {}: {}", buyerId, ex.getMessage());
            }
        }
        if (negotiatedCheckoutFacade != null) {
            try {
                var offers = negotiatedCheckoutFacade.findOfferedProductsForBuyer(buyerId, since);
                excludedProductIds.addAll(offers.keySet());
                offers.entrySet().stream().limit(MAX_STRONG_SIGNALS_PER_SOURCE)
                        .map(offer -> new StrongSignal(offer.getKey(), offer.getValue(), OFFER_CATEGORY_WEIGHT))
                        .forEach(out::add);
            } catch (RuntimeException ex) {
                log.warn("Could not load offer recommendation signals for buyer {}: {}", buyerId, ex.getMessage());
            }
        }
        return out;
    }

    private static void addStrongSignals(List<StrongSignal> signals, Set<Long> excludedProductIds,
                                         List<RecommendationSignalFacade.ProductTouch> touches, double weight) {
        touches.forEach(touch -> excludedProductIds.add(touch.productId()));
        touches.stream().limit(MAX_STRONG_SIGNALS_PER_SOURCE)
                .map(touch -> new StrongSignal(touch.productId(), touch.at(), weight))
                .forEach(signals::add);
    }

    /**
     * Gom sự kiện thô thành tín hiệu. Một lần tìm ghi tới 12 dòng SEARCH cùng occurred_at,
     * nên số lần tìm = số occurred_at khác nhau của cùng cụm từ khóa.
     */
    private List<Signal> loadSignals(long buyerId, Instant since) {
        Timestamp sinceTs = Timestamp.from(since);
        return jdbcTemplate.query(
                """
                SELECT kind, product_id, phrase, last_at, hits, matched_ids
                FROM (
                    SELECT 'VIEW' AS kind, product_id, NULL::text AS phrase,
                           MAX(occurred_at) AS last_at, COUNT(*) AS hits, NULL::bigint[] AS matched_ids
                    FROM og_compat.interaction_events
                    WHERE user_id = ? AND event_type = 'VIEW' AND product_id IS NOT NULL AND occurred_at >= ?
                    GROUP BY product_id
                    UNION ALL
                    SELECT 'SEARCH', NULL, regexp_replace(lower(btrim(query_text)), '\\s+', ' ', 'g'),
                           MAX(occurred_at), COUNT(DISTINCT occurred_at),
                           array_remove(array_agg(DISTINCT product_id), NULL)
                    FROM og_compat.interaction_events
                    WHERE user_id = ? AND event_type = 'SEARCH' AND query_text IS NOT NULL
                      AND btrim(query_text) <> '' AND occurred_at >= ?
                    GROUP BY regexp_replace(lower(btrim(query_text)), '\\s+', ' ', 'g')
                ) s
                ORDER BY last_at DESC, kind, product_id DESC NULLS LAST, phrase
                LIMIT ?
                """,
                (rs, rowNum) -> {
                    java.sql.Array arr = rs.getArray(6);
                    List<Long> matched = new ArrayList<>();
                    if (arr != null) {
                        for (Object o : (Object[]) arr.getArray()) {
                            matched.add(((Number) o).longValue());
                        }
                        Collections.sort(matched);
                    }
                    return new Signal(
                            rs.getString(1),
                            rs.getObject(2) != null ? rs.getLong(2) : null,
                            rs.getString(3),
                            rs.getTimestamp(4).toInstant(),
                            rs.getLong(5),
                            matched
                    );
                },
                buyerId, sinceTs, buyerId, sinceTs, MAX_SIGNALS
        );
    }

    /** TASK-0158: thêm Người bán chưa có/hết hạn eKYC vào tập loại khỏi gợi ý (tin của họ tạm ngưng bán). */
    private Set<Long> withSuspendedSellers(Set<Long> blocked) {
        Set<Long> suspended = identityCatalogFacade.findSuspendedSellerIds();
        if (suspended == null || suspended.isEmpty()) return blocked;
        Set<Long> merged = new java.util.HashSet<>(blocked);
        merged.addAll(suspended);
        return merged;
    }

    private Set<Long> resolveBlockedSellers(long buyerId) {
        if (negotiatedCheckoutFacade == null) {
            throw new RecommendationUnavailableException(
                    "Không thể kiểm tra bộ lọc chặn người dùng lúc này. Vui lòng thử lại sau."
            );
        }
        try {
            Set<Long> blocked = negotiatedCheckoutFacade.findPurchaseBlockedSellerIdsForBuyer(buyerId);
            if (blocked == null) {
                throw new IllegalStateException("V71 block filter returned null");
            }
            return blocked;
        } catch (Exception ex) {
            throw new RecommendationUnavailableException(
                    "Không thể kiểm tra bộ lọc chặn người dùng lúc này. Vui lòng thử lại sau.",
                    ex
            );
        }
    }

    /**
     * Chấm điểm sơ bộ trong SQL (danh mục + cụm từ khóa ở tiêu đề/mô tả + từng token ở tiêu đề)
     * rồi mới cắt MAX_CANDIDATES, để tin cũ nhưng khớp tốt vẫn được xét. Điểm chính xác tính lại ở Java.
     */
    private List<Long> findCandidateIds(long buyerId, Set<Long> blockedSellerIds, Set<Long> excludedProductIds,
                                        Map<Long, Double> categoryScores, List<KeywordSignal> keywords) {
        List<Object> args = new ArrayList<>();
        List<String> scoreParts = new ArrayList<>();

        if (!categoryScores.isEmpty()) {
            List<String> rows = new ArrayList<>();
            categoryScores.entrySet().stream()
                    .sorted(Map.Entry.comparingByKey())
                    .forEach(e -> {
                        rows.add("(?::bigint, ?::float8)");
                        args.add(e.getKey());
                        args.add(e.getValue());
                    });
            String catValues = String.join(", ", rows);
            String catScore = """
                    COALESCE((SELECT SUM(cw.w) FROM (VALUES %s) AS cw(category_id, w)
                              WHERE cw.category_id = p.category_id
                                 OR EXISTS (SELECT 1 FROM og_compat.product_categories pc
                                            WHERE pc.product_id = p.product_id AND pc.category_id = cw.category_id)), 0)
                    """.formatted(catValues);
            scoreParts.add(catScore);
        }

        for (KeywordSignal kw : keywords) {
            scoreParts.add("(CASE WHEN strpos(lower(p.title), ?) > 0 THEN ?::float8 ELSE 0 END)");
            args.add(kw.phrase());
            args.add(kw.weight());
            scoreParts.add("(CASE WHEN strpos(lower(p.description), ?) > 0 THEN ?::float8 ELSE 0 END)");
            args.add(kw.phrase());
            args.add(kw.weight() * 0.25);
            int tokenCount = Math.max(1, kw.tokens().size());
            for (String token : kw.tokens()) {
                scoreParts.add("(CASE WHEN strpos(lower(p.title), ?) > 0 THEN ?::float8 ELSE 0 END)");
                args.add(token);
                args.add(kw.weight() * 0.4 / tokenCount);
            }
        }
        if (scoreParts.isEmpty()) {
            return List.of();
        }

        StringBuilder where = new StringBuilder(
                "p.status = 'ACTIVE' AND p.deleted_at IS NULL AND p.public_revision_id IS NOT NULL AND p.quantity_available > 0 AND p.seller_id <> ?");
        if (!blockedSellerIds.isEmpty()) {
            where.append(" AND p.seller_id NOT IN (")
                    .append(blockedSellerIds.stream().map(id -> "?").collect(Collectors.joining(",")))
                    .append(")");
        }
        if (!excludedProductIds.isEmpty()) {
            where.append(" AND p.product_id <> ALL (?::bigint[])");
        }

        String sql = """
                SELECT product_id FROM (
                    SELECT p.product_id, p.created_at, (%s) AS score
                    FROM og_compat.products p
                    WHERE %s
                ) scored
                WHERE score > 0
                ORDER BY score DESC, created_at DESC, product_id DESC
                LIMIT ?
                """.formatted(String.join(" + ", scoreParts), where);

        List<Object> allArgs = new ArrayList<>(args);
        allArgs.add(buyerId);
        allArgs.addAll(blockedSellerIds);
        if (!excludedProductIds.isEmpty()) {
            allArgs.add(excludedIdsArray(excludedProductIds));
        }
        allArgs.add(MAX_CANDIDATES);

        return jdbcTemplate.queryForList(sql, Long.class, allArgs.toArray());
    }

    /**
     * Lấy theo thứ tự điểm nhưng giới hạn số món mỗi người bán và mỗi danh mục chính;
     * nếu chưa đủ số lượng thì bù bằng các món bị giới hạn, vẫn theo thứ tự điểm.
     */
    private static List<ProductEntity> diversify(List<ScoredProduct> ranked, int limit) {
        List<ProductEntity> picked = new ArrayList<>();
        List<ProductEntity> deferred = new ArrayList<>();
        Map<Long, Integer> perSeller = new HashMap<>();
        Map<Long, Integer> perCategory = new HashMap<>();
        for (ScoredProduct sp : ranked) {
            if (picked.size() >= limit) {
                break;
            }
            ProductEntity p = sp.product();
            int sellerCount = perSeller.getOrDefault(p.getSellerId(), 0);
            int categoryCount = p.getCategoryId() == null ? 0 : perCategory.getOrDefault(p.getCategoryId(), 0);
            if (sellerCount >= MAX_PER_SELLER || categoryCount >= MAX_PER_CATEGORY) {
                deferred.add(p);
                continue;
            }
            picked.add(p);
            perSeller.merge(p.getSellerId(), 1, Integer::sum);
            if (p.getCategoryId() != null) {
                perCategory.merge(p.getCategoryId(), 1, Integer::sum);
            }
        }
        for (ProductEntity p : deferred) {
            if (picked.size() >= limit) {
                break;
            }
            picked.add(p);
        }
        return picked;
    }

    private static double timeDecay(Instant lastAt, Instant now) {
        double ageDays = Math.max(0.0, Duration.between(lastAt, now).toMillis() / 86_400_000.0);
        return Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
    }

    private static double frequencyBoost(long hits) {
        return 1.0 + 0.5 * Math.log(Math.max(1, hits));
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

    private List<CatalogDtos.ProductSummaryResponse> hydrateSummaries(List<ProductEntity> products, Long buyerId) {
        if (products.isEmpty()) {
            return List.of();
        }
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
        if (negotiatedCheckoutFacade != null && buyerId != null) {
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

