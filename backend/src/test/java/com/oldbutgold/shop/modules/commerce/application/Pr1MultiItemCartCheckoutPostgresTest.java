package com.oldbutgold.shop.modules.commerce.application;

import com.oldbutgold.shop.modules.commerce.application.GroupCheckoutDtos.*;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.CheckoutGroupEntity;
import com.oldbutgold.shop.modules.commerce.infrastructure.persistence.OrderEntity;
import com.oldbutgold.shop.modules.payment.application.GroupPaymentDtos.*;
import com.oldbutgold.shop.modules.payment.application.GroupPaymentService;
import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.util.AopTestUtils;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
@DisplayName("PR1 Multi-Item Cart Checkout PostgreSQL Acceptance (UC23-UC25)")
class Pr1MultiItemCartCheckoutPostgresTest {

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
    private GroupCheckoutService groupCheckoutService;

    @Autowired
    private GroupPaymentService groupPaymentService;

    @Autowired
    private CheckoutService checkoutService;

    @Autowired
    private OrderManagementService orderManagementService;

    @Autowired
    private CartService cartService;

    @Autowired
    private com.oldbutgold.shop.modules.communication.application.ChatService chatService;

    @Autowired
    private com.oldbutgold.shop.modules.communication.application.OfferService offerService;

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private VoucherService voucherService;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private org.springframework.transaction.support.TransactionTemplate transactionTemplate;

    private Long buyerId;
    private Long unverifiedBuyerId;
    private Long ktvId;
    private Long sellerA;
    private Long sellerB;
    private Long categoryId;

    private static final ShippingAddressDto DEFAULT_ADDRESS = new ShippingAddressDto(
            "Nguyen Van Mua", "0901234567", "TP. Ho Chi Minh", "Quan 1", "Phuong Ben Nghe", "123 Le Loi"
    );

    @BeforeAll
    void setUp() {
        buyerId = Row65PostgresFixtureHelper.createTestUser(jdbcTemplate, "pr1_buyer");
        unverifiedBuyerId = Row65PostgresFixtureHelper.createTestUser(jdbcTemplate, "pr1_buyer_unver");
        ktvId = Row65PostgresFixtureHelper.createTestUser(jdbcTemplate, "pr1_ktv");

        Row65PostgresFixtureHelper.grantRole(jdbcTemplate, buyerId, "BUYER");
        Row65PostgresFixtureHelper.grantRole(jdbcTemplate, unverifiedBuyerId, "BUYER");
        Row65PostgresFixtureHelper.grantRole(jdbcTemplate, ktvId, "KTV");

        jdbcTemplate.update("UPDATE og_compat.users SET identity_workflow = 'UC83' WHERE user_id IN (?, ?)",
                buyerId, unverifiedBuyerId);

        // Mark buyerId as eKYC VERIFIED (unverifiedBuyerId stays unverified)
        transactionTemplate.executeWithoutResult(st -> {
            Long ekycId = jdbcTemplate.queryForObject(
                    "INSERT INTO og_compat.ekyc_profiles(user_id, revision_no) VALUES (?, 1) RETURNING profile_id",
                    Long.class, buyerId);
            String hDigest = UUID.randomUUID().toString().replace("-", "") + UUID.randomUUID().toString().replace("-", "");
            jdbcTemplate.update(
                    "INSERT INTO og_compat.identity_document_registry(document_digest, digest_key_version, user_id, first_profile_id) VALUES (?, 'TEST-HMAC', ?, ?)",
                    hDigest, buyerId, ekycId);
            for (String type : new String[]{"CARD_FRONT", "CARD_BACK", "LIVE_FRAME", "REFERENCE"}) {
                jdbcTemplate.update(
                        "INSERT INTO og_compat.ekyc_private_assets(profile_id, asset_type, object_key, content_digest, expires_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP + INTERVAL '2 months')",
                        ekycId, type, "p/" + type, hDigest);
            }
            jdbcTemplate.update("UPDATE og_compat.ekyc_profiles SET document_digest = ?, state = 'PENDING', submitted_at = CURRENT_TIMESTAMP WHERE profile_id = ?", hDigest, ekycId);
            jdbcTemplate.update("INSERT INTO og_compat.ekyc_decisions(profile_id, reviewed_by, outcome, command_key) VALUES (?, ?, 'VERIFIED', ?)", ekycId, ktvId, "PR1_EKYC_" + UUID.randomUUID());
        });

        sellerA = Row65PostgresFixtureHelper.createTestUser(jdbcTemplate, "pr1_seller_a");
        sellerB = Row65PostgresFixtureHelper.createTestUser(jdbcTemplate, "pr1_seller_b");
        Row65PostgresFixtureHelper.provisionSellerAndProduct(jdbcTemplate, transactionTemplate, sellerA, ktvId, true);
        Row65PostgresFixtureHelper.provisionSellerAndProduct(jdbcTemplate, transactionTemplate, sellerB, ktvId, true);

        categoryId = jdbcTemplate.queryForObject("SELECT min(category_id) FROM og_compat.categories", Long.class);
        ensureCanonicalRewardPolicy();
    }

    /** The class must also pass on an empty database, not only after another suite provisioned the policy. */
    private void ensureCanonicalRewardPolicy() {
        Long adminId = Row65PostgresFixtureHelper.createTestUser(jdbcTemplate, "pr1_policy_admin");
        Row65PostgresFixtureHelper.grantRole(jdbcTemplate, adminId, "ADMIN");
        jdbcTemplate.queryForObject("SELECT public.og_provision_canonical_reward_policy(?)", Long.class, adminId);
    }

    private Long createActiveUc83Product(Long sellerId, String title, BigDecimal price, int qty,
                                         boolean returnAllowed, boolean requiresBuyerEkyc, String deliveryOptions) {
        String deliveryJson = "[\"" + deliveryOptions + "\"]";
        return transactionTemplate.execute(st -> {
            Long pid = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.products(
                        seller_id, category_id, title, description, listed_price, condition, workflow_model,
                        quantity_total, return_allowed, requires_buyer_ekyc, delivery_options
                    ) VALUES (?, ?, ?, 'PR1 test item', ?, 'GOOD', 'UC83', ?, ?, ?, ?::jsonb)
                    RETURNING product_id
                    """, Long.class, sellerId, categoryId, title, price, qty, returnAllowed, requiresBuyerEkyc, deliveryJson);
            jdbcTemplate.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", pid, categoryId);
            publishRevision(pid, price, qty, returnAllowed, requiresBuyerEkyc, deliveryJson);
            return pid;
        });
    }

    /** Publishes a new approved revision, e.g. a Seller changing price or return policy after the Buyer previewed. */
    private void publishRevision(Long pid, BigDecimal price, int qty, boolean returnAllowed, boolean requiresBuyerEkyc, String deliveryJson) {
        transactionTemplate.executeWithoutResult(st -> {

            Long rid = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.product_revisions(
                        product_id, revision_no, provenance, listed_unit_price, quantity, return_allowed, delivery_options, content_snapshot
                    ) VALUES (?, (SELECT coalesce(max(revision_no), 0) + 1 FROM og_compat.product_revisions WHERE product_id = ?), 'UC83', ?, ?, ?, ?::jsonb, '{}'::jsonb)
                    RETURNING revision_id
                    """, Long.class, pid, pid, price, qty, returnAllowed, deliveryJson);

            jdbcTemplate.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'IMAGE', 't/img', repeat('a', 64), 100, 10, 0)", rid);
            jdbcTemplate.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'VIDEO', 't/vid', repeat('a', 64), 100, 10, 1)", rid);

            jdbcTemplate.update("UPDATE og_compat.product_revisions SET state = 'SUBMITTED', submitted_at = CURRENT_TIMESTAMP WHERE revision_id = ?", rid);
            jdbcTemplate.update("UPDATE og_compat.products SET status = 'PENDING', current_revision_id = ? WHERE product_id = ?", rid, pid);

            Long decId = jdbcTemplate.queryForObject(
                    "INSERT INTO og_compat.product_moderation_decisions(product_id, revision_id, reviewer_id, decision, product_version, command_key) VALUES (?, ?, ?, 'APPROVED', (SELECT version FROM og_compat.products WHERE product_id = ?), ?) RETURNING decision_id",
                    Long.class, pid, rid, ktvId, pid, "PR1_MD_" + UUID.randomUUID());

