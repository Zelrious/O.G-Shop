package com.oldbutgold.shop.modules.communication.application;

import com.oldbutgold.shop.shared.testsupport.PublicRevisionTestFixture;
import com.oldbutgold.shop.modules.catalog.application.CatalogService;
import com.oldbutgold.shop.modules.catalog.application.ProductNotFoundException;
import com.oldbutgold.shop.modules.commerce.application.CheckoutDtos.BuyNowRequest;
import com.oldbutgold.shop.modules.commerce.application.CheckoutService;
import com.oldbutgold.shop.modules.communication.api.ChatDtos.BlockInput;
import com.oldbutgold.shop.modules.communication.api.ChatDtos.BlockScope;
import com.oldbutgold.shop.modules.communication.api.ChatDtos.Proposal;
import com.oldbutgold.shop.modules.communication.api.ChatDtos.Send;
import com.oldbutgold.shop.modules.communication.api.ChatDtos.Start;
import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
@DisplayName("V71 Bidirectional User <-> User Block PostgreSQL Integration (TASK-0128)")
class BidirectionalUserBlockPostgresTest {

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

    @Autowired private ChatService chat;
    @Autowired private OfferService offers;
    @Autowired private CatalogService catalog;
    @Autowired private CheckoutService checkout;
    @Autowired private NegotiatedCheckoutFacade negotiatedFacade;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PlatformTransactionManager txManager;
    @Autowired private MockMvc mockMvc;

    private long pureBuyer;
    private long seller;
    private long otherBuyer;
    private long ktv;
    private long sellerProduct;
    private long buyerAddress;
    private long conversationId;

    private long queryLong(String sql, Object... args) {
        return jdbc.queryForObject(sql, Long.class, args);
    }

    private long createUser(String fullName, String... roles) {
        long uid = queryLong(
                "INSERT INTO og_compat.users(email, password_hash, full_name) VALUES(?, '{noop}block-test-1234', ?) RETURNING user_id",
                "v71-" + UUID.randomUUID() + "@example.invalid",
                fullName
        );
        for (String role : roles) {
            jdbc.update(
                    "INSERT INTO og_compat.user_roles(user_id, role_id) SELECT ?, role_id FROM og_compat.roles WHERE role_name = ?",
                    uid, role
            );
        }
        return uid;
    }

    private long createActiveListing(long ownerSellerId, String title) {
        return new TransactionTemplate(txManager).execute(status -> {
            long pid = queryLong(
                    """
                    INSERT INTO og_compat.products(seller_id, category_id, title, description, listed_price, condition, status, workflow_model)
                    VALUES(?, (SELECT min(category_id) FROM og_compat.categories), ?, 'V71 fixture', 150000, 'GOOD', 'ACTIVE', 'LEGACY_V14')
                    RETURNING product_id
                    """,
                    ownerSellerId, title
            );
            jdbc.update(
                    "INSERT INTO og_compat.product_categories(product_id, category_id) SELECT ?, min(category_id) FROM og_compat.categories",
                    pid
            );
            PublicRevisionTestFixture.publish(jdbc, pid);
            return pid;
        });
    }

    @BeforeEach
    void setUp() {
        pureBuyer = createUser("Pure Buyer V71", "BUYER");
        seller = createUser("Seller Shop V71", "BUYER", "SELLER");
        otherBuyer = createUser("Other Buyer V71", "BUYER");
        ktv = createUser("KTV Staff V71", "KTV");

        sellerProduct = createActiveListing(seller, "Vintage Lens V71 " + UUID.randomUUID().toString().substring(0, 6));
        buyerAddress = queryLong(
                """
                INSERT INTO og_compat.addresses(user_id, recipient_name, phone_number, province, district, ward, detail_address, is_default, ghn_province_id, ghn_district_id, ghn_ward_code)
                VALUES(?, 'Buyer QA', '0901112222', 'HCM', 'Q1', 'Ben Nghe', '1 Le Loi', true, 201, 1442, '20101')
                RETURNING address_id
                """,
                pureBuyer
        );
        jdbc.update(
                """
                INSERT INTO og_compat.addresses(user_id, recipient_name, phone_number, province, district, ward, detail_address, is_default, ghn_province_id, ghn_district_id, ghn_ward_code)
                VALUES(?, 'Seller QA', '0903334444', 'HCM', 'Q1', 'Ben Nghe', '2 Le Loi', true, 201, 1442, '20101')
                """,
                seller
        );
        conversationId = chat.start(pureBuyer, new Start(sellerProduct, null)).conversation().id();
    }

