package com.oldbutgold.shop.modules.platform.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade.Destination;
import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade.Notice;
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
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
@DisplayName("UC60 — Notification Routing PostgreSQL & HTTP Acceptance")
class Uc60NotificationRoutingPostgresTest {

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
    private NotificationService notificationService;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Autowired
    private JwtEncoder jwtEncoder;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private PlatformTransactionManager transactionManager;

    private long createUser(String email, String... roleNames) {
        String encoded = passwordEncoder.encode("Password123@");
        Long userId = jdbc.queryForObject("""
                INSERT INTO og_compat.users(email, password_hash, full_name, status, email_verified_at)
                VALUES (?, ?, ?, 'ACTIVE', CURRENT_TIMESTAMP)
                RETURNING user_id
                """, Long.class, email, encoded, email);
        assertThat(userId).isNotNull();
        for (String role : roleNames) {
            jdbc.update("""
                    INSERT INTO og_compat.user_roles(user_id, role_id)
                    SELECT ?, r.role_id FROM og_compat.roles r WHERE r.role_name = ?
                    ON CONFLICT DO NOTHING
                    """, userId, role);
        }
        return userId;
    }

    private long ensureCategory() {
        Long catId = jdbc.queryForObject("SELECT category_id FROM og_compat.categories ORDER BY category_id LIMIT 1", Long.class);
        assertThat(catId).isNotNull();
        return catId;
    }

    private long createProduct(long sellerId, long categoryId, String title, String status, boolean deleted) {
        return new TransactionTemplate(transactionManager).execute(txStatus -> {
            String effectiveStatus = deleted ? "HIDDEN" : status;
            Long productId = jdbc.queryForObject("""
                    INSERT INTO og_compat.products(
                        seller_id, category_id, title, description, listed_price, currency, condition,
                        location, status, quantity_total, quantity_held, quantity_sold, quantity_unavailable,
                        return_allowed, delivery_options, created_at, updated_at, deleted_at
                    )
                    VALUES (?, ?, ?, 'UC60 test product', ?, 'VND', 'GOOD', 'Hồ Chí Minh', ?, 1, 0, 0, 0,
                            true, '["SELF_PICKUP","CARRIER"]'::jsonb, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?)
                    RETURNING product_id
                    """, Long.class, sellerId, categoryId, title, new BigDecimal("250000"), effectiveStatus,
                    deleted ? Timestamp.from(Instant.now()) : null);
            assertThat(productId).isNotNull();
            jdbc.update("""
                    INSERT INTO og_compat.product_categories(product_id, category_id)
                    VALUES (?, ?)
                    ON CONFLICT DO NOTHING
                    """, productId, categoryId);
            return productId;
        });
    }

    private long createOrder(long buyerId, long sellerId) {
        return new TransactionTemplate(transactionManager).execute(txStatus -> {
            UUID checkoutGroupId = UUID.randomUUID();
            Long oid = jdbc.queryForObject("""
                    INSERT INTO og_compat.orders(
                        checkout_group_id, buyer_id, seller_id, shipping_recipient_name, shipping_phone_number,
                        shipping_province, shipping_district, shipping_ward, shipping_detail_address,
                        subtotal, shipping_fee, total_amount, seller_proceeds,
                        voucher_discount_amount, buyer_system_fee, seller_system_fee,
                        payment_due_at, status, workflow_model
                    ) VALUES (
                        ?, ?, ?, 'Legacy Buyer', '0912345678',
                        'HN', 'BD', 'Ward', 'Detail address',
                        100000, 20000, 120000, 100000,
                        0, 0, 0,
                        CURRENT_TIMESTAMP + INTERVAL '1 hour', 'DELIVERED', 'LEGACY_V14'
                    ) RETURNING order_id
                    """, Long.class, checkoutGroupId, buyerId, sellerId);
            assertThat(oid).isNotNull();
            return oid;
        });
    }

    private long createChatReport(long offenderId, long reporterId, long productId) {
        Long conversationId = jdbc.queryForObject("""
                INSERT INTO og_compat.conversations(
                    buyer_id, seller_id, product_id, product_title_snapshot, product_price_at_start,
                    currency, last_activity_at, status, created_at
                )
                VALUES (?, ?, ?, 'UC60 Product', 250000.00, 'VND', CURRENT_TIMESTAMP, 'ACTIVE', CURRENT_TIMESTAMP)
                RETURNING conversation_id
                """, Long.class, offenderId, reporterId, productId);
        assertThat(conversationId).isNotNull();
        Long reportId = jdbc.queryForObject("""
                INSERT INTO public.chat_moderation_reports(
                    conversation_id, offender_id, reporter_id, violation_type,
                    severity_level, status, flagged_content, context_snippet
                )
                VALUES (?, ?, ?, 'PHONE_LEAK', 'HIGH', 'PENDING', '0901234567', 'test snippet')
                RETURNING report_id
                """, Long.class, conversationId, offenderId, reporterId);
        assertThat(reportId).isNotNull();
        return reportId;
    }

