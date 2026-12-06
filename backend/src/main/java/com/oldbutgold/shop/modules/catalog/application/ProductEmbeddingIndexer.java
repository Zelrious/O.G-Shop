package com.oldbutgold.shop.modules.catalog.application;

import com.oldbutgold.shop.modules.catalog.infrastructure.embedding.EmbeddingClient;
import com.oldbutgold.shop.shared.config.EmbeddingProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;

/**
 * Job nền lập chỉ mục vector embedding cho các tin đăng ACTIVE chưa có vector,
 * đã thay đổi nội dung ({@code content_hash}) hoặc đang dùng model khác (UC14 giai đoạn 3).
 */
@Component
public class ProductEmbeddingIndexer {

    static final int BATCH_SIZE = 32;
    static final int MAX_DESCRIPTION_LENGTH = 2000;
    static final int MAX_TEXT_LENGTH = 4000;

    private static final String SELECT_ACTIVE_PRODUCTS_SQL = """
            SELECT p.product_id,
                   p.title,
                   p.description,
                   p.condition,
                   COALESCE(
                       (SELECT string_agg(c.category_name, ', ' ORDER BY CASE WHEN c.category_id = p.category_id THEN 0 ELSE 1 END, c.category_id)
                        FROM og_compat.categories c
                        WHERE c.category_id = p.category_id
                           OR EXISTS (
                               SELECT 1 FROM og_compat.product_categories pc
                               WHERE pc.product_id = p.product_id AND pc.category_id = c.category_id
                           )),
                       ''
                   ) AS category_names,
                   pe.model_name AS existing_model_name,
                   pe.content_hash AS existing_content_hash
            FROM og_compat.products p
            LEFT JOIN public.product_embeddings pe ON pe.product_id = p.product_id
            WHERE p.status = 'ACTIVE' AND p.deleted_at IS NULL
            ORDER BY
                CASE
                    WHEN pe.product_id IS NULL THEN 0
                    WHEN pe.model_name <> ? THEN 1
                    WHEN p.updated_at IS NOT NULL AND p.updated_at > pe.updated_at THEN 2
                    ELSE 3
                END,
                p.product_id ASC
            """;

    private static final String UPSERT_EMBEDDING_SQL = """
            INSERT INTO public.product_embeddings (product_id, model_name, content_hash, embedding, created_at, updated_at)
            VALUES (?, ?, ?, ?::vector, now(), now())
            ON CONFLICT (product_id) DO UPDATE
            SET model_name = EXCLUDED.model_name,
                content_hash = EXCLUDED.content_hash,
                embedding = EXCLUDED.embedding,
                updated_at = now()
            """;

    private static final Logger log = LoggerFactory.getLogger(ProductEmbeddingIndexer.class);

    private final JdbcTemplate jdbcTemplate;
    private final EmbeddingClient embeddingClient;
    private final EmbeddingProperties embeddingProperties;
    private final boolean enabled;

    @Autowired
    public ProductEmbeddingIndexer(
            JdbcTemplate jdbcTemplate,
            EmbeddingClient embeddingClient,
            EmbeddingProperties embeddingProperties,
            @Value("${app.recommendation.semantic.enabled:false}") boolean enabled
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.embeddingClient = embeddingClient;
        this.embeddingProperties = embeddingProperties;
        this.enabled = enabled;
    }

    record ActiveProductRow(
            long productId,
            String title,
            String description,
            String condition,
            String categoryNames,
            String existingModelName,
            String existingContentHash
    ) {
    }

    record IndexTarget(long productId, String text, String contentHash) {
    }

    @Scheduled(fixedDelayString = "${app.recommendation.semantic.indexer-delay-ms:60000}")
    public void runScheduled() {
        indexBatch();
    }

    /**
     * Lập chỉ mục tối đa {@value #BATCH_SIZE} tin ACTIVE cần tạo mới hoặc cập nhật vector.
     * Trả về số tin đã ghi thành công; không ném lỗi ra ngoài nếu dịch vụ embedding hoặc DB gặp sự cố.
     */
    public int indexBatch() {
        if (!enabled) {
            return 0;
        }
        String modelName = embeddingProperties.modelName();
        try {
            List<ActiveProductRow> activeProducts = loadActiveProducts(modelName);
            List<IndexTarget> batch = selectBatch(activeProducts, modelName, BATCH_SIZE);
            if (batch.isEmpty()) {
                return 0;
            }

            List<String> texts = batch.stream().map(IndexTarget::text).toList();
            List<float[]> vectors = embeddingClient.embed(texts);
            if (vectors == null || vectors.size() != batch.size()) {
                log.warn("Không thể lập chỉ mục embedding: số lượng vector trả về không khớp cho lô {} tin.", batch.size());
                return 0;
            }

            for (int i = 0; i < batch.size(); i++) {
                IndexTarget target = batch.get(i);
                String vectorLiteral = SemanticRecommendationSupport.toVectorLiteral(vectors.get(i));
                jdbcTemplate.update(
                        UPSERT_EMBEDDING_SQL,
                        target.productId(),
                        modelName,
                        target.contentHash(),
                        vectorLiteral
                );
            }
            return batch.size();
        } catch (RuntimeException ex) {
            log.warn("Không thể lập chỉ mục vector sản phẩm trong lượt này: {}", ex.getMessage());
            return 0;
        }
    }

