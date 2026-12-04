package com.oldbutgold.shop.modules.commerce.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.catalog.application.CatalogCommerceFacade;
import com.oldbutgold.shop.modules.catalog.application.SellerProductService;
import com.oldbutgold.shop.modules.commerce.api.CartDtos.AddCartItemRequest;
import com.oldbutgold.shop.modules.commerce.application.GroupCheckoutDtos.*;
import com.oldbutgold.shop.modules.communication.api.ChatDtos;
import com.oldbutgold.shop.modules.communication.application.ChatService;
import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
class Uc36CartUnavailableNotificationsPostgresTest {

    @DynamicPropertySource
    static void configureProperties(DynamicPropertyRegistry registry) {
        String url = PostgresTestSafetyGuard.resolveAndAssertSafeFromEnv("OGSHOP_TEST_DB_URL");
        registry.add("spring.datasource.url", () -> url);
        registry.add("spring.datasource.username", () -> System.getenv("OGSHOP_TEST_DB_USER"));
        registry.add("spring.datasource.password", () -> System.getenv("OGSHOP_TEST_DB_PASSWORD"));
        registry.add("spring.datasource.hikari.connection-init-sql", () -> "SET search_path TO og_compat,public");
        registry.add("spring.flyway.enabled", PostgresTestSafetyGuard::isFlywayOptInEnabled);
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
        registry.add("app.reward.canonical-policy-code", () -> "REWARD_CHECKOUT_STANDARD");
        registry.add("app.reward.max-redemption-percentage", () -> "100");
        registry.add("app.reward.cap-po-approved", () -> "true");
    }

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private ObjectMapper json;
    @Autowired private CartService cartService;
    @Autowired private GroupCheckoutService groupCheckoutService;
    @Autowired private CatalogCommerceFacade catalogCommerceFacade;
    @Autowired private SellerProductService sellerProductService;
    @Autowired private ChatService chatService;
    @Autowired private CartAvailabilityNotificationFacade cartAvailabilityNotifications;
    @Autowired private PlatformTransactionManager txManager;

    private long buyerA;
    private long buyerB;
    private long buyerC;
    private long buyerD;
    private long sellerId;
    private long ktvId;
    private long catId;

    @BeforeEach
    void setUp() {
        String s = UUID.randomUUID().toString().substring(0, 8);
        buyerA = createUser("uc36.ba." + s + "@test.local", "UC36 Buyer A", List.of("BUYER"));
        buyerB = createUser("uc36.bb." + s + "@test.local", "UC36 Buyer B", List.of("BUYER"));
        buyerC = createUser("uc36.bc." + s + "@test.local", "UC36 Buyer C", List.of("BUYER"));
        buyerD = createUser("uc36.bd." + s + "@test.local", "UC36 Buyer D", List.of("BUYER"));
        sellerId = createUser("uc36.sel." + s + "@test.local", "UC36 Seller", List.of("BUYER", "SELLER"));
        ktvId = createUser("uc36.ktv." + s + "@test.local", "UC36 KTV", List.of("KTV"));
        catId = jdbc.queryForObject("SELECT category_id FROM public.categories ORDER BY category_id ASC LIMIT 1", Long.class);
    }