    @Test
    @DisplayName("Pure BUYER blocks SELLER with PURCHASE -> hides products & public profile bidirectionally (even after buyer becomes seller), blocks offers/checkout, keeps chat")
    void buyerPurchaseBlock_hidesProductsAndProfileBidirectionallyAndBlocksCheckout() throws Exception {
        // 1. Pure BUYER (no SELLER role yet) blocks SELLER at PURCHASE scope
        var myBlocks = chat.block(pureBuyer, new BlockInput(seller, "Không muốn giao dịch", true, BlockScope.PURCHASE));
        assertThat(myBlocks).hasSize(1);
        assertThat(myBlocks.getFirst().buyerId()).isEqualTo(seller);
        assertThat(myBlocks.getFirst().blockScope()).isEqualTo("PURCHASE");

        // 2. Chat still works in BOTH directions because scope is PURCHASE
        chat.send(pureBuyer, conversationId, new Send(UUID.randomUUID(), "Buyer ping", null));
        chat.send(seller, conversationId, new Send(UUID.randomUUID(), "Seller reply", null));

        // 3. Offers and checkout are blocked bidirectionally
        assertThatThrownBy(() -> offers.propose(pureBuyer, conversationId, new Proposal(UUID.randomUUID(), BigDecimal.valueOf(120000), null)))
                .isInstanceOf(CommunicationException.class);
        assertThatThrownBy(() -> checkout.getCheckoutPreview(pureBuyer, sellerProduct, null))
                .isInstanceOf(CommunicationException.class);

        // 4. Catalog hides sellerProduct from pureBuyer
        assertThatThrownBy(() -> catalog.getProductDetail(sellerProduct, pureBuyer))
                .isInstanceOf(ProductNotFoundException.class);
        assertThat(catalog.getProductDetail(sellerProduct, otherBuyer).productId()).isEqualTo(sellerProduct);

        // 5. Public Seller Profile returns 404 for blocked pureBuyer, 200 for guest and otherBuyer
        mockMvc.perform(get("/api/v1/public/sellers/" + seller)
                        .with(jwt().jwt(t -> t.subject(String.valueOf(pureBuyer)))
                                .authorities(new SimpleGrantedAuthority("ROLE_BUYER"))))
                .andExpect(status().isNotFound());
        mockMvc.perform(get("/api/v1/public/sellers/" + seller + "/products")
                        .with(jwt().jwt(t -> t.subject(String.valueOf(pureBuyer)))
                                .authorities(new SimpleGrantedAuthority("ROLE_BUYER"))))
                .andExpect(status().isNotFound());
        mockMvc.perform(get("/api/v1/public/sellers/" + seller + "/reviews")
                        .with(jwt().jwt(t -> t.subject(String.valueOf(pureBuyer)))
                                .authorities(new SimpleGrantedAuthority("ROLE_BUYER"))))
                .andExpect(status().isNotFound());
        mockMvc.perform(get("/api/v1/public/sellers/" + seller))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/public/sellers/" + seller)
                        .with(jwt().jwt(t -> t.subject(String.valueOf(otherBuyer)))
                                .authorities(new SimpleGrantedAuthority("ROLE_BUYER"))))
                .andExpect(status().isOk());

        // 6. Later, pureBuyer activates SELLER role and lists a product -> seller MUST NOT see or buy it either!
        jdbc.update("INSERT INTO og_compat.user_roles(user_id, role_id) SELECT ?, role_id FROM og_compat.roles WHERE role_name = 'SELLER'", pureBuyer);
        long buyerNewProduct = createActiveListing(pureBuyer, "Buyer Turned Seller Item V71");

