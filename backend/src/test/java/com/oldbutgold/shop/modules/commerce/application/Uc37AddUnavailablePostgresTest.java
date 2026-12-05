package com.oldbutgold.shop.modules.commerce.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.catalog.application.SellerProductService;
import com.oldbutgold.shop.modules.commerce.api.CartDtos.AddCartItemRequest;
import com.oldbutgold.shop.modules.communication.api.ChatDtos;
import com.oldbutgold.shop.modules.communication.application.ChatService;
import com.oldbutgold.shop.modules.communication.application.NegotiatedCheckoutFacade;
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
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.doThrow;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static com.oldbutgold.shop.modules.commerce.application.GroupCheckoutDtos.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
class Uc37AddUnavailablePostgresTest {
    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", () -> PostgresTestSafetyGuard.resolveAndAssertSafeFromEnv("OGSHOP_TEST_DB_URL"));
        r.add("spring.datasource.username", () -> System.getenv("OGSHOP_TEST_DB_USER"));
        r.add("spring.datasource.password", () -> System.getenv("OGSHOP_TEST_DB_PASSWORD"));
        r.add("spring.datasource.hikari.connection-init-sql", () -> "SET search_path TO og_compat,public");
        r.add("spring.flyway.enabled", PostgresTestSafetyGuard::isFlywayOptInEnabled);
        r.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
        r.add("app.reward.canonical-policy-code", () -> "REWARD_CHECKOUT_STANDARD");
        r.add("app.reward.max-redemption-percentage", () -> "100");
        r.add("app.reward.cap-po-approved", () -> "true");
    }
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired CartService cart;
    @Autowired GroupCheckoutService checkout;
    @Autowired OrderManagementService orders;
    @Autowired ChatService chat;
    @Autowired SellerProductService listings;
    @Autowired PlatformTransactionManager transactions;
    @MockitoSpyBean NegotiatedCheckoutFacade permissions;
    long a, b, c, seller, ktv, pid;

    @BeforeEach
    void fixture() {
        a = user("uc37-a", "BUYER");
        b = user("uc37-b", "BUYER");
        c = user("uc37-c", "BUYER");
        seller = Row65PostgresFixtureHelper.createTestUser(jdbc, "uc37-seller");
        ktv = user("uc37-ktv", "KTV");
        pid = Row65PostgresFixtureHelper.provisionSellerAndProduct(jdbc,
                new TransactionTemplate(transactions), seller, ktv, true).productId();
    }

    @Test
    void httpFailureCommitsNoticeAndProtectsOwnerAndLiveTarget() throws Exception {
        var held = buy(500, key());
        long orderCount = count("public.orders");
        long ledgerCount = count("og_compat.reward_ledger");
        String command = key();
        add(a, pid, 1, command, 409);
        add(a, pid, 1, command, 409);
        assertThat(notices(a)).isEqualTo(1);
        assertThat(cart.getCart(a).items()).isEmpty();
        assertThat(cart.getCart(a).cartVersion()).isZero();
        assertThat(count("public.orders")).isEqualTo(orderCount);
        assertThat(count("og_compat.reward_ledger")).isEqualTo(ledgerCount);
        assertThat(stock("quantity_held")).isEqualTo(500);
        long notice = noticeId(a);
        mvc.perform(get("/api/v1/notifications").with(auth(a)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].type").value("CART_ADD_UNAVAILABLE"));
        mvc.perform(get("/api/v1/notifications/" + notice + "/target").with(auth(a)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.targetPath").value("/products/" + pid));
        mvc.perform(get("/api/v1/notifications/" + notice + "/target").with(auth(b)))
                .andExpect(status().isNotFound());
        mvc.perform(post("/api/v1/notifications/" + notice + "/read").with(auth(b)))
                .andExpect(status().isNotFound());
        mvc.perform(post("/api/v1/notifications/" + notice + "/read").with(auth(a)))
                .andExpect(status().isNoContent());
        chat.block(seller, new ChatDtos.BlockInput(a, "purchase blocked", true, ChatDtos.BlockScope.PURCHASE));
        mvc.perform(get("/api/v1/notifications/" + notice + "/target").with(auth(a)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("NOT_FOUND"))
                .andExpect(jsonPath("$.nextStepPath").value("/marketplace"));
        String replay = add(a, pid, 1, command, 403);
        assertThat(json.readTree(replay).path("message").asText()).doesNotContain("Row65 Item", "500");
        assertThat(notices(a)).isEqualTo(1);
        assertThat(held.orders()).hasSize(1);
    }

    @Test
    void partialSaleAddsRemainingUnitAndRejectsOnlyExcessWithoutChangingVersion() throws Exception {
        creditCoins(c, 125_000_000L);
        var partialSale = buy(499, key(), 124_750_000L);
        orders.confirmSellerOrder(seller, partialSale.orders().getFirst().orderId());
        assertThat(stock("quantity_sold")).isEqualTo(499);
        assertThat(stock("quantity_held")).isZero();
        add(a, pid, 1, key(), 200);
        assertThat(notices(a)).isZero();
        var before = cart.getCart(a);
        String response = add(a, pid, 1, key(), 409);
        assertThat(response).contains("INSUFFICIENT_STOCK", "Chỉ còn 1");
        var after = cart.getCart(a);
        assertThat(after.items().getFirst().quantity()).isEqualTo(1);
        assertThat(after.cartVersion()).isEqualTo(before.cartVersion());
        assertThat(after.items().getFirst().itemVersion()).isEqualTo(before.items().getFirst().itemVersion());
        assertThat(stock("quantity_held")).isZero();
        var lastSale = buy(1, key(), 250_000L);
        orders.confirmSellerOrder(seller, lastSale.orders().getFirst().orderId());
        assertThat(stock("quantity_sold")).isEqualTo(500);
        assertThat(stock("quantity_held")).isZero();
        String soldOut = add(b, pid, 1, key(), 409);
        assertThat(soldOut).contains("OUT_OF_STOCK").doesNotContain("RESERVED_HELD");
        assertThat(notices(b)).isEqualTo(1);
    }

    @Test
    void concurrentRejectionLostResponseReplayAndNewEpisodeDoNotDuplicate() throws Exception {
        var first = buy(500, key());
        String command = key();
        runTogether(() -> add(b, pid, 1, command, 409), () -> add(b, pid, 1, command, 409));
        assertThat(notices(b)).isEqualTo(1);
        // Discard the original HTTP body and retry the exact request after the transaction committed.
        add(b, pid, 1, command, 409);
        assertThat(notices(b)).isEqualTo(1);
        orders.cancelBuyerOrder(c, first.orders().getFirst().orderId(), "UC37 release regression");
        assertThat(stock("quantity_available")).isEqualTo(500);
        // Same command remains its original outcome even after stock returns.
        add(b, pid, 1, command, 409);
        assertThat(cart.getCart(b).items()).isEmpty();
        buy(500, key());
        add(b, pid, 1, key(), 409);
        assertThat(notices(b)).isEqualTo(2);
        assertThat(cart.getCart(b).items()).isEmpty();
    }

    @Test
    void repeatedClicksWithFreshCommandKeysInSameStockStateCreateOneNotice() throws Exception {
        buy(500, key());
        // Each UI click issues a new commandKey; nothing about the listing changes between clicks.
        add(b, pid, 1, key(), 409);
        add(b, pid, 1, key(), 409);
        add(b, pid, 1, key(), 409);
        assertThat(notices(b)).isEqualTo(1);
        assertThat(cart.getCart(b).items()).isEmpty();

        // Repeated clicks on a missing/private listing are deduplicated the same way.
        add(b, Long.MAX_VALUE, 1, key(), 409);
        add(b, Long.MAX_VALUE, 1, key(), 409);
        assertThat(notices(b)).isEqualTo(2);
    }

    @Test
    void commandsAreBoundToPayloadAndBuyerIncludingSuccessfulAdds() throws Exception {
        String successKey = key();
        add(a, pid, 1, successKey, 200);
        add(a, pid, 2, successKey, 409);
        long other = Row65PostgresFixtureHelper.createAdditionalProduct(jdbc,
                new TransactionTemplate(transactions), seller, ktv, true).productId();
        add(a, other, 1, successKey, 409);
        add(b, other, 2, successKey, 200);
        assertThat(cart.getCart(a).items().getFirst().quantity()).isEqualTo(1);
        assertThat(cart.getCart(b).items().getFirst().productId()).isEqualTo(other);
        buy(500, key());
        String failedKey = key();
        add(a, pid, 1, failedKey, 409);
        String mismatch = add(a, other, 1, failedKey, 409);
        assertThat(mismatch).contains("COMMAND_KEY_CONFLICT").doesNotContain("Row65 Item");
        assertThat(cart.getCart(a).items()).hasSize(1);
    }

    @Test
    void privateHiddenDraftAndMissingItemsShareSafeFeedbackWithoutProductReference() throws Exception {
        listings.hideProduct(seller, pid);
        String hidden = add(a, pid, 1, key(), 409);
        String missing = add(a, Long.MAX_VALUE, 1, key(), 409);
        assertThat(json.readTree(hidden).path("message").asText()).isEqualTo(json.readTree(missing).path("message").asText());
        assertThat(json.readTree(hidden).path("message").asText()).doesNotContain("Row65 Item", "250000", "500");
        assertThat(notices(a)).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM public.notifications WHERE user_id=? AND type='CART_ADD_UNAVAILABLE' AND reference_id IS NOT NULL", Long.class, a)).isZero();
        mvc.perform(get("/api/v1/notifications/" + noticeId(a) + "/target").with(auth(a)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.targetPath").value("/marketplace"));
        long draft = listings.createProduct(seller, new com.oldbutgold.shop.modules.catalog.api.CatalogDtos.CreateOrUpdateProductRequest(
                jdbc.queryForObject("SELECT min(category_id) FROM public.categories", Long.class), "UC37 private draft",
                "Draft not public", new BigDecimal("250000"), "GOOD", null, null, null, null, null, false, null)).productId();
        assertThat(add(a, draft, 1, key(), 409)).doesNotContain("UC37 private draft");
        assertThat(cart.getCart(a).items()).isEmpty();
    }

    @Test
    void purchaseBlockDoesNotEmitOrReplayPrivateProductDetailsAndChatOnlyStillAllowsAdd() throws Exception {
        chat.block(seller, new ChatDtos.BlockInput(a, "Only chat", true, ChatDtos.BlockScope.CHAT));
        add(a, pid, 1, key(), 200);
        chat.block(seller, new ChatDtos.BlockInput(a, "Purchase", true, ChatDtos.BlockScope.PURCHASE));
        String response = add(a, pid, 1, key(), 403);
        assertThat(json.readTree(response).path("message").asText()).doesNotContain("Row65 Item", "250000", "500");
        assertThat(notices(a)).isZero();
        assertThat(cart.getCart(a).items().getFirst().quantity()).isEqualTo(1);
    }

    @Test
    void permissionFailureIsTechnicalErrorWithoutFalseNoticeOrPartialCart() throws Exception {
        doThrow(new IllegalStateException("UC37 simulated permission lookup failure"))
                .when(permissions).isPurchaseBlockedBetween(a, seller);
        add(a, pid, 1, key(), 503);
        assertThat(notices(a)).isZero();
        assertThat(cart.getCart(a).items()).isEmpty();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM public.audit_logs WHERE user_id=? AND entity_type='CART_ADD_ATTEMPT'", Long.class, a)).isZero();
    }

    @Test
    void unexpectedDatabaseFailureRollsBackSuccessfulCartMutationAndCanRetrySafely() throws Exception {
        String command = key();
        jdbc.execute("CREATE OR REPLACE FUNCTION public.uc37_test_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'UC37 simulated database failure'; END $$");
        jdbc.execute("CREATE TRIGGER uc37_test_fail_audit BEFORE INSERT ON public.audit_logs FOR EACH ROW WHEN (NEW.user_id=" + a + " AND NEW.entity_type='CART_ADD_ATTEMPT') EXECUTE FUNCTION public.uc37_test_audit_failure()");
        try {
            add(a, pid, 1, command, 503);
            assertThat(cart.getCart(a).items()).isEmpty();
            assertThat(cart.getCart(a).cartVersion()).isZero();
            assertThat(notices(a)).isZero();
        } finally {
            jdbc.execute("DROP TRIGGER IF EXISTS uc37_test_fail_audit ON public.audit_logs");
            jdbc.execute("DROP FUNCTION IF EXISTS public.uc37_test_audit_failure()");
        }
        add(a, pid, 1, command, 200);
        add(a, pid, 1, command, 200);
        assertThat(cart.getCart(a).items().getFirst().quantity()).isEqualTo(1);
    }

    @Test
    void existingUc36NoticeIsReusedForCartHolderAndUnavailableAddNeverAdvancesCart() throws Exception {
        add(a, pid, 1, key(), 200);
        var before = cart.getCart(a);
        buy(500, key());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM public.notifications WHERE user_id=? AND type='CART_ITEM_UNAVAILABLE'", Long.class, a)).isEqualTo(1);
        add(a, pid, 1, key(), 409);
        assertThat(notices(a)).isZero();
        assertThat(cart.getCart(a).items().getFirst().quantity()).isEqualTo(1);
        assertThat(cart.getCart(a).cartVersion()).isEqualTo(before.cartVersion());
    }

    @Test
    void inactiveOrUnauthenticatedCallerCannotCreateNotice() throws Exception {
        mvc.perform(post("/api/v1/commerce/cart/items").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new AddCartItemRequest(pid, 1, key())))).andExpect(status().isUnauthorized());
        jdbc.update("UPDATE og_compat.users SET status='SUSPENDED' WHERE user_id=?", a);
        add(a, pid, 1, key(), 403);
        assertThat(notices(a)).isZero();
    }

    @Test
    @org.junit.jupiter.api.Timeout(15)
    void ambientTransactionRetainingCartLockIsRejectedBeforeStartingAnyNewWork() {
        new TransactionTemplate(transactions).executeWithoutResult(tx -> {
            jdbc.queryForObject("SELECT pg_advisory_xact_lock(hashtext('uc23_cart'), hashtext(?))", Object.class, Long.toString(a));
            assertThatThrownBy(() -> cart.addItem(a, new AddCartItemRequest(pid, 1, key())))
                    .isInstanceOf(org.springframework.transaction.IllegalTransactionStateException.class);
            tx.setRollbackOnly();
        });
        assertThat(cart.getCart(a).items()).isEmpty();
        assertThat(notices(a)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM public.audit_logs WHERE user_id=? AND entity_type='CART_ADD_ATTEMPT'", Long.class, a)).isZero();
    }

    private String add(long buyer, long product, int qty, String command, int expected) throws Exception {
        return mvc.perform(post("/api/v1/commerce/cart/items").with(auth(buyer)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new AddCartItemRequest(product, qty, command))))
                .andExpect(status().is(expected)).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
    }
    private GroupCheckoutResponse buy(int qty, String command) {
        return buy(qty, command, 0L);
    }
    private GroupCheckoutResponse buy(int qty, String command, long coins) {
        return checkout.checkout(c, new GroupCheckoutRequest(command,
                new ShippingAddressDto("UC37 Buyer", "0901234567", "HN", "BD", "W", "Street 1"),
                "SELF_PICKUP", null, "VNPAY", null, coins,
                List.of(new GroupCheckoutItemRequest(pid, qty, null, true, Row65PostgresFixtureHelper.PRODUCT_UNIT_PRICE))));
    }
    private void creditCoins(long buyer, long amount) {
        long admin = user("uc37-admin", "ADMIN");
        Long policy = jdbc.query("SELECT policy_id FROM og_compat.reward_policies WHERE policy_code='REWARD_CHECKOUT_STANDARD' LIMIT 1",
                (rs, n) -> rs.getLong(1)).stream().findFirst().orElseGet(() -> jdbc.queryForObject("""
                INSERT INTO og_compat.reward_policies(policy_code,point_value,policy_snapshot,created_by)
                VALUES ('REWARD_CHECKOUT_STANDARD',1,'{"max_redemption_percentage":100}'::jsonb,?) RETURNING policy_id
                """, Long.class, admin));
        jdbc.update("INSERT INTO og_compat.reward_accounts(user_id) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM og_compat.reward_accounts WHERE user_id=?)", buyer, buyer);
        jdbc.update("""
                INSERT INTO og_compat.reward_ledger(entry_id,user_id,policy_id,entry_type,points_delta,actor_id,reason,command_key)
                VALUES (?,?,?,'CORRECTION',?,?,'UC37 isolated fixture',?)
                """, UUID.randomUUID(), buyer, policy, amount, admin, key());
    }
    private long user(String prefix, String role) {
        long id = Row65PostgresFixtureHelper.createTestUser(jdbc, prefix);
        Row65PostgresFixtureHelper.grantRole(jdbc, id, role);
        return id;
    }
    private long notices(long buyer) { return jdbc.queryForObject("SELECT count(*) FROM public.notifications WHERE user_id=? AND type='CART_ADD_UNAVAILABLE'", Long.class, buyer); }
    private long noticeId(long buyer) { return jdbc.queryForObject("SELECT max(notification_id) FROM public.notifications WHERE user_id=? AND type='CART_ADD_UNAVAILABLE'", Long.class, buyer); }
    private long stock(String column) { return jdbc.queryForObject("SELECT " + column + " FROM og_compat.products WHERE product_id=?", Long.class, pid); }
    private long count(String table) { return jdbc.queryForObject("SELECT count(*) FROM " + table, Long.class); }
    private String key() { return "UC37-" + UUID.randomUUID(); }
    private org.springframework.test.web.servlet.request.RequestPostProcessor auth(long buyer) {
        return jwt().jwt(j -> j.subject(Long.toString(buyer)).claim("roles", List.of("BUYER")))
                .authorities(new SimpleGrantedAuthority("ROLE_BUYER"));
    }
    private void runTogether(Callable<String> first, Callable<String> second) throws Exception {
        var pool = Executors.newFixedThreadPool(2);
        var ready = new CountDownLatch(2);
        var start = new CountDownLatch(1);
        try {
            Callable<String> a = () -> { ready.countDown(); assertThat(start.await(10, TimeUnit.SECONDS)).isTrue(); return first.call(); };
            Callable<String> b = () -> { ready.countDown(); assertThat(start.await(10, TimeUnit.SECONDS)).isTrue(); return second.call(); };
            var f1 = pool.submit(a); var f2 = pool.submit(b);
            assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue(); start.countDown();
            f1.get(30, TimeUnit.SECONDS); f2.get(30, TimeUnit.SECONDS);
        } finally { pool.shutdownNow(); }
    }
}