    @Test
    @DisplayName("UC36-1: Real checkout depleting stock notifies active cart owners (A & B), not non-holder C, preserves cart, and resolves UC60 ALLOWED")
    void checkoutDepletesStockNotifiesCartHoldersAndResolvesAllowed() throws Exception {
        long pid = createPublicUc83Product(sellerId, "UC36 Vintage Watch", new BigDecimal("200000"), 1, true);
        cartService.addItem(buyerA, new AddCartItemRequest(pid, 1, "uc36-add-a-" + pid));
        cartService.addItem(buyerB, new AddCartItemRequest(pid, 1, "uc36-add-b-" + pid));
        creditBuyerCoins(buyerD, 500_000L);

        // Buyer D checks out the last unit via real GroupCheckoutService
        GroupCheckoutRequest req = new GroupCheckoutRequest(
            "uc36-chk-" + UUID.randomUUID(),
            new ShippingAddressDto("UC36 Buyer D", "0901234567", "TP.HCM", "Q1", "Ben Nghe", "123 Nguyen Trai"),
            "SELF_PICKUP",
            null,
            "VNPAY",
            null,
            200_000L,
            List.of(new GroupCheckoutItemRequest(pid, 1, null, true, new BigDecimal("200000")))
        );
        GroupCheckoutResponse checkoutRes = groupCheckoutService.checkout(buyerD, req);
        assertThat(checkoutRes.orders()).hasSize(1);

        // Buyer A and B each get 1 UC36 notification; Buyer C gets 0
        List<Long> notifsA = findUc36NotificationIds(buyerA, pid);
        List<Long> notifsB = findUc36NotificationIds(buyerB, pid);
        List<Long> notifsC = findUc36NotificationIds(buyerC, pid);
        assertThat(notifsA).hasSize(1);
        assertThat(notifsB).hasSize(1);
        assertThat(notifsC).isEmpty();

        // Cart items are NOT auto-deleted
        assertThat(cartService.getCart(buyerA).items()).extracting(i -> i.productId()).containsExactly(pid);
        assertThat(cartService.getCart(buyerB).items()).extracting(i -> i.productId()).containsExactly(pid);

        // HTTP auth & UC60 target resolution
        long notifAId = notifsA.get(0);
        mvc.perform(get("/api/v1/notifications").with(auth(buyerA, "BUYER")))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.items[0].id").value(notifAId))
            .andExpect(jsonPath("$.items[0].destination").value("CART_ITEM"))
            .andExpect(jsonPath("$.items[0].productId").value(pid));

        // Cross-account access by Buyer B to Buyer A's notification -> 404
        mvc.perform(get("/api/v1/notifications/" + notifAId + "/target").with(auth(buyerB, "BUYER")))
            .andExpect(status().isNotFound());
        mvc.perform(post("/api/v1/notifications/" + notifAId + "/read").with(auth(buyerB, "BUYER")))
            .andExpect(status().isNotFound());

        // UC60 target for viewable out-of-stock/sold item -> ALLOWED to /cart?highlightProductId={pid}
        mvc.perform(get("/api/v1/notifications/" + notifAId + "/target").with(auth(buyerA, "BUYER")))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("ALLOWED"))
            .andExpect(jsonPath("$.destination").value("CART_ITEM"))
            .andExpect(jsonPath("$.targetPath").value("/cart?highlightProductId=" + pid));

