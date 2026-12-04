package com.oldbutgold.shop.modules.trustsafety.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.communication.api.ChatDtos.ReportMessage;
import com.oldbutgold.shop.modules.communication.api.ChatDtos.Send;
import com.oldbutgold.shop.modules.communication.api.ChatDtos.Start;
import com.oldbutgold.shop.modules.communication.api.ChatModerationDtos.BatchDecisionRequest;
import com.oldbutgold.shop.modules.communication.api.ChatModerationDtos.ManualFlagRequest;
import com.oldbutgold.shop.modules.communication.api.ChatModerationDtos.ReportDecisionRequest;
import com.oldbutgold.shop.modules.communication.application.ChatService;
import com.oldbutgold.shop.modules.communication.application.KtvChatModerationService;
import com.oldbutgold.shop.modules.platform.application.NotificationDtos;
import com.oldbutgold.shop.modules.platform.application.NotificationService;
import com.oldbutgold.shop.modules.trustsafety.api.ReviewDtos.CreateReviewRequest;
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
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
class Uc52ReputationThresholdAlertsPostgresTest {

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
    @Autowired private ChatService chatService;
    @Autowired private KtvChatModerationService ktvChatModerationService;
    @Autowired private AccountTrustFacade accountTrustFacade;
    @Autowired private OrderReviewService orderReviewService;
    @Autowired private NotificationService notificationService;
    @Autowired private ObjectMapper json;
    @Autowired private PlatformTransactionManager txManager;

    private long ktvId;
    private long revokedKtvId;
    private long sellerId;
    private long catId;

    @BeforeEach
    void setUp() {
        String s = UUID.randomUUID().toString().substring(0, 8);
        ktvId = createUser("uc52.ktv." + s + "@test.local", "UC52 Active KTV", List.of("KTV"));
        revokedKtvId = createUser("uc52.revoked." + s + "@test.local", "UC52 Revoked KTV", List.of("KTV"));
        jdbc.update("UPDATE public.users SET status = 'LOCKED' WHERE user_id = ?", revokedKtvId);
        sellerId = createUser("uc52.seller." + s + "@test.local", "UC52 Seller", List.of("BUYER", "SELLER"));
        catId = jdbc.queryForObject("SELECT category_id FROM public.categories ORDER BY category_id ASC LIMIT 1", Long.class);
    }

    @Test
    @DisplayName("BR-UC52-04 boundaries: 91->90 (0), 90->89 (t90), 89->81 (0), 81->80 (0), 80->79 (t80), 79->74 (0), UC60 KTV_ACCOUNT routing & RS-02 no auto-lock")
    void thresholdBoundaryTransitionsAndNoAutoLock() throws Exception {
        long buyerId = createUser("uc52.b1." + UUID.randomUUID().toString().substring(0, 8) + "@test.local", "UC52 Buyer One", List.of("BUYER"));
        long convId = startConversation(buyerId, sellerId);

        // 100 -> 91 (-9): 0 alerts
        manualPenalize(convId, buyerId, 9, "Phạt về mốc 91");
        assertThat(accountTrustFacade.reputation(buyerId).score()).isEqualTo(91);
        assertThat(thresholdAlertsForTarget(ktvId, buyerId)).isEmpty();

        // 91 -> 90 (-1): 0 alerts (strictly < 90 required)
        manualPenalize(convId, buyerId, 1, "Phạt đúng mốc 90");
        assertThat(accountTrustFacade.reputation(buyerId).score()).isEqualTo(90);
        assertThat(thresholdAlertsForTarget(ktvId, buyerId)).isEmpty();

        // 90 -> 89 (-1): 1 alert REPUTATION_BELOW_90
        manualPenalize(convId, buyerId, 1, "Phạt vượt ngưỡng dưới 90");
        assertThat(accountTrustFacade.reputation(buyerId).score()).isEqualTo(89);
        var alertsAt89 = thresholdAlertsForTarget(ktvId, buyerId);
        assertThat(alertsAt89).hasSize(1);
        NotificationDtos.Item alert90 = alertsAt89.getFirst();
        assertThat(alert90.type()).isEqualTo("REPUTATION_BELOW_90");
        assertThat(alert90.destination()).isEqualTo("KTV_ACCOUNT");
        assertThat(alert90.userId()).isEqualTo(buyerId);
        assertThat(alert90.content()).contains("90").contains("89").contains("Phạt vượt ngưỡng dưới 90");

        // UC60 target resolution for active KTV -> ALLOWED /ktv/users?userId=buyerId; non-KTV -> 404; revoked KTV received 0
        mvc.perform(get("/api/v1/notifications/{id}/target", alert90.id()).with(auth(ktvId, "KTV")))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("ALLOWED"))
            .andExpect(jsonPath("$.destination").value("KTV_ACCOUNT"))
            .andExpect(jsonPath("$.referenceId").value(buyerId))
            .andExpect(jsonPath("$.targetPath").value("/ktv/users?userId=" + buyerId));
        mvc.perform(get("/api/v1/notifications/{id}/target", alert90.id()).with(auth(buyerId, "BUYER")))
            .andExpect(status().isNotFound());
        assertThat(thresholdAlertsForTarget(revokedKtvId, buyerId)).isEmpty();
        assertThat(thresholdAlertsForTarget(buyerId, buyerId)).isEmpty();

