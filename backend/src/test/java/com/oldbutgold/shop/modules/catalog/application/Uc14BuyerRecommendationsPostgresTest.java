package com.oldbutgold.shop.modules.catalog.application;

import com.oldbutgold.shop.shared.testsupport.PublicRevisionTestFixture;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.communication.application.NegotiatedCheckoutFacade;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.UserEntity;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.UserRepository;
import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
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
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doCallRealMethod;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
@DisplayName("UC14 — Buyer Recommendations PostgreSQL & HTTP Acceptance")
class Uc14BuyerRecommendationsPostgresTest {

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

    @MockitoSpyBean
    private NegotiatedCheckoutFacade negotiatedCheckoutFacade;

    private long createUser(String email, String... roleNames) {
        String encoded = passwordEncoder.encode("Password123@");
        Long userId = jdbc.queryForObject("""
                INSERT INTO og_compat.users(email, password_hash, full_name, status, email_verified_at)
                VALUES (?, ?, ?, 'ACTIVE', CURRENT_TIMESTAMP)
                RETURNING user_id
                """, Long.class, email, encoded, "UC14 " + String.join("/", roleNames));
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
        String slug = "uc14-cat-" + UUID.randomUUID().toString().substring(0, 8);
        return jdbc.queryForObject("""
                INSERT INTO og_compat.categories(category_name, slug, description, display_order, is_active)
                VALUES (?, ?, ?, 99, true)
                RETURNING category_id
                """, Long.class, name, slug, name);
    }

    private long createProduct(long sellerId, List<Long> categoryIds, String title, String description,
                               String status, Instant createdAt, boolean softDeleted) {
        return new TransactionTemplate(transactionManager).execute(txStatus -> {
            long primaryCatId = categoryIds.get(0);
            Long productId = jdbc.queryForObject("""
                    INSERT INTO og_compat.products(
                        seller_id, category_id, title, description, listed_price, currency, condition,
                        location, status, quantity_total, quantity_held, quantity_sold, quantity_unavailable,
                        created_at, updated_at, deleted_at
                    )
                    VALUES (?, ?, ?, ?, ?, 'VND', 'GOOD', 'Hồ Chí Minh', ?, 1, 0, 0, 0, ?, ?, ?)
                    RETURNING product_id
                    """, Long.class,
                    sellerId,
                    primaryCatId,
                    title,
                    description,
                    new BigDecimal("250000"),
                    status,
                    Timestamp.from(createdAt),
                    Timestamp.from(createdAt),
                    softDeleted ? Timestamp.from(createdAt) : null
            );
            for (Long cid : categoryIds) {
                jdbc.update(
                        "INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
                        productId, cid
                );
            }
            if ("ACTIVE".equals(status)) {
                PublicRevisionTestFixture.publish(jdbc, productId);
            }
            return productId;
        });
    }

    private void insertBlock(long blockerId, long blockedId, String scope) {
        jdbc.update("""
                INSERT INTO public.seller_buyer_blocks(seller_id, buyer_id, block_scope, reason, blocked_at)
                VALUES (?, ?, ?, 'UC14 test block', CURRENT_TIMESTAMP)
                """, blockerId, blockedId, scope);
    }

    @Test
    @DisplayName("1. Authorization: guest gets 401; pure SELLER, KTV, ADMIN get 403; BUYER gets 200 private no-store")
    void accessControl_guestAndNonBuyerRejected() throws Exception {
        long pureSeller = createUser("uc14_seller_" + UUID.randomUUID() + "@example.test", "SELLER");
        long ktv = createUser("uc14_ktv_" + UUID.randomUUID() + "@example.test", "KTV");
        long admin = createUser("uc14_admin_" + UUID.randomUUID() + "@example.test", "ADMIN");
        long buyer = createUser("uc14_buyer_" + UUID.randomUUID() + "@example.test", "BUYER");

        mockMvc.perform(get("/api/v1/catalog/recommendations"))
                .andExpect(status().isUnauthorized());

        for (long forbiddenUser : List.of(pureSeller, ktv, admin)) {
            mockMvc.perform(get("/api/v1/catalog/recommendations")
                            .header("Authorization", bearerFor(forbiddenUser)))
                    .andExpect(status().isForbidden());
        }

        mockMvc.perform(get("/api/v1/catalog/recommendations")
                        .header("Authorization", bearerFor(buyer)))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", containsString("no-store")))
                .andExpect(header().string("Cache-Control", containsString("private")))
                .andExpect(jsonPath("$.items").isArray())
                // TASK-0142: Buyer chưa có lịch sử nhận danh sách phổ biến thay vì rỗng
                .andExpect(jsonPath("$.source").value("POPULAR"));
    }

