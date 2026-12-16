package com.oldbutgold.shop.modules.catalog.application;

import com.oldbutgold.shop.modules.catalog.api.CatalogDtos;
import com.oldbutgold.shop.modules.commerce.application.CheckoutDtos.BuyNowRequest;
import com.oldbutgold.shop.modules.commerce.application.CheckoutService;
import com.oldbutgold.shop.modules.commerce.application.OrderManagementService;
import com.oldbutgold.shop.modules.identity.api.SellerSettingsDtos.UpdateSellerSettingsRequest;
import com.oldbutgold.shop.modules.identity.application.SellerSettingsService;
import com.oldbutgold.shop.modules.payment.application.PaymentDtos.ProcessMockPaymentRequest;
import com.oldbutgold.shop.modules.payment.application.PaymentService;
import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import com.oldbutgold.shop.shared.testsupport.SellerIdentityTestFixture;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * TASK-0156 — UC15 số lượng: tin mới bán theo nhiều món qua duyệt tay (V78), hồ sơ Người bán lập từ eKYC đã duyệt,
 * phí đăng theo giá × số lượng, bán từng phần, đổi số lượng qua sửa tin + duyệt lại. Chạy trên PostgreSQL thật để mọi
 * trigger (chốt mở bán, giữ hàng, quyết định hồ sơ Người bán) đều được kiểm.
 */
@SpringBootTest
@ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@DisplayName("UC15 số lượng khi đăng tin (TASK-0156)")
class Uc15ListingQuantityPostgresTest {

    @DynamicPropertySource
    static void configureProperties(DynamicPropertyRegistry registry) {
        String url = PostgresTestSafetyGuard.resolveAndAssertSafeFromEnv("OGSHOP_TEST_DB_URL");
        registry.add("spring.datasource.url", () -> url);
        registry.add("spring.datasource.username", () -> System.getenv("OGSHOP_TEST_DB_USER"));
        registry.add("spring.datasource.password", () -> System.getenv("OGSHOP_TEST_DB_PASSWORD"));
        registry.add("spring.datasource.hikari.connection-init-sql", () -> "SET search_path TO og_compat,public");
        registry.add("spring.flyway.enabled", PostgresTestSafetyGuard::isFlywayOptInEnabled);
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
        registry.add("app.scheduling.order-expiry.enabled", () -> "false");
    }

    @Autowired private SellerProductService listings;
    @Autowired private ListingWorkflowService workflow;
    @Autowired private CheckoutService checkoutService;
    @Autowired private PaymentService paymentService;
    @Autowired private OrderManagementService orders;
    @Autowired private SellerSettingsService sellerSettings;
    @Autowired private JdbcTemplate jdbc;

    private long ktv;
    private long category;

    @BeforeEach
    void setUp() {
        ktv = user("KTV");
        category = jdbc.queryForObject("SELECT min(category_id) FROM og_compat.categories", Long.class);
    }