        // 89 -> 81 (-8): already below 90, still >= 80 -> 0 new alerts
        manualPenalize(convId, buyerId, 8, "Giảm tiếp khi đã dưới 90");
        assertThat(accountTrustFacade.reputation(buyerId).score()).isEqualTo(81);
        assertThat(thresholdAlertsForTarget(ktvId, buyerId)).hasSize(1);

        // 81 -> 80 (-1): exact 80 -> 0 new alerts
        manualPenalize(convId, buyerId, 1, "Phạt đúng mốc 80");
        assertThat(accountTrustFacade.reputation(buyerId).score()).isEqualTo(80);
        assertThat(thresholdAlertsForTarget(ktvId, buyerId)).hasSize(1);

        // 80 -> 79 (-1): crosses < 80 -> 1 new alert REPUTATION_BELOW_80
        manualPenalize(convId, buyerId, 1, "Phạt vượt ngưỡng dưới 80");
        assertThat(accountTrustFacade.reputation(buyerId).score()).isEqualTo(79);
        var alertsAt79 = thresholdAlertsForTarget(ktvId, buyerId);
        assertThat(alertsAt79).hasSize(2);
        assertThat(alertsAt79).anySatisfy(a -> {
            assertThat(a.type()).isEqualTo("REPUTATION_BELOW_80");
            assertThat(a.destination()).isEqualTo("KTV_ACCOUNT");
            assertThat(a.userId()).isEqualTo(buyerId);
            assertThat(a.content()).contains("80").contains("79").contains("RS-02").contains("Phạt vượt ngưỡng dưới 80");
        });

        // 79 -> 74 (-5): already below 80 -> 0 new alerts
        manualPenalize(convId, buyerId, 5, "Giảm tiếp khi đã dưới 80");
        assertThat(accountTrustFacade.reputation(buyerId).score()).isEqualTo(74);
        assertThat(thresholdAlertsForTarget(ktvId, buyerId)).hasSize(2);

