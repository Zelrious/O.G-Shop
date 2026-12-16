package com.oldbutgold.shop.modules.catalog.application;

import com.oldbutgold.shop.shared.config.EmbeddingProperties;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Supplier;
import java.util.stream.Collectors;

/**
 * Hỗ trợ gợi ý ngữ nghĩa dựa trên pgvector cho module Catalog (UC14 giai đoạn 3):
 * tính vector sở thích từ lịch sử có bán rã thời gian, truy vấn láng giềng gần nhất
 * bằng toán tử cosine {@code <=>} và trộn điểm với heuristic hiện có.
 */
@Component
public class SemanticRecommendationSupport {

    private final JdbcTemplate jdbcTemplate;
    private final EmbeddingProperties embeddingProperties;
    private final boolean enabled;
    private final double semanticWeight;
    private final int neighbors;
    private final double minSimilarity;

    /** Không đặt ngưỡng độ tương đồng (dùng trong test). */
    public SemanticRecommendationSupport(
            JdbcTemplate jdbcTemplate,
            EmbeddingProperties embeddingProperties,
            boolean enabled,
            double semanticWeight,
            int neighbors
    ) {
        this(jdbcTemplate, embeddingProperties, enabled, semanticWeight, neighbors, 0.0);
    }

    @Autowired
    public SemanticRecommendationSupport(
            JdbcTemplate jdbcTemplate,
            EmbeddingProperties embeddingProperties,
            @Value("${app.recommendation.semantic.enabled:false}") boolean enabled,
            @Value("${app.recommendation.semantic.weight:0.6}") double semanticWeight,
            @Value("${app.recommendation.semantic.neighbors:50}") int neighbors,
            @Value("${app.recommendation.semantic.min-similarity:0.65}") double minSimilarity
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.embeddingProperties = embeddingProperties;
        this.enabled = enabled;
        this.semanticWeight = clamp01(semanticWeight);
        this.neighbors = Math.max(1, neighbors);
        this.minSimilarity = clamp01(minSimilarity);
    }

    /** Một tín hiệu lịch sử gắn với productId, trọng số cơ sở (chưa bán rã) và thời điểm xảy ra. */
    public record WeightedItem(long productId, double weight, Instant occurredAt) {
    }

    public boolean isEnabled() {
        return enabled;
    }

    public double getSemanticWeight() {
        return semanticWeight;
    }

    public int getNeighbors() {
        return neighbors;
    }

    public double getMinSimilarity() {
        return minSimilarity;
    }

    public String getModelName() {
        return embeddingProperties.modelName();
    }

    /**
     * Tìm tối đa {@code neighbors} tin ACTIVE gần nhất với tin nguồn theo khoảng cách cosine.
     * Trả về rỗng nếu tính năng tắt hoặc tin nguồn chưa có vector.
     */
    public Map<Long, Double> findSimilarNeighbors(long sourceProductId, long viewerId, Set<Long> blockedSellerIds) {
        if (!enabled) {
            return Map.of();
        }
        return withSavepoint(() -> {
            float[] sourceVector = loadProductVector(sourceProductId);
            if (sourceVector == null) {
                return Map.of();
            }
            return findNearestNeighbors(sourceVector, viewerId, blockedSellerIds, Set.of(sourceProductId));
        });
    }

    /**
     * Tính vector sở thích từ lịch sử của Buyer rồi truy vấn tối đa {@code neighbors} tin ACTIVE gần nhất,
     * loại tin của chính Buyer, người bán bị chặn và {@code excludedProductIds}.
     */
    public Map<Long, Double> findPersonalizedNeighbors(
            long buyerId,
            Set<Long> blockedSellerIds,
            Set<Long> excludedProductIds,
            List<WeightedItem> historyItems,
            Instant now
    ) {
        if (!enabled || historyItems == null || historyItems.isEmpty()) {
            return Map.of();
        }
        Set<Long> historyIds = new LinkedHashSet<>();
        for (WeightedItem item : historyItems) {
            if (item != null && item.weight() > 0.0 && Double.isFinite(item.weight())) {
                historyIds.add(item.productId());
            }
        }
        if (historyIds.isEmpty()) {
            return Map.of();
        }
        return withSavepoint(() -> {
            Map<Long, float[]> productVectors = loadProductVectors(historyIds);
            return computePreferenceVector(historyItems, productVectors, now)
                    .map(vector -> findNearestNeighbors(vector, buyerId, blockedSellerIds, excludedProductIds))
                    .orElseGet(Map::of);
        });
    }

