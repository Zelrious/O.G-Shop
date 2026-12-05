package com.oldbutgold.shop.modules.commerce.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.commerce.api.CartDtos.*;
import com.oldbutgold.shop.modules.commerce.application.GroupCheckoutDtos.*;
import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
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
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
class Uc23PersistentCartSyncPostgresTest {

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

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private ObjectMapper json;
    @Autowired private CartService cartService;
    @Autowired private GroupCheckoutService groupCheckoutService;
    @Autowired private PlatformTransactionManager txManager;

    private long buyerA;
    private long buyerB;
    private long sellerId;
    private long ktvOnlyId;
    private long catId;

    @BeforeEach
    void setUp() {
        String s = UUID.randomUUID().toString().substring(0, 8);
        buyerA = createUser("uc23.ba." + s + "@test.local", "UC23 Buyer A", List.of("BUYER"));
        buyerB = createUser("uc23.bb." + s + "@test.local", "UC23 Buyer B", List.of("BUYER"));
        sellerId = createUser("uc23.sel." + s + "@test.local", "UC23 Seller", List.of("BUYER", "SELLER"));
        ktvOnlyId = createUser("uc23.ktv." + s + "@test.local", "UC23 KTV Only", List.of("KTV"));
        catId = jdbc.queryForObject("SELECT category_id FROM public.categories ORDER BY category_id ASC LIMIT 1", Long.class);
    }