            Long assessId = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.listing_fee_assessments(product_id, revision_id, decision_id, policy_id, listed_total, computed_fee, cumulative_before, amount_due, command_key)
                    SELECT ?, ?, ?, policy_id, 1, 0, 0, 0, ? FROM og_compat.listing_fee_policies WHERE effective_until IS NULL RETURNING assessment_id
                    """, Long.class, pid, rid, decId, "PR1_LFA_" + UUID.randomUUID());

            BigDecimal due = jdbcTemplate.queryForObject("SELECT amount_due FROM og_compat.listing_fee_assessments WHERE assessment_id = ?", BigDecimal.class, assessId);
            if (due != null && due.compareTo(BigDecimal.ZERO) > 0) {
                UUID chargeId = UUID.randomUUID();
                jdbcTemplate.update("INSERT INTO og_compat.listing_fee_charges(charge_id, assessment_id, amount, command_key) VALUES (?, ?, ?, ?)", chargeId, assessId, due, "PR1_CHG_" + UUID.randomUUID());
                jdbcTemplate.update("INSERT INTO og_compat.listing_fee_receipts(receipt_id, charge_id, provider, provider_transaction_id, amount) VALUES (?, ?, 'BANK_TRANSFER_MOCK', ?, ?)", UUID.randomUUID(), chargeId, "PR1_LFR_" + UUID.randomUUID(), due);
            }

            jdbcTemplate.update("""
                    UPDATE og_compat.products
                    SET status = 'ACTIVE', public_revision_id = ?, listed_price = ?, quantity_total = quantity_sold + quantity_held + ?, quantity_available = ?,
                        return_allowed = ?, requires_buyer_ekyc = ?, delivery_options = ?::jsonb
                    WHERE product_id = ?
                    """, rid, price, qty, qty, returnAllowed, requiresBuyerEkyc, deliveryJson, pid);
        });
    }

    private void creditBuyerCoins(Long userId, long coins) {
        Long adminId = Row65PostgresFixtureHelper.createTestUser(jdbcTemplate, "pr1_coin_admin");
        Row65PostgresFixtureHelper.grantRole(jdbcTemplate, adminId, "ADMIN");
        Long policyId = jdbcTemplate.queryForObject(
                "SELECT policy_id FROM og_compat.reward_policies WHERE policy_code = 'REWARD_CHECKOUT_STANDARD'",
                Long.class);
        Integer exists = jdbcTemplate.queryForObject("SELECT count(*) FROM og_compat.reward_accounts WHERE user_id = ?", Integer.class, userId);
        if (exists == null || exists == 0) {
            jdbcTemplate.update("INSERT INTO og_compat.reward_accounts(user_id, balance) VALUES (?, 0)", userId);
        }
        jdbcTemplate.update("""
                INSERT INTO og_compat.reward_ledger(
                    entry_id, user_id, policy_id, entry_type, points_delta, actor_id, reason, command_key
                ) VALUES (?, ?, ?, 'CORRECTION', ?, ?, 'PR1 test seed coins', ?)
                """, UUID.randomUUID(), userId, policyId, coins, adminId, "PR1_SEED_" + UUID.randomUUID());
    }

    private String createOwnedFixedVoucher(Long userId, BigDecimal discountAmount, String voucherType) {
        return createOwnedFixedVoucher(userId, discountAmount, voucherType, "CHECKOUT", List.of(), BigDecimal.ZERO);
    }

    private String createOwnedFixedVoucher(Long userId, BigDecimal discountAmount, String voucherType,
                                           String scope, List<Long> productIds, BigDecimal minOrder) {
        Long adminId = Row65PostgresFixtureHelper.createTestUser(jdbcTemplate, "pr1_admin");
        Row65PostgresFixtureHelper.grantRole(jdbcTemplate, adminId, "ADMIN");
        java.time.Instant now = java.time.Instant.now();
        String code = "PR1V_" + UUID.randomUUID().toString().replace("-", "").substring(0, 8).toUpperCase();
        var campaign = voucherService.save(
                adminId,
                null,
                new com.oldbutgold.shop.modules.commerce.api.VoucherDtos.Save(
                        UUID.randomUUID(),
                        0L,
                        code,
                        "PR1 Voucher " + code,
                        "PR1 test voucher",
                        voucherType,
                        "FIXED_AMOUNT",
                        discountAmount,
                        discountAmount,
                        minOrder,
                        scope,
                        productIds,
                        10,
                        now.minusSeconds(600),
                        now.plusSeconds(3600),
                        true,
                        true
                )
        );
        voucherService.claim(userId, campaign.id(), new com.oldbutgold.shop.modules.commerce.api.VoucherDtos.Claim(UUID.randomUUID(), campaign.version()));
        return code;
    }

    @Test
    @DisplayName("1. Two items same seller, same return policy & delivery -> 1 order with 2 line items")
    void sameSellerSamePolicy_createsSingleOrderWithTwoItems() {
        Long p1 = createActiveUc83Product(sellerA, "PR1 Item A1", new BigDecimal("100000"), 3, true, false, "CARRIER");
        Long p2 = createActiveUc83Product(sellerA, "PR1 Item A2", new BigDecimal("150000"), 2, true, false, "CARRIER");

        var preview = groupCheckoutService.previewCheckout(buyerId, new GroupCheckoutPreviewRequest(
                "CARRIER", "GHN", null, 0L,
                List.of(
                        new GroupCheckoutPreviewItemRequest(p1, 1, null, new BigDecimal("100000"), true),
                        new GroupCheckoutPreviewItemRequest(p2, 2, null, new BigDecimal("150000"), true)
                )
        ));

        assertThat(preview.canCheckout()).isTrue();
        assertThat(preview.requiresReconfirmation()).isFalse();
        assertThat(preview.paymentGroups()).hasSize(1);
        assertThat(preview.paymentGroups().getFirst().orders()).hasSize(1);
        assertThat(preview.paymentGroups().getFirst().orders().getFirst().items()).hasSize(2);
        assertThat(preview.paymentGroups().getFirst().groupSubtotal()).isEqualByComparingTo("400000");
        assertThat(preview.paymentGroups().getFirst().groupShippingFee()).isEqualByComparingTo("30000");

        var exec = groupCheckoutService.executeCheckout(buyerId, new GroupCheckoutRequest(
                "PR1-CASE1-" + UUID.randomUUID(), DEFAULT_ADDRESS, "CARRIER", "GHN", "VNPAY",
                null, 0L,
                List.of(new GroupCheckoutItemRequest(p1, 1, null), new GroupCheckoutItemRequest(p2, 2, null))
        ));

        assertThat(exec.response().orders()).hasSize(1);
        assertThat(exec.response().orders().getFirst().items()).hasSize(2);
        assertThat(exec.response().expectedTotal()).isEqualByComparingTo("430000");
    }

    @Test
    @DisplayName("TASK-0160: cart shows the agreed price for one item and group checkout charges it")
    void acceptedOfferPriceFlowsFromCartToGroupOrder() {
        Long offered = createActiveUc83Product(sellerA, "PR1 Offered", new BigDecimal("200000"), 3, true, false, "CARRIER");
        Long plain = createActiveUc83Product(sellerA, "PR1 Plain", new BigDecimal("150000"), 2, true, false, "CARRIER");
        Long cartBuyer = Row65PostgresFixtureHelper.createTestUser(jdbcTemplate, "pr1_offer_buyer");
        Row65PostgresFixtureHelper.grantRole(jdbcTemplate, cartBuyer, "BUYER");
        long conversation = chatService.start(cartBuyer, new com.oldbutgold.shop.modules.communication.api.ChatDtos.Start(offered, null)).conversation().id();
        var offer = offerService.propose(cartBuyer, conversation, new com.oldbutgold.shop.modules.communication.api.ChatDtos.Proposal(UUID.randomUUID(), new BigDecimal("170000"), null));
        offerService.decide(sellerA, offer.id(), new com.oldbutgold.shop.modules.communication.api.ChatDtos.Decide(
                UUID.randomUUID(), com.oldbutgold.shop.modules.communication.api.ChatDtos.Decision.ACCEPT, offer.version(), null, null));

        cartService.addItem(cartBuyer, new com.oldbutgold.shop.modules.commerce.api.CartDtos.AddCartItemRequest(plain, 1, "PR1-OC1-" + UUID.randomUUID()));
        var one = cartService.addItem(cartBuyer, new com.oldbutgold.shop.modules.commerce.api.CartDtos.AddCartItemRequest(offered, 1, "PR1-OC2-" + UUID.randomUUID()));
        var line = one.items().stream().filter(i -> i.productId() == offered).findFirst().orElseThrow();
        assertThat(line.listedPrice()).isEqualByComparingTo("200000");
        assertThat(line.agreedPrice()).isEqualByComparingTo("170000");
        assertThat(line.acceptedOfferId()).isEqualTo(offer.id());
        assertThat(one.items().stream().filter(i -> i.productId() == plain).findFirst().orElseThrow().agreedPrice()).isNull();
        assertThat(one.referenceTotalAmount()).isEqualByComparingTo("320000");

        // Từ 2 món thì tổng tính lại theo giá niêm yết.
        var two = cartService.addItem(cartBuyer, new com.oldbutgold.shop.modules.commerce.api.CartDtos.AddCartItemRequest(offered, 1, "PR1-OC3-" + UUID.randomUUID()));
        assertThat(two.referenceTotalAmount()).isEqualByComparingTo("550000");

        var preview = groupCheckoutService.previewCheckout(cartBuyer, new GroupCheckoutPreviewRequest("CARRIER", "GHN", null, 0L, List.of(
                new GroupCheckoutPreviewItemRequest(offered, 1, offer.id(), new BigDecimal("170000"), true),
                new GroupCheckoutPreviewItemRequest(plain, 1, null, new BigDecimal("150000"), true))));
        assertThat(preview.canCheckout()).isTrue();
        assertThat(preview.requiresReconfirmation()).isFalse();
        assertThat(preview.paymentGroups().getFirst().groupSubtotal()).isEqualByComparingTo("320000");

        var exec = groupCheckoutService.executeCheckout(cartBuyer, new GroupCheckoutRequest(
                "PR1-OFFER-" + UUID.randomUUID(), DEFAULT_ADDRESS, "CARRIER", "GHN", "VNPAY", null, 0L,
                List.of(new GroupCheckoutItemRequest(offered, 1, offer.id()), new GroupCheckoutItemRequest(plain, 1, null))));
        assertThat(exec.response().orders()).hasSize(1);
        assertThat(exec.response().expectedTotal()).isEqualByComparingTo("350000");

        // Giá đã dùng cho một đơn thì giỏ trở lại giá niêm yết.
        assertThat(cartService.getCart(cartBuyer).items()).allSatisfy(i -> assertThat(i.agreedPrice()).isNull());
    }

    @Test
    @DisplayName("2. Different seller / return policy splits orders; incompatible delivery splits payment groups")
    void differentSellerReturnAndDelivery_splitsOrdersAndPaymentGroups() {
        Long pA_ret = createActiveUc83Product(sellerA, "PR1 SellerA Return", new BigDecimal("100000"), 2, true, false, "CARRIER");
        Long pA_noRet = createActiveUc83Product(sellerA, "PR1 SellerA NoReturn", new BigDecimal("120000"), 2, false, false, "CARRIER");
        Long pB_carrier = createActiveUc83Product(sellerB, "PR1 SellerB Carrier", new BigDecimal("200000"), 2, true, false, "CARRIER");
        Long pB_pickup = createActiveUc83Product(sellerB, "PR1 SellerB PickupOnly", new BigDecimal("90000"), 2, true, false, "SELF_PICKUP");

        var preview = groupCheckoutService.previewCheckout(buyerId, new GroupCheckoutPreviewRequest(
                "CARRIER", "GHN", null, 0L,
                List.of(
                        new GroupCheckoutPreviewItemRequest(pA_ret, 1, null, new BigDecimal("100000"), true),
                        new GroupCheckoutPreviewItemRequest(pA_noRet, 1, null, new BigDecimal("120000"), false),
                        new GroupCheckoutPreviewItemRequest(pB_carrier, 1, null, new BigDecimal("200000"), true),
                        new GroupCheckoutPreviewItemRequest(pB_pickup, 1, null, new BigDecimal("90000"), true)
                )
        ));

        assertThat(preview.canCheckout()).isTrue();
        // 2 payment groups: Group 1 = CARRIER (3 orders: A-ret, A-noRet, B-ret), Group 2 = SELF_PICKUP (1 order: B-pickup)
        assertThat(preview.paymentGroups()).hasSize(2);
        var g1 = preview.paymentGroups().get(0);
        var g2 = preview.paymentGroups().get(1);
        assertThat(g1.deliveryMethod()).isEqualTo("CARRIER");
        assertThat(g1.compatibleWithSelectedDelivery()).isTrue();
        assertThat(g1.orders()).hasSize(3);
        assertThat(g1.groupSubtotal()).isEqualByComparingTo("420000");
        assertThat(g1.groupShippingFee()).isEqualByComparingTo("60000"); // 30k SellerA + 30k SellerB

        assertThat(g2.deliveryMethod()).isEqualTo("SELF_PICKUP");
        assertThat(g2.compatibleWithSelectedDelivery()).isFalse();
        assertThat(g2.orders()).hasSize(1);
        assertThat(g2.groupSubtotal()).isEqualByComparingTo("90000");
        assertThat(g2.groupShippingFee()).isEqualByComparingTo("0");

        // Each payment group is confirmed on its own and produces exactly the previewed orders and total
        var carrier = groupCheckoutService.executeCheckout(buyerId, new GroupCheckoutRequest(
                "PR1-SPLIT-C-" + UUID.randomUUID(), DEFAULT_ADDRESS, "CARRIER", "GHN", "E_WALLET_MOCK", null, 0L,
                List.of(new GroupCheckoutItemRequest(pA_ret, 1, null, true, new BigDecimal("100000")),
                        new GroupCheckoutItemRequest(pA_noRet, 1, null, false, new BigDecimal("120000")),
                        new GroupCheckoutItemRequest(pB_carrier, 1, null, true, new BigDecimal("200000"))),
                null, g1.expectedTotal()));
        var pickup = groupCheckoutService.executeCheckout(buyerId, new GroupCheckoutRequest(
                "PR1-SPLIT-P-" + UUID.randomUUID(), DEFAULT_ADDRESS, "SELF_PICKUP", null, "E_WALLET_MOCK", null, 0L,
                List.of(new GroupCheckoutItemRequest(pB_pickup, 1, null, true, new BigDecimal("90000"))),
                null, g2.expectedTotal()));

        assertThat(carrier.response().groupId()).isNotEqualTo(pickup.response().groupId());
        assertThat(carrier.response().orders()).hasSize(3);
        assertThat(carrier.response().expectedTotal()).isEqualByComparingTo("480000");
        assertThat(pickup.response().orders()).hasSize(1);
        assertThat(pickup.response().expectedTotal()).isEqualByComparingTo("90000");
        assertThat(jdbcTemplate.queryForList(
                "SELECT delivery_method FROM og_compat.orders WHERE group_id = ?", String.class, pickup.response().groupId()))
                .containsExactly("SELF_PICKUP");
        assertThat(stock(pB_pickup)).containsEntry("quantity_held", 1);
    }

    @Test
    @DisplayName("3. Price changed, stock reduced, and eKYC required flag exact affected products")
    void priceChangedStockReducedAndEkycRequired_flaggedPerItem() {
        Long pPrice = createActiveUc83Product(sellerA, "PR1 Price Changed", new BigDecimal("180000"), 5, true, false, "CARRIER");
        Long pStock = createActiveUc83Product(sellerA, "PR1 Stock Reduced", new BigDecimal("100000"), 1, true, false, "CARRIER");
        Long pEkyc = createActiveUc83Product(sellerB, "PR1 High Value eKYC", new BigDecimal("500000"), 2, true, true, "CARRIER");

        var preview = groupCheckoutService.previewCheckout(unverifiedBuyerId, new GroupCheckoutPreviewRequest(
                "CARRIER", "GHN", null, 0L,
                List.of(
                        new GroupCheckoutPreviewItemRequest(pPrice, 1, null, new BigDecimal("150000"), true),
                        new GroupCheckoutPreviewItemRequest(pStock, 3, null, new BigDecimal("100000"), true),
                        new GroupCheckoutPreviewItemRequest(pEkyc, 1, null, new BigDecimal("500000"), true)
                )
        ));

        assertThat(preview.canCheckout()).isFalse();
        assertThat(preview.requiresReconfirmation()).isTrue();
        assertThat(preview.issues()).anySatisfy(i -> {
            assertThat(i.productId()).isEqualTo(pPrice);
            assertThat(i.code()).isEqualTo("PRICE_CHANGED");
            assertThat(i.severity()).isEqualTo("RECONFIRM_REQUIRED");
            assertThat(i.previousUnitPrice()).isEqualByComparingTo("150000");
            assertThat(i.currentUnitPrice()).isEqualByComparingTo("180000");
        });
        assertThat(preview.issues()).anySatisfy(i -> {
            assertThat(i.productId()).isEqualTo(pStock);
            assertThat(i.code()).isEqualTo("QUANTITY_REDUCED");
            assertThat(i.severity()).isEqualTo("RECONFIRM_REQUIRED");
            assertThat(i.requestedQuantity()).isEqualTo(3);
            assertThat(i.availableQuantity()).isEqualTo(1);
        });
        assertThat(preview.issues()).anySatisfy(i -> {
            assertThat(i.productId()).isEqualTo(pEkyc);
            assertThat(i.code()).isEqualTo("EKYC_REQUIRED");
            assertThat(i.severity()).isEqualTo("BLOCKING");
        });
    }

    @Test
    @DisplayName("3b. Seller changes price and return policy after the preview -> old confirmation refused, new one creates the order")
    void changedAfterPreview_oldConfirmationRefused_newConfirmationCreatesOrder() {
        Long pPrice = createActiveUc83Product(sellerA, "PR1 Reprice", new BigDecimal("100000"), 2, true, false, "SELF_PICKUP");
        Long pPolicy = createActiveUc83Product(sellerA, "PR1 Repolicy", new BigDecimal("50000"), 2, true, false, "SELF_PICKUP");
        List<GroupCheckoutPreviewItemRequest> seen = List.of(
                new GroupCheckoutPreviewItemRequest(pPrice, 1, null, new BigDecimal("100000"), true),
                new GroupCheckoutPreviewItemRequest(pPolicy, 1, null, new BigDecimal("50000"), true));
        var before = groupCheckoutService.previewCheckout(buyerId, new GroupCheckoutPreviewRequest("SELF_PICKUP", null, null, 0L, seen));
        assertThat(before.grandTotalPayable()).isEqualByComparingTo("150000");
        long coinsBefore = coinBalance(buyerId);

        publishRevision(pPrice, new BigDecimal("120000"), 2, true, false, "[\"SELF_PICKUP\"]");
        publishRevision(pPolicy, new BigDecimal("50000"), 2, false, false, "[\"SELF_PICKUP\"]");

        String oldKey = "PR1-STALE-" + UUID.randomUUID();
        for (GroupCheckoutRequest stale : List.of(
                staleRequest(oldKey, pPrice, new BigDecimal("100000"), true, pPolicy, new BigDecimal("50000"), false, "150000"),
                staleRequest(oldKey, pPrice, new BigDecimal("120000"), true, pPolicy, new BigDecimal("50000"), true, "170000"))) {
            assertThatThrownBy(() -> groupCheckoutService.executeCheckout(buyerId, stale))
                    .isInstanceOf(ResponseStatusException.class)
                    .hasMessageContaining("xác nhận lại");
        }
        assertThat(jdbcTemplate.queryForObject(
                "SELECT count(*) FROM og_compat.checkout_groups WHERE command_key = ?", Integer.class, oldKey)).isZero();
        assertThat(stock(pPrice)).containsEntry("quantity_held", 0);
        assertThat(stock(pPolicy)).containsEntry("quantity_held", 0);
        assertThat(coinBalance(buyerId)).isEqualTo(coinsBefore);

        // The new preview names each changed item; confirming it creates the order on the new terms
        var after = groupCheckoutService.previewCheckout(buyerId, new GroupCheckoutPreviewRequest("SELF_PICKUP", null, null, 0L, seen));
        assertThat(after.requiresReconfirmation()).isTrue();
        assertThat(after.issues()).extracting(ItemIssueDto::productId, ItemIssueDto::code)
                .contains(org.assertj.core.groups.Tuple.tuple(pPrice, "PRICE_CHANGED"),
                        org.assertj.core.groups.Tuple.tuple(pPolicy, "RETURN_POLICY_CHANGED"));
        var created = groupCheckoutService.executeCheckout(buyerId, staleRequest("PR1-RECONF-" + UUID.randomUUID(),
                pPrice, new BigDecimal("120000"), true, pPolicy, new BigDecimal("50000"), false,
                after.grandTotalPayable().toPlainString()));
        assertThat(created.response().expectedTotal()).isEqualByComparingTo("170000");
        assertThat(created.response().orders()).hasSize(2)
                .anySatisfy(o -> assertThat(o.returnAllowed()).isFalse());
    }

    private GroupCheckoutRequest staleRequest(String key, Long p1, BigDecimal price1, boolean ret1,
                                              Long p2, BigDecimal price2, boolean ret2, String total) {
        return new GroupCheckoutRequest(key, DEFAULT_ADDRESS, "SELF_PICKUP", null, "E_WALLET_MOCK", null, 0L,
                List.of(new GroupCheckoutItemRequest(p1, 1, null, ret1, price1),
                        new GroupCheckoutItemRequest(p2, 1, null, ret2, price2)),
                null, new BigDecimal(total));
    }

    private long coinBalance(Long userId) {
        return jdbcTemplate.queryForObject(
                "SELECT coalesce(sum(points_delta), 0) FROM og_compat.reward_ledger WHERE user_id = ?", Long.class, userId);
    }

    @Test
    @DisplayName("3c. Product-scoped voucher only discounts eligible lines, in any item order, and checks its minimum on them")
    void productScopedVoucher_appliesToEligibleLinesOnly() {
        Long eligible = createActiveUc83Product(sellerA, "PR1 Scoped Eligible", new BigDecimal("100000"), 2, true, false, "SELF_PICKUP");
        Long other = createActiveUc83Product(sellerB, "PR1 Scoped Other", new BigDecimal("60000"), 2, true, false, "SELF_PICKUP");
        String code = createOwnedFixedVoucher(buyerId, new BigDecimal("30000"), "ORDER_DISCOUNT",
                "PRODUCTS", List.of(eligible), new BigDecimal("80000"));

        for (List<Long> order : List.of(List.of(eligible, other), List.of(other, eligible))) {
            var preview = groupCheckoutService.previewCheckout(buyerId, new GroupCheckoutPreviewRequest("SELF_PICKUP", null, code, 0L,
                    order.stream().map(p -> new GroupCheckoutPreviewItemRequest(p, 1, null, null, null)).toList()));
            assertThat(preview.voucherError()).isNull();
            var group = preview.paymentGroups().getFirst();
            assertThat(group.groupVoucherDiscount()).isEqualByComparingTo("30000");
            assertThat(group.expectedTotal()).isEqualByComparingTo("130000");
            assertThat(group.orders()).flatExtracting(PreviewOrderDto::items).allSatisfy(i ->
                    assertThat(i.voucherAllocation()).isEqualByComparingTo(i.productId().equals(eligible) ? "30000" : "0"));
        }

        groupCheckoutService.setConfiguredMaxRedemptionPercentage("100");
        groupCheckoutService.setConfiguredCanonicalPolicyCode("REWARD_CHECKOUT_STANDARD");
        creditBuyerCoins(buyerId, 50000L);
        try (var ignored = SimulatedPoApprovalTestFixture.openScope(groupCheckoutService)) {
            var created = groupCheckoutService.executeCheckout(buyerId, new GroupCheckoutRequest(
                    "PR1-SCOPED-" + UUID.randomUUID(), DEFAULT_ADDRESS, "SELF_PICKUP", null, "E_WALLET_MOCK", code, 50000L,
                    List.of(new GroupCheckoutItemRequest(other, 1, null), new GroupCheckoutItemRequest(eligible, 1, null)),
                    null, new BigDecimal("80000")));
            assertThat(created.response().groupVoucherDiscount()).isEqualByComparingTo("30000");
            assertThat(created.response().coinsUsed()).isEqualTo(50000L);
            assertThat(created.response().expectedTotal()).isEqualByComparingTo("80000");
            var lines = jdbcTemplate.queryForList("""
                    SELECT oi.product_id, oi.voucher_allocation, oi.points_allocation, oi.buyer_line_total
                    FROM og_compat.order_items oi JOIN og_compat.orders o ON o.order_id = oi.order_id
                    WHERE o.group_id = ?""", created.response().groupId());
            assertThat(lines).hasSize(2).allSatisfy(l -> assertThat((BigDecimal) l.get("voucher_allocation"))
                    .isEqualByComparingTo(((Number) l.get("product_id")).longValue() == eligible ? "30000" : "0"));
            assertThat(lines.stream().map(l -> (BigDecimal) l.get("points_allocation")).reduce(BigDecimal.ZERO, BigDecimal::add))
                    .isEqualByComparingTo("50000");
            assertThat(lines.stream().map(l -> (BigDecimal) l.get("buyer_line_total")).reduce(BigDecimal.ZERO, BigDecimal::add))
                    .isEqualByComparingTo("80000");
        } finally {
            groupCheckoutService.setConfiguredMaxRedemptionPercentage(null);
            groupCheckoutService.setConfiguredCanonicalPolicyCode(null);
        }

        // Minimum is checked on the eligible lines (100k), not the whole cart (160k)
        String highMin = createOwnedFixedVoucher(buyerId, new BigDecimal("30000"), "ORDER_DISCOUNT",
                "PRODUCTS", List.of(eligible), new BigDecimal("120000"));
        var belowMin = groupCheckoutService.previewCheckout(buyerId, new GroupCheckoutPreviewRequest("SELF_PICKUP", null, highMin, 0L,
                List.of(new GroupCheckoutPreviewItemRequest(other, 1, null, null, null),
                        new GroupCheckoutPreviewItemRequest(eligible, 1, null, null, null))));
        assertThat(belowMin.voucherError()).isNotBlank();
        assertThat(belowMin.paymentGroups().getFirst().groupVoucherDiscount()).isEqualByComparingTo("0");
        assertThatThrownBy(() -> groupCheckoutService.executeCheckout(buyerId, new GroupCheckoutRequest(
                "PR1-MIN-" + UUID.randomUUID(), DEFAULT_ADDRESS, "SELF_PICKUP", null, "E_WALLET_MOCK", highMin, 0L,
                List.of(new GroupCheckoutItemRequest(other, 1, null), new GroupCheckoutItemRequest(eligible, 1, null)))))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("4. Voucher first then coins; 0-VND group confirms once and skips payment gateway")
    void voucherFirstThenCoins_zeroAmountGroupConfirmsOnceAndSkipsGateway() {
        Long p1 = createActiveUc83Product(sellerA, "PR1 Zero Item 1", new BigDecimal("100000"), 2, true, false, "SELF_PICKUP");
        Long p2 = createActiveUc83Product(sellerB, "PR1 Zero Item 2", new BigDecimal("50000"), 2, true, false, "SELF_PICKUP");
        String voucherCode = createOwnedFixedVoucher(buyerId, new BigDecimal("50000"), "ORDER_DISCOUNT");
        creditBuyerCoins(buyerId, 200000L);

        groupCheckoutService.setConfiguredMaxRedemptionPercentage("100");
        groupCheckoutService.setConfiguredCanonicalPolicyCode("REWARD_CHECKOUT_STANDARD");
        try (var ignored = SimulatedPoApprovalTestFixture.openScope(groupCheckoutService)) {
            String cmdKey = "PR1-ZERO-" + UUID.randomUUID();
            GroupCheckoutRequest req = new GroupCheckoutRequest(
                    cmdKey, DEFAULT_ADDRESS, "SELF_PICKUP", null, "VNPAY",
                    voucherCode, 150000L, // requested 150k, clamped to 100k after 50k voucher!
                    List.of(new GroupCheckoutItemRequest(p1, 1, null), new GroupCheckoutItemRequest(p2, 1, null))
            );

            long coinsBefore = coinBalance(buyerId);
            // The server commits, the response is lost; after a reload the browser resends with the stored key
            var first = groupCheckoutService.executeCheckout(buyerId, req);
            var replay = groupCheckoutService.executeCheckout(buyerId, req);

            assertThat(coinBalance(buyerId)).isEqualTo(coinsBefore - 100000L);
            assertThat(jdbcTemplate.queryForObject(
                    "SELECT count(*) FROM og_compat.checkout_groups WHERE command_key = ?", Integer.class, cmdKey)).isEqualTo(1);
            assertThat(jdbcTemplate.queryForObject("""
                    SELECT count(*) FROM og_compat.inventory_reservations ir
                    JOIN og_compat.order_items oi ON oi.order_item_id = ir.order_item_id
                    JOIN og_compat.orders o ON o.order_id = oi.order_id WHERE o.group_id = ?""",
                    Integer.class, first.response().groupId())).isEqualTo(2);
            assertThat(replay.response().orders()).extracting(OrderResponse::orderId)
                    .containsExactlyElementsOf(first.response().orders().stream().map(OrderResponse::orderId).toList());
            // Changed content needs a new confirmation key
            assertThatThrownBy(() -> groupCheckoutService.executeCheckout(buyerId, new GroupCheckoutRequest(
                    cmdKey, DEFAULT_ADDRESS, "SELF_PICKUP", null, "VNPAY", voucherCode, 90000L, req.items())))
                    .isInstanceOf(ResponseStatusException.class)
                    .hasMessageContaining("COMMAND_KEY_CONFLICT");

            assertThat(first.isIdempotentReplay()).isFalse();
            assertThat(replay.isIdempotentReplay()).isTrue();
            assertThat(replay.response().groupId()).isEqualTo(first.response().groupId());

            var resp = first.response();
            assertThat(resp.state()).isEqualTo(CheckoutGroupEntity.STATE_PAID);
            assertThat(resp.groupSubtotal()).isEqualByComparingTo("150000");
            assertThat(resp.groupVoucherDiscount()).isEqualByComparingTo("50000");
            assertThat(resp.groupPointsDiscount()).isEqualByComparingTo("100000");
            assertThat(resp.coinsUsed()).isEqualTo(100000L);
            assertThat(resp.expectedTotal()).isEqualByComparingTo("0");
            assertThat(resp.orders()).hasSize(2);
            assertThat(resp.orders()).allSatisfy(o -> assertThat(o.status()).isEqualTo(OrderEntity.STATUS_PAID_HELD));

            // Verify DB: exactly 1 zero_checkout_confirmation and 1 DEBIT_CHECKOUT ledger entry
            Integer zeroConfirmCount = jdbcTemplate.queryForObject(
                    "SELECT count(*) FROM og_compat.zero_checkout_confirmations WHERE group_id = ?",
                    Integer.class, resp.groupId());
            Integer debitCount = jdbcTemplate.queryForObject(
                    "SELECT count(*) FROM og_compat.reward_ledger WHERE group_id = ? AND entry_type = 'DEBIT_CHECKOUT'",
                    Integer.class, resp.groupId());
            assertThat(zeroConfirmCount).isEqualTo(1);
            assertThat(debitCount).isEqualTo(1);

            // Gateway must reject opening payment for 0-VND group
            assertThatThrownBy(() -> groupPaymentService.createGroupPayment(buyerId, resp.groupId(), "127.0.0.1"))
                    .isInstanceOf(ResponseStatusException.class);
        } finally {
            groupCheckoutService.setConfiguredMaxRedemptionPercentage(null);
            groupCheckoutService.setConfiguredCanonicalPolicyCode(null);
        }
    }

    @Test
    @DisplayName("4b. Voucher alone reaches 0 VND while the coin gate stays closed; confirmed once")
    void voucherOnlyZeroAmountGroup_confirmsOnceWithoutCoins() {
        Long p1 = createActiveUc83Product(sellerA, "PR1 Voucher Zero 1", new BigDecimal("40000"), 2, true, false, "SELF_PICKUP");
        Long p2 = createActiveUc83Product(sellerB, "PR1 Voucher Zero 2", new BigDecimal("30000"), 2, true, false, "SELF_PICKUP");
        String voucherCode = createOwnedFixedVoucher(buyerId, new BigDecimal("70000"), "ORDER_DISCOUNT");
        GroupCheckoutRequest req = new GroupCheckoutRequest(
                "PR1-VZERO-" + UUID.randomUUID(), DEFAULT_ADDRESS, "SELF_PICKUP", null, "VNPAY",
                voucherCode, 0L,
                List.of(new GroupCheckoutItemRequest(p1, 1, null), new GroupCheckoutItemRequest(p2, 1, null)));

        var first = groupCheckoutService.executeCheckout(buyerId, req);
        var replay = groupCheckoutService.executeCheckout(buyerId, req);

        assertThat(replay.isIdempotentReplay()).isTrue();
        assertThat(first.response().state()).isEqualTo(CheckoutGroupEntity.STATE_PAID);
        assertThat(first.response().expectedTotal()).isEqualByComparingTo("0");
        assertThat(first.response().coinsUsed()).isZero();
        assertThat(first.response().orders()).hasSize(2)
                .allSatisfy(o -> assertThat(o.status()).isEqualTo(OrderEntity.STATUS_PAID_HELD));
        assertThat(stock(p1)).containsEntry("quantity_held", 1).containsEntry("quantity_available", 1);
    }

    private java.util.Map<String, Object> stock(Long productId) {
        return jdbcTemplate.queryForMap(
                "SELECT quantity_held, quantity_available FROM og_compat.products WHERE product_id = ?", productId);
    }

    @Test
    @DisplayName("5 & 6. Paid group idempotent callback, failed retry, expired stock release, and single Buy-Now")
    void paidGroupCallbacksFailedRetryExpiredReleaseAndBuyNowStillWorks() throws Exception {
        // Paid group with FAILED then SUCCESS then repeated SUCCESS
        Long p1 = createActiveUc83Product(sellerA, "PR1 Pay Item 1", new BigDecimal("120000"), 3, true, false, "CARRIER");
        Long p2 = createActiveUc83Product(sellerB, "PR1 Pay Item 2", new BigDecimal("80000"), 3, true, false, "CARRIER");

        String cmdKey = "PR1-PAY-" + UUID.randomUUID();
        var req = new GroupCheckoutRequest(
                cmdKey, DEFAULT_ADDRESS, "CARRIER", "GHN", "E_WALLET_MOCK",
                null, 0L,
                List.of(new GroupCheckoutItemRequest(p1, 1, null), new GroupCheckoutItemRequest(p2, 1, null))
        );
        var created = groupCheckoutService.executeCheckout(buyerId, req);
        var replay = groupCheckoutService.executeCheckout(buyerId, req);
        assertThat(replay.isIdempotentReplay()).isTrue();
        UUID groupId = created.response().groupId();

        // Fail once -> group remains READY, orders remain PAYMENT_PENDING
        var failed = groupPaymentService.processGroupMockPayment(buyerId, new GroupMockPaymentRequest(groupId, "FAILED"), "127.0.0.1");
        assertThat(failed.groupState()).isEqualTo(CheckoutGroupEntity.STATE_READY);

        // Retry SUCCESS -> group becomes PAID, orders become PAID_HELD
        var paid = groupPaymentService.processGroupMockPayment(buyerId, new GroupMockPaymentRequest(groupId, "SUCCESS"), "127.0.0.1");
        assertThat(paid.groupState()).isEqualTo(CheckoutGroupEntity.STATE_PAID);
        assertThat(paid.alreadyConfirmed()).isFalse();
        assertThat(paid.orders()).allSatisfy(o -> assertThat(o.status()).isEqualTo(OrderEntity.STATUS_PAID_HELD));

        // Repeat SUCCESS -> idempotent, alreadyConfirmed = true
        var dup = groupPaymentService.processGroupMockPayment(buyerId, new GroupMockPaymentRequest(groupId, "SUCCESS"), "127.0.0.1");
        assertThat(dup.alreadyConfirmed()).isTrue();

        // HTTP: simulated payment is refused for another account, a VNPAY group, or when the environment disables it
        Long pHttp = createActiveUc83Product(sellerA, "PR1 HTTP Item", new BigDecimal("70000"), 3, true, false, "CARRIER");
        UUID mockGroup = groupCheckoutService.executeCheckout(buyerId, new GroupCheckoutRequest(
                "PR1-HTTP-M-" + UUID.randomUUID(), DEFAULT_ADDRESS, "CARRIER", "GHN", "BANK_TRANSFER_MOCK",
                null, 0L, List.of(new GroupCheckoutItemRequest(pHttp, 1, null)))).response().groupId();
        UUID vnpGroup = groupCheckoutService.executeCheckout(buyerId, new GroupCheckoutRequest(
                "PR1-HTTP-V-" + UUID.randomUUID(), DEFAULT_ADDRESS, "CARRIER", "GHN", "VNPAY",
                null, 0L, List.of(new GroupCheckoutItemRequest(pHttp, 1, null)))).response().groupId();

        mockPay(unverifiedBuyerId, mockGroup).andExpect(status().isForbidden());
        mockPay(buyerId, vnpGroup).andExpect(status().isConflict());
        Object paymentTarget = AopTestUtils.getTargetObject(groupPaymentService);
        ReflectionTestUtils.setField(paymentTarget, "mockPaymentEnabled", false);
        try {
            mockPay(buyerId, mockGroup).andExpect(status().isForbidden());
        } finally {
            ReflectionTestUtils.setField(paymentTarget, "mockPaymentEnabled", true);
        }
        mockPay(buyerId, mockGroup).andExpect(status().isOk()).andExpect(jsonPath("$.groupState").value("PAID"));
        assertThat(jdbcTemplate.queryForList("SELECT state FROM og_compat.checkout_groups WHERE group_id IN (?, ?) ORDER BY state",
                String.class, mockGroup, vnpGroup)).containsExactly("PAID", "READY");

        // Unpaid past the deadline -> the real expiry job cancels the order and returns the stock
        Long pExp = createActiveUc83Product(sellerA, "PR1 Expire Item", new BigDecimal("110000"), 3, true, false, "CARRIER");
        var expCreated = groupCheckoutService.executeCheckout(buyerId, new GroupCheckoutRequest(
                "PR1-EXP-" + UUID.randomUUID(), DEFAULT_ADDRESS, "CARRIER", "GHN", "E_WALLET_MOCK",
                null, 0L, List.of(new GroupCheckoutItemRequest(pExp, 2, null))
        ));
        assertThat(stock(pExp)).containsEntry("quantity_held", 2).containsEntry("quantity_available", 1);

        Object target = AopTestUtils.getTargetObject(orderManagementService);
        Object realClock = ReflectionTestUtils.getField(target, "clock");
        ReflectionTestUtils.setField(target, "clock", Clock.offset(Clock.systemUTC(), Duration.ofHours(2)));
        try {
            orderManagementService.expireOverdueOrders();
            orderManagementService.expireOverdueOrders();
        } finally {
            ReflectionTestUtils.setField(target, "clock", realClock);
        }

        UUID expGroupId = expCreated.response().groupId();
        assertThat(jdbcTemplate.queryForList(
                "SELECT status FROM og_compat.orders WHERE group_id = ?", String.class, expGroupId))
                .containsExactly(OrderEntity.STATUS_CANCELLED);
        assertThat(jdbcTemplate.queryForList("""
                SELECT ir.state FROM og_compat.inventory_reservations ir
                JOIN og_compat.order_items oi ON oi.order_item_id = ir.order_item_id
                JOIN og_compat.orders o ON o.order_id = oi.order_id
                WHERE o.group_id = ?
                """, String.class, expGroupId)).containsExactly("RELEASED");
        assertThat(stock(pExp)).containsEntry("quantity_held", 0).containsEntry("quantity_available", 3);

        // Buyer cancelling one unpaid order releases that order's whole quantity, once
        Long pCancel = createActiveUc83Product(sellerA, "PR1 Cancel Item", new BigDecimal("60000"), 3, true, false, "CARRIER");
        var toCancel = groupCheckoutService.executeCheckout(buyerId, new GroupCheckoutRequest(
                "PR1-CXL-" + UUID.randomUUID(), DEFAULT_ADDRESS, "CARRIER", "GHN", "E_WALLET_MOCK",
                null, 0L, List.of(new GroupCheckoutItemRequest(pCancel, 2, null))
        ));
        Long cancelOrderId = toCancel.response().orders().getFirst().orderId();
        orderManagementService.cancelBuyerOrder(buyerId, cancelOrderId, "Đổi ý");
        orderManagementService.cancelBuyerOrder(buyerId, cancelOrderId, "Đổi ý");
        assertThat(stock(pCancel)).containsEntry("quantity_held", 0).containsEntry("quantity_available", 3);

        // Single-item Buy-Now still creates a real order and holds one unit
        Long pSingle = createActiveUc83Product(sellerA, "PR1 BuyNow Single", new BigDecimal("95000"), 2, true, false, "CARRIER");
        var singlePreview = checkoutService.getCheckoutPreview(buyerId, pSingle, null, null);
        assertThat(singlePreview.productId()).isEqualTo(pSingle);
        Long addressId = address(buyerId, false);
        address(sellerA, true);
        var buyNow = checkoutService.executeBuyNow(buyerId, new com.oldbutgold.shop.modules.commerce.application.CheckoutDtos.BuyNowRequest(
                pSingle, addressId, null, null, null, 0L, "PR1-BUYNOW-" + UUID.randomUUID(), null));
        assertThat(buyNow.response().status()).isEqualTo(OrderEntity.STATUS_PAYMENT_PENDING);
        assertThat(buyNow.response().totalAmount()).isEqualByComparingTo("125000");
        assertThat(stock(pSingle)).containsEntry("quantity_held", 1).containsEntry("quantity_available", 1);
    }

    @Test
    @DisplayName("7. Lost-response recovery lookup by commandKey: owner recovers paid & 0-VND group, missing returns 404, other buyer gets 403")
    void recoveryLookupByCommandKey_enforcesOwnershipAndDistinguishesNotFound() throws Exception {
        // Blank commandKey -> 400; unknown commandKey -> 404
        lookupByCommandKey(buyerId, "   ").andExpect(status().isBadRequest());
        lookupByCommandKey(buyerId, "PR1-MISSING-" + UUID.randomUUID()).andExpect(status().isNotFound());

        // 1. Paid group recovery by commandKey
        Long pPaid = createActiveUc83Product(sellerA, "PR1 Recover Paid", new BigDecimal("110000"), 3, true, false, "CARRIER");
        String paidCmdKey = "PR1-RECOVER-PAID-" + UUID.randomUUID();
        var paidCreated = groupCheckoutService.executeCheckout(buyerId, new GroupCheckoutRequest(
                paidCmdKey, DEFAULT_ADDRESS, "CARRIER", "GHN", "E_WALLET_MOCK",
                null, 0L, List.of(new GroupCheckoutItemRequest(pPaid, 1, null))
        ));

        lookupByCommandKey(buyerId, paidCmdKey)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.groupId").value(paidCreated.response().groupId().toString()))
                .andExpect(jsonPath("$.commandKey").value(paidCmdKey))
                .andExpect(jsonPath("$.paymentMethod").value("E_WALLET_MOCK"))
                .andExpect(jsonPath("$.state").value("READY"))
                .andExpect(jsonPath("$.orders.length()").value(1));

        // Another buyer must never view or recover this group
        lookupByCommandKey(unverifiedBuyerId, paidCmdKey).andExpect(status().isForbidden());

        // 2. 0-VND group (Voucher + Coins) recovery by commandKey
        Long pZero = createActiveUc83Product(sellerB, "PR1 Recover Zero", new BigDecimal("80000"), 3, true, false, "SELF_PICKUP");
        String voucherCode = createOwnedFixedVoucher(buyerId, new BigDecimal("30000"), "ORDER_DISCOUNT");
        creditBuyerCoins(buyerId, 100000L);
        String zeroCmdKey = "PR1-RECOVER-ZERO-" + UUID.randomUUID();

        groupCheckoutService.setConfiguredMaxRedemptionPercentage("100");
        groupCheckoutService.setConfiguredCanonicalPolicyCode("REWARD_CHECKOUT_STANDARD");
        try (var ignored = SimulatedPoApprovalTestFixture.openScope(groupCheckoutService)) {
            var zeroCreated = groupCheckoutService.executeCheckout(buyerId, new GroupCheckoutRequest(
                    zeroCmdKey, DEFAULT_ADDRESS, "SELF_PICKUP", null, "E_WALLET_MOCK",
                    voucherCode, 50000L, List.of(new GroupCheckoutItemRequest(pZero, 1, null))
            ));

            lookupByCommandKey(buyerId, zeroCmdKey)
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.groupId").value(zeroCreated.response().groupId().toString()))
                    .andExpect(jsonPath("$.state").value("PAID"))
                    .andExpect(jsonPath("$.expectedTotal").value(0))
                    .andExpect(jsonPath("$.groupVoucherDiscount").value(30000))
                    .andExpect(jsonPath("$.groupPointsDiscount").value(50000))
                    .andExpect(jsonPath("$.coinsUsed").value(50000));

            lookupByCommandKey(unverifiedBuyerId, zeroCmdKey).andExpect(status().isForbidden());
        } finally {
            groupCheckoutService.setConfiguredMaxRedemptionPercentage(null);
            groupCheckoutService.setConfiguredCanonicalPolicyCode(null);
        }
    }

    @Test
    @DisplayName("8. In-flight checkout held before commit: lookup sees 404, same-key retry waits on lock and returns single group")
    void inFlightCheckoutBeforeCommit_lookupReturns404_concurrentRetryWaitsAndRecoversSingleGroup() throws Exception {
        // Plenty of stock (5) so a duplicate order would succeed if concurrency control failed
        Long p1 = createActiveUc83Product(sellerA, "PR1 InFlight Item", new BigDecimal("100000"), 5, true, false, "CARRIER");
        String cmdKey = "PR1-INFLIGHT-" + UUID.randomUUID();
        GroupCheckoutRequest req = new GroupCheckoutRequest(
                cmdKey, DEFAULT_ADDRESS, "CARRIER", "GHN", "E_WALLET_MOCK",
                null, 0L, List.of(new GroupCheckoutItemRequest(p1, 1, null))
        );

        var inFlightExecuted = new java.util.concurrent.CountDownLatch(1);
        var allowCommit = new java.util.concurrent.CountDownLatch(1);
        var executor = java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            // Thread 1 executes checkout inside a transaction and pauses BEFORE commit
            var firstFuture = executor.submit(() -> transactionTemplate.execute(st -> {
                var result = groupCheckoutService.executeCheckout(buyerId, req);
                inFlightExecuted.countDown();
                try {
                    if (!allowCommit.await(15, java.util.concurrent.TimeUnit.SECONDS)) {
                        throw new IllegalStateException("Timed out waiting for allowCommit latch");
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException(e);
                }
                return result;
            }));

            assertThat(inFlightExecuted.await(15, java.util.concurrent.TimeUnit.SECONDS)).isTrue();

            // While Thread 1 is uncommitted, lookup by commandKey MUST return 404 (not visible yet)
            lookupByCommandKey(buyerId, cmdKey).andExpect(status().isNotFound());

            // Thread 2 retries with the EXACT SAME commandKey while Thread 1 still holds the advisory lock
            var retryStarted = new java.util.concurrent.CountDownLatch(1);
            var secondFuture = executor.submit(() -> {
                retryStarted.countDown();
                return groupCheckoutService.executeCheckout(buyerId, req);
            });
            assertThat(retryStarted.await(10, java.util.concurrent.TimeUnit.SECONDS)).isTrue();

            // Release Thread 1 to commit -> Thread 2 unblocks and observes the committed group
            allowCommit.countDown();

            var first = firstFuture.get(15, java.util.concurrent.TimeUnit.SECONDS);
            var second = secondFuture.get(15, java.util.concurrent.TimeUnit.SECONDS);

            assertThat(first.isIdempotentReplay()).isFalse();
            assertThat(second.isIdempotentReplay()).isTrue();
            assertThat(second.response().groupId()).isEqualTo(first.response().groupId());

            // Lookup by commandKey now returns 200 with exact groupId
            lookupByCommandKey(buyerId, cmdKey)
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.groupId").value(first.response().groupId().toString()))
                    .andExpect(jsonPath("$.orders.length()").value(1));

            // DB assertions: strictly 1 group, 1 order, 1 reservation, stock held = 1 / available = 4
            assertThat(jdbcTemplate.queryForObject(
                    "SELECT count(*) FROM og_compat.checkout_groups WHERE command_key = ?", Integer.class, cmdKey)).isEqualTo(1);
            assertThat(jdbcTemplate.queryForObject(
                    "SELECT count(*) FROM og_compat.orders WHERE group_id = ?", Integer.class, first.response().groupId())).isEqualTo(1);
            assertThat(jdbcTemplate.queryForObject("""
                    SELECT count(*) FROM og_compat.inventory_reservations ir
                    JOIN og_compat.order_items oi ON oi.order_item_id = ir.order_item_id
                    JOIN og_compat.orders o ON o.order_id = oi.order_id WHERE o.group_id = ?""",
                    Integer.class, first.response().groupId())).isEqualTo(1);
            assertThat(stock(p1)).containsEntry("quantity_held", 1).containsEntry("quantity_available", 4);
        } finally {
            allowCommit.countDown();
            executor.shutdownNow();
        }
    }

    @Test
    @DisplayName("9. Concurrent overlapping retries with same commandKey (Paid + 0-VND Voucher/Coins) create exactly one group and one ledger entry")
    void concurrentSameCommandKey_paidAndZeroAmountVoucherCoins_createSingleGroupAndSingleLedger() throws Exception {
        var executor = java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            // Sub-case A: Paid multi-seller group with overlapping concurrent requests on same commandKey
            Long pA = createActiveUc83Product(sellerA, "PR1 Conc Paid A", new BigDecimal("120000"), 5, true, false, "CARRIER");
            Long pB = createActiveUc83Product(sellerB, "PR1 Conc Paid B", new BigDecimal("80000"), 5, true, false, "CARRIER");
            String paidKey = "PR1-CONC-PAID-" + UUID.randomUUID();
            GroupCheckoutRequest paidReq = new GroupCheckoutRequest(
                    paidKey, DEFAULT_ADDRESS, "CARRIER", "GHN", "E_WALLET_MOCK",
                    null, 0L, List.of(new GroupCheckoutItemRequest(pA, 1, null), new GroupCheckoutItemRequest(pB, 1, null))
            );

            var paidBarrier = new java.util.concurrent.CyclicBarrier(2);
            var paidF1 = executor.submit(() -> {
                paidBarrier.await(10, java.util.concurrent.TimeUnit.SECONDS);
                return groupCheckoutService.executeCheckout(buyerId, paidReq);
            });
            var paidF2 = executor.submit(() -> {
                paidBarrier.await(10, java.util.concurrent.TimeUnit.SECONDS);
                return groupCheckoutService.executeCheckout(buyerId, paidReq);
            });

            var pRes1 = paidF1.get(15, java.util.concurrent.TimeUnit.SECONDS);
            var pRes2 = paidF2.get(15, java.util.concurrent.TimeUnit.SECONDS);
            assertThat(pRes1.response().groupId()).isEqualTo(pRes2.response().groupId());
            assertThat(List.of(pRes1.isIdempotentReplay(), pRes2.isIdempotentReplay())).containsExactlyInAnyOrder(false, true);

            UUID paidGroupId = pRes1.response().groupId();
            assertThat(jdbcTemplate.queryForObject(
                    "SELECT count(*) FROM og_compat.checkout_groups WHERE command_key = ?", Integer.class, paidKey)).isEqualTo(1);
            assertThat(jdbcTemplate.queryForObject(
                    "SELECT count(*) FROM og_compat.orders WHERE group_id = ?", Integer.class, paidGroupId)).isEqualTo(2);
            assertThat(jdbcTemplate.queryForObject("""
                    SELECT count(*) FROM og_compat.inventory_reservations ir
                    JOIN og_compat.order_items oi ON oi.order_item_id = ir.order_item_id
                    JOIN og_compat.orders o ON o.order_id = oi.order_id WHERE o.group_id = ?""",
                    Integer.class, paidGroupId)).isEqualTo(2);
            assertThat(stock(pA)).containsEntry("quantity_held", 1).containsEntry("quantity_available", 4);
            assertThat(stock(pB)).containsEntry("quantity_held", 1).containsEntry("quantity_available", 4);

            // Sub-case B: 0-VND group (Voucher first + Coins second) with overlapping concurrent requests on same commandKey
            Long zA = createActiveUc83Product(sellerA, "PR1 Conc Zero A", new BigDecimal("100000"), 5, true, false, "SELF_PICKUP");
            Long zB = createActiveUc83Product(sellerB, "PR1 Conc Zero B", new BigDecimal("50000"), 5, true, false, "SELF_PICKUP");
            String voucherCode = createOwnedFixedVoucher(buyerId, new BigDecimal("50000"), "ORDER_DISCOUNT");
            creditBuyerCoins(buyerId, 200000L);
            long coinsBefore = coinBalance(buyerId);
            String zeroKey = "PR1-CONC-ZERO-" + UUID.randomUUID();
            GroupCheckoutRequest zeroReq = new GroupCheckoutRequest(
                    zeroKey, DEFAULT_ADDRESS, "SELF_PICKUP", null, "E_WALLET_MOCK",
                    voucherCode, 100000L,
                    List.of(new GroupCheckoutItemRequest(zA, 1, null), new GroupCheckoutItemRequest(zB, 1, null))
            );

            groupCheckoutService.setConfiguredMaxRedemptionPercentage("100");
            groupCheckoutService.setConfiguredCanonicalPolicyCode("REWARD_CHECKOUT_STANDARD");
            try (var ignored = SimulatedPoApprovalTestFixture.openScope(groupCheckoutService)) {
                var zeroBarrier = new java.util.concurrent.CyclicBarrier(2);
                var zeroF1 = executor.submit(() -> {
                    zeroBarrier.await(10, java.util.concurrent.TimeUnit.SECONDS);
                    return groupCheckoutService.executeCheckout(buyerId, zeroReq);
                });
                var zeroF2 = executor.submit(() -> {
                    zeroBarrier.await(10, java.util.concurrent.TimeUnit.SECONDS);
                    return groupCheckoutService.executeCheckout(buyerId, zeroReq);
                });

                var zRes1 = zeroF1.get(15, java.util.concurrent.TimeUnit.SECONDS);
                var zRes2 = zeroF2.get(15, java.util.concurrent.TimeUnit.SECONDS);
                assertThat(zRes1.response().groupId()).isEqualTo(zRes2.response().groupId());
                assertThat(List.of(zRes1.isIdempotentReplay(), zRes2.isIdempotentReplay())).containsExactlyInAnyOrder(false, true);
                assertThat(zRes1.response().state()).isEqualTo(CheckoutGroupEntity.STATE_PAID);
                assertThat(zRes1.response().expectedTotal()).isEqualByComparingTo("0");

                UUID zeroGroupId = zRes1.response().groupId();
                assertThat(jdbcTemplate.queryForObject(
                        "SELECT count(*) FROM og_compat.checkout_groups WHERE command_key = ?", Integer.class, zeroKey)).isEqualTo(1);
                assertThat(jdbcTemplate.queryForObject(
                        "SELECT count(*) FROM og_compat.orders WHERE group_id = ?", Integer.class, zeroGroupId)).isEqualTo(2);
                assertThat(jdbcTemplate.queryForObject("""
                        SELECT count(*) FROM og_compat.inventory_reservations ir
                        JOIN og_compat.order_items oi ON oi.order_item_id = ir.order_item_id
                        JOIN og_compat.orders o ON o.order_id = oi.order_id WHERE o.group_id = ?""",
                        Integer.class, zeroGroupId)).isEqualTo(2);
                assertThat(jdbcTemplate.queryForObject(
                        "SELECT count(*) FROM og_compat.checkout_redemptions WHERE group_id = ?", Integer.class, zeroGroupId)).isEqualTo(1);
                assertThat(jdbcTemplate.queryForObject(
                        "SELECT count(*) FROM og_compat.zero_checkout_confirmations WHERE group_id = ?", Integer.class, zeroGroupId)).isEqualTo(1);
                assertThat(jdbcTemplate.queryForObject(
                        "SELECT count(*) FROM og_compat.reward_ledger WHERE group_id = ? AND entry_type = 'DEBIT_CHECKOUT'", Integer.class, zeroGroupId)).isEqualTo(1);
                assertThat(coinBalance(buyerId)).isEqualTo(coinsBefore - 100000L);
                assertThat(stock(zA)).containsEntry("quantity_held", 1).containsEntry("quantity_available", 4);
                assertThat(stock(zB)).containsEntry("quantity_held", 1).containsEntry("quantity_available", 4);
            } finally {
                groupCheckoutService.setConfiguredMaxRedemptionPercentage(null);
                groupCheckoutService.setConfiguredCanonicalPolicyCode(null);
            }
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    @DisplayName("10. Manual address 404 -> commit -> retry with default address returns 409 COMMAND_KEY_CONFLICT -> lookup recovers original group & manual address")
    void manualAddressInFlight404_thenDefaultAddressRetry409CommandKeyConflict_recoversOriginalGroupAndPreservesManualAddress() throws Exception {
        // Plenty of stock (5) + Voucher + Coins so any duplicate creation or double debit is immediately caught
        Long p1 = createActiveUc83Product(sellerA, "PR1 ManualAddr Item 1", new BigDecimal("100000"), 5, true, false, "SELF_PICKUP");
        Long p2 = createActiveUc83Product(sellerB, "PR1 ManualAddr Item 2", new BigDecimal("50000"), 5, true, false, "SELF_PICKUP");
        String voucherCode = createOwnedFixedVoucher(buyerId, new BigDecimal("50000"), "ORDER_DISCOUNT");
        creditBuyerCoins(buyerId, 200000L);
        long coinsBefore = coinBalance(buyerId);

        ShippingAddressDto manualAddress = new ShippingAddressDto(
                "Nguoi Nhan Nhap Tay", "0988777666", "TP Ho Chi Minh", "Quan 7", "Phuong Tan Phong", "999 Duong Nhap Tay"
        );
        String cmdKey = "PR1-404-409-" + UUID.randomUUID();
        GroupCheckoutRequest manualReq = new GroupCheckoutRequest(
                cmdKey, manualAddress, "SELF_PICKUP", null, "E_WALLET_MOCK",
                voucherCode, 100000L,
                List.of(new GroupCheckoutItemRequest(p1, 1, null), new GroupCheckoutItemRequest(p2, 1, null))
        );

        var inFlightExecuted = new java.util.concurrent.CountDownLatch(1);
        var allowCommit = new java.util.concurrent.CountDownLatch(1);
        var executor = java.util.concurrent.Executors.newSingleThreadExecutor();

        groupCheckoutService.setConfiguredMaxRedemptionPercentage("100");
        groupCheckoutService.setConfiguredCanonicalPolicyCode("REWARD_CHECKOUT_STANDARD");
        try (var ignored = SimulatedPoApprovalTestFixture.openScope(groupCheckoutService)) {
            // 1. Hold tx 1 (manual address) before commit using deterministic latch (no sleep)
            var firstFuture = executor.submit(() -> transactionTemplate.execute(st -> {
                var result = groupCheckoutService.executeCheckout(buyerId, manualReq);
                inFlightExecuted.countDown();
                try {
                    if (!allowCommit.await(15, java.util.concurrent.TimeUnit.SECONDS)) {
                        throw new IllegalStateException("Timed out waiting for allowCommit latch");
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException(e);
                }
                return result;
            }));

            assertThat(inFlightExecuted.await(15, java.util.concurrent.TimeUnit.SECONDS)).isTrue();

            // 2. Reload lookup BEFORE commit MUST return 404
            lookupByCommandKey(buyerId, cmdKey).andExpect(status().isNotFound());

            // 3. Release tx 1 so the original group commits with manualAddress
            allowCommit.countDown();
            var created = firstFuture.get(15, java.util.concurrent.TimeUnit.SECONDS);
            UUID originalGroupId = created.response().groupId();
            assertThat(created.isIdempotentReplay()).isFalse();
            assertThat(created.response().state()).isEqualTo(CheckoutGroupEntity.STATE_PAID);
            assertThat(created.response().expectedTotal()).isEqualByComparingTo("0");

            // 4. Retry via HTTP with the SAME commandKey but reloaded DEFAULT_ADDRESS -> MUST return 409 COMMAND_KEY_CONFLICT
            String defaultRetryBody = """
                    {
                      "commandKey": "%s",
                      "shippingAddress": {
                        "recipientName": "%s",
                        "phoneNumber": "%s",
                        "province": "%s",
                        "district": "%s",
                        "ward": "%s",
                        "detailAddress": "%s"
                      },
                      "deliveryMethod": "SELF_PICKUP",
                      "carrier": null,
                      "paymentMethod": "E_WALLET_MOCK",
                      "voucherCode": "%s",
                      "coinsRequested": 100000,
                      "expectedTotal": 0,
                      "items": [
                        {"productId": %d, "quantity": 1},
                        {"productId": %d, "quantity": 1}
                      ]
                    }
                    """.formatted(
                    cmdKey,
                    DEFAULT_ADDRESS.recipientName(), DEFAULT_ADDRESS.phoneNumber(),
                    DEFAULT_ADDRESS.province(), DEFAULT_ADDRESS.district(),
                    DEFAULT_ADDRESS.ward(), DEFAULT_ADDRESS.detailAddress(),
                    voucherCode, p1, p2
            );
            mockMvc.perform(post("/api/v1/commerce/checkout/groups")
                            .with(jwt().jwt(t -> t.subject(String.valueOf(buyerId))).authorities(new SimpleGrantedAuthority("ROLE_BUYER")))
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(defaultRetryBody))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("COMMAND_KEY_CONFLICT")));

            // 5. Recovery lookup by commandKey MUST return 200 with exact originalGroupId for owner (and 403 for other buyer)
            lookupByCommandKey(buyerId, cmdKey)
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.groupId").value(originalGroupId.toString()))
                    .andExpect(jsonPath("$.state").value("PAID"))
                    .andExpect(jsonPath("$.expectedTotal").value(0))
                    .andExpect(jsonPath("$.groupVoucherDiscount").value(50000))
                    .andExpect(jsonPath("$.coinsUsed").value(100000));
            lookupByCommandKey(unverifiedBuyerId, cmdKey).andExpect(status().isForbidden());

            // 6. PostgreSQL verification: strictly 1 group, 2 orders, 2 reservations, 1 voucher redemption,
            //    1 zero confirmation, 1 DEBIT_CHECKOUT, exact remaining coin balance, AND original manual address preserved!
            assertThat(jdbcTemplate.queryForObject(
                    "SELECT count(*) FROM og_compat.checkout_groups WHERE command_key = ?", Integer.class, cmdKey)).isEqualTo(1);
            assertThat(jdbcTemplate.queryForObject(
                    "SELECT count(*) FROM og_compat.orders WHERE group_id = ?", Integer.class, originalGroupId)).isEqualTo(2);
            assertThat(jdbcTemplate.queryForObject("""
                    SELECT count(*) FROM og_compat.inventory_reservations ir
                    JOIN og_compat.order_items oi ON oi.order_item_id = ir.order_item_id
                    JOIN og_compat.orders o ON o.order_id = oi.order_id WHERE o.group_id = ?""",
                    Integer.class, originalGroupId)).isEqualTo(2);
            assertThat(jdbcTemplate.queryForObject(
                    "SELECT count(*) FROM og_compat.checkout_redemptions WHERE group_id = ?", Integer.class, originalGroupId)).isEqualTo(1);
            assertThat(jdbcTemplate.queryForObject(
                    "SELECT count(*) FROM og_compat.zero_checkout_confirmations WHERE group_id = ?", Integer.class, originalGroupId)).isEqualTo(1);
            assertThat(jdbcTemplate.queryForObject(
                    "SELECT count(*) FROM og_compat.reward_ledger WHERE group_id = ? AND entry_type = 'DEBIT_CHECKOUT'", Integer.class, originalGroupId)).isEqualTo(1);
            assertThat(coinBalance(buyerId)).isEqualTo(coinsBefore - 100000L);
            assertThat(stock(p1)).containsEntry("quantity_held", 1).containsEntry("quantity_available", 4);
            assertThat(stock(p2)).containsEntry("quantity_held", 1).containsEntry("quantity_available", 4);

            var savedAddresses = jdbcTemplate.queryForList("""
                    SELECT shipping_recipient_name, shipping_phone_number, shipping_detail_address
                    FROM og_compat.orders WHERE group_id = ?""", originalGroupId);
            assertThat(savedAddresses).hasSize(2).allSatisfy(row -> {
                assertThat(row.get("shipping_recipient_name")).isEqualTo("Nguoi Nhan Nhap Tay");
                assertThat(row.get("shipping_phone_number")).isEqualTo("0988777666");
                assertThat(row.get("shipping_detail_address")).isEqualTo("999 Duong Nhap Tay");
            });
        } finally {
            allowCommit.countDown();
            executor.shutdownNow();
            groupCheckoutService.setConfiguredMaxRedemptionPercentage(null);
            groupCheckoutService.setConfiguredCanonicalPolicyCode(null);
        }
    }

    private org.springframework.test.web.servlet.ResultActions lookupByCommandKey(Long userId, String commandKey) throws Exception {
        return mockMvc.perform(get("/api/v1/commerce/checkout/groups/by-command-key")
                .param("commandKey", commandKey)
                .with(jwt().jwt(t -> t.subject(String.valueOf(userId))).authorities(new SimpleGrantedAuthority("ROLE_BUYER"))));
    }

    private Long address(Long userId, boolean isDefault) {
        return jdbcTemplate.queryForObject(
                "INSERT INTO og_compat.addresses(user_id, recipient_name, phone_number, province, district, ward, detail_address, is_default, ghn_province_id, ghn_district_id, ghn_ward_code) "
                        + "VALUES (?, 'Nguyen Van Mua', '0901234567', 'TP Ho Chi Minh', 'Quan 1', 'Phuong Ben Nghe', '123 Le Loi', ?, 201, 1442, '20101') RETURNING address_id",
                Long.class, userId, isDefault);
    }

    private org.springframework.test.web.servlet.ResultActions mockPay(Long userId, UUID groupId) throws Exception {
        return mockMvc.perform(post("/api/v1/payments/group-mock-process")
                .with(jwt().jwt(t -> t.subject(String.valueOf(userId))).authorities(new SimpleGrantedAuthority("ROLE_BUYER")))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"groupId\":\"" + groupId + "\",\"outcome\":\"SUCCESS\"}"));
    }
}

