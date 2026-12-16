package com.oldbutgold.shop.modules.identity.application;

import com.oldbutgold.shop.modules.catalog.application.CatalogService;
import com.oldbutgold.shop.modules.catalog.application.ProductStateConflictException;
import com.oldbutgold.shop.modules.catalog.application.SellerProductService;
import com.oldbutgold.shop.modules.catalog.api.CatalogDtos;
import com.oldbutgold.shop.modules.commerce.application.CheckoutDtos.BuyNowRequest;
import com.oldbutgold.shop.modules.commerce.application.CheckoutService;
import com.oldbutgold.shop.modules.identity.api.EkycDtos.CccdDataDto;
import com.oldbutgold.shop.modules.identity.api.EkycDtos.EkycSubmitRequest;
import com.oldbutgold.shop.modules.platform.application.PublicSellerProfileService;
import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import com.oldbutgold.shop.shared.testsupport.PublicRevisionTestFixture;
import com.oldbutgold.shop.shared.testsupport.SellerIdentityTestFixture;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * TASK-0158 — Người bán phải có eKYC còn hiệu lực mới đăng và bán được tin (cũ 1 món và mới nhiều món). Hết hạn thì tin
 * tạm ẩn khỏi chợ, không mua được, không đăng tin mới; được nhắc trước 14 và 3 ngày; làm lại eKYC khi đã hết hạn không cần
 * quét khuôn mặt nhanh nhưng phải đúng CCCD đã đăng ký.
 */
@SpringBootTest
@ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@DisplayName("eKYC hết hạn: tạm ngưng bán, nhắc hạn, làm lại (TASK-0158)")
class SellerEkycExpiryPostgresTest {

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

    @Autowired private CatalogService catalog;
    @Autowired private SellerProductService listings;
    @Autowired private CheckoutService checkout;
    @Autowired private PublicSellerProfileService publicSellers;
    @Autowired private EkycWorkflowService ekyc;
    @Autowired private EkycExpiryReminderService reminders;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PlatformTransactionManager txManager;

    private long ktv;
    private long category;

    @BeforeEach
    void setUp() {
        ktv = user("KTV");
        category = jdbc.queryForObject("SELECT min(category_id) FROM og_compat.categories", Long.class);
    }

    @Test
    @DisplayName("Tin cũ 1 món: eKYC còn hạn thì bán được; hết hạn thì ẩn khỏi chợ, không mua được, không gửi duyệt tin mới")
    void expiredSellerIsSuspendedForLegacyListings() {
        long seller = user("SELLER");
        String title = "EKYC-EXP-" + UUID.randomUUID();
        long product = legacyActiveProduct(seller, title); // fixture cấp eKYC còn hạn cho Người bán
        long buyer = buyer();

        assertThat(searchIds(title)).containsExactly(product);
        assertThat(catalog.getProductDetail(product, buyer).sellerSuspended()).isFalse();
        assertThat(publicSellers.getPublicProducts(seller, 0, 20, "newest").orElseThrow().content()).hasSize(1);

        SellerIdentityTestFixture.shiftEkycExpiry(jdbc, seller, Duration.ofDays(-1));

        assertThat(searchIds(title)).isEmpty();
        assertThat(catalog.getProductDetail(product, buyer).sellerSuspended()).isTrue();
        assertThat(publicSellers.getPublicProducts(seller, 0, 20, "newest").orElseThrow().content()).isEmpty();
        assertThatThrownBy(() -> buyNow(buyer, product))
                .isInstanceOfSatisfying(RegistrationException.class, e -> {
                    assertThat(e.code()).isEqualTo("SELLER_EKYC_EXPIRED");
                    assertThat(e.status()).isEqualTo(409);
                });
        assertThat(jdbc.queryForObject("SELECT count(*) FROM og_compat.orders WHERE buyer_id = ?", Long.class, buyer)).isZero();

        long draft = draftWithMedia(seller);
        assertThatThrownBy(() -> listings.submitProduct(seller, draft))
                .isInstanceOf(ProductStateConflictException.class)
                .hasMessage(IdentityCatalogFacade.EKYC_EXPIRED_SELLER_MESSAGE);

        // Làm lại eKYC được duyệt → tin tự hiện lại, mua được.
        SellerIdentityTestFixture.verifiedEkyc(jdbc, seller, ktv);
        assertThat(searchIds(title)).containsExactly(product);
        assertThat(buyNow(buyer, product)).isPositive();
    }