    private String bearerFor(long userId, String email, List<String> roles) {
        Instant now = Instant.now();
        JwtClaimsSet claims = JwtClaimsSet.builder()
                .issuer("og-shop")
                .subject(String.valueOf(userId))
                .issuedAt(now)
                .expiresAt(now.plusSeconds(3600))
                .claim("email", email)
                .claim("roles", roles)
                .claim("cv", 0)
                .build();
        return "Bearer " + jwtEncoder.encode(JwtEncoderParameters.from(JwsHeader.with(MacAlgorithm.HS256).type("JWT").build(), claims)).getTokenValue();
    }

    private long findNotificationIdByType(String token, String type) throws Exception {
        String body = mockMvc.perform(get("/api/v1/notifications?page=0&size=50").header("Authorization", token))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        JsonNode items = objectMapper.readTree(body).get("items");
        for (JsonNode item : items) {
            if (type.equals(item.path("type").asText())) {
                return item.path("id").asLong();
            }
        }
        throw new AssertionError("Notification type not found: " + type + " in " + body);
    }

    @Test
    @DisplayName("1. Standardized enqueue -> dispatch -> list -> resolveTarget preserves typed IDs without polluting productId")
    void standardizedDestinationsAndLegacyCompatibility() throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        long buyerId = createUser("uc60-buyer-" + suffix + "@test.local", "BUYER");
        long sellerId = createUser("uc60-seller-" + suffix + "@test.local", "BUYER", "SELLER");
        long ktvId = createUser("uc60-ktv-" + suffix + "@test.local", "KTV");
        long adminId = createUser("uc60-admin-" + suffix + "@test.local", "ADMIN");

        long categoryId = ensureCategory();
        long activeProductId = createProduct(sellerId, categoryId, "UC60 Active Product " + suffix, "ACTIVE", false);
        long orderId = createOrder(buyerId, sellerId);
        long reportId = createChatReport(buyerId, sellerId, activeProductId);

        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        tx.executeWithoutResult(status -> {
            notificationService.enqueue("uc60-chat-mod-" + suffix, reportId, List.of(
                    new Notice(ktvId, "CHAT_REPORT_OPENED", "Hồ sơ kiểm duyệt chat mới",
                            "Có báo cáo vi phạm #" + reportId, Destination.KTV_CHAT_MODERATION, reportId, 1)
            ));
            notificationService.enqueue("uc60-escrow-order-" + suffix, orderId, List.of(
                    new Notice(ktvId, "ESCROW_ORDER_ALERT", "Cảnh báo tiền giữ đơn #" + orderId,
                            "Cần giám sát đơn #" + orderId, Destination.KTV_ESCROW, orderId, 1)
            ));
            notificationService.enqueue("uc60-escrow-list-" + suffix, 0L, List.of(
                    new Notice(ktvId, "ESCROW_SUMMARY", "Tổng hợp giám sát tiền giữ",
                            "Có đơn cần theo dõi trên màn giám sát", Destination.KTV_ESCROW, null, 1)
            ));
            notificationService.enqueue("uc60-product-detail-" + suffix, activeProductId, List.of(
                    new Notice(buyerId, "PRODUCT_BACK_IN_STOCK", "Sản phẩm bạn quan tâm đã mở bán",
                            "Xem chi tiết tin #" + activeProductId, Destination.PRODUCT_DETAIL, activeProductId, 1)
            ));
            notificationService.enqueue("uc60-seller-fee-" + suffix, activeProductId, List.of(
                    new Notice(sellerId, "LISTING_FEE_DUE", "Thanh toán phí đăng tin",
                            "Tin #" + activeProductId + " cần thanh toán phí để mở bán.", Destination.SELLER_LISTING, activeProductId, 1)
            ));
            notificationService.enqueue("uc60-return-order-" + suffix, orderId, List.of(
                    new Notice(buyerId, "RETURN_CASE_UPDATED", "Cập nhật yêu cầu trả hàng",
                            "Đơn #" + orderId + " có cập nhật trả hàng.", Destination.ORDER_DETAIL, orderId, 1),
                    new Notice(sellerId, "RETURN_CASE_UPDATED", "Người mua gửi yêu cầu trả hàng",
                            "Đơn #" + orderId + " có yêu cầu trả hàng.", Destination.ORDER_DETAIL, orderId, 1)
            ));
        });
        notificationService.dispatchBatch();

