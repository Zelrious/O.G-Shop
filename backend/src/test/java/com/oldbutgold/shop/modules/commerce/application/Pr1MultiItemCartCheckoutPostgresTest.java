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
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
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

    private void ensureCanonicalRewardPolicy() {
        Integer count = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM og_compat.reward_policies WHERE policy_code = 'REWARD_CHECKOUT_STANDARD'",
                Integer.class);
        if (count == null || count == 0) {
            jdbcTemplate.update("""
                    INSERT INTO og_compat.reward_policies(policy_code, name, point_value, is_active)
                    VALUES ('REWARD_CHECKOUT_STANDARD', 'Standard Checkout Coin Policy', 1, true)
                    """);
        }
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

            Long rid = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.product_revisions(
                        product_id, revision_no, provenance, listed_unit_price, quantity, return_allowed, delivery_options, content_snapshot
                    ) VALUES (?, 1, 'UC83', ?, ?, ?, ?::jsonb, '{}'::jsonb)
                    RETURNING revision_id
                    """, Long.class, pid, price, qty, returnAllowed, deliveryJson);

            jdbcTemplate.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'IMAGE', 't/img', repeat('a', 64), 100, 10, 0)", rid);
            jdbcTemplate.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'VIDEO', 't/vid', repeat('a', 64), 100, 10, 1)", rid);

            jdbcTemplate.update("UPDATE og_compat.product_revisions SET state = 'SUBMITTED', submitted_at = CURRENT_TIMESTAMP WHERE revision_id = ?", rid);
            jdbcTemplate.update("UPDATE og_compat.products SET status = 'PENDING', current_revision_id = ? WHERE product_id = ?", rid, pid);

            Long decId = jdbcTemplate.queryForObject(
                    "INSERT INTO og_compat.product_moderation_decisions(product_id, revision_id, reviewer_id, decision, product_version, command_key) VALUES (?, ?, ?, 'APPROVED', 0, ?) RETURNING decision_id",
                    Long.class, pid, rid, ktvId, "PR1_MD_" + UUID.randomUUID());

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
                    SET status = 'ACTIVE', public_revision_id = ?, listed_price = ?, quantity_total = ?, quantity_available = ?,
                        return_allowed = ?, requires_buyer_ekyc = ?, delivery_options = ?::jsonb
                    WHERE product_id = ?
                    """, rid, price, qty, qty, returnAllowed, requiresBuyerEkyc, deliveryJson, pid);
            return pid;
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
                        BigDecimal.ZERO,
                        "CHECKOUT",
                        List.of(),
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

            var first = groupCheckoutService.executeCheckout(buyerId, req);
            var replay = groupCheckoutService.executeCheckout(buyerId, req);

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
    @DisplayName("5 & 6. Paid group idempotent callback, failed retry, expired stock release, and single Buy-Now")
    void paidGroupCallbacksFailedRetryExpiredReleaseAndBuyNowStillWorks() {
        // Paid group with FAILED then SUCCESS then repeated SUCCESS
        Long p1 = createActiveUc83Product(sellerA, "PR1 Pay Item 1", new BigDecimal("120000"), 3, true, false, "CARRIER");
        Long p2 = createActiveUc83Product(sellerB, "PR1 Pay Item 2", new BigDecimal("80000"), 3, true, false, "CARRIER");

        String cmdKey = "PR1-PAY-" + UUID.randomUUID();
        var req = new GroupCheckoutRequest(
                cmdKey, DEFAULT_ADDRESS, "CARRIER", "GHN", "VNPAY",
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

        // Expired group -> group EXPIRED, orders CANCELLED, reservations RELEASED
        Long pExp = createActiveUc83Product(sellerA, "PR1 Expire Item", new BigDecimal("110000"), 2, true, false, "CARRIER");
        var expCreated = groupCheckoutService.executeCheckout(buyerId, new GroupCheckoutRequest(
                "PR1-EXP-" + UUID.randomUUID(), DEFAULT_ADDRESS, "CARRIER", "GHN", "VNPAY",
                null, 0L, List.of(new GroupCheckoutItemRequest(pExp, 1, null))
        ));
        var expired = groupPaymentService.processGroupMockPayment(buyerId, new GroupMockPaymentRequest(expCreated.response().groupId(), "EXPIRED"), "127.0.0.1");
        assertThat(expired.groupState()).isEqualTo(CheckoutGroupEntity.STATE_EXPIRED);
        assertThat(expired.orders()).allSatisfy(o -> assertThat(o.status()).isEqualTo(OrderEntity.STATUS_CANCELLED));

        Integer releasedRes = jdbcTemplate.queryForObject("""
                SELECT count(*) FROM og_compat.inventory_reservations ir
                JOIN og_compat.order_items oi ON oi.order_item_id = ir.order_item_id
                JOIN og_compat.orders o ON o.order_id = oi.order_id
                WHERE o.checkout_group_id = ? AND ir.state = 'RELEASED'
                """, Integer.class, expCreated.response().groupId());
        assertThat(releasedRes).isEqualTo(1);

        // Single-item Buy-Now still works
        Long pSingle = createActiveUc83Product(sellerA, "PR1 BuyNow Single", new BigDecimal("95000"), 2, true, false, "CARRIER");
        var singlePreview = checkoutService.getCheckoutPreview(buyerId, pSingle, null, null);
        assertThat(singlePreview.productId()).isEqualTo(pSingle);
    }
}

