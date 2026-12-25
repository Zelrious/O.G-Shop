package com.oldbutgold.shop.modules.catalog.application;

import com.oldbutgold.shop.shared.testsupport.SellerIdentityTestFixture;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.catalog.api.CatalogDtos;
import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.condition.EnabledIf;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@EnabledIf("isDatabaseConfigured")
class MultipleCategoriesPostgresTest {

    static boolean isDatabaseConfigured() {
        return (System.getenv("OGSHOP_CATEGORY_TEST_DB_URL") != null && !System.getenv("OGSHOP_CATEGORY_TEST_DB_URL").isBlank())
                || (System.getenv("OGSHOP_TEST_DB_URL") != null && !System.getenv("OGSHOP_TEST_DB_URL").isBlank());
    }

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry properties) {
        String url = PostgresTestSafetyGuard.resolveAndAssertSafeFromEnv(
                "OGSHOP_CATEGORY_TEST_DB_URL",
                "OGSHOP_TEST_DB_URL"
        );
        properties.add("spring.datasource.url", () -> url);
        properties.add("spring.datasource.username", () -> {
            String u = System.getenv("OGSHOP_CATEGORY_TEST_DB_USER");
            if (u == null || u.isBlank()) u = System.getenv("OGSHOP_TEST_DB_USER");
            return (u != null && !u.isBlank()) ? u : "og_shop";
        });
        properties.add("spring.datasource.password", () -> {
            String p = System.getenv("OGSHOP_CATEGORY_TEST_DB_PASSWORD");
            if (p == null || p.isBlank()) p = System.getenv("OGSHOP_TEST_DB_PASSWORD");
            return (p != null && !p.isBlank()) ? p : "root";
        });
        properties.add("spring.flyway.enabled", com.oldbutgold.shop.shared.PostgresTestSafetyGuard::isFlywayOptInEnabled);
        properties.add("spring.datasource.hikari.connection-init-sql", () -> "SET search_path TO og_compat,public");
        properties.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
    }

    @Autowired SellerProductService sellerProducts;
    @Autowired ListingWorkflowService listingWorkflow;
    @Autowired CatalogService catalog;
    @Autowired JdbcTemplate jdbc;
    @Autowired MockMvc http;
    @Autowired ObjectMapper json;
    private long sellerId;
    private long reviewerId;
    private long electronics;
    private long books;
    private long other;

    @BeforeEach
    void fixtures() {
        sellerId = jdbc.queryForObject("INSERT INTO users(email,password_hash,full_name) VALUES (?,?,?) RETURNING user_id",
                Long.class, "category-" + UUID.randomUUID() + "@example.test", "unused", "Category test seller");
        jdbc.update("INSERT INTO user_roles(user_id,role_id) SELECT ?,role_id FROM roles WHERE role_name='SELLER'", sellerId);

        reviewerId = jdbc.queryForObject("INSERT INTO users(email,password_hash,full_name) VALUES (?,?,?) RETURNING user_id",
                Long.class, "category-rev-" + UUID.randomUUID() + "@example.test", "unused", "Category test reviewer");
        jdbc.update("INSERT INTO user_roles(user_id,role_id) SELECT ?,role_id FROM roles WHERE role_name='KTV'", reviewerId);
        // TASK-0156: tin mới bán theo nhiều món, cần Người bán đã qua eKYC + địa chỉ lấy hàng + tài khoản ngân hàng.
        SellerIdentityTestFixture.readyLegacySeller(jdbc, sellerId, reviewerId);

        electronics = category("electronics"); books = category("books-stationery"); other = category("other");
    }

    private long category(String slug) {
        return jdbc.queryForObject("SELECT category_id FROM categories WHERE slug=?", Long.class, slug);
    }

    private CatalogDtos.CreateOrUpdateProductRequest request(List<Long> ids, Long legacy, Long version) {
        return new CatalogDtos.CreateOrUpdateProductRequest(legacy, "Category test " + sellerId, "Fixture for multiple categories",
                BigDecimal.valueOf(250000), "GOOD", null, null, null, null, null, false, version, ids);
    }

    private void activate(long productId) {
        jdbc.update("INSERT INTO product_media(product_id,media_type,media_url,display_order) VALUES (?,'IMAGE','https://example.test/image.jpg',0),(?,'VIDEO','https://example.test/video.mp4',1)", productId, productId);
        sellerProducts.submitProduct(sellerId, productId);
        long version = jdbc.queryForObject("SELECT version FROM products WHERE product_id=?", Long.class, productId);
        sellerProducts.approveProduct(reviewerId, productId, version, "ck-cat-" + productId + "-" + UUID.randomUUID());
        var fee = listingWorkflow.getFee(sellerId, productId);
        listingWorkflow.payMock(sellerId, productId, fee.chargeId(), fee.version(), "test-cat-pay-" + UUID.randomUUID());
    }

    @Test
    void searchTreatsLikeWildcardsLiterally() {
        var product = sellerProducts.createProduct(sellerId, request(List.of(books), null, null));
        activate(product.productId());
        String title = "Category test " + sellerId;
        assertThat(catalog.searchProducts(title, books, null, null, null, 0, 10, "newest").totalElements()).isEqualTo(1);
        // Trước TASK-0154 '%' và '_' là ký tự đại diện nên khớp cả tin trên.
        assertThat(catalog.searchProducts(title + "%", books, null, null, null, 0, 10, "newest").totalElements()).isZero();
        assertThat(catalog.searchProducts("Category_test " + sellerId, books, null, null, null, 0, 10, "newest").totalElements()).isZero();
    }

    @Test
    void soldOutListingsStayPublicWithLabelWhileHiddenOnesDoNot() {
        // TASK-0155 (BR-UC12-01, BR-UC13-01): tin hết hàng vẫn tìm thấy và xem được, kèm cờ soldOut.
        long available = sellerProducts.createProduct(sellerId, request(List.of(books), null, null)).productId();
        long soldOutUc83 = sellerProducts.createProduct(sellerId, request(List.of(books), null, null)).productId();
        long soldLegacy = sellerProducts.createProduct(sellerId, request(List.of(books), null, null)).productId();
        long hidden = sellerProducts.createProduct(sellerId, request(List.of(books), null, null)).productId();
        for (long id : List.of(available, soldOutUc83, soldLegacy, hidden)) activate(id);
        jdbc.update("UPDATE products SET quantity_sold=quantity_total WHERE product_id=?", soldOutUc83);
        jdbc.update("UPDATE products SET status='SOLD',quantity_sold=quantity_total WHERE product_id=?", soldLegacy);
        jdbc.update("UPDATE products SET status='HIDDEN' WHERE product_id=?", hidden);

        var page = catalog.searchProducts("Category test " + sellerId, books, null, null, null, 0, 10, "newest");
        assertThat(page.items()).extracting(CatalogDtos.ProductSummaryResponse::productId)
                .containsExactlyInAnyOrder(available, soldOutUc83, soldLegacy);
        assertThat(page.items()).allSatisfy(item ->
                assertThat(item.soldOut()).as("product " + item.productId()).isEqualTo(item.productId() != available));

        assertThat(catalog.getProductDetail(available).soldOut()).isFalse();
        var legacy = catalog.getProductDetail(soldLegacy);
        assertThat(legacy.soldOut()).isTrue();
        assertThat(legacy.quantityAvailable()).isZero();
        assertThat(catalog.getProductDetail(soldOutUc83).soldOut()).isTrue();
        assertThatThrownBy(() -> catalog.getProductDetail(hidden)).isInstanceOf(ProductNotFoundException.class);
        // TASK-0160: món còn hàng luôn đứng trước dù đăng sớm nhất, với mọi cách sắp xếp và đúng cả khi sang trang.
        String title = "Category test " + sellerId;
        for (String sort : List.of("newest", "price_asc", "price_desc")) {
            var first = catalog.searchProducts(title, books, null, null, null, 0, 1, sort);
            assertThat(first.totalElements()).as(sort).isEqualTo(3);
            assertThat(first.items()).as(sort).extracting(CatalogDtos.ProductSummaryResponse::productId).containsExactly(available);
        }
        assertThat(catalog.searchProducts(title, books, null, null, null, 0, 10, "newest").items())
                .extracting(CatalogDtos.ProductSummaryResponse::productId).containsExactly(available, soldLegacy, soldOutUc83);
    }

    @Test
    void commitsMultipleCategoriesReplacesSelectionAndFiltersWithoutDuplicatePages() {
        var first = sellerProducts.createProduct(sellerId, request(List.of(electronics, books, electronics), null, null));
        assertThat(sellerProducts.getSellerProduct(sellerId, first.productId()).categories())
                .extracting(CatalogDtos.CategoryResponse::categoryId).containsExactly(electronics, books);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM product_categories WHERE product_id=?", Integer.class, first.productId())).isEqualTo(2);
        var edited = sellerProducts.updateProduct(sellerId, first.productId(), request(List.of(books, other), null, first.version()));
        assertThat(edited.categories()).extracting(CatalogDtos.CategoryResponse::categoryId).containsExactly(books, other);
        var second = sellerProducts.createProduct(sellerId, request(List.of(electronics, books), null, null));
        activate(first.productId()); activate(second.productId());
        var page0 = catalog.searchProducts("Category test " + sellerId, books, null, null, null, 0, 1, "newest");
        var page1 = catalog.searchProducts("Category test " + sellerId, books, null, null, null, 1, 1, "newest");
        assertThat(page0.totalElements()).isEqualTo(2);
        assertThat(page1.totalElements()).isEqualTo(2);
        assertThat(page0.items().getFirst().productId()).isNotEqualTo(page1.items().getFirst().productId());
        assertThat(catalog.searchProducts("Category test " + sellerId, other, null, null, null, 0, 10, "newest").items())
                .extracting(CatalogDtos.ProductSummaryResponse::productId).containsExactly(first.productId());
        assertThat(catalog.getProductDetail(first.productId()).categories())
                .extracting(CatalogDtos.CategoryResponse::categoryId).containsExactly(books, other);
    }

    @Test
    void acceptsLegacyPayloadAndRejectsMissingEmptyNullOrNonpositiveIdsOverHttp() throws Exception {
        var authentication = jwt().jwt(token -> token.subject(Long.toString(sellerId)))
                .authorities(new SimpleGrantedAuthority("ROLE_SELLER"));
        http.perform(post("/api/v1/seller/products").with(authentication).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(request(null, electronics, null)))).andExpect(status().isCreated());
        for (Object selection : List.of(List.of(), List.of(0), List.of(-1), java.util.Arrays.asList(electronics, null))) {
            var body = Map.of("title", "Test", "description", "Test", "listedPrice", 250000, "condition", "GOOD", "categoryIds", selection);
            http.perform(post("/api/v1/seller/products").with(authentication).contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(body))).andExpect(status().isBadRequest());
        }
        http.perform(post("/api/v1/seller/products").with(authentication).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(request(null, null, null)))).andExpect(status().isBadRequest());
    }
}