    @Test
    @DisplayName("Nhắc hạn: 14 ngày, 3 ngày và đã hết hạn, mỗi mốc đúng một lần")
    void remindersAreSentOncePerThreshold() {
        long soon = user("SELLER");
        long verySoon = user("SELLER");
        long expired = user("SELLER");
        long buyerWithEkyc = user("BUYER");
        long soonProfile = SellerIdentityTestFixture.verifiedEkyc(jdbc, soon, ktv);
        long verySoonProfile = SellerIdentityTestFixture.verifiedEkyc(jdbc, verySoon, ktv);
        long expiredProfile = SellerIdentityTestFixture.verifiedEkyc(jdbc, expired, ktv);
        long buyerProfile = SellerIdentityTestFixture.verifiedEkyc(jdbc, buyerWithEkyc, ktv);
        SellerIdentityTestFixture.shiftEkycExpiry(jdbc, soon, Duration.ofDays(10));
        SellerIdentityTestFixture.shiftEkycExpiry(jdbc, verySoon, Duration.ofDays(2));
        SellerIdentityTestFixture.shiftEkycExpiry(jdbc, expired, Duration.ofDays(-2));
        SellerIdentityTestFixture.shiftEkycExpiry(jdbc, buyerWithEkyc, Duration.ofDays(2));

        reminders.scan();
        reminders.scan();

        assertThat(outbox("ekyc-expiring-14:" + soonProfile)).isEqualTo(1);
        assertThat(outbox("ekyc-expiring-3:" + soonProfile)).isZero();
        assertThat(outbox("ekyc-expiring-3:" + verySoonProfile)).isEqualTo(1);
        assertThat(outbox("ekyc-expired:" + expiredProfile)).isEqualTo(1);
        // Chỉ nhắc Người bán.
        assertThat(outbox("ekyc-expiring-3:" + buyerProfile)).isZero();

        // Làm lại eKYC → không còn nhắc cho hồ sơ cũ.
        SellerIdentityTestFixture.verifiedEkyc(jdbc, verySoon, ktv);
        reminders.scan();
        assertThat(outbox("ekyc-expired:" + verySoonProfile)).isZero();
    }

    @Test
    @DisplayName("Làm lại eKYC khi đã hết hạn: không cần quét khuôn mặt nhanh, bắt buộc đúng CCCD đã đăng ký")
    void renewalAfterExpiryRequiresSameCccd() {
        long seller = user("SELLER");
        String cccd = "0791" + String.format("%08d", Math.abs(UUID.randomUUID().getMostSignificantBits() % 100_000_000L));
        SellerIdentityTestFixture.verifiedEkyc(jdbc, seller, ktv, EkycWorkflowService.computeCccdDigest(cccd));

        // Còn hạn: làm lại phải quét khuôn mặt nhanh như trước.
        assertThat(ekyc.startOrResume(seller).state()).isEqualTo("QUICK_AUTH_REQUIRED");

        SellerIdentityTestFixture.shiftEkycExpiry(jdbc, seller, Duration.ofDays(-1));
        var status = ekyc.getStatus(seller);
        assertThat(status.referenceExpired()).isTrue();
        assertThat(status.referenceExpiresAt()).isNotNull();

        var started = ekyc.startOrResume(seller);
        assertThat(started.state()).isEqualTo("IN_PROGRESS");
        assertThat(started.revisionNo()).isEqualTo(2);

        assertThatThrownBy(() -> ekyc.submitVerification(seller, submit("012345678912")))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("đúng số CCCD đã đăng ký");
        // Đúng CCCD: qua bước kiểm CCCD, dừng ở bước kiểm ảnh (ảnh giả trong test) chứ không đòi quét khuôn mặt nhanh.
        assertThatThrownBy(() -> ekyc.submitVerification(seller, submit(cccd)))
                .hasMessageNotContaining("xác thực nhanh khuôn mặt")
                .hasMessageNotContaining("đúng số CCCD")
                .hasMessageContaining("ảnh mặt trước");
    }

