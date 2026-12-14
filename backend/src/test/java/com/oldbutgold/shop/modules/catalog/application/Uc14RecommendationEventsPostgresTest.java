package com.oldbutgold.shop.modules.catalog.application;

import com.oldbutgold.shop.shared.testsupport.PublicRevisionTestFixture;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.UserEntity;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.UserRepository;
import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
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
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** TASK-0146: ghi lượt hiển thị và lượt bấm của danh sách gợi ý (V73 public.recommendation_events). */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
@DisplayName("UC14 / TASK-0146 — Lượt hiển thị và lượt bấm gợi ý (PostgreSQL & HTTP)")
class Uc14RecommendationEventsPostgresTest {

    @DynamicPropertySource
    static void configureProperties(DynamicPropertyRegistry registry) {
        String url = PostgresTestSafetyGuard.resolveAndAssertSafeFromEnv("OGSHOP_TEST_DB_URL");
        registry.add("spring.datasource.url", () -> url);
        registry.add("spring.datasource.username", () -> System.getenv("OGSHOP_TEST_DB_USER"));
        registry.add("spring.datasource.password", () -> System.getenv("OGSHOP_TEST_DB_PASSWORD"));
        registry.add("spring.datasource.hikari.connection-init-sql", () -> "SET search_path TO og_compat,public");
        registry.add("spring.flyway.enabled", PostgresTestSafetyGuard::isFlywayOptInEnabled);
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
    }

    @Autowired private MockMvc mockMvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private UserRepository userRepository;
    @Autowired private PasswordEncoder passwordEncoder;
    @Autowired private JwtEncoder jwtEncoder;
    @Autowired private ObjectMapper objectMapper;
    @Autowired private PlatformTransactionManager transactionManager;

    private final List<Long> createdProducts = new ArrayList<>();

    /** Ẩn tin của ca test để không lọt vào danh sách gợi ý của các test khác chạy trên cùng DB. */
    @AfterEach
    void hideCreatedProducts() {
        for (Long id : createdProducts) {
            jdbc.update("UPDATE og_compat.products SET status = 'HIDDEN' WHERE product_id = ?", id);
        }
        createdProducts.clear();
    }

    private long createUser(String prefix, String... roleNames) {
        String email = (prefix + "_" + UUID.randomUUID() + "@example.test").toLowerCase();
        Long userId = jdbc.queryForObject("""
                INSERT INTO og_compat.users(email, password_hash, full_name, status, email_verified_at)
                VALUES (?, ?, ?, 'ACTIVE', CURRENT_TIMESTAMP)
                RETURNING user_id
                """, Long.class, email, passwordEncoder.encode("Password123@"), "UC14 events " + prefix);
        for (String role : roleNames) {
            jdbc.update(
                    "INSERT INTO og_compat.user_roles(user_id, role_id) SELECT ?, role_id FROM og_compat.roles WHERE role_name = ?",
                    userId, role);
        }
        return userId;
    }

    private String bearerFor(long userId) {
        UserEntity user = userRepository.findById(userId).orElseThrow();
        Instant now = Instant.now();
        JwtClaimsSet claims = JwtClaimsSet.builder()
                .issuer("og-shop")
                .issuedAt(now)
                .expiresAt(now.plusSeconds(7200))
                .subject(String.valueOf(userId))
                .claim("email", user.getEmail())
                .claim("roles", user.getRoles().stream().map(r -> r.getRoleName()).toList())
                .claim("cv", user.getCredentialVersion())
                .build();
        JwsHeader header = JwsHeader.with(MacAlgorithm.HS256).type("JWT").build();
        return "Bearer " + jwtEncoder.encode(JwtEncoderParameters.from(header, claims)).getTokenValue();
    }

    private long createCategory() {
        String slug = "uc14-ev-" + UUID.randomUUID().toString().substring(0, 8);
        return jdbc.queryForObject("""
                INSERT INTO og_compat.categories(category_name, slug, description, display_order, is_active)
                VALUES (?, ?, ?, 99, true)
                RETURNING category_id
                """, Long.class, "UC14 events " + slug, slug, slug);
    }