        // Legacy ADMIN_SYSTEM_FEES and ADMIN_BROADCAST and legacy ORDER_REVIEW_RECEIVED
        jdbc.update("""
                INSERT INTO public.notifications(
                    user_id, type, title, content, reference_type, reference_id,
                    target_data, is_read, created_at, record_type
                ) VALUES (?, 'UC50_FEE_POLICY_UPDATED', 'Cập nhật biểu phí nền tảng', 'Đã áp dụng biểu phí mới',
                    'FEE_POLICY', 77, '{"destination":"ADMIN_SYSTEM_FEES","policyId":77}'::jsonb, FALSE, CURRENT_TIMESTAMP, 'notifications')
                """, adminId);
        jdbc.update("""
                INSERT INTO public.notifications(
                    user_id, type, title, content, reference_type,
                    target_data, is_read, created_at, record_type
                ) VALUES (?, 'ADMIN_BROADCAST', 'Thông báo bảo trì hệ thống', 'Hệ thống bảo trì lúc 23:00',
                    NULL, '{"targetAudience":"ALL_USERS","priority":"NORMAL","referenceType":"BROADCAST"}'::jsonb, FALSE, CURRENT_TIMESTAMP, 'notifications')
                """, buyerId);
        jdbc.update("""
                INSERT INTO og_compat.notifications(
                    user_id, type, title, content, reference_type, reference_id,
                    is_read, created_at, target_data
                ) VALUES (?, 'ORDER_REVIEW_RECEIVED', 'Nhận đánh giá mới', 'Đơn đã được đánh giá 5 sao',
                    'ORDER', ?, FALSE, CURRENT_TIMESTAMP, '{}'::jsonb)
                """, sellerId, orderId);

        String ktvToken = bearerFor(ktvId, "uc60-ktv-" + suffix + "@test.local", List.of("KTV"));
        String buyerToken = bearerFor(buyerId, "uc60-buyer-" + suffix + "@test.local", List.of("BUYER"));
        String sellerToken = bearerFor(sellerId, "uc60-seller-" + suffix + "@test.local", List.of("BUYER", "SELLER"));
        String adminToken = bearerFor(adminId, "uc60-admin-" + suffix + "@test.local", List.of("ADMIN"));

        // Verify KTV_CHAT_MODERATION stores reportId and NEVER pollutes productId
        String ktvListJson = mockMvc.perform(get("/api/v1/notifications?page=0&size=20").header("Authorization", ktvToken))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        JsonNode ktvItems = objectMapper.readTree(ktvListJson).get("items");
        JsonNode chatModItem = null;
        JsonNode escrowOrderItem = null;
        JsonNode escrowListItem = null;
        for (JsonNode n : ktvItems) {
            switch (n.path("type").asText()) {
                case "CHAT_REPORT_OPENED" -> chatModItem = n;
                case "ESCROW_ORDER_ALERT" -> escrowOrderItem = n;
                case "ESCROW_SUMMARY" -> escrowListItem = n;
                default -> {}
            }
        }
        assertThat(chatModItem).isNotNull();
        assertThat(chatModItem.path("destination").asText()).isEqualTo("KTV_CHAT_MODERATION");
        assertThat(chatModItem.path("referenceType").asText()).isEqualTo("CHAT_REPORT");
        assertThat(chatModItem.path("reportId").asLong()).isEqualTo(reportId);
        assertThat(chatModItem.path("productId").isNull()).isTrue();

        assertThat(escrowOrderItem).isNotNull();
        assertThat(escrowOrderItem.path("destination").asText()).isEqualTo("KTV_ESCROW");
        assertThat(escrowOrderItem.path("orderId").asLong()).isEqualTo(orderId);
        assertThat(escrowOrderItem.path("productId").isNull()).isTrue();

        assertThat(escrowListItem).isNotNull();
        assertThat(escrowListItem.path("destination").asText()).isEqualTo("KTV_ESCROW");
        assertThat(escrowListItem.path("orderId").isNull()).isTrue();