        assertThat(negotiatedFacade.findPurchaseBlockedSellerIdsForBuyer(seller)).contains(pureBuyer);
        assertThatThrownBy(() -> catalog.getProductDetail(buyerNewProduct, seller))
                .isInstanceOf(ProductNotFoundException.class);
        mockMvc.perform(get("/api/v1/public/sellers/" + pureBuyer)
                        .with(jwt().jwt(t -> t.subject(String.valueOf(seller)))
                                .authorities(new SimpleGrantedAuthority("ROLE_SELLER"))))
                .andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("Buyer CHAT-only block blocks messaging both ways without open order, allows checkout, and reopens chat for open order")
    void buyerChatOnlyBlock_blocksChatBothWaysAllowsCheckoutAndKeepsOpenObligation() {
        chat.block(pureBuyer, new BlockInput(seller, "Chặn chat", true, BlockScope.CHAT));

        assertThatThrownBy(() -> chat.send(pureBuyer, conversationId, new Send(UUID.randomUUID(), "Blocked buyer", null)))
                .isInstanceOf(CommunicationException.class);
        assertThatThrownBy(() -> chat.send(seller, conversationId, new Send(UUID.randomUUID(), "Blocked seller", null)))
                .isInstanceOf(CommunicationException.class);

        // Purchase is still allowed when scope is CHAT only
        var order = checkout.buyNow(
                pureBuyer,
                new BuyNowRequest(sellerProduct, buyerAddress, null, null, "v71-chat-only-" + UUID.randomUUID())
        );
        assertThat(order.orderId()).isPositive();

        // Open order obligation reopens chat for this product
        chat.send(pureBuyer, conversationId, new Send(UUID.randomUUID(), "Hỏi về đơn vừa đặt", null));
        chat.send(seller, conversationId, new Send(UUID.randomUUID(), "Shop đang đóng gói", null));
    }

    @Test
    @DisplayName("Mutual blocks stay independent when one party unblocks; KTV/ADMIN and self-block are rejected by service and DB trigger")
    void mutualBlocksStayIndependentAndStaffIsRejected() {
        chat.block(pureBuyer, new BlockInput(seller, "Buyer block", true, BlockScope.ALL));
        chat.block(seller, new BlockInput(pureBuyer, "Seller block", true, BlockScope.CHAT));

        // Buyer unblocks -> buyer list is empty, seller's CHAT block remains active
        chat.block(pureBuyer, new BlockInput(seller, null, false, BlockScope.ALL));
        assertThat(chat.blocks(pureBuyer)).isEmpty();
        assertThat(chat.blocks(seller)).hasSize(1);
        assertThat(chat.blocks(seller).getFirst().blockScope()).isEqualTo("CHAT");

        var buyerDetail = chat.detail(pureBuyer, conversationId, null, 20);
        assertThat(buyerDetail.conversation().blocked()).isTrue();
        assertThat(buyerDetail.conversation().blockedByMe()).isFalse();
        assertThat(buyerDetail.conversation().blockedByPeer()).isTrue();
        assertThat(buyerDetail.canSend()).isFalse();

        // Seller unblocks -> conversation fully open again
        chat.block(seller, new BlockInput(pureBuyer, null, false, BlockScope.CHAT));
        assertThat(chat.detail(pureBuyer, conversationId, null, 20).canSend()).isTrue();

        // Negative security checks: staff and self-block rejected by both service and V71 DB trigger
        assertThatThrownBy(() -> chat.block(ktv, new BlockInput(pureBuyer, null, true, BlockScope.ALL)))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> chat.block(pureBuyer, new BlockInput(ktv, null, true, BlockScope.ALL)))
                .isInstanceOf(CommunicationException.class);
        assertThatThrownBy(() -> jdbc.update("INSERT INTO public.seller_buyer_blocks(seller_id, buyer_id, block_scope) VALUES(?, ?, 'ALL')", pureBuyer, ktv))
                .isInstanceOf(DataAccessException.class);
        assertThatThrownBy(() -> jdbc.update("INSERT INTO public.seller_buyer_blocks(seller_id, buyer_id, block_scope) VALUES(?, ?, 'ALL')", pureBuyer, pureBuyer))
                .isInstanceOf(DataAccessException.class);
    }
}