    private Map<Long, Double> withSavepoint(Supplier<Map<Long, Double>> lookup) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) {
            return lookup.get();
        }
        // A SQL error aborts the PostgreSQL transaction until this savepoint is rolled back.
        return jdbcTemplate.execute((ConnectionCallback<Map<Long, Double>>) connection -> {
            var savepoint = connection.setSavepoint();
            try {
                return lookup.get();
            } catch (RuntimeException ex) {
                connection.rollback(savepoint);
                throw ex;
            } finally {
                connection.releaseSavepoint(savepoint);
            }
        });
    }

    private float[] loadProductVector(long productId) {
        List<String> rows = jdbcTemplate.query(
                "SELECT embedding::text FROM public.product_embeddings WHERE product_id = ? AND model_name = ?",
                (rs, rowNum) -> rs.getString(1),
                productId, embeddingProperties.modelName()
        );
        if (rows.isEmpty()) {
            return null;
        }
        return parseVectorLiteral(rows.getFirst());
    }

    private Map<Long, float[]> loadProductVectors(Set<Long> productIds) {
        if (productIds.isEmpty()) {
            return Map.of();
        }
        List<Long> sortedIds = productIds.stream().sorted().toList();
        String placeholders = sortedIds.stream().map(id -> "?").collect(Collectors.joining(","));
        List<Object> args = new ArrayList<>(sortedIds.size() + 1);
        args.add(embeddingProperties.modelName());
        args.addAll(sortedIds);

        Map<Long, float[]> vectors = new LinkedHashMap<>();
        jdbcTemplate.query(
                "SELECT product_id, embedding::text FROM public.product_embeddings "
                        + "WHERE model_name = ? AND product_id IN (" + placeholders + ")",
                rs -> {
                    float[] vector = parseVectorLiteral(rs.getString(2));
                    if (vector != null) {
                        vectors.put(rs.getLong(1), vector);
                    }
                },
                args.toArray()
        );
        return vectors;
    }

    Map<Long, Double> findNearestNeighbors(
            float[] queryVector,
            long viewerId,
            Set<Long> blockedSellerIds,
            Set<Long> excludedProductIds
    ) {
        String vectorLiteral = toVectorLiteral(queryVector);
        StringBuilder where = new StringBuilder(
                "p.status = 'ACTIVE' AND p.deleted_at IS NULL AND p.public_revision_id IS NOT NULL AND p.quantity_available > 0 AND p.seller_id <> ? AND e.model_name = ?");
        List<Object> args = new ArrayList<>();
        args.add(vectorLiteral);
        args.add(viewerId);
        args.add(embeddingProperties.modelName());

        if (blockedSellerIds != null && !blockedSellerIds.isEmpty()) {
            List<Long> sortedBlocked = blockedSellerIds.stream().sorted().toList();
            where.append(" AND p.seller_id NOT IN (")
                    .append(sortedBlocked.stream().map(id -> "?").collect(Collectors.joining(",")))
                    .append(")");
            args.addAll(sortedBlocked);
        }
        if (excludedProductIds != null && !excludedProductIds.isEmpty()) {
            where.append(" AND p.product_id <> ALL (?::bigint[])");
            args.add(BuyerRecommendationService.excludedIdsArray(excludedProductIds));
        }
        // TASK-0145: bỏ láng giềng dưới ngưỡng ngay trong SQL (sim = 1 - distance >= minSimilarity).
        where.append(" AND (e.embedding <=> ?::vector) <= ?");
        args.add(vectorLiteral);
        args.add(1.0 - minSimilarity);
        args.add(vectorLiteral);
        args.add(neighbors);

        String sql = """
                SELECT p.product_id, (e.embedding <=> ?::vector) AS distance
                FROM public.product_embeddings e
                JOIN og_compat.products p ON p.product_id = e.product_id
                WHERE %s
                ORDER BY e.embedding <=> ?::vector ASC, p.created_at DESC, p.product_id DESC
                LIMIT ?
                """.formatted(where);

        Map<Long, Double> similarities = new LinkedHashMap<>();
        jdbcTemplate.query(sql, rs -> {
            long productId = rs.getLong(1);
            double distance = rs.getDouble(2);
            if (!rs.wasNull()) {
                double similarity = applyMinSimilarity(distanceToSimilarity(distance), minSimilarity);
                if (similarity > 0.0) {
                    similarities.put(productId, similarity);
                }
            }
        }, args.toArray());
        return similarities;
    }

    /**
     * Tính vector sở thích là trung bình có trọng số (trọng số tín hiệu × bán rã thời gian)
     * của các vector sản phẩm trong lịch sử, sau đó chuẩn hóa L2 về độ dài 1.
     */
    public static Optional<float[]> computePreferenceVector(
            List<WeightedItem> historyItems,
            Map<Long, float[]> productVectors,
            Instant now
    ) {
        if (historyItems == null || historyItems.isEmpty() || productVectors == null || productVectors.isEmpty()) {
            return Optional.empty();
        }
        double[] sum = null;
        for (WeightedItem item : historyItems) {
            if (item == null || item.weight() <= 0.0 || !Double.isFinite(item.weight())) {
                continue;
            }
            float[] vector = productVectors.get(item.productId());
            if (vector == null || vector.length == 0) {
                continue;
            }
            if (sum == null) {
                sum = new double[vector.length];
            } else if (vector.length != sum.length) {
                continue;
            }
            double effectiveWeight = item.weight() * timeDecay(item.occurredAt(), now);
            if (effectiveWeight <= 0.0 || !Double.isFinite(effectiveWeight)) {
                continue;
            }
            for (int i = 0; i < vector.length; i++) {
                float v = vector[i];
                if (Float.isFinite(v)) {
                    sum[i] += effectiveWeight * v;
                }
            }
        }
        if (sum == null) {
            return Optional.empty();
        }
        double normSq = 0.0;
        for (double v : sum) {
            normSq += v * v;
        }
        double norm = Math.sqrt(normSq);
        if (norm <= 1e-12 || !Double.isFinite(norm)) {
            return Optional.empty();
        }
        float[] normalized = new float[sum.length];
        for (int i = 0; i < sum.length; i++) {
            normalized[i] = (float) (sum[i] / norm);
        }
        return Optional.of(normalized);
    }

    /**
     * Công thức trộn điểm: {@code final = w * sim + (1 - w) * (heuristic / maxHeuristic)},
     * với {@code sim} kẹp về [0, 1] và ứng viên không có vector có {@code sim = 0}.
     */
    public static double blendScore(
            double heuristicScore,
            double maxHeuristic,
            double semanticSimilarity,
            double semanticWeight
    ) {
        double w = clamp01(semanticWeight);
        double sim = clamp01(semanticSimilarity);
        double normalizedHeuristic = (maxHeuristic > 0.0 && Double.isFinite(maxHeuristic)
                && heuristicScore > 0.0 && Double.isFinite(heuristicScore))
                ? heuristicScore / maxHeuristic
                : 0.0;
        return w * sim + (1.0 - w) * normalizedHeuristic;
    }

    /** Chuyển khoảng cách cosine ({@code <=>}) sang độ tương đồng {@code 1 - distance}, kẹp về [0, 1]. */
    public static double distanceToSimilarity(double distance) {
        if (!Double.isFinite(distance)) {
            return 0.0;
        }
        return clamp01(1.0 - distance);
    }

    /**
     * TASK-0145: độ tương đồng dưới ngưỡng tính là 0. Với bge-m3 trên văn bản ngắn, cặp không liên quan
     * vẫn có cosine khoảng 0,5–0,6, nên không có ngưỡng thì mọi ứng viên đều được cộng điểm ngữ nghĩa.
     */
    public static double applyMinSimilarity(double similarity, double minSimilarity) {
        double sim = clamp01(similarity);
        return sim >= clamp01(minSimilarity) ? sim : 0.0;
    }

    /** Bán rã theo thời gian dùng chung chu kỳ bán rã 7 ngày với {@link BuyerRecommendationService}. */
    public static double timeDecay(Instant occurredAt, Instant now) {
        if (occurredAt == null || now == null) {
            return 1.0;
        }
        double ageDays = Math.max(0.0, Duration.between(occurredAt, now).toMillis() / 86_400_000.0);
        return Math.pow(0.5, ageDays / BuyerRecommendationService.HALF_LIFE_DAYS);
    }

    /** Định dạng mảng float thành chuỗi literal pgvector {@code "[0.1,0.2,...]"}. */
    public static String toVectorLiteral(float[] vector) {
        if (vector == null || vector.length == 0) {
            throw new IllegalArgumentException("Vector không được rỗng.");
        }
        StringBuilder sb = new StringBuilder(vector.length * 10 + 2);
        sb.append('[');
        for (int i = 0; i < vector.length; i++) {
            float v = vector[i];
            if (!Float.isFinite(v)) {
                throw new IllegalArgumentException("Vector chứa giá trị không hữu hạn tại vị trí " + i + ".");
            }
            if (i > 0) {
                sb.append(',');
            }
            sb.append(v);
        }
        sb.append(']');
        return sb.toString();
    }

    /** Đọc chuỗi literal pgvector {@code "[0.1,0.2,...]"} thành mảng {@code float[]}. */
    public static float[] parseVectorLiteral(String literal) {
        if (literal == null) {
            return null;
        }
        String trimmed = literal.trim();
        if (trimmed.length() < 3 || !trimmed.startsWith("[") || !trimmed.endsWith("]")) {
            return null;
        }
        String body = trimmed.substring(1, trimmed.length() - 1).trim();
        if (body.isEmpty()) {
            return null;
        }
        String[] parts = body.split(",");
        float[] vector = new float[parts.length];
        for (int i = 0; i < parts.length; i++) {
            try {
                float v = Float.parseFloat(parts[i].trim());
                if (!Float.isFinite(v)) {
                    return null;
                }
                vector[i] = v;
            } catch (NumberFormatException ex) {
                return null;
            }
        }
        return vector;
    }

    private static double clamp01(double value) {
        if (!Double.isFinite(value)) {
            return 0.0;
        }
        return Math.max(0.0, Math.min(1.0, value));
    }
}