    @Test
    @DisplayName("2. Two Buyers with distinct real VIEW & SEARCH histories get personalized, deterministic, product-only recommendations without creating orders/holds")
    void twoBuyers_distinctHistoriesViaRealApis_rankingAndProductOnlyResponse() throws Exception {
        long seller1 = createUser("uc14_s1_" + UUID.randomUUID() + "@example.test", "SELLER");
        long buyerA = createUser("uc14_ba_" + UUID.randomUUID() + "@example.test", "BUYER");
        long buyerB = createUser("uc14_bb_" + UUID.randomUUID() + "@example.test", "BUYER");
        String tokenA = bearerFor(buyerA);
        String tokenB = bearerFor(buyerB);

        long catTech = createCategory("UC14 Tech " + UUID.randomUUID());
        long catBooks = createCategory("UC14 Books " + UUID.randomUUID());
        Instant base = Instant.now().minusSeconds(600);

        String kwA = "KeychronUc14" + UUID.randomUUID().toString().substring(0, 5);
        String kwB = "MangaUc14" + UUID.randomUUID().toString().substring(0, 5);

        long techViewed = createProduct(seller1, List.of(catTech), "Tai nghe Sony " + kwA, "Âm thanh tốt", "ACTIVE", base.plusSeconds(10), false);
        long techPeerNewer = createProduct(seller1, List.of(catTech), "Bàn phím " + kwA + " Pro", "Switch gõ êm", "ACTIVE", base.plusSeconds(30), false);
        long techPeerOlder = createProduct(seller1, List.of(catTech), "Chuột không dây " + kwA, "Pin lâu", "ACTIVE", base.plusSeconds(20), false);

        long bookViewed = createProduct(seller1, List.of(catBooks), "Truyện " + kwB + " Tập 1", "Bản in đẹp", "ACTIVE", base.plusSeconds(15), false);
        long bookPeer = createProduct(seller1, List.of(catBooks), "Combo " + kwB + " Full", "Nguyên bộ mới", "ACTIVE", base.plusSeconds(25), false);

        long ordersBefore = jdbc.queryForObject("SELECT count(*) FROM og_compat.orders", Long.class);
        long holdsBefore = jdbc.queryForObject("SELECT count(*) FROM og_compat.inventory_reservations", Long.class);

        // Record real VIEW & SEARCH events via real CatalogController HTTP endpoints!
        mockMvc.perform(get("/api/v1/products/" + techViewed).header("Authorization", tokenA))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/products").header("Authorization", tokenA).param("query", kwA))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/v1/products/" + bookViewed).header("Authorization", tokenB))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/products").header("Authorization", tokenB).param("query", kwB))
                .andExpect(status().isOk());

        // Buyer A recommendations
        String resA1 = mockMvc.perform(get("/api/v1/catalog/recommendations").header("Authorization", tokenA).param("limit", "8"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        String resA2 = mockMvc.perform(get("/api/v1/catalog/recommendations").header("Authorization", tokenA).param("limit", "8"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();

        // Deterministic stable ordering across repeated calls (requestId mới mỗi lần — TASK-0146)
        com.fasterxml.jackson.databind.node.ObjectNode stableA1 = (com.fasterxml.jackson.databind.node.ObjectNode) objectMapper.readTree(resA1);
        com.fasterxml.jackson.databind.node.ObjectNode stableA2 = (com.fasterxml.jackson.databind.node.ObjectNode) objectMapper.readTree(resA2);
        assertThat(stableA1.remove("requestId").asText()).isNotEqualTo(stableA2.remove("requestId").asText());
        assertThat(stableA1).isEqualTo(stableA2);

        JsonNode jsonA = objectMapper.readTree(resA1);
        List<Long> idsA = extractProductIds(jsonA);
        assertThat(idsA).contains(techPeerNewer, techPeerOlder);
        // TASK-0141: món Buyer đã xem không được gợi ý lại
        assertThat(idsA).doesNotContain(techViewed, bookViewed, bookPeer);
        // Newer peer ranks ahead of older peer on tie-break (same score -> createdAt DESC)
        assertThat(idsA.indexOf(techPeerNewer)).isLessThan(idsA.indexOf(techPeerOlder));

        // Product-only response check (BR-UC14-02: no personal history/queries/scores leaked)
        assertThat(jsonA.has("events")).isFalse();
        assertThat(jsonA.has("history")).isFalse();
        assertThat(jsonA.has("queries")).isFalse();
        assertThat(jsonA.get("items").get(0).has("score")).isFalse();
        assertThat(jsonA.get("items").get(0).has("queryText")).isFalse();

        // Buyer B recommendations: isolated from Buyer A
        String resB = mockMvc.perform(get("/api/v1/catalog/recommendations").header("Authorization", tokenB).param("limit", "8"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        List<Long> idsB = extractProductIds(objectMapper.readTree(resB));
        assertThat(idsB).contains(bookPeer);
        assertThat(idsB).doesNotContain(bookViewed, techPeerNewer, techPeerOlder, techViewed);

        // Verify UC14 read-only guarantee: zero orders or inventory reservations created
        long ordersAfter = jdbc.queryForObject("SELECT count(*) FROM og_compat.orders", Long.class);
        long holdsAfter = jdbc.queryForObject("SELECT count(*) FROM og_compat.inventory_reservations", Long.class);
        assertThat(ordersAfter).isEqualTo(ordersBefore);
        assertThat(holdsAfter).isEqualTo(holdsBefore);
    }

    @Test
    @DisplayName("3. Edge cases: new Buyer, no-match history, multi-category dedup, hidden/sold/deleted, own listing, and V71 bidirectional PURCHASE/ALL blocks")
    void edgeCases_newBuyer_noMatch_multiCategoryDedup_visibility_ownListing_andV71Blocks() throws Exception {
        long buyer = createUser("uc14_edge_buyer_" + UUID.randomUUID() + "@example.test", "BUYER", "SELLER");
        long sellerOk = createUser("uc14_edge_ok_" + UUID.randomUUID() + "@example.test", "SELLER");
        long sellerBlocksBuyerPurchase = createUser("uc14_edge_sb_" + UUID.randomUUID() + "@example.test", "SELLER");
        long sellerBlockedByBuyerAll = createUser("uc14_edge_bs_" + UUID.randomUUID() + "@example.test", "SELLER");
        long sellerChatOnlyBlock = createUser("uc14_edge_chat_" + UUID.randomUUID() + "@example.test", "SELLER");
        long buyerNoMatch = createUser("uc14_edge_nomatch_" + UUID.randomUUID() + "@example.test", "BUYER");

        String tokenBuyer = bearerFor(buyer);
        String tokenNoMatch = bearerFor(buyerNoMatch);

        // 3a. Buyer with history that has zero matching public products -> POPULAR fallback (TASK-0142)
        mockMvc.perform(get("/api/v1/products")
                        .header("Authorization", tokenNoMatch)
                        .param("query", "NoMatchKeywordUc14_" + UUID.randomUUID()))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/catalog/recommendations").header("Authorization", tokenNoMatch))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.source").value("POPULAR"));

        // 3b. Setup two categories both viewed by buyer
        long cat1 = createCategory("UC14 MultiCat1 " + UUID.randomUUID());
        long cat2 = createCategory("UC14 MultiCat2 " + UUID.randomUUID());
        Instant now = Instant.now().minusSeconds(120);

        long seedView1 = createProduct(sellerOk, List.of(cat1), "Seed Cat1", "Desc", "ACTIVE", now, false);
        long seedView2 = createProduct(sellerOk, List.of(cat2), "Seed Cat2", "Desc", "ACTIVE", now.plusSeconds(1), false);

        // Multi-category listing belonging to BOTH cat1 and cat2 -> MUST appear only once!
        long multiCatProduct = createProduct(sellerOk, List.of(cat1, cat2), "Multi Category Item", "Desc", "ACTIVE", now.plusSeconds(5), false);
        // Non-public listings -> MUST be excluded!
        long hiddenProduct = createProduct(sellerOk, List.of(cat1), "Hidden Item", "Desc", "HIDDEN", now.plusSeconds(6), false);
        long soldProduct = createProduct(sellerOk, List.of(cat1), "Sold Item", "Desc", "SOLD", now.plusSeconds(7), false);
        long deletedProduct = createProduct(sellerOk, List.of(cat1), "Deleted Item", "Desc", "HIDDEN", now.plusSeconds(8), true);
        // Buyer's own listing -> MUST be excluded!
        long ownProduct = createProduct(buyer, List.of(cat1, cat2), "My Own Listing", "Desc", "ACTIVE", now.plusSeconds(9), false);

        // V71 Bidirectional blocks:
        long blockedBySellerProduct = createProduct(sellerBlocksBuyerPurchase, List.of(cat1), "Blocked Seller->Buyer", "Desc", "ACTIVE", now.plusSeconds(10), false);
        long blockedByBuyerProduct = createProduct(sellerBlockedByBuyerAll, List.of(cat1), "Blocked Buyer->Seller", "Desc", "ACTIVE", now.plusSeconds(11), false);
        long chatOnlyBlockedProduct = createProduct(sellerChatOnlyBlock, List.of(cat1), "Chat-only Block Still Visible", "Desc", "ACTIVE", now.plusSeconds(12), false);

        insertBlock(sellerBlocksBuyerPurchase, buyer, "PURCHASE");
        insertBlock(buyer, sellerBlockedByBuyerAll, "ALL");
        insertBlock(sellerChatOnlyBlock, buyer, "CHAT");

        // Record real VIEWs on cat1 and cat2
        mockMvc.perform(get("/api/v1/products/" + seedView1).header("Authorization", tokenBuyer))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/products/" + seedView2).header("Authorization", tokenBuyer))
                .andExpect(status().isOk());

        String body = mockMvc.perform(get("/api/v1/catalog/recommendations")
                        .header("Authorization", tokenBuyer)
                        .param("limit", "20"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        List<Long> ids = extractProductIds(objectMapper.readTree(body));

        // Deduplicated: no duplicate productIds
        Set<Long> uniqueIds = new HashSet<>(ids);
        assertThat(ids).hasSize(uniqueIds.size());

        // Included
        assertThat(ids).contains(multiCatProduct, chatOnlyBlockedProduct);
        assertThat(ids).doesNotContain(seedView1, seedView2);
        // Multi-category item matches BOTH cat1 + cat2 so it ranks #1!
        assertThat(ids.get(0)).isEqualTo(multiCatProduct);

        // Excluded
        assertThat(ids).doesNotContain(
                hiddenProduct,
                soldProduct,
                deletedProduct,
                ownProduct,
                blockedBySellerProduct,
                blockedByBuyerProduct
        );
    }

    @Test
    @DisplayName("4. Fail-closed V71 filter: returns HTTP 503 without items when block filter fails, and recovers on retry with bidirectional PURCHASE/ALL blocks enforced")
    void v71BlockFilterFailure_returns503WithoutItems_andRecoversWithBidirectionalBlocks() throws Exception {
        long buyer = createUser("uc14_v71err_buyer_" + UUID.randomUUID() + "@example.test", "BUYER");
        long sellerOk = createUser("uc14_v71err_ok_" + UUID.randomUUID() + "@example.test", "SELLER");
        long sellerBlocksBuyer = createUser("uc14_v71err_sb_" + UUID.randomUUID() + "@example.test", "SELLER");
        long sellerBlockedByBuyer = createUser("uc14_v71err_bs_" + UUID.randomUUID() + "@example.test", "SELLER");
        String token = bearerFor(buyer);

        long catId = createCategory("UC14 V71Err Cat " + UUID.randomUUID());
        Instant now = Instant.now().minusSeconds(60);

        long okProduct = createProduct(sellerOk, List.of(catId), "V71 Ok Item", "Desc", "ACTIVE", now, false);
        long okPeer = createProduct(sellerOk, List.of(catId), "V71 Ok Peer", "Desc", "ACTIVE", now.minusSeconds(1), false);
        long blockedBySellerProduct = createProduct(sellerBlocksBuyer, List.of(catId), "V71 SellerBlocked Item", "Desc", "ACTIVE", now.plusSeconds(1), false);
        long blockedByBuyerProduct = createProduct(sellerBlockedByBuyer, List.of(catId), "V71 BuyerBlocked Item", "Desc", "ACTIVE", now.plusSeconds(2), false);

        insertBlock(sellerBlocksBuyer, buyer, "PURCHASE");
        insertBlock(buyer, sellerBlockedByBuyer, "ALL");

        // Record real VIEW so buyer has recommendation history
        mockMvc.perform(get("/api/v1/products/" + okProduct).header("Authorization", token))
                .andExpect(status().isOk());

        // Simulate V71 block filter outage -> MUST fail-closed with HTTP 503 and NO items field!
        doThrow(new RuntimeException("Simulated V71 block lookup failure"))
                .when(negotiatedCheckoutFacade).findPurchaseBlockedSellerIdsForBuyer(buyer);
        try {
            mockMvc.perform(get("/api/v1/catalog/recommendations").header("Authorization", token))
                    .andExpect(status().isServiceUnavailable())
                    .andExpect(header().string("Cache-Control", containsString("no-store")))
                    .andExpect(jsonPath("$.code").value("RECOMMENDATION_UNAVAILABLE"))
                    .andExpect(jsonPath("$.items").doesNotExist());
        } finally {
            doCallRealMethod().when(negotiatedCheckoutFacade).findPurchaseBlockedSellerIdsForBuyer(buyer);
        }

        // Retry after V71 block filter recovers -> HTTP 200 with bidirectional PURCHASE/ALL blocks enforced!
        String recoveredBody = mockMvc.perform(get("/api/v1/catalog/recommendations").header("Authorization", token))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        List<Long> recoveredIds = extractProductIds(objectMapper.readTree(recoveredBody));
        assertThat(recoveredIds).contains(okPeer);
        assertThat(recoveredIds).doesNotContain(okProduct, blockedBySellerProduct, blockedByBuyerProduct);
    }

    @Test
    @DisplayName("5. TASK-0141: repeated searches do not evict view history, and an old strong match is not cut by 200 newer weak matches")
    void searchFloodKeepsViewSignal_andOldStrongMatchSurvivesCandidateCap() throws Exception {
        long seller = createUser("uc14_flood_s_" + UUID.randomUUID() + "@example.test", "SELLER");
        long noiseSeller = createUser("uc14_flood_ns_" + UUID.randomUUID() + "@example.test", "SELLER");
        long buyer = createUser("uc14_flood_b_" + UUID.randomUUID() + "@example.test", "BUYER");
        String token = bearerFor(buyer);

        long catTarget = createCategory("UC14 Target " + UUID.randomUUID());
        long catNoise = createCategory("UC14 Noise " + UUID.randomUUID());
        String vintageKw = "vintagekw" + UUID.randomUUID().toString().substring(0, 6);
        String floodKw = "floodkw" + UUID.randomUUID().toString().substring(0, 6);
        Instant now = Instant.now();

        long viewed = createProduct(seller, List.of(catTarget), "Target Viewed", "Desc", "ACTIVE", now.minusSeconds(30), false);
        // Tin cũ (400 ngày) khớp cả danh mục lẫn từ khóa đã tìm
        long oldStrongMatch = createProduct(seller, List.of(catTarget), "Máy " + vintageKw + " đời đầu", "Desc", "ACTIVE",
                now.minus(Duration.ofDays(400)), false);
        // 205 tin mới hơn chỉ khớp danh mục (cùng transaction vì FK danh mục chính kiểm tra lúc commit)
        new TransactionTemplate(transactionManager).executeWithoutResult(tx -> {
        jdbc.update("""
                INSERT INTO og_compat.products(
                    seller_id, category_id, title, description, listed_price, currency, condition, location, status,
                    quantity_total, quantity_held, quantity_sold, quantity_unavailable, created_at, updated_at)
                SELECT ?, ?, 'Target Weak ' || g, 'Desc', 100000, 'VND', 'GOOD', 'Hồ Chí Minh', 'ACTIVE', 1, 0, 0, 0,
                       now() - (g || ' minutes')::interval, now()
                FROM generate_series(1, 205) g
                """, seller, catTarget);
        jdbc.update("""
                INSERT INTO og_compat.product_categories(product_id, category_id)
                SELECT product_id, category_id FROM og_compat.products
                WHERE seller_id = ? AND title LIKE 'Target Weak %' ON CONFLICT DO NOTHING
                """, seller);
        for (Long weakId : jdbc.queryForList(
                "SELECT product_id FROM og_compat.products WHERE seller_id = ? AND title LIKE 'Target Weak %'", Long.class, seller)) {
            PublicRevisionTestFixture.publish(jdbc, weakId);
        }
        });
        for (int i = 0; i < 14; i++) {
            createProduct(noiseSeller, List.of(catNoise), "Noise " + floodKw + " " + i, "Desc", "ACTIVE", now.minusSeconds(60 + i), false);
        }

        mockMvc.perform(get("/api/v1/products/" + viewed).header("Authorization", token)).andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/products").header("Authorization", token).param("query", vintageKw))
                .andExpect(status().isOk());
        // 6 lần tìm, mỗi lần ghi nhiều dòng SEARCH: trước đây đủ đẩy lượt xem ra khỏi cửa sổ 60 dòng
        for (int i = 0; i < 6; i++) {
            mockMvc.perform(get("/api/v1/products").header("Authorization", token).param("query", floodKw))
                    .andExpect(status().isOk());
        }
        long searchRows = jdbc.queryForObject(
                "SELECT count(*) FROM og_compat.interaction_events WHERE user_id = ? AND event_type = 'SEARCH'", Long.class, buyer);
        assertThat(searchRows).isGreaterThan(60);

        String body = mockMvc.perform(get("/api/v1/catalog/recommendations").header("Authorization", token).param("limit", "24"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        JsonNode json = objectMapper.readTree(body);
        List<Long> ids = extractProductIds(json);

        assertThat(ids).contains(oldStrongMatch);
        assertThat(ids).doesNotContain(viewed);
        List<String> titles = new ArrayList<>();
        json.get("items").forEach(n -> titles.add(n.get("title").asText()));
        // Tín hiệu xem danh mục Target vẫn còn dù đã có hơn 60 dòng SEARCH mới hơn
        assertThat(titles).anyMatch(t -> t.startsWith("Target Weak "));
    }

    @Test
    void viewedProductRemainsExcludedWhenItFallsOutsideTheRankingSignals() throws Exception {
        long seller = createUser("uc14_excluded_s_" + UUID.randomUUID() + "@example.test", "SELLER");
        long buyer = createUser("uc14_excluded_b_" + UUID.randomUUID() + "@example.test", "BUYER");
        long category = createCategory("UC14 exclusion " + UUID.randomUUID());
        String keyword = "excluded" + UUID.randomUUID().toString().substring(0, 6);
        Instant now = Instant.now();
        long viewed = createProduct(seller, List.of(category), keyword + " viewed", "Desc", "ACTIVE", now, false);
        long unseen = createProduct(seller, List.of(category), keyword + " unseen", "Desc", "ACTIVE", now.minusSeconds(1), false);

        jdbc.update("""
                INSERT INTO og_compat.interaction_events(event_id, user_id, event_type, product_id, occurred_at, source_key)
                VALUES (?, ?, 'VIEW', ?, now() - interval '1 day', ?)
                """, UUID.randomUUID(), buyer, viewed, "UC14-EXCLUDED:" + UUID.randomUUID());
        jdbc.update("""
                INSERT INTO og_compat.interaction_events(event_id, user_id, event_type, query_text, occurred_at, source_key)
                SELECT gen_random_uuid(), ?, 'SEARCH', ?, now(), 'UC14-EXCLUDED:' || gen_random_uuid()
                UNION ALL
                SELECT gen_random_uuid(), ?, 'SEARCH', 'uc14-no-match-' || g, now() - (g || ' seconds')::interval,
                       'UC14-EXCLUDED:' || gen_random_uuid()
                FROM generate_series(1, 59) g
                """, buyer, keyword, buyer);

        String body = mockMvc.perform(get("/api/v1/catalog/recommendations").header("Authorization", bearerFor(buyer)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.source").value("PERSONALIZED"))
                .andReturn().getResponse().getContentAsString();
        assertThat(extractProductIds(objectMapper.readTree(body))).contains(unseen).doesNotContain(viewed);
    }

    @Test
    @DisplayName("6. TASK-0141: one seller cannot fill the whole list when other sellers also match")
    void diversityCapsItemsPerSeller() throws Exception {
        long dominant = createUser("uc14_div_d_" + UUID.randomUUID() + "@example.test", "SELLER");
        long other = createUser("uc14_div_o_" + UUID.randomUUID() + "@example.test", "SELLER");
        long buyer = createUser("uc14_div_b_" + UUID.randomUUID() + "@example.test", "BUYER");
        String token = bearerFor(buyer);
        long cat = createCategory("UC14 Diversity " + UUID.randomUUID());
        Instant base = Instant.now().minusSeconds(300);

        long viewed = createProduct(dominant, List.of(cat), "Div Viewed", "Desc", "ACTIVE", base, false);
        List<Long> dominantPeers = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            dominantPeers.add(createProduct(dominant, List.of(cat), "Div Dominant " + i, "Desc", "ACTIVE", base.plusSeconds(100 + i), false));
        }
        long otherOlder = createProduct(other, List.of(cat), "Div Other", "Desc", "ACTIVE", base.plusSeconds(10), false);

        mockMvc.perform(get("/api/v1/products/" + viewed).header("Authorization", token)).andExpect(status().isOk());

        String body = mockMvc.perform(get("/api/v1/catalog/recommendations").header("Authorization", token).param("limit", "3"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        List<Long> ids = extractProductIds(objectMapper.readTree(body));

        assertThat(ids).hasSize(3);
        assertThat(ids).contains(otherOlder);
        assertThat(ids.stream().filter(dominantPeers::contains).count()).isEqualTo(2);
    }

    private long viewRows(long userId, long productId) {
        return jdbc.queryForObject(
                "SELECT count(*) FROM og_compat.interaction_events WHERE user_id = ? AND product_id = ? AND event_type = 'VIEW'",
                Long.class, userId, productId);
    }

    @Test
    @DisplayName("7. TASK-0142: track=false records no view; repeated views within 10 minutes are recorded once")
    void viewTrackingFlagAndDedupWindow() throws Exception {
        long seller = createUser("uc14_track_s_" + UUID.randomUUID() + "@example.test", "SELLER");
        long buyer = createUser("uc14_track_b_" + UUID.randomUUID() + "@example.test", "BUYER");
        String token = bearerFor(buyer);
        long cat = createCategory("UC14 Track " + UUID.randomUUID());
        long product = createProduct(seller, List.of(cat), "Track Item", "Desc", "ACTIVE", Instant.now().minusSeconds(60), false);

        mockMvc.perform(get("/api/v1/products/" + product).header("Authorization", token).param("track", "false"))
                .andExpect(status().isOk());
        assertThat(viewRows(buyer, product)).isZero();

        for (int i = 0; i < 3; i++) {
            mockMvc.perform(get("/api/v1/products/" + product).header("Authorization", token)).andExpect(status().isOk());
        }
        assertThat(viewRows(buyer, product)).isEqualTo(1);

        // Hai request song song (StrictMode, kiểm tra tình trạng rồi mở trang) vẫn chỉ ghi một lượt
        long product2 = createProduct(seller, List.of(cat), "Track Item 2", "Desc", "ACTIVE", Instant.now().minusSeconds(50), false);
        java.util.concurrent.ExecutorService pool = java.util.concurrent.Executors.newFixedThreadPool(4);
        try {
            List<java.util.concurrent.Future<?>> futures = new ArrayList<>();
            for (int i = 0; i < 4; i++) {
                futures.add(pool.submit(() -> {
                    mockMvc.perform(get("/api/v1/products/" + product2).header("Authorization", token))
                            .andExpect(status().isOk());
                    return null;
                }));
            }
            for (java.util.concurrent.Future<?> f : futures) {
                f.get();
            }
        } finally {
            pool.shutdown();
        }
        assertThat(viewRows(buyer, product2)).isEqualTo(1);
    }

    @Test
    @DisplayName("8. TASK-0142: cart and offer signals personalize without any view, and those products are not recommended back")
    void cartAndOfferSignalsPersonalizeAndAreExcluded() throws Exception {
        long seller = createUser("uc14_strong_s_" + UUID.randomUUID() + "@example.test", "SELLER");
        long buyer = createUser("uc14_strong_b_" + UUID.randomUUID() + "@example.test", "BUYER");
        String token = bearerFor(buyer);
        long catCart = createCategory("UC14 CartCat " + UUID.randomUUID());
        long catOffer = createCategory("UC14 OfferCat " + UUID.randomUUID());
        Instant base = Instant.now().minusSeconds(600);

        long inCart = createProduct(seller, List.of(catCart), "Cart Item", "Desc", "ACTIVE", base, false);
        long cartPeer = createProduct(seller, List.of(catCart), "Cart Peer", "Desc", "ACTIVE", base.plusSeconds(1), false);
        long offered = createProduct(seller, List.of(catOffer), "Offered Item", "Desc", "ACTIVE", base.plusSeconds(2), false);
        long offerPeer = createProduct(seller, List.of(catOffer), "Offer Peer", "Desc", "ACTIVE", base.plusSeconds(3), false);

        Long cartId = jdbc.queryForObject(
                "INSERT INTO og_compat.carts(user_id, created_at, updated_at) VALUES (?, now(), now()) RETURNING cart_id",
                Long.class, buyer);
        jdbc.update("INSERT INTO og_compat.cart_items(cart_id, product_id, quantity, added_at) VALUES (?, ?, 1, now())",
                cartId, inCart);

        doReturn(Map.of(offered, Instant.now().minusSeconds(30)))
                .when(negotiatedCheckoutFacade).findOfferedProductsForBuyer(eq(buyer), any());
        try {
            String body = mockMvc.perform(get("/api/v1/catalog/recommendations").header("Authorization", token).param("limit", "8"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.source").value("PERSONALIZED"))
                    .andReturn().getResponse().getContentAsString();
            List<Long> ids = extractProductIds(objectMapper.readTree(body));
            assertThat(ids).contains(cartPeer, offerPeer);
            assertThat(ids).doesNotContain(inCart, offered);
            // Trả giá (6) nặng hơn giỏ hàng (5)
            assertThat(ids.indexOf(offerPeer)).isLessThan(ids.indexOf(cartPeer));
        } finally {
            doCallRealMethod().when(negotiatedCheckoutFacade).findOfferedProductsForBuyer(eq(buyer), any());
        }
    }

    @Test
    @DisplayName("9. TASK-0142: buyer without history gets POPULAR items ranked by distinct recent viewers, still excluding own and blocked listings")
    void newBuyerGetsPopularFallback() throws Exception {
        long seller = createUser("uc14_pop_s_" + UUID.randomUUID() + "@example.test", "SELLER");
        long blocker = createUser("uc14_pop_blk_" + UUID.randomUUID() + "@example.test", "SELLER");
        long buyer = createUser("uc14_pop_b_" + UUID.randomUUID() + "@example.test", "BUYER", "SELLER");
        String token = bearerFor(buyer);
        long cat = createCategory("UC14 Popular " + UUID.randomUUID());
        Instant base = Instant.now().minusSeconds(900);

        long popular = createProduct(seller, List.of(cat), "Popular Item", "Desc", "ACTIVE", base, false);
        long blockedPopular = createProduct(blocker, List.of(cat), "Blocked Popular", "Desc", "ACTIVE", base, false);
        long ownPopular = createProduct(buyer, List.of(cat), "Own Popular", "Desc", "ACTIVE", base, false);
        insertBlock(blocker, buyer, "PURCHASE");

        for (int i = 0; i < 40; i++) {
            long viewer = createUser("uc14_pop_v" + i + "_" + UUID.randomUUID() + "@example.test", "BUYER");
            for (long pid : List.of(popular, blockedPopular, ownPopular)) {
                jdbc.update("""
                        INSERT INTO og_compat.interaction_events(event_id, user_id, event_type, product_id, occurred_at, source_key)
                        VALUES (?, ?, 'VIEW', ?, now() - interval '1 day', ?)
                        """, UUID.randomUUID(), viewer, pid, "UC14-POP:" + UUID.randomUUID());
            }
        }

        String body = mockMvc.perform(get("/api/v1/catalog/recommendations").header("Authorization", token).param("limit", "8"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.source").value("POPULAR"))
                .andReturn().getResponse().getContentAsString();
        List<Long> ids = extractProductIds(objectMapper.readTree(body));
        assertThat(ids).isNotEmpty();
        assertThat(ids.get(0)).isEqualTo(popular);
        assertThat(ids).doesNotContain(blockedPopular, ownPopular);
    }

    @Test
    @DisplayName("10. TASK-0142: similar products are public, exclude the product itself, non-public, own and blocked listings")
    void similarProducts() throws Exception {
        long seller = createUser("uc14_sim_s_" + UUID.randomUUID() + "@example.test", "SELLER");
        long blockedSeller = createUser("uc14_sim_bs_" + UUID.randomUUID() + "@example.test", "SELLER");
        long viewer = createUser("uc14_sim_v_" + UUID.randomUUID() + "@example.test", "BUYER", "SELLER");
        long cat = createCategory("UC14 Similar " + UUID.randomUUID());
        long otherCat = createCategory("UC14 SimilarOther " + UUID.randomUUID());
        String brand = "Simbrand" + UUID.randomUUID().toString().substring(0, 5);
        Instant base = Instant.now().minusSeconds(900);

        long source = createProduct(seller, List.of(cat), "Máy ảnh " + brand + " A1", "Desc", "ACTIVE", base, false);
        long sameCat = createProduct(seller, List.of(cat), "Ống kính cũ", "Desc", "ACTIVE", base.plusSeconds(1), false);
        long sameBrandOtherCat = createProduct(seller, List.of(otherCat), "Pin " + brand + " zin", "Desc", "ACTIVE", base.plusSeconds(2), false);
        long hidden = createProduct(seller, List.of(cat), "Hidden " + brand, "Desc", "HIDDEN", base.plusSeconds(3), false);
        long viewersOwn = createProduct(viewer, List.of(cat), "Own " + brand, "Desc", "ACTIVE", base.plusSeconds(4), false);
        long blocked = createProduct(blockedSeller, List.of(cat), "Blocked " + brand, "Desc", "ACTIVE", base.plusSeconds(5), false);
        long unrelated = createProduct(seller, List.of(otherCat), "Áo khoác", "Desc", "ACTIVE", base.plusSeconds(6), false);
        insertBlock(viewer, blockedSeller, "ALL");

        // Khách
        String guestBody = mockMvc.perform(get("/api/v1/products/" + source + "/similar"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.source").value("SIMILAR"))
                .andReturn().getResponse().getContentAsString();
        List<Long> guestIds = extractProductIds(objectMapper.readTree(guestBody));
        assertThat(guestIds).contains(sameCat, sameBrandOtherCat, viewersOwn, blocked);
        assertThat(guestIds).doesNotContain(source, hidden, unrelated);

        // Người đã đăng nhập: bỏ tin của mình và người bán bị chặn; không ghi lượt xem
        String body = mockMvc.perform(get("/api/v1/products/" + source + "/similar").header("Authorization", bearerFor(viewer)))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        List<Long> ids = extractProductIds(objectMapper.readTree(body));
        assertThat(ids).contains(sameCat, sameBrandOtherCat);
        assertThat(ids).doesNotContain(source, hidden, unrelated, viewersOwn, blocked);
        assertThat(viewRows(viewer, source)).isZero();

        // Tin không công khai hoặc không tồn tại -> danh sách rỗng
        mockMvc.perform(get("/api/v1/products/" + hidden + "/similar"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(0));
        mockMvc.perform(get("/api/v1/products/987654321/similar"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(0));
    }

    private static List<Long> extractProductIds(JsonNode root) {
        List<Long> ids = new ArrayList<>();
        for (JsonNode item : root.get("items")) {
            ids.add(item.get("productId").asLong());
        }
        return ids;
    }
}