        // RS-02: threshold alerts NEVER auto-lock the account or add account_restrictions
        assertThat(jdbc.queryForObject("SELECT status FROM public.users WHERE user_id = ?", String.class, buyerId))
            .isEqualTo("ACTIVE");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM og_compat.account_restrictions WHERE user_id = ? AND closed_at IS NULL", Integer.class, buyerId))
            .isEqualTo(0);
    }

    @Test
    @DisplayName("BR-UC52-04: single change 91->79 emits 2 alerts; retry & outbox replay dedup; recovery via review + re-crossing & review downgrade emit new alert")
    void singleChangeCrossingBothThresholdsAndRecoveryReCrossing() throws Exception {
        // Part A: 91 -> 79 in ONE single decision -> emits BOTH REPUTATION_BELOW_90 and REPUTATION_BELOW_80
        long buyerA = createUser("uc52.ba." + UUID.randomUUID().toString().substring(0, 8) + "@test.local", "UC52 Buyer Both", List.of("BUYER"));
        long convA = startConversation(buyerA, sellerId);
        manualPenalize(convA, buyerA, 9, "Đưa về 91");
        assertThat(accountTrustFacade.reputation(buyerA).score()).isEqualTo(91);

        var msgDrop = chatService.send(buyerA, convA, new Send(UUID.randomUUID(), "Tin nhắn bị trừ nặng vượt cả hai ngưỡng", null));
        mvc.perform(post("/api/v1/ktv/chat-moderation/conversations/{c}/messages/{m}/manual-flag", convA, msgDrop.id())
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ManualFlagRequest("HARASSMENT_THREAT", "WARN", 12, null, "Trừ 12 điểm vượt cả 90 và 80"))))
            .andExpect(status().isOk());
        drainOutbox();

        assertThat(accountTrustFacade.reputation(buyerA).score()).isEqualTo(79);
        var bothAlerts = thresholdAlertsForTarget(ktvId, buyerA);
        assertThat(bothAlerts).hasSize(2);
        assertThat(bothAlerts.stream().map(NotificationDtos.Item::type)).containsExactlyInAnyOrder("REPUTATION_BELOW_90", "REPUTATION_BELOW_80");

        // Retry same manual-flag -> 409; replay outbox events -> still strictly 2 alerts
        mvc.perform(post("/api/v1/ktv/chat-moderation/conversations/{c}/messages/{m}/manual-flag", convA, msgDrop.id())
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ManualFlagRequest("HARASSMENT_THREAT", "WARN", 12, null, "Retry"))))
            .andExpect(status().isConflict());
        jdbc.update("UPDATE public.outbox_events SET published_at = NULL WHERE event_type = 'ACCOUNT_NOTIFICATION' AND aggregate_id = ?", String.valueOf(buyerA));
        drainOutbox();
        assertThat(thresholdAlertsForTarget(ktvId, buyerA)).hasSize(2);

        // Part B: Recovery above 90 via valid 5-star review, then re-crossing via new sanction + review downgrade
        long buyerB = createUser("uc52.bb." + UUID.randomUUID().toString().substring(0, 8) + "@test.local", "UC52 Buyer Recover", List.of("BUYER"));
        long convB = startConversation(buyerB, sellerId);

        // 100 -> 89 (-11) -> 1 alert (< 90)
        manualPenalize(convB, buyerB, 11, "Lần vượt ngưỡng dưới 90 đầu tiên");
        assertThat(accountTrustFacade.reputation(buyerB).score()).isEqualTo(89);
        assertThat(thresholdAlertsForTarget(ktvId, buyerB)).hasSize(1);

        // Valid delivered order + Seller submits 5-star review for buyerB -> recovers 89 -> 94!
        long orderId = createDeliveredOrder(buyerB, sellerId);
        orderReviewService.submitReview(sellerId, new CreateReviewRequest(orderId, 5, "Người mua giao dịch lịch sự"));
        assertThat(accountTrustFacade.reputation(buyerB).score()).isEqualTo(94);

        // Seller edits review 5-star -> 2-star -> buyerB drops 94 -> 89 (loses +5 recovery) -> emits 2nd REPUTATION_BELOW_90 alert!
        orderReviewService.submitReview(sellerId, new CreateReviewRequest(orderId, 2, "Cập nhật lại trải nghiệm giao dịch"));
        drainOutbox();
        assertThat(accountTrustFacade.reputation(buyerB).score()).isEqualTo(89);
        var alertsAfterReviewDowngrade = thresholdAlertsForTarget(ktvId, buyerB);
        assertThat(alertsAfterReviewDowngrade).hasSize(2);
        assertThat(alertsAfterReviewDowngrade.stream().filter(a -> "REPUTATION_BELOW_90".equals(a.type())).count()).isEqualTo(2);

        // Recover again with a second delivered order (5-star: 89 -> 94), then batch-decision drops 94 -> 88 -> emits 3rd REPUTATION_BELOW_90 alert!
        long orderId2 = createDeliveredOrder(buyerB, sellerId);
        orderReviewService.submitReview(sellerId, new CreateReviewRequest(orderId2, 5, "Đơn tiếp theo rất tốt"));
        assertThat(accountTrustFacade.reputation(buyerB).score()).isEqualTo(94);

        var msgBatch = chatService.send(buyerB, convB, new Send(UUID.randomUUID(), "Tin nhắn xử lý qua batch vượt ngưỡng lần mới", null));
        mvc.perform(post("/api/v1/ktv/chat-moderation/batch-decision")
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new BatchDecisionRequest(convB, List.of(msgBatch.id()), List.of(), "WARN", 6, null, "Lần vượt ngưỡng mới qua batch"))))
            .andExpect(status().isOk());
        drainOutbox();
        assertThat(accountTrustFacade.reputation(buyerB).score()).isEqualTo(88);
        assertThat(thresholdAlertsForTarget(ktvId, buyerB).stream().filter(a -> "REPUTATION_BELOW_90".equals(a.type())).count()).isEqualTo(3);
    }

    @Test
    @DisplayName("BR-UC52-04 Exception 2a: when no active eligible KTV exists, business change succeeds without error")
    void noEligibleKtvPreservesBusinessChangeException2a() {
        long buyerId = createUser("uc52.noktv." + UUID.randomUUID().toString().substring(0, 8) + "@test.local", "UC52 NoKtv Buyer", List.of("BUYER"));
        List<Long> previouslyActiveKtvs = jdbc.queryForList("""
            SELECT u.user_id FROM public.users u
            WHERE u.record_type = 'users' AND u.deleted_at IS NULL AND u.status = 'ACTIVE' AND public.og_has_role(u.user_id, 'KTV')
            """, Long.class);
        try {
            if (!previouslyActiveKtvs.isEmpty()) {
                jdbc.update("UPDATE public.users SET status = 'LOCKED' WHERE user_id = ANY(?)",
                    (Object) previouslyActiveKtvs.toArray(new Long[0]));
            }
            new TransactionTemplate(txManager).executeWithoutResult(s ->
                accountTrustFacade.evaluateAndAlertThresholdCrossings(buyerId, 90, 89, "uc52-no-ktv-test", "Test Exception 2a")
            );
            drainOutbox();
            assertThat(thresholdAlertsForTarget(ktvId, buyerId)).isEmpty();
        } finally {
            if (!previouslyActiveKtvs.isEmpty()) {
                jdbc.update("UPDATE public.users SET status = 'ACTIVE' WHERE user_id = ANY(?)",
                    (Object) previouslyActiveKtvs.toArray(new Long[0]));
            }
        }
    }

    @Test
    @DisplayName("BR-UC52-04 concurrency: two independent transactions concurrently deducting reputation produce exact before/after transitions, 1 t90 + 1 t80 alert, zero deadlock")
    void concurrentReputationDeductionsExactBeforeAfterAndNoDeadlock() throws Exception {
        long buyerId = createUser("uc52.conc." + UUID.randomUUID().toString().substring(0, 8) + "@test.local", "UC52 Concurrent Buyer", List.of("BUYER"));
        long conv1 = startConversation(buyerId, sellerId);
        long conv2 = startConversation(buyerId, sellerId);

        // Bring buyer to 92 (above both 90 and 80)
        manualPenalize(conv1, buyerId, 8, "Đưa điểm về 92 trước đồng thời");
        assertThat(accountTrustFacade.reputation(buyerId).score()).isEqualTo(92);

        // Prepare two separate PENDING reports in two separate conversations
        var m1 = chatService.send(buyerId, conv1, new Send(UUID.randomUUID(), "Tin đồng thời trừ ba điểm", null));
        var m2 = chatService.send(buyerId, conv2, new Send(UUID.randomUUID(), "Tin đồng thời trừ mười điểm", null));
        chatService.reportMessage(sellerId, conv1, m1.id(), new ReportMessage("Báo cáo đồng thời 1"));
        chatService.reportMessage(sellerId, conv2, m2.id(), new ReportMessage("Báo cáo đồng thời 2"));
        long r1 = jdbc.queryForObject("SELECT report_id FROM public.chat_moderation_reports WHERE flagged_message_id = ?", Long.class, m1.id());
        long r2 = jdbc.queryForObject("SELECT report_id FROM public.chat_moderation_reports WHERE flagged_message_id = ?", Long.class, m2.id());

        // Run decide(r1, -3) and decide(r2, -10) concurrently in independent transactions
        runConcurrentPair(
            () -> {
                ktvChatModerationService.decide(r1, ktvId, new ReportDecisionRequest("WARN", 3, null, "Đồng thời trừ 3"));
                return 200;
            },
            () -> {
                ktvChatModerationService.decide(r2, ktvId, new ReportDecisionRequest("WARN", 10, null, "Đồng thời trừ 10"));
                return 200;
            }
        );
        drainOutbox();

        // Final score MUST be 92 - 3 - 10 = 79
        assertThat(accountTrustFacade.reputation(buyerId).score()).isEqualTo(79);
        // Strictly 1 REPUTATION_BELOW_90 and 1 REPUTATION_BELOW_80 (whether order was 92->89->79 or 92->82->79)
        var alerts = thresholdAlertsForTarget(ktvId, buyerId);
        assertThat(alerts).hasSize(2);
        assertThat(alerts.stream().map(NotificationDtos.Item::type)).containsExactlyInAnyOrder("REPUTATION_BELOW_90", "REPUTATION_BELOW_80");
        // Never auto-locked
        assertThat(jdbc.queryForObject("SELECT status FROM public.users WHERE user_id = ?", String.class, buyerId))
            .isEqualTo("ACTIVE");
    }

    private void manualPenalize(long convId, long buyerId, int points, String note) {
        var msg = chatService.send(buyerId, convId, new Send(UUID.randomUUID(), "Trao đổi thông tin sản phẩm cần kiểm tra", null));
        ktvChatModerationService.manualFlagAndDecide(
            convId, msg.id(), ktvId,
            new ManualFlagRequest("OFFENSIVE_PROFANITY", "WARN", points, null, note)
        );
        drainOutbox();
    }

    private List<NotificationDtos.Item> thresholdAlertsForTarget(long recipientKtvId, long targetUserId) {
        return notificationService.list(recipientKtvId, 0, 50).items().stream()
            .filter(n -> ("REPUTATION_BELOW_90".equals(n.type()) || "REPUTATION_BELOW_80".equals(n.type()))
                && Long.valueOf(targetUserId).equals(n.userId()))
            .toList();
    }

    private long startConversation(long buyerId, long sellerId) {
        long prodId = new TransactionTemplate(txManager).execute(status -> {
            long pid = jdbc.queryForObject("""
                INSERT INTO og_compat.products(seller_id, category_id, title, description, listed_price, currency, condition, status, quantity_total, quantity_held, quantity_sold, quantity_unavailable)
                VALUES(?, ?, ?, 'UC52 test product', ?, 'VND', 'GOOD', 'ACTIVE', 1, 0, 0, 0)
                RETURNING product_id
                """, Long.class, sellerId, catId, "UC52 Item " + UUID.randomUUID().toString().substring(0, 6), new BigDecimal("200000"));
            jdbc.update("INSERT INTO public.product_categories(product_id, category_id, record_type) VALUES(?, ?, 'product_categories') ON CONFLICT DO NOTHING", pid, catId);
            return pid;
        });
        return chatService.start(buyerId, new Start(prodId, null)).conversation().id();
    }

    private long createDeliveredOrder(long buyerId, long sellerId) {
        return new TransactionTemplate(txManager).execute(status -> jdbc.queryForObject("""
            INSERT INTO og_compat.orders(
                checkout_group_id, buyer_id, seller_id, shipping_recipient_name, shipping_phone_number,
                shipping_province, shipping_district, shipping_ward, shipping_detail_address,
                subtotal, shipping_fee, total_amount, seller_proceeds,
                voucher_discount_amount, buyer_system_fee, seller_system_fee,
                payment_due_at, status, workflow_model, valid_delivered_at, completed_at
            ) VALUES (
                ?, ?, ?, 'UC52 Receiver', '0900000001',
                'TP.HCM', 'Q1', 'P1', '123 Test St',
                200000, 0, 200000, 200000,
                0, 0, 0,
                CURRENT_TIMESTAMP + INTERVAL '1 hour', 'COMPLETED', 'LEGACY_V14', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
            ) RETURNING order_id
            """, Long.class, UUID.randomUUID(), buyerId, sellerId));
    }

    private void runConcurrentPair(Callable<Integer> first, Callable<Integer> second) throws Exception {
        var pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        try {
            Future<Integer> f1 = pool.submit(() -> { ready.countDown(); go.await(); return first.call(); });
            Future<Integer> f2 = pool.submit(() -> { ready.countDown(); go.await(); return second.call(); });
            ready.await();
            go.countDown();
            f1.get();
            f2.get();
        } finally {
            pool.shutdownNow();
        }
    }

    private void drainOutbox() {
        while (notificationService.dispatchBatch() > 0) {
            // drain all pending outbox batches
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

