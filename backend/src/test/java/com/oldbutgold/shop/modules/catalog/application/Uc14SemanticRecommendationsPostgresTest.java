package com.oldbutgold.shop.modules.catalog.application;

import com.oldbutgold.shop.shared.testsupport.PublicRevisionTestFixture;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.catalog.infrastructure.embedding.EmbeddingClient;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.UserEntity;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.UserRepository;
import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * TASK-0144 — UC14 giai đoạn 3: gợi ý ngữ nghĩa bằng pgvector trên PostgreSQL thật.
 * <p>
 * {@link EmbeddingClient} được thay bằng mock trả vector 1024 chiều cố định theo "mã" trong tiêu đề,
 * nên không gọi dịch vụ embedding thật. Mỗi ca dùng các trục vector riêng (0..8) để không ảnh hưởng nhau;
 * mọi tin không đăng ký mã nhận vector ở các trục từ 10 trở đi (trực giao, độ tương đồng 0).
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
@DisplayName("UC14 giai đoạn 3 — Gợi ý ngữ nghĩa pgvector (PostgreSQL & HTTP)")
class Uc14SemanticRecommendationsPostgresTest {

    private static final int DIM = 1024;
    private static final String MODEL = "BAAI/bge-m3";

    @DynamicPropertySource
    static void configureProperties(DynamicPropertyRegistry registry) {
        String url = PostgresTestSafetyGuard.resolveAndAssertSafeFromEnv("OGSHOP_TEST_DB_URL");
        registry.add("spring.datasource.url", () -> url);
        registry.add("spring.datasource.username", () -> System.getenv("OGSHOP_TEST_DB_USER"));
        registry.add("spring.datasource.password", () -> System.getenv("OGSHOP_TEST_DB_PASSWORD"));
        registry.add("spring.datasource.hikari.connection-init-sql", () -> "SET search_path TO og_compat,public");
        registry.add("spring.flyway.enabled", PostgresTestSafetyGuard::isFlywayOptInEnabled);
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
        registry.add("app.recommendation.semantic.enabled", () -> "true");
        registry.add("app.recommendation.semantic.weight", () -> "0.6");
        registry.add("app.embedding.model-name", () -> MODEL);
        // Lượt chạy nền chỉ xảy ra lúc khởi động; các ca gọi indexBatch() trực tiếp.
        registry.add("app.recommendation.semantic.indexer-delay-ms", () -> "3600000");
    }

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Autowired
    private JwtEncoder jwtEncoder;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @Autowired
    private ProductEmbeddingIndexer indexer;

    @MockitoBean
    private EmbeddingClient embeddingClient;

    /** Mã duy nhất trong tiêu đề -> vector giả mà mock trả về. */
    private final Map<String, float[]> registeredVectors = new ConcurrentHashMap<>();
    private final List<Long> createdProductIds = new ArrayList<>();

    @BeforeEach
    void stubEmbeddingClient() {
        // doAnswer thay vì when(...): lượt chạy nền lúc khởi động có thể gọi mock cùng lúc,
        // when(...) khi đó có thể gắn stub vào lời gọi của luồng nền thay vì anyList().
        doAnswer(invocation -> {
            List<String> texts = invocation.getArgument(0);
            List<float[]> vectors = new ArrayList<>(texts.size());
            for (String text : texts) {
                vectors.add(vectorFor(text));
            }
            return vectors;
        }).when(embeddingClient).embed(anyList());
    }

    @AfterEach
    void cleanUp() {
        // Dọn dữ liệu của ca: bỏ vector và ẩn tin để lần chạy sau không bị ảnh hưởng.
        for (Long id : createdProductIds) {
            jdbc.update("DELETE FROM public.product_embeddings WHERE product_id = ?", id);
            jdbc.update("UPDATE og_compat.products SET status = 'HIDDEN' WHERE product_id = ?", id);
        }
        createdProductIds.clear();
        registeredVectors.clear();
    }

    private float[] vectorFor(String text) {
        for (Map.Entry<String, float[]> entry : registeredVectors.entrySet()) {
            if (text.contains(entry.getKey())) {
                return entry.getValue();
            }
        }
        int axis = 10 + Math.floorMod(text.hashCode(), DIM - 10);
        return axisVector(axis, -1, 0.0);
    }

    /** Vector đơn vị trên trục {@code axis}, có thể nghiêng nhẹ sang {@code tiltAxis}. */
    private static float[] axisVector(int axis, int tiltAxis, double tilt) {
        float[] v = new float[DIM];
        v[axis] = 1.0f;
        if (tiltAxis >= 0) {
            v[tiltAxis] = (float) tilt;
        }
        double norm = Math.sqrt(1.0 + tilt * tilt);
        for (int i = 0; i < DIM; i++) {
            v[i] = (float) (v[i] / norm);
        }
        return v;
    }