        // Resolve targets for KTV
        mockMvc.perform(get("/api/v1/notifications/{id}/target", chatModItem.path("id").asLong()).header("Authorization", ktvToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ALLOWED"))
                .andExpect(jsonPath("$.targetPath").value("/ktv/chat-moderation?reportId=" + reportId));

        mockMvc.perform(get("/api/v1/notifications/{id}/target", escrowOrderItem.path("id").asLong()).header("Authorization", ktvToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ALLOWED"))
                .andExpect(jsonPath("$.targetPath").value("/ktv/escrow/orders/" + orderId));

        mockMvc.perform(get("/api/v1/notifications/{id}/target", escrowListItem.path("id").asLong()).header("Authorization", ktvToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ALLOWED"))
                .andExpect(jsonPath("$.targetPath").value("/ktv/escrow"));

        // Resolve targets for Buyer (PRODUCT_DETAIL, ORDER_DETAIL, ADMIN_BROADCAST)
        long productNotifId = findNotificationIdByType(buyerToken, "PRODUCT_BACK_IN_STOCK");
        mockMvc.perform(get("/api/v1/notifications/{id}/target", productNotifId).header("Authorization", buyerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ALLOWED"))
                .andExpect(jsonPath("$.targetPath").value("/products/" + activeProductId));

        long buyerReturnNotifId = findNotificationIdByType(buyerToken, "RETURN_CASE_UPDATED");
        mockMvc.perform(get("/api/v1/notifications/{id}/target", buyerReturnNotifId).header("Authorization", buyerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ALLOWED"))
                .andExpect(jsonPath("$.targetPath").value("/orders/" + orderId));

        long broadcastNotifId = findNotificationIdByType(buyerToken, "ADMIN_BROADCAST");
        mockMvc.perform(get("/api/v1/notifications/{id}/target", broadcastNotifId).header("Authorization", buyerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ALLOWED"))
                .andExpect(jsonPath("$.destination").value("ADMIN_BROADCAST"))
                .andExpect(jsonPath("$.targetPath").value("/notifications?notificationId=" + broadcastNotifId));

        // Resolve targets for Seller (SELLER_LISTING fee, ORDER_DETAIL seller return, legacy ORDER_REVIEW_RECEIVED)
        long sellerFeeNotifId = findNotificationIdByType(sellerToken, "LISTING_FEE_DUE");
        mockMvc.perform(get("/api/v1/notifications/{id}/target", sellerFeeNotifId).header("Authorization", sellerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ALLOWED"))
                .andExpect(jsonPath("$.targetPath").value("/seller/listings/" + activeProductId + "/review"));

        long sellerReturnNotifId = findNotificationIdByType(sellerToken, "RETURN_CASE_UPDATED");
        mockMvc.perform(get("/api/v1/notifications/{id}/target", sellerReturnNotifId).header("Authorization", sellerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ALLOWED"))
                .andExpect(jsonPath("$.targetPath").value("/seller/orders/" + orderId));

        long legacyReviewNotifId = findNotificationIdByType(sellerToken, "ORDER_REVIEW_RECEIVED");
        mockMvc.perform(get("/api/v1/notifications/{id}/target", legacyReviewNotifId).header("Authorization", sellerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ALLOWED"))
                .andExpect(jsonPath("$.targetPath").value("/seller/orders/" + orderId + "#order-reviews"));

        // Resolve legacy ADMIN_SYSTEM_FEES for Admin
        long adminFeeNotifId = findNotificationIdByType(adminToken, "UC50_FEE_POLICY_UPDATED");
        mockMvc.perform(get("/api/v1/notifications/{id}/target", adminFeeNotifId).header("Authorization", adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ALLOWED"))
                .andExpect(jsonPath("$.targetPath").value("/admin/system-fees"));
    }

    @Test
    @DisplayName("2. Cross-user isolation, exceptions (deleted/missing/unsupported/forbidden/eKYC), and zero business side effects")
    void crossUserIsolationExceptionsAndSideEffectInvariance() throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        long buyerId = createUser("uc60-iso-buyer-" + suffix + "@test.local", "BUYER");
        long otherBuyerId = createUser("uc60-iso-other-" + suffix + "@test.local", "BUYER");
        long sellerId = createUser("uc60-iso-seller-" + suffix + "@test.local", "BUYER", "SELLER");
        long ktvId = createUser("uc60-iso-ktv-" + suffix + "@test.local", "KTV");

        long categoryId = ensureCategory();
        long deletedProductId = createProduct(sellerId, categoryId, "Deleted Product " + suffix, "ACTIVE", true);
        long sellerProductId = createProduct(sellerId, categoryId, "Seller Product " + suffix, "APPROVED_AWAITING_FEE", false);
        long orderId = createOrder(buyerId, sellerId);

        // Insert notifications for exception checks
        Long deletedTargetNotifId = jdbc.queryForObject("""
                INSERT INTO public.notifications(user_id, type, title, content, reference_type, reference_id, target_data, is_read, created_at, record_type)
                VALUES (?, 'PRODUCT_DELETED', 'Tin đã bị xóa', 'Nội dung', 'PRODUCT', ?, '{"destination":"PRODUCT_DETAIL"}'::jsonb, FALSE, CURRENT_TIMESTAMP, 'notifications')
                RETURNING notification_id
                """, Long.class, buyerId, deletedProductId);

        Long missingIdNotifId = jdbc.queryForObject("""
                INSERT INTO public.notifications(user_id, type, title, content, reference_type, reference_id, target_data, is_read, created_at, record_type)
                VALUES (?, 'CHAT_REPORT_MISSING', 'Thiếu mã hồ sơ', 'Nội dung', NULL, NULL, '{"destination":"KTV_CHAT_MODERATION","referenceType":"CHAT_REPORT"}'::jsonb, FALSE, CURRENT_TIMESTAMP, 'notifications')
                RETURNING notification_id
                """, Long.class, ktvId);

        Long unsupportedNotifId = jdbc.queryForObject("""
                INSERT INTO public.notifications(user_id, type, title, content, reference_type, reference_id, target_data, is_read, created_at, record_type)
                VALUES (?, 'FUTURE_NOTICE', 'Đích mới chưa hỗ trợ', 'Nội dung', NULL, NULL, '{"destination":"FUTURE_UNSUPPORTED_SCREEN"}'::jsonb, FALSE, CURRENT_TIMESTAMP, 'notifications')
                RETURNING notification_id
                """, Long.class, buyerId);

        Long forbiddenRoleNotifId = jdbc.queryForObject("""
                INSERT INTO public.notifications(user_id, type, title, content, reference_type, reference_id, target_data, is_read, created_at, record_type)
                VALUES (?, 'ESCROW_FORBIDDEN', 'Tiền giữ KTV', 'Nội dung', 'ORDER', ?, '{"destination":"KTV_ESCROW"}'::jsonb, FALSE, CURRENT_TIMESTAMP, 'notifications')
                RETURNING notification_id
                """, Long.class, buyerId, orderId);

        Long requiresEkycNotifId = jdbc.queryForObject("""
                INSERT INTO public.notifications(user_id, type, title, content, reference_type, reference_id, target_data, is_read, created_at, record_type)
                VALUES (?, 'LISTING_FEE_DUE', 'Phí đăng tin', 'Cần eKYC Seller', 'PRODUCT', ?, '{"destination":"SELLER_LISTING"}'::jsonb, FALSE, CURRENT_TIMESTAMP, 'notifications')
                RETURNING notification_id
                """, Long.class, buyerId, sellerProductId);

        Long privateOrderNotifId = jdbc.queryForObject("""
                INSERT INTO public.notifications(user_id, type, title, content, reference_type, reference_id, target_data, is_read, created_at, record_type)
                VALUES (?, 'RETURN_UPDATE', 'Cập nhật đơn trả', 'Đơn trả của Buyer', 'ORDER', ?, '{"destination":"ORDER_DETAIL"}'::jsonb, FALSE, CURRENT_TIMESTAMP, 'notifications')
                RETURNING notification_id
                """, Long.class, buyerId, orderId);

        String buyerToken = bearerFor(buyerId, "uc60-iso-buyer-" + suffix + "@test.local", List.of("BUYER"));
        String otherToken = bearerFor(otherBuyerId, "uc60-iso-other-" + suffix + "@test.local", List.of("BUYER"));
        String ktvToken = bearerFor(ktvId, "uc60-iso-ktv-" + suffix + "@test.local", List.of("KTV"));

        // Unauthenticated -> 401
        mockMvc.perform(get("/api/v1/notifications/{id}/target", privateOrderNotifId))
                .andExpect(status().isUnauthorized());

        // Cross-user isolation: otherBuyer cannot read, markRead, or resolveTarget of buyer's notification
        mockMvc.perform(get("/api/v1/notifications/{id}/target", privateOrderNotifId).header("Authorization", otherToken))
                .andExpect(status().isNotFound());
        mockMvc.perform(post("/api/v1/notifications/{id}/read", privateOrderNotifId).header("Authorization", otherToken))
                .andExpect(status().isNotFound());

        // Exception statuses + role-aware fallbacks
        mockMvc.perform(get("/api/v1/notifications/{id}/target", deletedTargetNotifId).header("Authorization", buyerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("NOT_FOUND"))
                .andExpect(jsonPath("$.fallbackPath").value("/notifications"));

        mockMvc.perform(get("/api/v1/notifications/{id}/target", missingIdNotifId).header("Authorization", ktvToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("MISSING_REFERENCE"))
                .andExpect(jsonPath("$.fallbackPath").value("/ktv/notifications"));

        mockMvc.perform(get("/api/v1/notifications/{id}/target", unsupportedNotifId).header("Authorization", buyerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UNSUPPORTED"))
                .andExpect(jsonPath("$.fallbackPath").value("/notifications"));

        mockMvc.perform(get("/api/v1/notifications/{id}/target", forbiddenRoleNotifId).header("Authorization", buyerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("FORBIDDEN"))
                .andExpect(jsonPath("$.fallbackPath").value("/notifications"));

        mockMvc.perform(get("/api/v1/notifications/{id}/target", requiresEkycNotifId).header("Authorization", buyerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("REQUIRES_EKYC"))
                .andExpect(jsonPath("$.nextStepPath").value("/seller-verification?resumeNotificationId=" + requiresEkycNotifId))
                .andExpect(jsonPath("$.fallbackPath").value("/notifications"));

        // Side-effect invariance (BR-UC60-02): snapshot business state before & after target resolve + mark read
        String orderStatusBefore = jdbc.queryForObject("SELECT status FROM og_compat.orders WHERE order_id = ?", String.class, orderId);
        BigDecimal payableBefore = jdbc.queryForObject("SELECT total_amount FROM og_compat.orders WHERE order_id = ?", BigDecimal.class, orderId);
        String productStatusBefore = jdbc.queryForObject("SELECT status FROM og_compat.products WHERE product_id = ?", String.class, sellerProductId);
        String userStatusBefore = jdbc.queryForObject("SELECT status FROM og_compat.users WHERE user_id = ?", String.class, buyerId);
        Boolean readBefore = jdbc.queryForObject("SELECT is_read FROM public.notifications WHERE notification_id = ?", Boolean.class, privateOrderNotifId);
        assertThat(readBefore).isFalse();

        mockMvc.perform(get("/api/v1/notifications/{id}/target", privateOrderNotifId).header("Authorization", buyerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ALLOWED"))
                .andExpect(jsonPath("$.targetPath").value("/orders/" + orderId));

        mockMvc.perform(post("/api/v1/notifications/{id}/read", privateOrderNotifId).header("Authorization", buyerToken))
                .andExpect(status().isNoContent());

        String orderStatusAfter = jdbc.queryForObject("SELECT status FROM og_compat.orders WHERE order_id = ?", String.class, orderId);
        BigDecimal payableAfter = jdbc.queryForObject("SELECT total_amount FROM og_compat.orders WHERE order_id = ?", BigDecimal.class, orderId);
        String productStatusAfter = jdbc.queryForObject("SELECT status FROM og_compat.products WHERE product_id = ?", String.class, sellerProductId);
        String userStatusAfter = jdbc.queryForObject("SELECT status FROM og_compat.users WHERE user_id = ?", String.class, buyerId);
        Boolean readAfter = jdbc.queryForObject("SELECT is_read FROM public.notifications WHERE notification_id = ?", Boolean.class, privateOrderNotifId);

        assertThat(readAfter).isTrue();
        assertThat(orderStatusAfter).isEqualTo(orderStatusBefore);
        assertThat(payableAfter).isEqualByComparingTo(payableBefore);
        assertThat(productStatusAfter).isEqualTo(productStatusBefore);
        assertThat(userStatusAfter).isEqualTo(userStatusBefore);
    }

    @Test
    @DisplayName("3. Permission parity with target APIs: ADMIN-only KTV_ESCROW -> FORBIDDEN/403; PRODUCT_DETAIL mirrors hidden, deleted, and V71 PURCHASE/ALL blocks")
    void targetPermissionParityWithEscrowAndCatalogApis() throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        long adminOnlyId = createUser("uc60-admin-only-" + suffix + "@test.local", "ADMIN");
        long buyerId = createUser("uc60-parity-buyer-" + suffix + "@test.local", "BUYER");
        long sellerId = createUser("uc60-parity-seller-" + suffix + "@test.local", "BUYER", "SELLER");
        long blockedSellerId = createUser("uc60-parity-blocked-" + suffix + "@test.local", "BUYER", "SELLER");
        long categoryId = ensureCategory();

        long orderId = createOrder(buyerId, sellerId);
        long hiddenProductId = createProduct(sellerId, categoryId, "Hidden Product " + suffix, "HIDDEN", false);
        long blockedProductId = createProduct(blockedSellerId, categoryId, "Blocked Product " + suffix, "ACTIVE", false);

        // V71 bidirectional block (seller blocks buyer with PURCHASE scope)
        jdbc.update("""
                INSERT INTO public.seller_buyer_blocks(seller_id, buyer_id, block_scope, reason, blocked_at)
                VALUES (?, ?, 'PURCHASE', 'UC60 parity test block', CURRENT_TIMESTAMP)
                """, blockedSellerId, buyerId);

        Long adminEscrowNotifId = jdbc.queryForObject("""
                INSERT INTO public.notifications(user_id, type, title, content, reference_type, reference_id, target_data, is_read, created_at, record_type)
                VALUES (?, 'ESCROW_ORDER_ALERT', 'Tiền giữ cho Admin', 'Kiểm tra quyền', 'ORDER', ?, '{"destination":"KTV_ESCROW"}'::jsonb, FALSE, CURRENT_TIMESTAMP, 'notifications')
                RETURNING notification_id
                """, Long.class, adminOnlyId, orderId);

        Long sellerHiddenProductNotifId = jdbc.queryForObject("""
                INSERT INTO public.notifications(user_id, type, title, content, reference_type, reference_id, target_data, is_read, created_at, record_type)
                VALUES (?, 'PRODUCT_NOTICE', 'Tin ẩn', 'Tin đang ẩn', 'PRODUCT', ?, '{"destination":"PRODUCT_DETAIL"}'::jsonb, FALSE, CURRENT_TIMESTAMP, 'notifications')
                RETURNING notification_id
                """, Long.class, sellerId, hiddenProductId);

        Long buyerBlockedProductNotifId = jdbc.queryForObject("""
                INSERT INTO public.notifications(user_id, type, title, content, reference_type, reference_id, target_data, is_read, created_at, record_type)
                VALUES (?, 'PRODUCT_NOTICE', 'Tin bị chặn V71', 'Tin của seller chặn mua', 'PRODUCT', ?, '{"destination":"PRODUCT_DETAIL"}'::jsonb, FALSE, CURRENT_TIMESTAMP, 'notifications')
                RETURNING notification_id
                """, Long.class, buyerId, blockedProductId);

        String adminToken = bearerFor(adminOnlyId, "uc60-admin-only-" + suffix + "@test.local", List.of("ADMIN"));
        String sellerToken = bearerFor(sellerId, "uc60-parity-seller-" + suffix + "@test.local", List.of("BUYER", "SELLER"));
        String buyerToken = bearerFor(buyerId, "uc60-parity-buyer-" + suffix + "@test.local", List.of("BUYER"));

        // ADMIN-only: resolve KTV_ESCROW -> FORBIDDEN + /admin/notifications fallback, matching GET /api/v1/ktv/escrow -> 403
        mockMvc.perform(get("/api/v1/notifications/{id}/target", adminEscrowNotifId).header("Authorization", adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("FORBIDDEN"))
                .andExpect(jsonPath("$.fallbackPath").value("/admin/notifications"));
        mockMvc.perform(get("/api/v1/ktv/escrow").header("Authorization", adminToken))
                .andExpect(status().isForbidden());

        // Hidden product: resolve PRODUCT_DETAIL -> NOT_FOUND even for owner seller, matching GET /api/v1/products/{id} -> 404
        mockMvc.perform(get("/api/v1/notifications/{id}/target", sellerHiddenProductNotifId).header("Authorization", sellerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("NOT_FOUND"))
                .andExpect(jsonPath("$.fallbackPath").value("/notifications"));
        mockMvc.perform(get("/api/v1/products/{id}", hiddenProductId).header("Authorization", sellerToken))
                .andExpect(status().isNotFound());

        // V71 PURCHASE block: resolve PRODUCT_DETAIL -> NOT_FOUND, matching GET /api/v1/products/{id} -> 404
        mockMvc.perform(get("/api/v1/notifications/{id}/target", buyerBlockedProductNotifId).header("Authorization", buyerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("NOT_FOUND"))
                .andExpect(jsonPath("$.fallbackPath").value("/notifications"));
        mockMvc.perform(get("/api/v1/products/{id}", blockedProductId).header("Authorization", buyerToken))
                .andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("4. Broadcast detail by notificationId across pages (outside page 0) with recipient authorization")
    void broadcastDetailAcrossPagesAndRecipientIsolation() throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        long buyerId = createUser("uc60-bc-buyer-" + suffix + "@test.local", "BUYER");
        long otherBuyerId = createUser("uc60-bc-other-" + suffix + "@test.local", "BUYER");

        Long oldBroadcastId = jdbc.queryForObject("""
                INSERT INTO public.notifications(user_id, type, title, content, reference_type, target_data, is_read, created_at, record_type)
                VALUES (?, 'ADMIN_BROADCAST', 'Broadcast trang 2', 'Nội dung broadcast nằm ngoài trang đầu', NULL,
                        '{"destination":"ADMIN_BROADCAST","referenceType":"BROADCAST"}'::jsonb, FALSE, CURRENT_TIMESTAMP - INTERVAL '2 days', 'notifications')
                RETURNING notification_id
                """, Long.class, buyerId);

        for (int i = 0; i < 22; i++) {
            jdbc.update("""
                    INSERT INTO public.notifications(user_id, type, title, content, reference_type, target_data, is_read, created_at, record_type)
                    VALUES (?, 'INFO_FILLER', ?, 'Filler', NULL, '{}'::jsonb, FALSE, CURRENT_TIMESTAMP - (? * INTERVAL '1 minute'), 'notifications')
                    """, buyerId, "Filler #" + i, i);
        }

        String buyerToken = bearerFor(buyerId, "uc60-bc-buyer-" + suffix + "@test.local", List.of("BUYER"));
        String otherToken = bearerFor(otherBuyerId, "uc60-bc-other-" + suffix + "@test.local", List.of("BUYER"));

        // Confirm oldBroadcastId is NOT in page 0 (size 20)
        String page0 = mockMvc.perform(get("/api/v1/notifications?page=0&size=20").header("Authorization", buyerToken))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertThat(page0).doesNotContain("Broadcast trang 2");

        // Recipient can still fetch full detail directly by ID
        mockMvc.perform(get("/api/v1/notifications/{id}", oldBroadcastId).header("Authorization", buyerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(oldBroadcastId))
                .andExpect(jsonPath("$.destination").value("ADMIN_BROADCAST"))
                .andExpect(jsonPath("$.content").value("Nội dung broadcast nằm ngoài trang đầu"));

        // Another user gets 404; unauthenticated gets 401
        mockMvc.perform(get("/api/v1/notifications/{id}", oldBroadcastId).header("Authorization", otherToken))
                .andExpect(status().isNotFound());
        mockMvc.perform(get("/api/v1/notifications/{id}", oldBroadcastId))
                .andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("5. Expired >72h return notification still opens order, while POST return-request fails with 400 ILLEGAL_STATE and creates 0 cases")
    void expiredReturnNotificationOpensOrderButBlocksReturnRequest() throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        long buyerId = createUser("uc60-ret-buyer-" + suffix + "@test.local", "BUYER");
        long sellerId = createUser("uc60-ret-seller-" + suffix + "@test.local", "BUYER", "SELLER");

        Long expiredOrderId = new TransactionTemplate(transactionManager).execute(txStatus ->
                jdbc.queryForObject("""
                        INSERT INTO og_compat.orders(
                            checkout_group_id, buyer_id, seller_id, shipping_recipient_name, shipping_phone_number,
                            shipping_province, shipping_district, shipping_ward, shipping_detail_address,
                            subtotal, shipping_fee, total_amount, seller_proceeds,
                            voucher_discount_amount, buyer_system_fee, seller_system_fee,
                            payment_due_at, status, workflow_model, return_allowed, valid_delivered_at, return_due_at
                        ) VALUES (
                            ?, ?, ?, 'Buyer Expired', '0912345678',
                            'HN', 'BD', 'Ward', 'Detail address',
                            100000, 20000, 120000, 100000,
                            0, 0, 0,
                            CURRENT_TIMESTAMP + INTERVAL '1 hour', 'DELIVERED', 'LEGACY_V14', true,
                            CURRENT_TIMESTAMP - INTERVAL '10 days', CURRENT_TIMESTAMP - INTERVAL '7 days'
                        ) RETURNING order_id
                        """, Long.class, UUID.randomUUID(), buyerId, sellerId)
        );
        assertThat(expiredOrderId).isNotNull();

        Long returnNotifId = jdbc.queryForObject("""
                INSERT INTO public.notifications(user_id, type, title, content, reference_type, reference_id, target_data, is_read, created_at, record_type)
                VALUES (?, 'UC48_RETURN_DEADLINE_REMINDER', 'Nhắc hạn trả hàng đã quá 72h', 'Đơn đã quá hạn trả', 'ORDER', ?,
                        jsonb_build_object('destination','ORDER_DETAIL','orderId',?), FALSE, CURRENT_TIMESTAMP, 'notifications')
                RETURNING notification_id
                """, Long.class, buyerId, expiredOrderId, expiredOrderId);

        String buyerToken = bearerFor(buyerId, "uc60-ret-buyer-" + suffix + "@test.local", List.of("BUYER"));

        // Notification still resolves ALLOWED -> /orders/{expiredOrderId}
        mockMvc.perform(get("/api/v1/notifications/{id}/target", returnNotifId).header("Authorization", buyerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ALLOWED"))
                .andExpect(jsonPath("$.targetPath").value("/orders/" + expiredOrderId));

        // Submitting a valid return request after 72h MUST fail with 400 ILLEGAL_STATE
        String validReturnPayload = """
                {
                  "reasonCode": "DAMAGED_OR_DEFECTIVE",
                  "detail": "Kiểm chứng chặn trả hàng quá hạn 72 giờ từ thông báo cũ",
                  "evidenceList": [],
                  "commandKey": "UC60-EXPIRED-%s"
                }
                """.formatted(suffix);
        mockMvc.perform(post("/api/v1/commerce/orders/{orderId}/return-request", expiredOrderId)
                        .header("Authorization", buyerToken)
                        .contentType(org.springframework.http.MediaType.APPLICATION_JSON)
                        .content(validReturnPayload))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("ILLEGAL_STATE"));

        Integer casesCount = jdbc.queryForObject(
                "SELECT count(*) FROM og_compat.cases WHERE order_id = ?",
                Integer.class,
                expiredOrderId
        );
        assertThat(casesCount).isEqualTo(0);
    }
}