    @Test
    @DisplayName("UC23 CRUD, auth (401/403/cross-account), live price/stock/return, blocks, and zero order/hold/money side effects")
    void crudAuthValidationAndDbInvariants() throws Exception {
        long p1 = createPublicUc83Product(sellerId, "UC23 Camera", new BigDecimal("250000"), 3, true);
        long pOutOfStock = createPublicUc83Product(sellerId, "UC23 Out", new BigDecimal("100000"), 0, false);
        long pHidden = createDraftProduct(sellerId, "UC23 Hidden", new BigDecimal("150000"), 2);

        long ordersBefore = count("public.orders");
        long reservationsBefore = count("public.inventory_reservations");
        long paymentsBefore = count("public.payments");

        // 1) Guest -> 401; KTV-only -> 403
        mvc.perform(get("/api/v1/commerce/cart")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/commerce/cart").with(auth(ktvOnlyId, "KTV"))).andExpect(status().isForbidden());

        // 2) Seller (with BUYER/SELLER role) can use cart, but CANNOT add own product
        mvc.perform(post("/api/v1/commerce/cart/items")
                .with(auth(sellerId, "SELLER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new AddCartItemRequest(p1, 1, "cmd-own-1"))))
            .andExpect(status().isBadRequest());

        // 3) Invalid qty (0), out-of-stock, hidden, exceeds stock
        mvc.perform(post("/api/v1/commerce/cart/items")
                .with(auth(buyerA, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new AddCartItemRequest(p1, 0, "cmd-zero"))))
            .andExpect(status().isBadRequest());

        mvc.perform(post("/api/v1/commerce/cart/items")
                .with(auth(buyerA, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new AddCartItemRequest(pOutOfStock, 1, "cmd-oos"))))
            .andExpect(status().isConflict());

        mvc.perform(post("/api/v1/commerce/cart/items")
                .with(auth(buyerA, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new AddCartItemRequest(pHidden, 1, "cmd-hidden"))))
            .andExpect(status().isConflict());

        mvc.perform(post("/api/v1/commerce/cart/items")
                .with(auth(buyerA, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new AddCartItemRequest(p1, 4, "cmd-over"))))
            .andExpect(status().isConflict());

        // 4) Valid add by Buyer A, reload, verify live price/returnAllowed & cross-account isolation (Buyer B sees empty)
        mvc.perform(post("/api/v1/commerce/cart/items")
                .with(auth(buyerA, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new AddCartItemRequest(p1, 2, "cmd-add-a1"))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.ownerUserId").value(buyerA))
            .andExpect(jsonPath("$.totalItems").value(1))
            .andExpect(jsonPath("$.items[0].quantity").value(2))
            .andExpect(jsonPath("$.items[0].listedPrice").value(250000))
            .andExpect(jsonPath("$.items[0].returnAllowed").value(true))
            .andExpect(jsonPath("$.items[0].availabilityStatus").value("OK"));

        mvc.perform(get("/api/v1/commerce/cart").with(auth(buyerB, "BUYER")))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.ownerUserId").value(buyerB))
            .andExpect(jsonPath("$.totalItems").value(0));

        // 5) Live price & returnAllowed update via new approved UC83 revision reflects immediately on GET /cart
        publishUpdatedUc83Revision(p1, new BigDecimal("280000"), 3, false);
        mvc.perform(get("/api/v1/commerce/cart").with(auth(buyerA, "BUYER")))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.items[0].listedPrice").value(280000))
            .andExpect(jsonPath("$.items[0].returnAllowed").value(false));

        // 6) Two-way block: seller blocks buyerA -> GET /cart marks BLOCKED; adding new item returns 403
        jdbc.update("""
            INSERT INTO og_compat.seller_buyer_blocks(seller_id, buyer_id, reason, blocked_at)
            VALUES(?, ?, 'Test block', NOW())
            """, sellerId, buyerA);
        mvc.perform(get("/api/v1/commerce/cart").with(auth(buyerA, "BUYER")))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.items[0].availabilityStatus").value("BLOCKED"));
        long p2 = createPublicUc83Product(sellerId, "UC23 Blocked Item", new BigDecimal("120000"), 2, true);
        mvc.perform(post("/api/v1/commerce/cart/items")
                .with(auth(buyerA, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new AddCartItemRequest(p2, 1, "cmd-blk"))))
            .andExpect(status().isForbidden());

        // 7) Remove item -> cart empty; verify ZERO orders, reservations, held stock, or payments mutated
        mvc.perform(delete("/api/v1/commerce/cart/items/{pid}", p1).with(auth(buyerA, "BUYER")))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.totalItems").value(0));

        assertThat(count("public.orders")).isEqualTo(ordersBefore);
        assertThat(count("public.inventory_reservations")).isEqualTo(reservationsBefore);
        assertThat(count("public.payments")).isEqualTo(paymentsBefore);
        assertThat(jdbc.queryForObject("SELECT quantity_held FROM public.products WHERE product_id = ?", Integer.class, p1)).isEqualTo(0);
    }

    @Test
    @DisplayName("UC23 multi-device concurrency: distinct adds, same-item concurrent adds, version conflict & out-of-order rejection, idempotent retry")
    void multiDeviceConcurrencyIdempotencyAndOutOfOrder() throws Exception {
        long p1 = createPublicUc83Product(sellerId, "UC23 Conc P1", new BigDecimal("100000"), 10, true);
        long p2 = createPublicUc83Product(sellerId, "UC23 Conc P2", new BigDecimal("150000"), 10, true);

        // 1) Two devices concurrently add TWO DIFFERENT items (p1 and p2) -> both persist, zero clobber
        runConcurrentPair(
            () -> { cartService.addItem(buyerA, new AddCartItemRequest(p1, 1, "conc-d1-p1")); return 200; },
            () -> { cartService.addItem(buyerA, new AddCartItemRequest(p2, 2, "conc-d2-p2")); return 200; }
        );
        CartResponse afterDistinct = cartService.getCart(buyerA);
        assertThat(afterDistinct.items()).hasSize(2);
        assertThat(afterDistinct.items().stream().filter(i -> i.productId() == p1).findFirst().orElseThrow().quantity()).isEqualTo(1);
        assertThat(afterDistinct.items().stream().filter(i -> i.productId() == p2).findFirst().orElseThrow().quantity()).isEqualTo(2);

        // 2) Two devices concurrently add SAME item p1 (+1 and +2) -> accumulates to 1 + 1 + 2 = 4
        runConcurrentPair(
            () -> { cartService.addItem(buyerA, new AddCartItemRequest(p1, 1, "conc-same-1")); return 200; },
            () -> { cartService.addItem(buyerA, new AddCartItemRequest(p1, 2, "conc-same-2")); return 200; }
        );
        CartResponse afterSameAdd = cartService.getCart(buyerA);
        CartItemResponse p1State = afterSameAdd.items().stream().filter(i -> i.productId() == p1).findFirst().orElseThrow();
        assertThat(p1State.quantity()).isEqualTo(4);

        // 3) Lost-response retry with SAME commandKey -> replayed=true, quantity stays 4 (NOT 6)
        CartResponse replayedAdd = cartService.addItem(buyerA, new AddCartItemRequest(p1, 2, "conc-same-2"));
        assertThat(replayedAdd.replayed()).isTrue();
        assertThat(replayedAdd.items().stream().filter(i -> i.productId() == p1).findFirst().orElseThrow().quantity()).isEqualTo(4);

        // 4) Two devices concurrently SET quantity on p1 with SAME expectedItemVersion -> 1 succeeds (200), 1 gets 409 conflict
        long staleVersion = p1State.itemVersion();
        List<Integer> statuses = runConcurrentPairStatuses(
            () -> {
                try {
                    cartService.updateItemQuantity(buyerA, p1, new UpdateCartItemQuantityRequest(5, staleVersion, "conc-set-a"));
                    return 200;
                } catch (org.springframework.web.server.ResponseStatusException ex) {
                    return ex.getStatusCode().value();
                }
            },
            () -> {
                try {
                    cartService.updateItemQuantity(buyerA, p1, new UpdateCartItemQuantityRequest(6, staleVersion, "conc-set-b"));
                    return 200;
                } catch (org.springframework.web.server.ResponseStatusException ex) {
                    return ex.getStatusCode().value();
                }
            }
        );
        assertThat(statuses).containsExactlyInAnyOrder(200, 409);

        // 5) Out-of-order older version request arrives later -> rejected with 409 Conflict
        mvc.perform(put("/api/v1/commerce/cart/items/{pid}", p1)
                .with(auth(buyerA, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new UpdateCartItemQuantityRequest(2, staleVersion, "out-of-order-req"))))
            .andExpect(status().isConflict());
    }

    @Test
    @DisplayName("UC23 one-time local cart import: validates each item, adjusts stock, rejects invalid, idempotent on replay & isolated per owner")
    void localImportIdempotencyValidationAndAccountIsolation() throws Exception {
        long pValid = createPublicUc83Product(sellerId, "UC23 Import Valid", new BigDecimal("100000"), 5, true);
        long pLowStock = createPublicUc83Product(sellerId, "UC23 Import Low", new BigDecimal("120000"), 2, true);
        long pOos = createPublicUc83Product(sellerId, "UC23 Import OOS", new BigDecimal("130000"), 0, true);
        String importKey = "IMPORT-U" + buyerA + "-" + UUID.randomUUID();

        var req = new ImportCartRequest(importKey, List.of(
            new ImportCartItemInput(pValid, 2),
            new ImportCartItemInput(pLowStock, 4),
            new ImportCartItemInput(pOos, 1)
        ));

        mvc.perform(post("/api/v1/commerce/cart/import")
                .with(auth(buyerA, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(req)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.replayed").value(false))
            .andExpect(jsonPath("$.importedCount").value(1))
            .andExpect(jsonPath("$.adjustedCount").value(1))
            .andExpect(jsonPath("$.rejectedCount").value(1))
            .andExpect(jsonPath("$.cart.totalItems").value(2));

        // Replay same importKey (e.g., reload / retry) -> replayed=true, quantities NOT doubled!
        mvc.perform(post("/api/v1/commerce/cart/import")
                .with(auth(buyerA, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(req)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.replayed").value(true))
            .andExpect(jsonPath("$.cart.totalItems").value(2));

        CartResponse cartA = cartService.getCart(buyerA);
        assertThat(cartA.items().stream().filter(i -> i.productId() == pValid).findFirst().orElseThrow().quantity()).isEqualTo(2);
        assertThat(cartA.items().stream().filter(i -> i.productId() == pLowStock).findFirst().orElseThrow().quantity()).isEqualTo(2);

        // Buyer B's cart remains empty
        assertThat(cartService.getCart(buyerB).totalItems()).isEqualTo(0);
    }

    @Test
    @DisplayName("UC23 + UC24 checkout integration: paid & zero-VND group checkout deducts ONLY purchased qty and preserves other items")
    void groupCheckoutPaidAndZeroVndDeductsOnlyPurchasedItems() throws Exception {
        long p1 = createPublicUc83Product(sellerId, "UC23 Checkout Paid", new BigDecimal("100000"), 5, true);
        long p2 = createPublicUc83Product(sellerId, "UC23 Checkout Zero", new BigDecimal("50000"), 5, true);

        // Buyer A puts p1 (qty 2) and p2 (qty 1) in DB cart
        cartService.addItem(buyerA, new AddCartItemRequest(p1, 2, "chk-add-p1"));
        cartService.addItem(buyerA, new AddCartItemRequest(p2, 1, "chk-add-p2"));

        // Capture itemVersion held by Device B before Device A partially checks out p1
        long p1VersionBeforeCheckout = cartService.getCart(buyerA).items().stream()
            .filter(i -> i.productId() == p1).findFirst().orElseThrow().itemVersion();

        // 1) Paid checkout for ONLY p1 (qty 1) -> cart must keep p1 (qty 1) with bumped itemVersion and p2 (qty 1)
        String paidKey = "UC23-CHK-PAID-" + UUID.randomUUID();
        var addr = new ShippingAddressDto("Buyer A", "0901234567", "TP.HCM", "Quận 1", "Bến Nghé", "12 Lê Duẩn");
        var paidReq = new GroupCheckoutRequest(
            paidKey, addr, "SELF_PICKUP", null, "BANK_TRANSFER_MOCK", null, 0L,
            List.of(new GroupCheckoutItemRequest(p1, 1, null, true, new BigDecimal("100000"))),
            null, new BigDecimal("100000")
        );
        GroupCheckoutResponse paidRes = groupCheckoutService.checkout(buyerA, paidReq);
        assertThat(paidRes.expectedTotal()).isEqualByComparingTo("100000");

        CartResponse afterPaid = cartService.getCart(buyerA);
        assertThat(afterPaid.items()).hasSize(2);
        CartItemResponse p1AfterPaid = afterPaid.items().stream().filter(i -> i.productId() == p1).findFirst().orElseThrow();
        assertThat(p1AfterPaid.quantity()).isEqualTo(1);
        assertThat(p1AfterPaid.itemVersion()).isGreaterThan(p1VersionBeforeCheckout);
        assertThat(afterPaid.items().stream().filter(i -> i.productId() == p2).findFirst().orElseThrow().quantity()).isEqualTo(1);

        // Device B sends stale PUT with pre-checkout itemVersion -> MUST reject with 409 and keep qty = 1!
        mvc.perform(put("/api/v1/commerce/cart/items/" + p1)
                .with(auth(buyerA, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new UpdateCartItemQuantityRequest(3, p1VersionBeforeCheckout, "devB-stale-after-chk"))))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.message", containsString("CART_VERSION_CONFLICT")));
        assertThat(cartService.getCart(buyerA).items().stream().filter(i -> i.productId() == p1).findFirst().orElseThrow().quantity()).isEqualTo(1);

        // Future/mismatched expectedItemVersion -> MUST also reject with 409!
        mvc.perform(put("/api/v1/commerce/cart/items/" + p1)
                .with(auth(buyerA, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new UpdateCartItemQuantityRequest(3, p1AfterPaid.itemVersion() + 50, "devB-future-ver"))))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.message", containsString("CART_VERSION_CONFLICT")));

        // Replay same checkout commandKey -> does NOT deduct p1 a second time!
        GroupCheckoutResponse paidReplay = groupCheckoutService.checkout(buyerA, paidReq);
        assertThat(paidReplay.groupId()).isEqualTo(paidRes.groupId());
        assertThat(cartService.getCart(buyerA).items().stream().filter(i -> i.productId() == p1).findFirst().orElseThrow().quantity()).isEqualTo(1);

        // 2) Zero-VND checkout for p2 (qty 1) using coins -> removes p2, keeps p1 (qty 1)
        creditBuyerCoins(buyerA, 100000L);
        groupCheckoutService.setConfiguredMaxRedemptionPercentage("100");
        groupCheckoutService.setConfiguredCanonicalPolicyCode("REWARD_CHECKOUT_STANDARD");
        String zeroKey = "UC23-CHK-ZERO-" + UUID.randomUUID();
        var zeroReq = new GroupCheckoutRequest(
            zeroKey, addr, "SELF_PICKUP", null, "BANK_TRANSFER_MOCK", null, 50000L,
            List.of(new GroupCheckoutItemRequest(p2, 1, null, true, new BigDecimal("50000"))),
            null, BigDecimal.ZERO
        );
        GroupCheckoutResponse zeroRes;
        try (var poApprovalScope = SimulatedPoApprovalTestFixture.openScope(groupCheckoutService)) {
            zeroRes = groupCheckoutService.checkout(buyerA, zeroReq);
        }
        assertThat(zeroRes.expectedTotal()).isEqualByComparingTo("0");

        CartResponse afterZero = cartService.getCart(buyerA);
        assertThat(afterZero.items()).hasSize(1);
        assertThat(afterZero.items().getFirst().productId()).isEqualTo(p1);
        assertThat(afterZero.items().getFirst().quantity()).isEqualTo(1);
    }

    @Test
    @DisplayName("UC23 delete+re-add, clearCart, local re-import, and lost-response-after-commit maintain monotonic itemVersion")
    void deleteReaddClearImportAndLostResponseAfterCommit() throws Exception {
        long p1 = createPublicUc83Product(sellerId, "UC23 Monotonic Item", new BigDecimal("180000"), 6, true);

        // 1) Add p1 (qty 2) -> capture v1
        CartResponse r1 = cartService.addItem(buyerA, new AddCartItemRequest(p1, 2, "mono-add-1"));
        long v1 = r1.items().getFirst().itemVersion();

        // 2) Remove p1 -> re-add p1 (qty 1) -> itemVersion must strictly increase (v2 > v1)
        cartService.removeItem(buyerA, p1, "mono-del-1");
        CartResponse r2 = cartService.addItem(buyerA, new AddCartItemRequest(p1, 1, "mono-readd-1"));
        long v2 = r2.items().getFirst().itemVersion();
        assertThat(v2).isGreaterThan(v1);

        // Stale PUT with v1 MUST fail with 409; PUT with v2 MUST succeed
        mvc.perform(put("/api/v1/commerce/cart/items/" + p1)
                .with(auth(buyerA, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new UpdateCartItemQuantityRequest(4, v1, "mono-stale-1"))))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.message", containsString("CART_VERSION_CONFLICT")));
        mvc.perform(put("/api/v1/commerce/cart/items/" + p1)
                .with(auth(buyerA, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new UpdateCartItemQuantityRequest(2, v2, "mono-ok-2"))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.items[0].quantity").value(2));
        long v3 = cartService.getCart(buyerA).items().getFirst().itemVersion();
        assertThat(v3).isGreaterThan(v2);

        // 3) Clear entire cart -> re-add p1 (qty 2) -> v4 > v3, stale PUT with v3 MUST fail with 409
        mvc.perform(delete("/api/v1/commerce/cart").param("commandKey", "mono-clear-1").with(auth(buyerA, "BUYER")))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.totalItems").value(0));
        CartResponse r4 = cartService.addItem(buyerA, new AddCartItemRequest(p1, 2, "mono-readd-after-clear"));
        long v4 = r4.items().getFirst().itemVersion();
        assertThat(v4).isGreaterThan(v3);

        mvc.perform(put("/api/v1/commerce/cart/items/" + p1)
                .with(auth(buyerA, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new UpdateCartItemQuantityRequest(5, v3, "mono-stale-after-clear"))))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.message", containsString("CART_VERSION_CONFLICT")));

        // 4) Local import adds qty 1 to p1 -> v5 > v4, stale PUT with v4 MUST fail with 409
        ImportCartResponse imp = cartService.importLocalItems(
            buyerA,
            new ImportCartRequest("mono-import-" + UUID.randomUUID(), List.of(new ImportCartItemInput(p1, 1)))
        );
        long v5 = imp.cart().items().getFirst().itemVersion();
        assertThat(imp.cart().items().getFirst().quantity()).isEqualTo(3);
        assertThat(v5).isGreaterThan(v4);

        mvc.perform(put("/api/v1/commerce/cart/items/" + p1)
                .with(auth(buyerA, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new UpdateCartItemQuantityRequest(1, v4, "mono-stale-after-import"))))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.message", containsString("CART_VERSION_CONFLICT")));

        // 5) Lost-response after backend commit: retry same commandKey with same expectedItemVersion -> 200 OK replayed=true, applied once
        String lostCmdKey = "mono-lost-after-commit-" + UUID.randomUUID();
        var commitReq = new UpdateCartItemQuantityRequest(4, v5, lostCmdKey);
        mvc.perform(put("/api/v1/commerce/cart/items/" + p1)
                .with(auth(buyerA, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(commitReq)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.replayed").value(false))
            .andExpect(jsonPath("$.items[0].quantity").value(4));
        mvc.perform(put("/api/v1/commerce/cart/items/" + p1)
                .with(auth(buyerA, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(commitReq)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.replayed").value(true))
            .andExpect(jsonPath("$.items[0].quantity").value(4));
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
                    profileId, ktvOnlyId, "DEC-EKYC-" + UUID.randomUUID()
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
                    spId, ktvOnlyId, "DEC-SP-" + UUID.randomUUID()
            );
        });
    }

    @Test
    @DisplayName("TASK-0137: cart shows a LEGACY_V14 listing as 1 item while active and 0 once no longer active, ignoring stale counters")
    void legacyListingStockFollowsStatusInCart() {
        long pid = new TransactionTemplate(txManager).execute(status -> {
            Long cat = jdbc.queryForObject("SELECT min(category_id) FROM og_compat.categories", Long.class);
            long id = jdbc.queryForObject("""
                INSERT INTO og_compat.products(seller_id, category_id, title, description, listed_price, condition, status,
                                               workflow_model, quantity_total)
                VALUES (?, ?, 'UC23 Legacy Lamp', 'TASK-0137 fixture', 250000, 'GOOD', 'ACTIVE', 'LEGACY_V14', 10)
                RETURNING product_id
                """, Long.class, sellerId, cat);
            jdbc.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", id, cat);
            return id;
        });
        Long cartId = jdbc.queryForObject("INSERT INTO og_compat.carts(user_id) VALUES (?) RETURNING cart_id", Long.class, buyerA);
        jdbc.update("INSERT INTO og_compat.cart_items(cart_id, product_id, quantity) VALUES (?, ?, 1)", cartId, pid);

        CartItemResponse active = cartService.getCart(buyerA).items().stream()
                .filter(i -> i.productId() == pid).findFirst().orElseThrow();
        assertThat(active.quantityAvailable()).isEqualTo(1);

        // Any non-active status (here hidden by the Seller) leaves nothing to sell, whatever the counters say.
        jdbc.update("UPDATE og_compat.products SET status = 'HIDDEN' WHERE product_id = ?", pid);
        CartItemResponse hidden = cartService.getCart(buyerA).items().stream()
                .filter(i -> i.productId() == pid).findFirst().orElseThrow();
        assertThat(hidden.quantityAvailable()).isZero();
    }

    private long createPublicUc83Product(long ownerSellerId, String title, BigDecimal price, int qtyAvailable, boolean returnAllowed) {
        ensureSellerApproved(ownerSellerId);
        int qtyTotal = Math.max(1, qtyAvailable);
        int qtySold = qtyAvailable <= 0 ? 1 : 0;
        return new TransactionTemplate(txManager).execute(status -> {
            long pid = jdbc.queryForObject("""
                INSERT INTO og_compat.products(
                    seller_id, category_id, title, description, listed_price, currency, condition,
                    status, workflow_model, quantity_total, quantity_held, quantity_sold, quantity_unavailable,
                    return_allowed, delivery_options
                ) VALUES (
                    ?, ?, ?, 'UC23 test product', ?, 'VND', 'GOOD',
                    'DRAFT', 'UC83', ?, 0, 0, 0,
                    ?, '["CARRIER","SELF_PICKUP","SELF_DELIVERY"]'::jsonb
                ) RETURNING product_id
                """, Long.class, ownerSellerId, catId, title + " " + UUID.randomUUID().toString().substring(0, 6), price, qtyTotal, returnAllowed);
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
            jdbc.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'VIDEO', 'vid1', repeat('a', 64), 100, 10, 1)", revId);
            jdbc.update("UPDATE og_compat.product_revisions SET state = 'SUBMITTED', submitted_at = CURRENT_TIMESTAMP WHERE revision_id = ?", revId);
            jdbc.update("UPDATE og_compat.products SET status = 'PENDING', current_revision_id = ? WHERE product_id = ?", revId, pid);
            long decisionId = jdbc.queryForObject(
                    "INSERT INTO og_compat.product_moderation_decisions(product_id, revision_id, reviewer_id, decision, product_version, command_key) VALUES (?, ?, ?, 'APPROVED', 0, ?) RETURNING decision_id",
                    Long.class, pid, revId, ktvOnlyId, "MOD-" + UUID.randomUUID()
            );
            long assessmentId = jdbc.queryForObject(
                    "INSERT INTO og_compat.listing_fee_assessments(product_id, revision_id, decision_id, policy_id, listed_total, computed_fee, cumulative_before, amount_due, command_key) SELECT ?, ?, ?, policy_id, 1, 0, 0, 0, ? FROM og_compat.listing_fee_policies WHERE effective_until IS NULL LIMIT 1 RETURNING assessment_id",
                    Long.class, pid, revId, decisionId, "FEE-" + UUID.randomUUID()
            );
            BigDecimal due = jdbc.queryForObject("SELECT amount_due FROM og_compat.listing_fee_assessments WHERE assessment_id = ?", BigDecimal.class, assessmentId);
            if (due != null && due.signum() > 0) {
                UUID chargeId = UUID.randomUUID();
                jdbc.update("INSERT INTO og_compat.listing_fee_charges(charge_id, assessment_id, amount, command_key) VALUES (?, ?, ?, ?)",
                        chargeId, assessmentId, due, "CHG-" + UUID.randomUUID());
                jdbc.update("INSERT INTO og_compat.listing_fee_receipts(receipt_id, charge_id, provider, provider_transaction_id, amount) VALUES (?, ?, 'BANK_TRANSFER_MOCK', ?, ?)",
                        UUID.randomUUID(), chargeId, "RCP-" + UUID.randomUUID(), due);
            }
            jdbc.update("UPDATE og_compat.products SET status = 'ACTIVE', public_revision_id = ?, current_revision_id = ?, listed_price = ?, quantity_total = ?, quantity_sold = ?, return_allowed = ?, delivery_options = '[\"CARRIER\",\"SELF_PICKUP\",\"SELF_DELIVERY\"]'::jsonb WHERE product_id = ?",
                    revId, revId, price, qtyTotal, qtySold, returnAllowed, pid);
            return pid;
        });
    }

    private long createDraftProduct(long ownerSellerId, String title, BigDecimal price, int qtyTotal) {
        return new TransactionTemplate(txManager).execute(status -> {
            long pid = jdbc.queryForObject("""
                INSERT INTO og_compat.products(
                    seller_id, category_id, title, description, listed_price, currency, condition,
                    status, workflow_model, quantity_total, quantity_held, quantity_sold, quantity_unavailable, return_allowed
                ) VALUES (
                    ?, ?, ?, 'UC23 draft product', ?, 'VND', 'GOOD',
                    'DRAFT', 'UC83', ?, 0, 0, 0, TRUE
                ) RETURNING product_id
                """, Long.class, ownerSellerId, catId, title, price, qtyTotal);
            jdbc.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES(?, ?)", pid, catId);
            return pid;
        });
    }

    private void publishUpdatedUc83Revision(long pid, BigDecimal newPrice, int qtyTotal, boolean returnAllowed) {
        new TransactionTemplate(txManager).executeWithoutResult(status -> {
            long revId = jdbc.queryForObject("""
                INSERT INTO og_compat.product_revisions(
                    product_id, revision_no, provenance, state, listed_unit_price, quantity,
                    return_allowed, delivery_options, content_snapshot, checklist_snapshot
                ) VALUES (
                    ?, 2, 'UC83', 'DRAFT', ?, ?,
                    ?, '["CARRIER","SELF_PICKUP","SELF_DELIVERY"]'::jsonb, '{}'::jsonb, '[]'::jsonb
                ) RETURNING revision_id
                """, Long.class, pid, newPrice, qtyTotal, returnAllowed);
            jdbc.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'IMAGE', 'img2', repeat('c', 64), 100, 0, 0)", revId);
            jdbc.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'VIDEO', 'vid2', repeat('d', 64), 100, 10, 1)", revId);
            jdbc.update("UPDATE og_compat.product_revisions SET state = 'SUBMITTED', submitted_at = CURRENT_TIMESTAMP WHERE revision_id = ?", revId);
            jdbc.update("UPDATE og_compat.products SET status = 'PENDING', current_revision_id = ? WHERE product_id = ?", revId, pid);
            long decisionId = jdbc.queryForObject(
                    "INSERT INTO og_compat.product_moderation_decisions(product_id, revision_id, reviewer_id, decision, product_version, command_key) VALUES (?, ?, ?, 'APPROVED', 0, ?) RETURNING decision_id",
                    Long.class, pid, revId, ktvOnlyId, "MOD2-" + UUID.randomUUID()
            );
            long assessmentId = jdbc.queryForObject(
                    "INSERT INTO og_compat.listing_fee_assessments(product_id, revision_id, decision_id, policy_id, listed_total, computed_fee, cumulative_before, amount_due, command_key) SELECT ?, ?, ?, policy_id, 1, 0, 0, 0, ? FROM og_compat.listing_fee_policies WHERE effective_until IS NULL LIMIT 1 RETURNING assessment_id",
                    Long.class, pid, revId, decisionId, "FEE2-" + UUID.randomUUID()
            );
            BigDecimal due = jdbc.queryForObject("SELECT amount_due FROM og_compat.listing_fee_assessments WHERE assessment_id = ?", BigDecimal.class, assessmentId);
            if (due != null && due.signum() > 0) {
                UUID chargeId = UUID.randomUUID();
                jdbc.update("INSERT INTO og_compat.listing_fee_charges(charge_id, assessment_id, amount, command_key) VALUES (?, ?, ?, ?)",
                        chargeId, assessmentId, due, "CHG2-" + UUID.randomUUID());
                jdbc.update("INSERT INTO og_compat.listing_fee_receipts(receipt_id, charge_id, provider, provider_transaction_id, amount) VALUES (?, ?, 'BANK_TRANSFER_MOCK', ?, ?)",
                        UUID.randomUUID(), chargeId, "RCP2-" + UUID.randomUUID(), due);
            }
            jdbc.update("""
                UPDATE og_compat.products
                SET status = 'ACTIVE', public_revision_id = ?, current_revision_id = ?, listed_price = ?, quantity_total = ?, return_allowed = ?
                WHERE product_id = ?
                """, revId, revId, newPrice, qtyTotal, returnAllowed, pid);
        });
    }

    private void creditBuyerCoins(long userId, long amount) {
        long adminActorId = createUser("uc23.adm." + UUID.randomUUID().toString().substring(0, 6) + "@test.local", "UC23 Admin", List.of("ADMIN"));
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
                VALUES(?, ?, ?, 'CORRECTION', ?, ?, 'UC23 test coin credit', ?)
                """, UUID.randomUUID(), userId, policyId, amount, adminActorId, "UC23_COIN_" + UUID.randomUUID());
        });
    }

    private long count(String table) {
        Long c = jdbc.queryForObject("SELECT COUNT(*) FROM " + table, Long.class);
        return c != null ? c : 0L;
    }

    private void runConcurrentPair(Callable<Integer> first, Callable<Integer> second) throws Exception {
        List<Integer> results = runConcurrentPairStatuses(first, second);
        assertThat(results).containsExactly(200, 200);
    }

    private List<Integer> runConcurrentPairStatuses(Callable<Integer> first, Callable<Integer> second) throws Exception {
        var pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        try {
            Future<Integer> f1 = pool.submit(() -> { ready.countDown(); go.await(); return first.call(); });
            Future<Integer> f2 = pool.submit(() -> { ready.countDown(); go.await(); return second.call(); });
            ready.await();
            go.countDown();
            List<Integer> out = new ArrayList<>();
            out.add(f1.get(30, TimeUnit.SECONDS));
            out.add(f2.get(30, TimeUnit.SECONDS));
            return out;
        } finally {
            pool.shutdownNow();
        }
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