    // ------------------------------------------------------------------ helpers

    private EkycSubmitRequest submit(String cccd) {
        return new EkycSubmitRequest(new CccdDataDto(cccd, "Nguyen Van Ban", "01/01/1990", "Nam", "Ha Noi", "Ha Noi"),
                "data:image/jpeg;base64,AAAA", Long.MAX_VALUE, null, null);
    }

    private List<Long> searchIds(String title) {
        return catalog.searchProductsMulti(title, null, null, null, null, 0, 48, "newest", null)
                .items().stream().map(CatalogDtos.ProductSummaryResponse::productId).toList();
    }

    private long legacyActiveProduct(long seller, String title) {
        // Sản phẩm và liên kết danh mục phải cùng một giao dịch (khóa ngoại kiểm tra lúc commit).
        long p = new TransactionTemplate(txManager).execute(status -> {
        long pid = jdbc.queryForObject("INSERT INTO og_compat.products(seller_id, category_id, title, description, listed_price, condition, status, workflow_model) "
                + "VALUES (?, ?, ?, 'TASK-0158 fixture', 150000, 'GOOD', 'ACTIVE', 'LEGACY_V14') RETURNING product_id",
                Long.class, seller, category, title);
        jdbc.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", pid, category);
        PublicRevisionTestFixture.publish(jdbc, pid);
        return pid;
        });
        SellerIdentityTestFixture.ghnAddress(jdbc, seller);
        return p;
    }

    private long draftWithMedia(long seller) {
        long p = listings.createProduct(seller, new CatalogDtos.CreateOrUpdateProductRequest(category, "Tin mới TASK-0158", "Mô tả",
                BigDecimal.valueOf(90000), "GOOD", null, null, null, null, null, false, null, List.of(category), 1)).productId();
        jdbc.update("INSERT INTO og_compat.product_media(product_id, media_type, media_url, display_order, file_size_bytes, duration_seconds) "
                + "VALUES (?, 'IMAGE', 'https://example.invalid/i.jpg', 0, 100, NULL), (?, 'VIDEO', 'https://example.invalid/v.mp4', 1, 100, 10)", p, p);
        return p;
    }

    private long buyNow(long buyer, long product) {
        long address = jdbc.queryForObject("SELECT address_id FROM og_compat.addresses WHERE user_id = ? AND deleted_at IS NULL ORDER BY address_id LIMIT 1",
                Long.class, buyer);
        return checkout.buyNow(buyer, new BuyNowRequest(product, address, null, null, null, 0L, "EKYC-EXP-" + UUID.randomUUID(), null)).orderId();
    }

    private long buyer() {
        long id = user("BUYER");
        SellerIdentityTestFixture.ghnAddress(jdbc, id);
        return id;
    }

    private long user(String role) {
        long id = jdbc.queryForObject(
                "INSERT INTO og_compat.users(email, password_hash, full_name) VALUES (?, '{noop}test-pass', 'TASK-0158 User') RETURNING user_id",
                Long.class, UUID.randomUUID() + "@ekyc-exp.test");
        jdbc.update("INSERT INTO og_compat.user_roles(user_id, role_id) SELECT ?, role_id FROM og_compat.roles WHERE role_name = ?", id, role);
        return id;
    }

    private long outbox(String eventKey) {
        UUID id = UUID.nameUUIDFromBytes(("og-listing:" + eventKey).getBytes(StandardCharsets.UTF_8));
        return jdbc.queryForObject("SELECT count(*) FROM public.outbox_events WHERE event_id = ?", Long.class, id);
    }
}