    private long createProduct(long sellerId, long categoryId, String title) {
        return new TransactionTemplate(transactionManager).execute(tx -> {
            Instant now = Instant.now();
            Long productId = jdbc.queryForObject("""
                    INSERT INTO og_compat.products(
                        seller_id, category_id, title, description, listed_price, currency, condition,
                        location, status, quantity_total, quantity_held, quantity_sold, quantity_unavailable,
                        created_at, updated_at, deleted_at
                    )
                    VALUES (?, ?, ?, 'Mô tả', ?, 'VND', 'GOOD', 'Hồ Chí Minh', 'ACTIVE', 1, 0, 0, 0, ?, ?, NULL)
                    RETURNING product_id
                    """, Long.class, sellerId, categoryId, title, new BigDecimal("250000"),
                    Timestamp.from(now), Timestamp.from(now));
            jdbc.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
                    productId, categoryId);
            PublicRevisionTestFixture.publish(jdbc, productId);
            createdProducts.add(productId);
            return productId;
        });
    }

    /** Một tin gốc và 3 tin cùng danh mục, cùng từ khóa, để khối "tương tự" chắc chắn có kết quả. */
    private long createSimilarFixture() {
        long seller = createUser("uc14ev_seller", "SELLER");
        long cat = createCategory();
        String kw = "Ev" + UUID.randomUUID().toString().substring(0, 6);
        long anchor = createProduct(seller, cat, "Máy ảnh " + kw + " gốc");
        createProduct(seller, cat, "Máy ảnh " + kw + " một");
        createProduct(seller, cat, "Máy ảnh " + kw + " hai");
        createProduct(seller, cat, "Ống kính " + kw + " ba");
        return anchor;
    }

    private JsonNode getJson(MockHttpServletRequestBuilder request) throws Exception {
        String body = mockMvc.perform(request).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return objectMapper.readTree(body);
    }

    private MockHttpServletRequestBuilder impressions(String requestId) {
        return post("/api/v1/catalog/recommendations/" + requestId + "/impressions");
    }

    private MockHttpServletRequestBuilder click(String requestId, Object productId) {
        return post("/api/v1/catalog/recommendations/" + requestId + "/clicks")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"productId\":" + productId + "}");
    }

    private List<Long> productIds(JsonNode response) {
        List<Long> ids = new ArrayList<>();
        response.get("items").forEach(item -> ids.add(item.get("productId").asLong()));
        return ids;
    }

    private List<Map<String, Object>> events(String requestId, String type) {
        return jdbc.queryForList("""
                SELECT event_type, surface, source, product_id, anchor_product_id, position, user_id
                FROM public.recommendation_events
                WHERE request_id = ?::uuid AND event_type = ?
                ORDER BY position
                """, requestId, type);
    }

    @Test
    @DisplayName("1. Khách xem 'tương tự': ghi lượt hiển thị theo vị trí; bấm hợp lệ 204, bấm lặp không ghi trùng, bấm món lạ 404")
    void guestSimilar_impressionsAndClicks() throws Exception {
        long anchor = createSimilarFixture();
        JsonNode response = getJson(get("/api/v1/products/" + anchor + "/similar"));
        String requestId = response.get("requestId").asText();
        List<Long> ids = productIds(response);
        assertThat(ids).isNotEmpty();
        assertThat(UUID.fromString(requestId)).isNotNull();
        assertThat(events(requestId, "SERVED")).hasSize(ids.size());
        assertThat(events(requestId, "IMPRESSION")).isEmpty();

        long clicked = ids.getLast();
        mockMvc.perform(click(requestId, clicked)).andExpect(status().isNoContent());
        assertThat(events(requestId, "IMPRESSION")).hasSize(1);
        assertThat(events(requestId, "SERVED")).hasSize(ids.size() - 1);

        mockMvc.perform(impressions(requestId)).andExpect(status().isNoContent());
        mockMvc.perform(impressions(requestId)).andExpect(status().isNoContent());
        assertThat(events(requestId, "SERVED")).isEmpty();
        List<Map<String, Object>> impressions = events(requestId, "IMPRESSION");
        assertThat(impressions).hasSize(ids.size());
        for (int i = 0; i < ids.size(); i++) {
            Map<String, Object> row = impressions.get(i);
            assertThat(((Number) row.get("product_id")).longValue()).isEqualTo(ids.get(i));
            assertThat(((Number) row.get("position")).intValue()).isEqualTo(i);
            assertThat(row.get("surface")).isEqualTo("PRODUCT_DETAIL");
            assertThat(row.get("source")).isEqualTo("SIMILAR");
            assertThat(((Number) row.get("anchor_product_id")).longValue()).isEqualTo(anchor);
            assertThat(row.get("user_id")).isNull();
        }

        mockMvc.perform(click(requestId, clicked)).andExpect(status().isNoContent());
        List<Map<String, Object>> clicks = events(requestId, "CLICK");
        assertThat(clicks).hasSize(1);
        assertThat(((Number) clicks.get(0).get("product_id")).longValue()).isEqualTo(clicked);
        assertThat(((Number) clicks.get(0).get("position")).intValue()).isEqualTo(ids.size() - 1);

        // Món gốc không nằm trong danh sách đã trả -> không nhận.
        mockMvc.perform(click(requestId, anchor)).andExpect(status().isNotFound());
        // requestId không tồn tại / sai định dạng -> 404; thiếu productId -> 400.
        mockMvc.perform(click(UUID.randomUUID().toString(), clicked)).andExpect(status().isNotFound());
        mockMvc.perform(click("khong-phai-uuid", clicked)).andExpect(status().isNotFound());
        mockMvc.perform(click(requestId, "null")).andExpect(status().isBadRequest());
        assertThat(events(requestId, "CLICK")).hasSize(1);
    }

    @Test
    @DisplayName("2. Gợi ý trang chủ của Buyer: ghi user_id; người khác và khách không bấm thay được")
    void buyerHome_clickMustMatchViewer() throws Exception {
        createSimilarFixture(); // bảo đảm có tin ACTIVE cho danh sách phổ biến
        long buyer = createUser("uc14ev_buyer", "BUYER");
        long otherBuyer = createUser("uc14ev_other", "BUYER");

        JsonNode response = getJson(get("/api/v1/catalog/recommendations").header("Authorization", bearerFor(buyer)));
        String requestId = response.get("requestId").asText();
        List<Long> ids = productIds(response);
        assertThat(ids).isNotEmpty();
        mockMvc.perform(impressions(requestId).header("Authorization", bearerFor(otherBuyer)))
                .andExpect(status().isNoContent());
        mockMvc.perform(impressions(requestId)).andExpect(status().isNoContent());
        assertThat(events(requestId, "IMPRESSION")).isEmpty();
        mockMvc.perform(impressions(requestId).header("Authorization", bearerFor(buyer)))
                .andExpect(status().isNoContent());
        List<Map<String, Object>> impressions = events(requestId, "IMPRESSION");
        assertThat(impressions).hasSize(ids.size());
        assertThat(impressions).allSatisfy(row -> {
            assertThat(row.get("surface")).isEqualTo("HOME");
            assertThat(row.get("source")).isEqualTo(response.get("source").asText());
            assertThat(((Number) row.get("user_id")).longValue()).isEqualTo(buyer);
            assertThat(row.get("anchor_product_id")).isNull();
        });

        long first = ids.get(0);
        mockMvc.perform(click(requestId, first).header("Authorization", bearerFor(otherBuyer)))
                .andExpect(status().isNotFound());
        mockMvc.perform(click(requestId, first)).andExpect(status().isNotFound());
        assertThat(events(requestId, "CLICK")).isEmpty();

        mockMvc.perform(click(requestId, first).header("Authorization", bearerFor(buyer)))
                .andExpect(status().isNoContent());
        assertThat(events(requestId, "CLICK")).hasSize(1);
    }

    @Test
    @DisplayName("3. Danh sách rỗng không có requestId và không ghi; lượt hiển thị quá 24 giờ không nhận bấm")
    void emptyListAndExpiredImpression() throws Exception {
        long before = jdbc.queryForObject("SELECT count(*) FROM public.recommendation_events", Long.class);
        getJsonExpectEmpty();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM public.recommendation_events", Long.class)).isEqualTo(before);

        long anchor = createSimilarFixture();
        JsonNode response = getJson(get("/api/v1/products/" + anchor + "/similar"));
        String requestId = response.get("requestId").asText();
        long first = productIds(response).get(0);
        jdbc.update("UPDATE public.recommendation_events SET occurred_at = now() - interval '25 hours' WHERE request_id = ?::uuid",
                requestId);
        mockMvc.perform(impressions(requestId)).andExpect(status().isNoContent());
        mockMvc.perform(click(requestId, first)).andExpect(status().isNotFound());
        assertThat(events(requestId, "IMPRESSION")).isEmpty();
        assertThat(events(requestId, "CLICK")).isEmpty();
    }

    private void getJsonExpectEmpty() throws Exception {
        mockMvc.perform(get("/api/v1/products/" + Long.MAX_VALUE + "/similar"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items").isEmpty())
                .andExpect(jsonPath("$.requestId").doesNotExist());
    }

    @Test
    @DisplayName("4. V73 khôi phục 2 index của interaction_events")
    void interactionEventIndexesRestored() {
        List<String> indexes = jdbc.queryForList(
                "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'interaction_events'",
                String.class);
        assertThat(indexes).contains("ix_interaction_user_recent", "ix_interaction_product_metric");
    }
}