    @Test
    @DisplayName("Người bán cũ: gửi tin 3 món lập hồ sơ từ eKYC; phí theo tổng giá; mua 2 + 1 món thì hết hàng")
    void legacySellerListsThreeItemsAndSellsThemPartially() {
        long seller = user("SELLER");
        SellerIdentityTestFixture.readyLegacySeller(jdbc, seller, ktv);
        assertThat(count("SELECT count(*) FROM og_compat.seller_profiles WHERE user_id = ?", seller)).isZero();

        long product = pending(seller, 80_000, 3);

        Map<String, Object> profile = jdbc.queryForMap(
                "SELECT s.state, d.reviewed_by, d.reason FROM og_compat.seller_profiles s "
                        + "JOIN og_compat.seller_profile_decisions d ON d.seller_profile_id = s.seller_profile_id AND d.revision_no = s.revision_no "
                        + "WHERE s.user_id = ?", seller);
        assertThat(profile.get("state")).isEqualTo("APPROVED");
        assertThat(((Number) profile.get("reviewed_by")).longValue()).isEqualTo(ktv);
        assertThat((String) profile.get("reason")).contains("eKYC");

        approve(product);
        var fee = workflow.getFee(seller, product);
        assertThat(fee.quantity()).isEqualTo(3);
        assertThat(fee.listedTotal()).isEqualByComparingTo("240000");
        assertThat(fee.amountDue()).isEqualByComparingTo("24000");
        pay(seller, product);
        assertThat(status(product)).isEqualTo("ACTIVE");
        assertThat(jdbc.queryForObject("SELECT workflow_model FROM og_compat.products WHERE product_id = ?", String.class, product))
                .isEqualTo("UC83");

        long buyerA = buyer();
        long orderA = buyNow(buyerA, product, 2);
        Map<String, Object> item = jdbc.queryForMap(
                "SELECT quantity, agreed_price, buyer_line_total FROM og_compat.order_items WHERE order_id = ?", orderA);
        assertThat(((Number) item.get("quantity")).intValue()).isEqualTo(2);
        assertThat((BigDecimal) item.get("agreed_price")).isEqualByComparingTo("80000");
        assertThat((BigDecimal) item.get("buyer_line_total")).isEqualByComparingTo("160000");
        assertThat(quantities(product)).containsExactly(3, 2, 0, 1);
        assertThat(status(product)).isEqualTo("ACTIVE"); // bán một phần không phải hết hàng (BR-UC36-03)

        // Không mua quá số còn lại.
        long buyerB = buyer();
        assertThatThrownBy(() -> buyNow(buyerB, product, 2))
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> {
                    assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(e.getReason()).contains("Chỉ còn 1 món");
                });

        paymentService.processMockPayment(buyerA, new ProcessMockPaymentRequest(orderA, "BANK_TRANSFER_MOCK", true));
        orders.confirmSellerOrder(seller, orderA);
        assertThat(quantities(product)).containsExactly(3, 0, 2, 1);
        assertThat(status(product)).isEqualTo("ACTIVE");