    private static String toLiteral(float[] v) {
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < v.length; i++) {
            if (i > 0) {
                sb.append(',');
            }
            sb.append(v[i]);
        }
        return sb.append(']').toString();
    }

    private static String code(String prefix) {
        return prefix + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
    }

    private long createUser(String prefix, String... roleNames) {
        String email = ("uc14sem_" + prefix + "_" + UUID.randomUUID() + "@example.test").toLowerCase(java.util.Locale.ROOT);
        Long userId = jdbc.queryForObject("""
                INSERT INTO og_compat.users(email, password_hash, full_name, status, email_verified_at)
                VALUES (?, ?, ?, 'ACTIVE', CURRENT_TIMESTAMP)
                RETURNING user_id
                """, Long.class, email, passwordEncoder.encode("Password123@"), "UC14 Semantic " + prefix);
        for (String role : roleNames) {
            jdbc.update(
                    "INSERT INTO og_compat.user_roles(user_id, role_id) SELECT ?, role_id FROM og_compat.roles WHERE role_name = ?",
                    userId, role);
        }
        return userId;
    }

    private String bearerFor(long userId) {
        UserEntity user = userRepository.findById(userId).orElseThrow();
        List<String> roles = user.getRoles().stream().map(r -> r.getRoleName()).toList();
        Instant now = Instant.now();
        JwtClaimsSet claims = JwtClaimsSet.builder()
                .issuer("og-shop")
                .issuedAt(now)
                .expiresAt(now.plusSeconds(7200))
                .subject(String.valueOf(userId))
                .claim("email", user.getEmail())
                .claim("roles", roles)
                .claim("cv", user.getCredentialVersion())
                .build();
        JwsHeader header = JwsHeader.with(MacAlgorithm.HS256).type("JWT").build();
        return "Bearer " + jwtEncoder.encode(JwtEncoderParameters.from(header, claims)).getTokenValue();
    }

    private long createCategory(String name) {
        String slug = "uc14sem-cat-" + UUID.randomUUID().toString().substring(0, 8);
        return jdbc.queryForObject("""
                INSERT INTO og_compat.categories(category_name, slug, description, display_order, is_active)
                VALUES (?, ?, ?, 99, true)
                RETURNING category_id
                """, Long.class, name, slug, name);
    }

    private long createProduct(long sellerId, long categoryId, String title, String status,
                               Instant createdAt, boolean softDeleted) {
        // FK (product_id, category_id) -> product_categories được kiểm khi commit: chèn cả hai trong một transaction.
        Long productId = new TransactionTemplate(transactionManager).execute(tx -> {
            Long id = jdbc.queryForObject("""
                INSERT INTO og_compat.products(
                    seller_id, category_id, title, description, listed_price, currency, condition,
                    location, status, quantity_total, quantity_held, quantity_sold, quantity_unavailable,
                    created_at, updated_at, deleted_at
                )
                VALUES (?, ?, ?, 'Mô tả thử nghiệm', ?, 'VND', 'GOOD', 'Hồ Chí Minh', ?, 1, 0, 0, 0, ?, ?, ?)
                RETURNING product_id
                """, Long.class,
                sellerId, categoryId, title, new BigDecimal("250000"), status,
                Timestamp.from(createdAt), Timestamp.from(createdAt),
                softDeleted ? Timestamp.from(createdAt) : null);
            jdbc.update(
                    "INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
                    id, categoryId);
            if ("ACTIVE".equals(status)) {
                PublicRevisionTestFixture.publish(jdbc, id);
            }
            return id;
        });
        createdProductIds.add(productId);
        return productId;
    }

    /** Ghi thẳng vector cho tin (dùng cho tin không ACTIVE mà job nền không xử lý). */
    private void putEmbedding(long productId, float[] vector) {
        jdbc.update("""
                INSERT INTO public.product_embeddings(product_id, model_name, content_hash, embedding)
                VALUES (?, ?, ?, ?::vector)
                ON CONFLICT (product_id) DO UPDATE SET embedding = EXCLUDED.embedding
                """, productId, MODEL, "0".repeat(64), toLiteral(vector));
    }

    private void insertBlock(long blockerId, long blockedId, String scope) {
        jdbc.update("""
                INSERT INTO public.seller_buyer_blocks(seller_id, buyer_id, block_scope, reason, blocked_at)
                VALUES (?, ?, ?, 'UC14 semantic test block', CURRENT_TIMESTAMP)
                """, blockerId, blockedId, scope);
    }

    private void indexAll() {
        int guard = 0;
        while (indexer.indexBatch() > 0) {
            guard++;
            assertThat(guard).as("job nền phải dừng khi không còn tin cần cập nhật").isLessThan(500);
        }
    }

    private List<Long> similarIds(long productId, String bearer) throws Exception {
        var request = get("/api/v1/products/" + productId + "/similar").param("limit", "8");
        if (bearer != null) {
            request = request.header("Authorization", bearer);
        }
        String body = mockMvc.perform(request)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.source").value("SIMILAR"))
                .andReturn().getResponse().getContentAsString();
        return extractProductIds(objectMapper.readTree(body));
    }

    private JsonNode recommendations(String bearer) throws Exception {
        String body = mockMvc.perform(get("/api/v1/catalog/recommendations")
                        .header("Authorization", bearer).param("limit", "8"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        return objectMapper.readTree(body);
    }

    private Map<Long, String> hashesOf(List<Long> ids) {
        Map<Long, String> hashes = new LinkedHashMap<>();
        for (Long id : ids) {
            List<String> rows = jdbc.queryForList(
                    "SELECT content_hash FROM public.product_embeddings WHERE product_id = ?", String.class, id);
            hashes.put(id, rows.isEmpty() ? null : rows.getFirst());
        }
        return hashes;
    }

    @Test
    @DisplayName("1. Job nền: mọi tin ACTIVE có vector; chạy lại không đổi gì; sửa tiêu đề thì chỉ tin đó được cập nhật")
    void indexer_fillsMissingVectors_isIdempotent_andRefreshesChangedListing() {
        long seller = createUser("idx", "SELLER");
        long cat = createCategory("UC14Sem Index " + UUID.randomUUID());
        Instant base = Instant.now().minusSeconds(300);
        long p1 = createProduct(seller, cat, "Bình gốm " + code("idxa"), "ACTIVE", base, false);
        long p2 = createProduct(seller, cat, "Đèn dầu " + code("idxb"), "ACTIVE", base.plusSeconds(1), false);
        long hidden = createProduct(seller, cat, "Ẩn " + code("idxh"), "HIDDEN", base.plusSeconds(2), false);

        indexAll();

        Long missing = jdbc.queryForObject("""
                SELECT count(*) FROM og_compat.products p
                LEFT JOIN public.product_embeddings e ON e.product_id = p.product_id
                WHERE p.status = 'ACTIVE' AND p.deleted_at IS NULL AND e.product_id IS NULL
                """, Long.class);
        assertThat(missing).isZero();
        Map<Long, String> before = hashesOf(List.of(p1, p2, hidden));
        assertThat(before.get(p1)).hasSize(64);
        assertThat(before.get(p2)).hasSize(64);
        assertThat(before.get(hidden)).as("tin không ACTIVE không được tạo vector").isNull();

        assertThat(indexer.indexBatch()).as("không có gì thay đổi thì không cập nhật tin nào").isZero();

        jdbc.update("UPDATE og_compat.products SET title = ?, updated_at = now() WHERE product_id = ?",
                "Bình gốm men lam " + code("idxc"), p1);
        assertThat(indexer.indexBatch()).isEqualTo(1);

        Map<Long, String> after = hashesOf(List.of(p1, p2));
        assertThat(after.get(p1)).isNotEqualTo(before.get(p1));
        assertThat(after.get(p2)).isEqualTo(before.get(p2));
    }

    @Test
    @DisplayName("2. Sản phẩm tương tự: tin khác chữ nhưng gần nghĩa đứng đầu, trước tin cùng danh mục có vector xa")
    void similar_ranksSemanticNeighbourAboveSameCategoryFarListing() throws Exception {
        long sellerA = createUser("simA", "SELLER");
        long sellerB = createUser("simB", "SELLER");
        long sellerC = createUser("simC", "SELLER");
        long catCamera = createCategory("UC14Sem Máy ảnh " + UUID.randomUUID());
        long catVintage = createCategory("UC14Sem Đồ cổ " + UUID.randomUUID());
        String codeA = code("sema");
        String codeB = code("semb");
        String codeC = code("semc");
        registeredVectors.put(codeA, axisVector(0, -1, 0.0));
        registeredVectors.put(codeB, axisVector(0, 1, 0.1));
        registeredVectors.put(codeC, axisVector(2, -1, 0.0));
        Instant base = Instant.now().minusSeconds(600);

        long a = createProduct(sellerA, catCamera, "Canon AE-1 film " + codeA, "ACTIVE", base, false);
        long b = createProduct(sellerB, catVintage, "Pentax K1000 cổ " + codeB, "ACTIVE", base.plusSeconds(1), false);
        long c = createProduct(sellerC, catCamera, "Chân đế nhôm " + codeC, "ACTIVE", base.plusSeconds(2), false);
        indexAll();

        List<Long> ids = similarIds(a, null);
        assertThat(ids).isNotEmpty();
        assertThat(ids.getFirst()).isEqualTo(b);
        assertThat(ids).contains(c);
        assertThat(ids.indexOf(b)).isLessThan(ids.indexOf(c));
        assertThat(ids).doesNotContain(a);
    }

    @Test
    @DisplayName("3. Bộ lọc vẫn đúng khi bật ngữ nghĩa: ẩn/đã bán/đã xóa, tin của chính mình và người bán bị chặn không xuất hiện dù vector rất gần")
    void filters_stillApplyToSemanticNeighbours() throws Exception {
        long seller = createUser("fltS", "SELLER");
        long blockedSeller = createUser("fltBS", "SELLER");
        long viewer = createUser("fltV", "BUYER", "SELLER");
        long cat = createCategory("UC14Sem Lọc " + UUID.randomUUID());
        long otherCat = createCategory("UC14Sem Khác " + UUID.randomUUID());
        String codeS = code("flts");
        String codeG = code("fltg");
        String codeO = code("flto");
        String codeBl = code("fltb");
        registeredVectors.put(codeS, axisVector(3, -1, 0.0));
        registeredVectors.put(codeG, axisVector(3, 4, 0.1));
        registeredVectors.put(codeO, axisVector(3, 5, 0.05));
        registeredVectors.put(codeBl, axisVector(3, 5, 0.05));
        Instant base = Instant.now().minusSeconds(900);

        long source = createProduct(seller, cat, "Radio Philips " + codeS, "ACTIVE", base, false);
        long good = createProduct(seller, otherCat, "Loa gỗ " + codeG, "ACTIVE", base.plusSeconds(1), false);
        long hidden = createProduct(seller, otherCat, "Ẩn " + code("flth"), "HIDDEN", base.plusSeconds(2), false);
        long sold = createProduct(seller, otherCat, "Đã bán " + code("fltd"), "SOLD", base.plusSeconds(3), false);
        long deleted = createProduct(seller, otherCat, "Đã xóa " + code("fltx"), "HIDDEN", base.plusSeconds(4), true);
        long own = createProduct(viewer, otherCat, "Tin của tôi " + codeO, "ACTIVE", base.plusSeconds(5), false);
        long blocked = createProduct(blockedSeller, otherCat, "Bị chặn " + codeBl, "ACTIVE", base.plusSeconds(6), false);
        insertBlock(viewer, blockedSeller, "ALL");
        indexAll();
        float[] nearSource = axisVector(3, -1, 0.0);
        putEmbedding(hidden, nearSource);
        putEmbedding(sold, nearSource);
        putEmbedding(deleted, nearSource);

        String bearer = bearerFor(viewer);
        List<Long> similar = similarIds(source, bearer);
        assertThat(similar).contains(good);
        assertThat(similar).doesNotContain(source, hidden, sold, deleted, own, blocked);

        mockMvc.perform(get("/api/v1/products/" + source).header("Authorization", bearer))
                .andExpect(status().isOk());
        JsonNode recs = recommendations(bearer);
        assertThat(recs.get("source").asText()).isEqualTo("PERSONALIZED");
        List<Long> recIds = extractProductIds(recs);
        assertThat(recIds).contains(good);
        assertThat(recIds).doesNotContain(source, hidden, sold, deleted, own, blocked);
    }

    @Test
    @DisplayName("4. Gợi ý cá nhân: đã xem A thì nhận B gần nghĩa (khác danh mục, khác chữ) và không nhận lại A")
    void personalized_recommendsSemanticNeighbourOfViewedListing() throws Exception {
        long sellerA = createUser("perA", "SELLER");
        long sellerB = createUser("perB", "SELLER");
        long buyer = createUser("perBuyer", "BUYER");
        long catA = createCategory("UC14Sem Đồng hồ " + UUID.randomUUID());
        long catB = createCategory("UC14Sem Trang sức " + UUID.randomUUID());
        String codeA = code("pera");
        String codeB = code("perb");
        registeredVectors.put(codeA, axisVector(6, -1, 0.0));
        registeredVectors.put(codeB, axisVector(6, 7, 0.1));
        Instant base = Instant.now().minusSeconds(600);

        long a = createProduct(sellerA, catA, "Seiko 5 automatic " + codeA, "ACTIVE", base, false);
        long b = createProduct(sellerB, catB, "Orient Bambino cổ điển " + codeB, "ACTIVE", base.plusSeconds(1), false);
        indexAll();

        String bearer = bearerFor(buyer);
        mockMvc.perform(get("/api/v1/products/" + a).header("Authorization", bearer))
                .andExpect(status().isOk());

        JsonNode recs = recommendations(bearer);
        assertThat(recs.get("source").asText()).isEqualTo("PERSONALIZED");
        List<Long> ids = extractProductIds(recs);
        assertThat(ids).contains(b);
        assertThat(ids).doesNotContain(a);
    }

    @Test
    @DisplayName("5. Tự lùi: thiếu vector hoặc dịch vụ embedding lỗi thì vẫn HTTP 200 và trả kết quả heuristic")
    void fallback_missingVectorsOrClientFailure_returnsHeuristicResult() throws Exception {
        long sellerA = createUser("fbA", "SELLER");
        long sellerB = createUser("fbB", "SELLER");
        long sellerC = createUser("fbC", "SELLER");
        long buyer = createUser("fbBuyer", "BUYER");
        long catA = createCategory("UC14Sem Tự lùi " + UUID.randomUUID());
        long catB = createCategory("UC14Sem Tự lùi khác " + UUID.randomUUID());
        String codeA = code("fba");
        String codeB = code("fbb");
        String codeC = code("fbc");
        registeredVectors.put(codeA, axisVector(8, -1, 0.0));
        registeredVectors.put(codeB, axisVector(8, 9, 0.1));
        registeredVectors.put(codeC, axisVector(9, -1, 0.0));
        Instant base = Instant.now().minusSeconds(600);

        long a = createProduct(sellerA, catA, "Máy may Singer " + codeA, "ACTIVE", base, false);
        long b = createProduct(sellerB, catB, "Bàn ủi than " + codeB, "ACTIVE", base.plusSeconds(1), false);
        long c = createProduct(sellerC, catA, "Kéo cắt vải " + codeC, "ACTIVE", base.plusSeconds(2), false);
        indexAll();
        assertThat(similarIds(a, null)).as("có vector thì B gần nghĩa được gợi ý").contains(b, c);

        // Thiếu vector của tin nguồn -> kết quả heuristic thuần: chỉ còn tin cùng danh mục.
        jdbc.update("DELETE FROM public.product_embeddings WHERE product_id = ?", a);
        List<Long> fallbackSimilar = similarIds(a, null);
        assertThat(fallbackSimilar).contains(c);
        assertThat(fallbackSimilar).doesNotContain(a, b);

        // Dịch vụ embedding lỗi -> job nền không ghi gì, không ném lỗi; API vẫn 200 với heuristic.
        doThrow(new EmbeddingClient.EmbeddingUnavailableException("dịch vụ embedding không phản hồi"))
                .when(embeddingClient).embed(anyList());
        Long rowsBefore = jdbc.queryForObject("SELECT count(*) FROM public.product_embeddings", Long.class);
        assertThat(indexer.indexBatch()).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM public.product_embeddings", Long.class)).isEqualTo(rowsBefore);
        assertThat(similarIds(a, null)).isEqualTo(fallbackSimilar);

        // Xóa hết vector -> gợi ý cá nhân vẫn 200, dựa trên heuristic (không còn B khác danh mục, khác chữ).
        String bearer = bearerFor(buyer);
        mockMvc.perform(get("/api/v1/products/" + a).header("Authorization", bearer))
                .andExpect(status().isOk());
        jdbc.update("DELETE FROM public.product_embeddings");
        JsonNode recs = recommendations(bearer);
        assertThat(recs.get("source").asText()).isEqualTo("PERSONALIZED");
        List<Long> ids = extractProductIds(recs);
        assertThat(ids).contains(c);
        assertThat(ids).doesNotContain(a, b);

        // Make the real vector SQL fail on the isolated test DB. The heuristic queries must still succeed.
        jdbc.execute("ALTER TABLE public.product_embeddings RENAME TO uc14_embeddings_unavailable");
        try {
            assertThat(similarIds(a, null)).isEqualTo(fallbackSimilar);
            assertThat(extractProductIds(recommendations(bearer))).isEqualTo(ids);
        } finally {
            jdbc.execute("ALTER TABLE public.uc14_embeddings_unavailable RENAME TO product_embeddings");
        }
    }

    private static List<Long> extractProductIds(JsonNode root) {
        List<Long> ids = new ArrayList<>();
        for (JsonNode item : root.get("items")) {
            ids.add(item.get("productId").asLong());
        }
        return ids;
    }
}