    private List<ActiveProductRow> loadActiveProducts(String modelName) {
        return jdbcTemplate.query(
                SELECT_ACTIVE_PRODUCTS_SQL,
                (rs, rowNum) -> new ActiveProductRow(
                        rs.getLong(1),
                        rs.getString(2),
                        rs.getString(3),
                        rs.getString(4),
                        rs.getString(5),
                        rs.getString(6),
                        rs.getString(7)
                ),
                modelName
        );
    }

    static List<IndexTarget> selectBatch(List<ActiveProductRow> rows, String modelName, int maxBatchSize) {
        if (rows == null || rows.isEmpty() || maxBatchSize <= 0) {
            return List.of();
        }
        List<IndexTarget> batch = new ArrayList<>(Math.min(rows.size(), maxBatchSize));
        for (ActiveProductRow row : rows) {
            if (batch.size() >= maxBatchSize) {
                break;
            }
            if (row == null) {
                continue;
            }
            String text = buildEmbeddingText(
                    row.productId(),
                    row.title(),
                    row.categoryNames(),
                    row.condition(),
                    row.description()
            );
            String hash = computeContentHash(modelName, text);
            String existingModel = row.existingModelName();
            String existingHash = row.existingContentHash() == null ? null : row.existingContentHash().trim();

            boolean needsIndex = existingModel == null
                    || existingHash == null
                    || !modelName.equals(existingModel)
                    || !hash.equals(existingHash);
            if (needsIndex) {
                batch.add(new IndexTarget(row.productId(), text, hash));
            }
        }
        return batch;
    }

    /**
     * Xây dựng văn bản đầu vào công khai theo mục 3.2 của kế hoạch:
     * {@code "{title}. {tên các danh mục}. Tình trạng: {condition}. {description}"},
     * mô tả cắt tối đa 2.000 ký tự và tổng độ dài không vượt quá 4.000 ký tự.
     */
    public static String buildEmbeddingText(
            long productId,
            String title,
            String categoryNames,
            String condition,
            String description
    ) {
        String cleanTitle = title == null ? "" : title.trim();
        String cleanCategories = categoryNames == null ? "" : categoryNames.trim();
        String cleanCondition = condition == null ? "" : condition.trim();
        String cleanDescription = description == null ? "" : description.trim();
        if (cleanDescription.length() > MAX_DESCRIPTION_LENGTH) {
            cleanDescription = cleanDescription.substring(0, MAX_DESCRIPTION_LENGTH).trim();
        }

        StringBuilder sb = new StringBuilder();
        if (!cleanTitle.isEmpty()) {
            sb.append(cleanTitle);
        }
        if (!cleanCategories.isEmpty()) {
            if (!sb.isEmpty()) {
                sb.append(". ");
            }
            sb.append(cleanCategories);
        }
        if (!cleanCondition.isEmpty()) {
            if (!sb.isEmpty()) {
                sb.append(". ");
            }
            sb.append("Tình trạng: ").append(cleanCondition);
        }
        if (!cleanDescription.isEmpty()) {
            if (!sb.isEmpty()) {
                sb.append(". ");
            }
            sb.append(cleanDescription);
        }

        String result = sb.toString().trim();
        if (result.length() > MAX_TEXT_LENGTH) {
            result = result.substring(0, MAX_TEXT_LENGTH).trim();
        }
        if (result.isEmpty()) {
            return "Sản phẩm " + productId;
        }
        return result;
    }

    /** Tính {@code sha256(model_name + "\n" + text)} dạng chuỗi hex 64 ký tự chữ thường. */
    public static String computeContentHash(String modelName, String text) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            String payload = (modelName == null ? "" : modelName) + "\n" + (text == null ? "" : text);
            byte[] bytes = digest.digest(payload.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(bytes);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("Không tìm thấy thuật toán SHA-256", ex);
        }
    }
}