        long orderB = buyNow(buyerB, product, 1);
        paymentService.processMockPayment(buyerB, new ProcessMockPaymentRequest(orderB, "BANK_TRANSFER_MOCK", true));
        orders.confirmSellerOrder(seller, orderB);
        assertThat(quantities(product)).containsExactly(3, 0, 3, 0);
        assertThat(status(product)).isEqualTo("SOLD");
    }

    @Test
    @DisplayName("Thiếu tài khoản ngân hàng → gửi tin bị chặn kèm lời nhắc; lưu cài đặt gian hàng đủ thì lập hồ sơ")
    void missingBankBlocksSubmitUntilSettingsComplete() {
        long seller = user("SELLER");
        SellerIdentityTestFixture.verifiedEkyc(jdbc, seller, ktv);
        long pickup = SellerIdentityTestFixture.ghnAddress(jdbc, seller);

        long product = draftWithMedia(seller, 50_000, 2);
        assertThatThrownBy(() -> listings.submitProduct(seller, product))
                .isInstanceOf(ProductStateConflictException.class)
                .hasMessageContaining("tài khoản ngân hàng");
        assertThat(status(product)).isEqualTo("DRAFT");
        assertThat(count("SELECT count(*) FROM og_compat.seller_profile_decisions d JOIN og_compat.seller_profiles s "
                + "ON s.seller_profile_id = d.seller_profile_id WHERE s.user_id = ?", seller)).isZero();

        // Lưu cài đặt khi chưa có ngân hàng: không lỗi, chưa lập hồ sơ.
        sellerSettings.updateSettings(seller, new UpdateSellerSettingsRequest("Shop UC15", pickup, pickup));
        assertThat(profileState(seller)).isNotEqualTo("APPROVED");

        SellerIdentityTestFixture.bankAccount(jdbc, seller);
        sellerSettings.updateSettings(seller, new UpdateSellerSettingsRequest("Shop UC15", pickup, pickup));
        assertThat(profileState(seller)).isEqualTo("APPROVED");

        listings.submitProduct(seller, product);
        assertThat(status(product)).isEqualTo("PENDING");
        // Gửi tin lần nữa không tạo thêm quyết định hồ sơ.
        assertThat(count("SELECT count(*) FROM og_compat.seller_profile_decisions d JOIN og_compat.seller_profiles s "
                + "ON s.seller_profile_id = d.seller_profile_id WHERE s.user_id = ?", seller)).isEqualTo(1);
    }

    @Test
    @DisplayName("Đổi số lượng: không giảm dưới số đang giữ; tăng thì duyệt lại và chỉ thu phần phí chênh")
    void quantityChangesGoThroughReviewAndChargeOnlyTheDifference() {
        long seller = user("SELLER");
        SellerIdentityTestFixture.readyLegacySeller(jdbc, seller, ktv);
        long product = pending(seller, 80_000, 3);
        approve(product);
        pay(seller, product);
        buyNow(buyer(), product, 2);

        assertThatThrownBy(() -> listings.updateProduct(seller, product, content(80_000, 1, version(product))))
                .isInstanceOf(ProductStateConflictException.class)
                .hasMessageContaining("2 món");
        assertThat(quantities(product)).containsExactly(3, 2, 0, 1);

        listings.updateProduct(seller, product, content(80_000, 5, version(product)));
        assertThat(status(product)).isEqualTo("HIDDEN");
        assertThat(quantities(product)).containsExactly(5, 2, 0, 3); // giữ hàng của đơn đang chờ không bị ghi đè
        listings.submitProduct(seller, product);
        approve(product);
        var fee = workflow.getFee(seller, product);
        assertThat(fee.listedTotal()).isEqualByComparingTo("400000");
        assertThat(fee.amountDue()).isEqualByComparingTo("16000"); // 40.000 − 24.000 đã đóng
        pay(seller, product);
        assertThat(status(product)).isEqualTo("ACTIVE");
    }

    @Test
    @DisplayName("Tin cũ chỉ bán 1 món; mua ngay quá 1 món bị từ chối")
    void legacyListingStaysSingleItem() {
        long seller = user("SELLER");
        SellerIdentityTestFixture.readyLegacySeller(jdbc, seller, ktv);
        long product = draftWithMedia(seller, 60_000, 1);
        jdbc.update("UPDATE og_compat.products SET workflow_model = 'LEGACY_V14', delivery_options = NULL WHERE product_id = ?", product);

        assertThatThrownBy(() -> listings.updateProduct(seller, product, content(60_000, 2, version(product))))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("chỉ bán 1 món");
        listings.updateProduct(seller, product, content(70_000, 1, version(product)));
        assertThat(quantities(product).getFirst()).isEqualTo(1);
    }

    @Test
    @DisplayName("Hai Người mua tranh món cuối cùng: chỉ một người giữ được")
    void lastItemRaceHasOneWinner() throws Exception {
        long seller = user("SELLER");
        SellerIdentityTestFixture.readyLegacySeller(jdbc, seller, ktv);
        long product = pending(seller, 90_000, 1);
        approve(product);
        pay(seller, product);
        long buyerA = buyer();
        long buyerB = buyer();

        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch start = new CountDownLatch(1);
        List<Future<Object>> futures = new ArrayList<>();
        for (long b : new long[]{buyerA, buyerB}) {
            futures.add(pool.submit(() -> {
                start.await();
                try {
                    return buyNow(b, product, 1);
                } catch (RuntimeException e) {
                    return e;
                }
            }));
        }
        start.countDown();
        List<Object> results = new ArrayList<>();
        for (Future<Object> f : futures) results.add(f.get(60, TimeUnit.SECONDS));
        pool.shutdown();

        assertThat(results.stream().filter(r -> r instanceof Long).count()).isEqualTo(1);
        assertThat(quantities(product)).containsExactly(1, 1, 0, 0);
        assertThat(count("SELECT count(*) FROM og_compat.inventory_reservations WHERE product_id = ?", product)).isEqualTo(1);
    }

    // ------------------------------------------------------------------ helpers

    private CatalogDtos.CreateOrUpdateProductRequest content(int price, int quantity, Long version) {
        return new CatalogDtos.CreateOrUpdateProductRequest(category, "Bộ ly thủy tinh cổ", "Mô tả thật", BigDecimal.valueOf(price),
                "GOOD", "2 năm", "Không", "Không", "Hộp", "TP. Hồ Chí Minh", false, version, List.of(category), quantity);
    }

    private long draftWithMedia(long seller, int price, int quantity) {
        long p = listings.createProduct(seller, content(price, quantity, null)).productId();
        jdbc.update("INSERT INTO og_compat.product_media(product_id, media_type, media_url, display_order, file_size_bytes, duration_seconds) "
                + "VALUES (?, 'IMAGE', 'https://example.invalid/image.jpg', 0, 100, NULL), "
                + "(?, 'VIDEO', 'https://example.invalid/video.mp4', 1, 100, 10)", p, p);
        return p;
    }

    private long pending(long seller, int price, int quantity) {
        long p = draftWithMedia(seller, price, quantity);
        listings.submitProduct(seller, p);
        return p;
    }

    private void approve(long product) {
        listings.approveProduct(ktv, product, version(product), UUID.randomUUID().toString());
    }

    private void pay(long seller, long product) {
        var fee = workflow.getFee(seller, product);
        workflow.payMock(seller, product, fee.chargeId(), fee.version(), UUID.randomUUID().toString());
    }

    private long buyNow(long buyer, long product, int quantity) {
        long address = jdbc.queryForObject(
                "SELECT address_id FROM og_compat.addresses WHERE user_id = ? AND deleted_at IS NULL ORDER BY address_id LIMIT 1",
                Long.class, buyer);
        return checkoutService.buyNow(buyer, new BuyNowRequest(product, address, null, null, null, 0L,
                "UC15-" + UUID.randomUUID(), null, quantity)).orderId();
    }

    private long buyer() {
        long id = user("BUYER");
        SellerIdentityTestFixture.ghnAddress(jdbc, id);
        return id;
    }

    private long user(String role) {
        long id = jdbc.queryForObject(
                "INSERT INTO og_compat.users(email, password_hash, full_name) VALUES (?, '{noop}test-pass', 'UC15 User') RETURNING user_id",
                Long.class, UUID.randomUUID() + "@uc15.test");
        jdbc.update("INSERT INTO og_compat.user_roles(user_id, role_id) SELECT ?, role_id FROM og_compat.roles WHERE role_name = ?", id, role);
        return id;
    }

    private long version(long product) {
        return jdbc.queryForObject("SELECT version FROM og_compat.products WHERE product_id = ?", Long.class, product);
    }

    private String status(long product) {
        return jdbc.queryForObject("SELECT status FROM og_compat.products WHERE product_id = ?", String.class, product);
    }

    private String profileState(long userId) {
        return jdbc.queryForList("SELECT state FROM og_compat.seller_profiles WHERE user_id = ?", String.class, userId)
                .stream().findFirst().orElse(null);
    }

    /** [total, held, sold, available] */
    private List<Integer> quantities(long product) {
        Map<String, Object> r = jdbc.queryForMap(
                "SELECT quantity_total, quantity_held, quantity_sold, quantity_available FROM og_compat.products WHERE product_id = ?", product);
        return List.of(((Number) r.get("quantity_total")).intValue(), ((Number) r.get("quantity_held")).intValue(),
                ((Number) r.get("quantity_sold")).intValue(), ((Number) r.get("quantity_available")).intValue());
    }

    private long count(String sql, Object... args) {
        return jdbc.queryForObject(sql, Long.class, args);
    }
}