        // Mark read by owner succeeds (204) and marks is_read = true
        mvc.perform(post("/api/v1/notifications/" + notifAId + "/read").with(auth(buyerA, "BUYER")))
            .andExpect(status().isNoContent());
        Boolean readAfterOwnerMark = jdbc.queryForObject(
            "SELECT is_read FROM public.notifications WHERE notification_id = ?", Boolean.class, notifAId
        );
        assertThat(readAfterOwnerMark).isTrue();
    }

    @Test
    @DisplayName("UC36-2: RESERVED_HELD emits notification, re-available on release advances episode, re-held notifies again")
    void reservedHeldAndReavailableEpisodeCycle() throws Exception {
        long pid = createPublicUc83Product(sellerId, "UC36 Film Lens", new BigDecimal("180000"), 1, true);
        cartService.addItem(buyerA, new AddCartItemRequest(pid, 1, "uc36-res-a-" + pid));

        long ordersBefore = count("public.orders");
        long paymentsBefore = count("public.payments");

        // Episode 0: reserve last unit via real CatalogCommerceFacade
        java.time.Instant now = java.time.Instant.now();
        new TransactionTemplate(txManager).executeWithoutResult(status ->
            catalogCommerceFacade.reserveProduct(pid, 999_001L, now.plusSeconds(900), now)
        );
        List<Long> afterHold1 = findUc36NotificationIds(buyerA, pid);
        assertThat(afterHold1).hasSize(1);
        assertThat(getNotificationReason(afterHold1.get(0))).isEqualTo("RESERVED_HELD");

        // Retry same episode -> still 1
        new TransactionTemplate(txManager).executeWithoutResult(status ->
            cartAvailabilityNotifications.onProductAvailabilityChanged(pid, "RETRY", String.valueOf(pid))
        );
        assertThat(findUc36NotificationIds(buyerA, pid)).hasSize(1);

        // Release reservation -> becomes available again (episode advances)
        new TransactionTemplate(txManager).executeWithoutResult(status -> {
            jdbc.update("UPDATE og_compat.products SET quantity_held = 0 WHERE product_id = ?", pid);
            cartAvailabilityNotifications.onProductAvailabilityChanged(pid, "FACADE_RELEASE", "999001");
        });
        assertThat(findUc36NotificationIds(buyerA, pid)).hasSize(1);

        // Episode 1: reserve again -> NEW notification emitted
        new TransactionTemplate(txManager).executeWithoutResult(status ->
            catalogCommerceFacade.reserveProduct(pid, 999_002L, now.plusSeconds(900), now.plusSeconds(20))
        );
        assertThat(findUc36NotificationIds(buyerA, pid)).hasSize(2);

        // No orders or payments created
        assertThat(count("public.orders")).isEqualTo(ordersBefore);
        assertThat(count("public.payments")).isEqualTo(paymentsBefore);
        assertThat(cartService.getCart(buyerA).items()).extracting(i -> i.productId()).containsExactly(pid);
    }

    @Test
    @DisplayName("UC36-3: Seller hideProduct -> HIDDEN_OR_UNAVAILABLE (UC60 NOT_FOUND + /cart), publishProduct -> re-hide emits new notification")
    void hideAndRepublishCycleAndUc60NotFoundWithCartFallback() throws Exception {
        long pid = createPublicUc83Product(sellerId, "UC36 Ceramic Vase", new BigDecimal("150000"), 2, true);
        cartService.addItem(buyerA, new AddCartItemRequest(pid, 1, "uc36-hide-a-" + pid));

        // Hide via real SellerProductService
        sellerProductService.hideProduct(sellerId, pid);
        List<Long> afterHide1 = findUc36NotificationIds(buyerA, pid);
        assertThat(afterHide1).hasSize(1);
        long notif1 = afterHide1.get(0);
        assertThat(getNotificationReason(notif1)).isEqualTo("HIDDEN_OR_UNAVAILABLE");

        // UC60 target for hidden item -> NOT_FOUND with nextStepPath=/cart and clear reason
        mvc.perform(get("/api/v1/notifications/" + notif1 + "/target").with(auth(buyerA, "BUYER")))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("NOT_FOUND"))
            .andExpect(jsonPath("$.nextStepPath").value("/cart"))
            .andExpect(jsonPath("$.reason", containsString("giỏ hàng")));

        // Republish via real SellerProductService -> advances episode
        sellerProductService.publishProduct(sellerId, pid);
        assertThat(findUc36NotificationIds(buyerA, pid)).hasSize(1);

        // Hide again -> emits second notification
        sellerProductService.hideProduct(sellerId, pid);
        assertThat(findUc36NotificationIds(buyerA, pid)).hasSize(2);

        // Cart still preserves item
        assertThat(cartService.getCart(buyerA).items()).extracting(i -> i.productId()).containsExactly(pid);
    }

    @Test
    @DisplayName("UC36-4: Two-way PURCHASE/ALL block notifies & resolves UC60 NOT_FOUND + /cart; CHAT-only block does NOT notify; unblock -> re-block notifies again")
    void purchaseBlockVsChatOnlyBlockAndReblockEpisode() throws Exception {
        long pid = createPublicUc83Product(sellerId, "UC36 Retro Radio", new BigDecimal("300000"), 2, true);
        cartService.addItem(buyerA, new AddCartItemRequest(pid, 1, "uc36-blk-a-" + pid));

        // 1) CHAT-only block -> 0 purchase-unavailability notifications
        chatService.block(sellerId, new ChatDtos.BlockInput(buyerA, "Chat only", true, ChatDtos.BlockScope.CHAT));
        assertThat(findUc36NotificationIds(buyerA, pid)).isEmpty();

        // 2) Upgrade to PURCHASE scope -> 1 BLOCKED notification
        chatService.block(sellerId, new ChatDtos.BlockInput(buyerA, "No purchase", true, ChatDtos.BlockScope.PURCHASE));
        List<Long> afterPurchaseBlock = findUc36NotificationIds(buyerA, pid);
        assertThat(afterPurchaseBlock).hasSize(1);
        long blockNotifId = afterPurchaseBlock.get(0);
        assertThat(getNotificationReason(blockNotifId)).isEqualTo("BLOCKED");

        // UC60 target for blocked item -> NOT_FOUND with nextStepPath=/cart
        mvc.perform(get("/api/v1/notifications/" + blockNotifId + "/target").with(auth(buyerA, "BUYER")))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("NOT_FOUND"))
            .andExpect(jsonPath("$.nextStepPath").value("/cart"))
            .andExpect(jsonPath("$.reason", containsString("chặn")));

        // 3) Unblock -> clears episode
        chatService.block(sellerId, new ChatDtos.BlockInput(buyerA, null, false, ChatDtos.BlockScope.ALL));
        assertThat(findUc36NotificationIds(buyerA, pid)).hasSize(1);

        // 4) Two-way: Buyer A blocks Seller at ALL scope -> emits NEW notification (episode 1)
        chatService.block(buyerA, new ChatDtos.BlockInput(sellerId, "Buyer blocks seller", true, ChatDtos.BlockScope.ALL));
        assertThat(findUc36NotificationIds(buyerA, pid)).hasSize(2);

        // Cart still preserves item
        assertThat(cartService.getCart(buyerA).items()).extracting(i -> i.productId()).containsExactly(pid);
    }

    @Test
    @DisplayName("UC36-5: Concurrent duplicate triggers produce strictly 1 notification; business rollback leaves 0 notifications")
    void concurrencyDedupAndRollbackAtomicity() throws Exception {
        long pidRollback = createPublicUc83Product(sellerId, "UC36 Rollback Item", new BigDecimal("120000"), 1, true);
        cartService.addItem(buyerA, new AddCartItemRequest(pidRollback, 1, "uc36-rb-a-" + pidRollback));

        // 1) Rollback atomicity
        new TransactionTemplate(txManager).executeWithoutResult(status -> {
            jdbc.update("UPDATE og_compat.products SET status = 'HIDDEN' WHERE product_id = ?", pidRollback);
            cartAvailabilityNotifications.onProductAvailabilityChanged(pidRollback, "ROLLBACK_TEST", String.valueOf(pidRollback));
            status.setRollbackOnly();
        });
        assertThat(findUc36NotificationIds(buyerA, pidRollback)).isEmpty();

        // 2) Concurrent triggers for same unavailability episode -> strictly 1 notification
        long pidConc = createPublicUc83Product(sellerId, "UC36 Concurrent Item", new BigDecimal("125000"), 1, true);
        cartService.addItem(buyerA, new AddCartItemRequest(pidConc, 1, "uc36-conc-a-" + pidConc));
        jdbc.update("UPDATE og_compat.products SET status = 'HIDDEN' WHERE product_id = ?", pidConc);

        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        try {
            Callable<Void> task = () -> {
                ready.countDown();
                go.await();
                new TransactionTemplate(txManager).executeWithoutResult(status ->
                    cartAvailabilityNotifications.onProductAvailabilityChanged(pidConc, "CONCURRENT_HIDE", String.valueOf(pidConc))
                );
                return null;
            };
            Future<Void> f1 = pool.submit(task);
            Future<Void> f2 = pool.submit(task);
            ready.await();
            go.countDown();
            f1.get(30, TimeUnit.SECONDS);
            f2.get(30, TimeUnit.SECONDS);
        } finally {
            pool.shutdownNow();
        }
        assertThat(findUc36NotificationIds(buyerA, pidConc)).hasSize(1);
    }

    // --- Helpers ---

    private List<Long> findUc36NotificationIds(long userId, long productId) {
        return jdbc.queryForList("""
            SELECT notification_id
            FROM public.notifications
            WHERE record_type = 'notifications'
              AND user_id = ?
              AND type = 'CART_ITEM_UNAVAILABLE'
              AND (reference_id = ? OR target_data->>'productId' = ?)
            ORDER BY notification_id ASC
            """, Long.class, userId, productId, String.valueOf(productId));
    }

    private String getNotificationReason(long notificationId) {
        return jdbc.queryForObject(
            "SELECT target_data->>'reason' FROM public.notifications WHERE notification_id = ?",
            String.class, notificationId
        );
    }

    private void ensureSellerApproved(long ownerSellerId) {
        Integer count = jdbc.queryForObject("SELECT count(*) FROM og_compat.seller_profiles WHERE user_id = ?", Integer.class, ownerSellerId);
        if (count != null && count > 0) {
            return;
        }
        new TransactionTemplate(txManager).executeWithoutResult(status -> {
            Long profileId = jdbc.queryForObject(
                    "INSERT INTO og_compat.ekyc_profiles(user_id, revision_no) VALUES (?, 1) RETURNING profile_id",
                    Long.class, ownerSellerId
            );
            String digest = UUID.randomUUID().toString().replace("-", "") + UUID.randomUUID().toString().replace("-", "");
            jdbc.update(
                    "INSERT INTO og_compat.identity_document_registry(document_digest, digest_key_version, user_id, first_profile_id) VALUES (?, 'TEST-HMAC', ?, ?)",
                    digest, ownerSellerId, profileId
            );
            for (String type : new String[]{"CARD_FRONT", "CARD_BACK", "LIVE_FRAME", "REFERENCE"}) {
                jdbc.update(
                        "INSERT INTO og_compat.ekyc_private_assets(profile_id, asset_type, object_key, content_digest, expires_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP + INTERVAL '2 months')",
                        profileId, type, "private/test/" + UUID.randomUUID(), digest
                );
            }
            jdbc.update(
                    "UPDATE og_compat.ekyc_profiles SET document_digest = ?, state = 'PENDING', submitted_at = CURRENT_TIMESTAMP WHERE profile_id = ?",
                    digest, profileId
            );
            jdbc.update(
                    "INSERT INTO og_compat.ekyc_decisions(profile_id, reviewed_by, outcome, command_key) VALUES (?, ?, 'VERIFIED', ?)",
                    profileId, ktvId, "DEC-EKYC-" + UUID.randomUUID()
            );
            Long addressId = jdbc.queryForObject(
                    "INSERT INTO og_compat.addresses(user_id, recipient_name, phone_number, province, district, ward, detail_address) VALUES (?, 'Seller Pickup', '0901234567', 'HN', 'BD', 'W', 'Street 1') RETURNING address_id",
                    Long.class, ownerSellerId
            );
            Long spId = jdbc.queryForObject(
                    "INSERT INTO og_compat.seller_profiles(user_id, revision_no, state, ekyc_profile_id, pickup_address_id, bank_snapshot) VALUES (?, 1, 'PENDING_REVIEW', ?, ?, '{\"bank_name\":\"MockBank\",\"account_number\":\"123456789\",\"account_holder\":\"Seller\"}'::jsonb) RETURNING seller_profile_id",
                    Long.class, ownerSellerId, profileId, addressId
            );
            jdbc.update(
                    "INSERT INTO og_compat.seller_profile_decisions(seller_profile_id, revision_no, reviewed_by, outcome, profile_snapshot, command_key) VALUES (?, 1, ?, 'APPROVED', '{}'::jsonb, ?)",
                    spId, ktvId, "DEC-SP-" + UUID.randomUUID()
            );
        });
    }

    private long createPublicUc83Product(long seller, String title, BigDecimal price, int qtyAvailable, boolean returnAllowed) {
        ensureSellerApproved(seller);
        int qtyTotal = Math.max(1, qtyAvailable);
        int qtySold = qtyAvailable <= 0 ? 1 : 0;
        return new TransactionTemplate(txManager).execute(status -> {
            long pid = jdbc.queryForObject("""
                INSERT INTO og_compat.products(
                    seller_id, category_id, title, description, listed_price, currency, condition,
                    status, workflow_model, quantity_total, quantity_held, quantity_sold, quantity_unavailable,
                    return_allowed, delivery_options
                ) VALUES (
                    ?, ?, ?, 'UC36 integration test product', ?, 'VND', 'GOOD',
                    'DRAFT', 'UC83', ?, 0, 0, 0,
                    ?, '["CARRIER","SELF_PICKUP","SELF_DELIVERY"]'::jsonb
                ) RETURNING product_id
                """, Long.class, seller, catId, title + " " + UUID.randomUUID().toString().substring(0, 6), price, qtyTotal, returnAllowed);

            jdbc.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES(?, ?)", pid, catId);

            long revId = jdbc.queryForObject("""
                INSERT INTO og_compat.product_revisions(
                    product_id, revision_no, provenance, state, listed_unit_price, quantity,
                    return_allowed, delivery_options, content_snapshot, checklist_snapshot
                ) VALUES (
                    ?, 1, 'UC83', 'DRAFT', ?, ?,
                    ?, '["CARRIER","SELF_PICKUP","SELF_DELIVERY"]'::jsonb, '{}'::jsonb, '[]'::jsonb
                ) RETURNING revision_id
                """, Long.class, pid, price, qtyTotal, returnAllowed);

            jdbc.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'IMAGE', 'img1', repeat('a', 64), 100, 0, 0)", revId);
            jdbc.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'VIDEO', 'vid1', repeat('b', 64), 100, 10, 1)", revId);

            jdbc.update("UPDATE og_compat.product_revisions SET state = 'SUBMITTED', submitted_at = CURRENT_TIMESTAMP WHERE revision_id = ?", revId);
            jdbc.update("UPDATE og_compat.products SET status = 'PENDING', current_revision_id = ? WHERE product_id = ?", revId, pid);

            long decisionId = jdbc.queryForObject("""
                INSERT INTO og_compat.product_moderation_decisions(
                    product_id, revision_id, reviewer_id, decision, product_version, decision_content_revision, command_key
                ) VALUES (?, ?, ?, 'APPROVED', 0, 1, ?) RETURNING decision_id
                """, Long.class, pid, revId, ktvId, "UC36-MOD-" + UUID.randomUUID());

            long assessmentId = jdbc.queryForObject("""
                INSERT INTO og_compat.listing_fee_assessments(
                    product_id, revision_id, decision_id, policy_id, listed_total, computed_fee, cumulative_before, amount_due, command_key
                ) SELECT ?, ?, ?, policy_id, 1, 0, 0, 0, ? FROM og_compat.listing_fee_policies WHERE effective_until IS NULL LIMIT 1
                RETURNING assessment_id
                """, Long.class, pid, revId, decisionId, "UC36-FEE-" + UUID.randomUUID());

            BigDecimal due = jdbc.queryForObject("SELECT amount_due FROM og_compat.listing_fee_assessments WHERE assessment_id = ?", BigDecimal.class, assessmentId);
            if (due != null && due.signum() > 0) {
                UUID chargeId = UUID.randomUUID();
                jdbc.update("INSERT INTO og_compat.listing_fee_charges(charge_id, assessment_id, amount, command_key) VALUES (?, ?, ?, ?)",
                    chargeId, assessmentId, due, "UC36-CHG-" + UUID.randomUUID());
                jdbc.update("INSERT INTO og_compat.listing_fee_receipts(receipt_id, charge_id, provider, provider_transaction_id, amount) VALUES (?, ?, 'BANK_TRANSFER_MOCK', ?, ?)",
                    UUID.randomUUID(), chargeId, "UC36-RCP-" + UUID.randomUUID(), due);
            }

            jdbc.update("""
                UPDATE og_compat.products
                SET status = 'ACTIVE', public_revision_id = ?, current_revision_id = ?, listed_price = ?,
                    quantity_total = ?, quantity_sold = ?, return_allowed = ?, content_revision = 1,
                    delivery_options = '["CARRIER","SELF_PICKUP","SELF_DELIVERY"]'::jsonb
                WHERE product_id = ?
                """, revId, revId, price, qtyTotal, qtySold, returnAllowed, pid);
            return pid;
        });
    }

    private void creditBuyerCoins(long userId, long amount) {
        long adminActorId = createUser("uc36.adm." + UUID.randomUUID().toString().substring(0, 6) + "@test.local", "UC36 Admin", List.of("ADMIN"));
        new TransactionTemplate(txManager).executeWithoutResult(status -> {
            List<Long> pList = jdbc.queryForList(
                "SELECT policy_id FROM og_compat.reward_policies WHERE policy_code = 'REWARD_CHECKOUT_STANDARD'",
                Long.class
            );
            long policyId = pList.isEmpty()
                ? jdbc.queryForObject("""
                    INSERT INTO og_compat.reward_policies(policy_code, point_value, policy_snapshot, created_by, created_at)
                    VALUES ('REWARD_CHECKOUT_STANDARD', 1.00, '{"max_redemption_percentage": 100}', ?, NOW())
                    RETURNING policy_id
                    """, Long.class, adminActorId)
                : pList.get(0);
            Long cnt = jdbc.queryForObject("SELECT COUNT(*) FROM og_compat.reward_accounts WHERE user_id = ?", Long.class, userId);
            if (cnt == null || cnt == 0) {
                jdbc.update("INSERT INTO og_compat.reward_accounts(user_id) VALUES(?)", userId);
            }
            jdbc.update("""
                INSERT INTO og_compat.reward_ledger(entry_id, user_id, policy_id, entry_type, points_delta, actor_id, reason, command_key)
                VALUES(?, ?, ?, 'CORRECTION', ?, ?, 'UC36 test coin credit', ?)
                """, UUID.randomUUID(), userId, policyId, amount, adminActorId, "UC36_COIN_" + UUID.randomUUID());
        });
    }

    private long count(String table) {
        Long c = jdbc.queryForObject("SELECT COUNT(*) FROM " + table, Long.class);
        return c != null ? c : 0L;
    }

    private org.springframework.test.web.servlet.request.RequestPostProcessor auth(long userId, String... roles) {
        GrantedAuthority[] authorities = java.util.Arrays.stream(roles)
            .map(r -> (GrantedAuthority) new SimpleGrantedAuthority("ROLE_" + r))
            .toArray(GrantedAuthority[]::new);
        return jwt().jwt(j -> j.subject(String.valueOf(userId)).claim("roles", List.of(roles))).authorities(authorities);
    }

    private long createUser(String email, String fullName, List<String> roles) {
        long uid = jdbc.queryForObject("""
            INSERT INTO public.users(email, password_hash, full_name, status, email_verified_at, created_at, updated_at)
            VALUES(?, '$2a$10$dummyhashforintegrationtestonly0000000000000000000000', ?, 'ACTIVE', NOW(), NOW(), NOW())
            RETURNING user_id
            """, Long.class, email, fullName);
        for (String role : roles) {
            jdbc.update("INSERT INTO public.user_roles(user_id, role_id) SELECT ?, role_id FROM public.roles WHERE role_name = ?", uid, role);
        }
        return uid;
    }
}

