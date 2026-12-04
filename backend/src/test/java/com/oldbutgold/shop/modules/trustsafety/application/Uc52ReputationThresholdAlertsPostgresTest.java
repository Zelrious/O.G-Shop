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
import com.oldbutgold.shop.modules.payment.infrastructure.persistence.PaymentEntity;
import com.oldbutgold.shop.modules.payment.infrastructure.persistence.PaymentRepository;
import com.oldbutgold.shop.modules.platform.application.NotificationDtos;
import com.oldbutgold.shop.modules.platform.application.NotificationService;
import com.oldbutgold.shop.modules.trustsafety.api.DisputeDtos.DisputeDecisionRequest;
import com.oldbutgold.shop.modules.trustsafety.api.ReviewDtos.CreateReviewRequest;
import com.oldbutgold.shop.modules.trustsafety.infrastructure.persistence.DisputeRepository;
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
    @Autowired private KtvDisputeService ktvDisputeService;
    @Autowired private DisputeRepository disputeRepository;
    @Autowired private PaymentRepository paymentRepository;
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

    @Test
    @DisplayName("BR-UC52-04 disputes HTTP+PG: RETURN_APPROVED & RESOLVED_REFUND (seller), RESOLVED_RELEASE (buyer), retry dedup, and ledger failure rollback consistency")
    void disputeDecisionsPenaltyLedgerAndRollbackConsistency() throws Exception {
        long buyerA = createUser("uc52.disp.ba." + UUID.randomUUID().toString().substring(0, 8) + "@test.local", "UC52 Dispute Buyer A", List.of("BUYER"));
        long sellerA = createUser("uc52.disp.sa." + UUID.randomUUID().toString().substring(0, 8) + "@test.local", "UC52 Dispute Seller A", List.of("BUYER", "SELLER"));
        long convSellerA = startConversation(buyerA, sellerA);

        // Bring sellerA to 92 so -5 crosses < 90 and another -10 crosses < 80
        manualPenalize(convSellerA, sellerA, 8, "Đưa seller về 92 trước tranh chấp");
        assertThat(accountTrustFacade.reputation(sellerA).score()).isEqualTo(92);

        long d1 = createDisputedOrderWithHeldPayment(buyerA, sellerA, new BigDecimal("200000.00"));
        long order1 = jdbc.queryForObject("SELECT order_id FROM public.dispute_cases WHERE dispute_id = ?", Long.class, d1);

        // 1) RETURN_APPROVED with penalty=5 -> sellerA 92 -> 87 -> emits REPUTATION_BELOW_90
        mvc.perform(post("/api/v1/ktv/disputes/{id}/decision", d1)
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new DisputeDecisionRequest("RETURN_APPROVED", "Lỗi người bán giao sai mẫu", 5))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.verdictAction").value("RETURN_APPROVED"));
        drainOutbox();

        assertThat(accountTrustFacade.reputation(sellerA).score()).isEqualTo(87);
        String cmdReturn = "DISPUTE_PENALTY:dispute:" + d1 + ":RETURN_APPROVED";
        assertThat(jdbc.queryForObject("""
            SELECT COUNT(*) FROM og_compat.penalty_ledger pl
            JOIN og_compat.reports r ON r.report_id = pl.report_id
            WHERE pl.user_id = ? AND pl.points_delta = 5 AND pl.command_key = ?
              AND pl.policy_id IS NOT NULL AND r.status = 'RESOLVED'
            """, Integer.class, sellerA, cmdReturn)).isEqualTo(1);
        assertThat(thresholdAlertsForTarget(ktvId, sellerA)).hasSize(1)
            .allSatisfy(a -> assertThat(a.type()).isEqualTo("REPUTATION_BELOW_90"));

        // Retry RETURN_APPROVED -> 400 ILLEGAL_STATE, zero duplicate ledger or alert
        mvc.perform(post("/api/v1/ktv/disputes/{id}/decision", d1)
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new DisputeDecisionRequest("RETURN_APPROVED", "Retry RETURN_APPROVED", 5))))
            .andExpect(status().isBadRequest());
        drainOutbox();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM og_compat.penalty_ledger WHERE command_key = ?", Integer.class, cmdReturn)).isEqualTo(1);
        assertThat(thresholdAlertsForTarget(ktvId, sellerA)).hasSize(1);

        // 2) RESOLVED_REFUND with penalty=10 -> sellerA 87 -> 77 -> emits REPUTATION_BELOW_80 (RS-02 no auto-lock)
        mvc.perform(post("/api/v1/ktv/disputes/{id}/decision", d1)
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new DisputeDecisionRequest("RESOLVED_REFUND", "Hoàn tiền toàn bộ do lỗi người bán", 10))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.verdictAction").value("RESOLVED_REFUND"));
        drainOutbox();

        assertThat(accountTrustFacade.reputation(sellerA).score()).isEqualTo(77);
        String cmdRefund = "DISPUTE_PENALTY:dispute:" + d1 + ":RESOLVED_REFUND";
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM og_compat.penalty_ledger WHERE user_id = ? AND command_key = ?", Integer.class, sellerA, cmdRefund)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT status FROM public.dispute_cases WHERE dispute_id = ?", String.class, d1)).isEqualTo("RESOLVED_REFUND");
        assertThat(jdbc.queryForObject("SELECT status FROM public.orders WHERE order_id = ?", String.class, order1)).isEqualTo("REFUNDED");
        assertThat(jdbc.queryForObject("SELECT status FROM public.payments WHERE order_id = ?", String.class, order1)).isEqualTo("REFUNDED");
        assertThat(thresholdAlertsForTarget(ktvId, sellerA)).hasSize(2);
        assertThat(thresholdAlertsForTarget(ktvId, sellerA).stream().map(NotificationDtos.Item::type))
            .containsExactlyInAnyOrder("REPUTATION_BELOW_90", "REPUTATION_BELOW_80");
        assertThat(jdbc.queryForObject("SELECT status FROM public.users WHERE user_id = ?", String.class, sellerA)).isEqualTo("ACTIVE");

        // Retry RESOLVED_REFUND -> 400, zero duplicate ledger or alert
        mvc.perform(post("/api/v1/ktv/disputes/{id}/decision", d1)
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new DisputeDecisionRequest("RESOLVED_REFUND", "Retry refund", 10))))
            .andExpect(status().isBadRequest());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM og_compat.penalty_ledger WHERE command_key = ?", Integer.class, cmdRefund)).isEqualTo(1);

        // 3) RESOLVED_RELEASE with penalty=12 on Buyer (100 -> 88) -> emits REPUTATION_BELOW_90
        long buyerB = createUser("uc52.disp.bb." + UUID.randomUUID().toString().substring(0, 8) + "@test.local", "UC52 Dispute Buyer B", List.of("BUYER"));
        long d2 = createDisputedOrderWithHeldPayment(buyerB, sellerId, new BigDecimal("200000.00"));
        long order2 = jdbc.queryForObject("SELECT order_id FROM public.dispute_cases WHERE dispute_id = ?", Long.class, d2);

        mvc.perform(post("/api/v1/ktv/disputes/{id}/decision", d2)
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new DisputeDecisionRequest("RESOLVED_RELEASE", "Người mua khiếu nại sai sự thật", 12))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.verdictAction").value("RESOLVED_RELEASE"));
        drainOutbox();

        assertThat(accountTrustFacade.reputation(buyerB).score()).isEqualTo(88);
        String cmdRelease = "DISPUTE_PENALTY:dispute:" + d2 + ":RESOLVED_RELEASE";
        assertThat(jdbc.queryForObject("""
            SELECT COUNT(*) FROM og_compat.penalty_ledger pl
            JOIN og_compat.reports r ON r.report_id = pl.report_id
            WHERE pl.user_id = ? AND pl.points_delta = 12 AND pl.command_key = ?
              AND pl.policy_id IS NOT NULL AND r.status = 'RESOLVED'
            """, Integer.class, buyerB, cmdRelease)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT status FROM public.orders WHERE order_id = ?", String.class, order2)).isEqualTo("COMPLETED");
        assertThat(jdbc.queryForObject("SELECT status FROM public.payments WHERE order_id = ?", String.class, order2)).isEqualTo("RELEASED");
        assertThat(thresholdAlertsForTarget(ktvId, buyerB)).hasSize(1)
            .allSatisfy(a -> assertThat(a.type()).isEqualTo("REPUTATION_BELOW_90"));

        // 4) Ledger write failure consistency: non-KTV actor in DB triggers og_guard_penalty_entry -> HTTP error & full rollback
        long nonKtvActor = createUser("uc52.disp.nonktv." + UUID.randomUUID().toString().substring(0, 8) + "@test.local", "UC52 Fake KTV", List.of("BUYER"));
        long sellerFail = createUser("uc52.disp.sf." + UUID.randomUUID().toString().substring(0, 8) + "@test.local", "UC52 Dispute Seller Fail", List.of("BUYER", "SELLER"));
        long dFail = createDisputedOrderWithHeldPayment(buyerB, sellerFail, new BigDecimal("200000.00"));
        long orderFail = jdbc.queryForObject("SELECT order_id FROM public.dispute_cases WHERE dispute_id = ?", Long.class, dFail);

        mvc.perform(post("/api/v1/ktv/disputes/{id}/decision", dFail)
                .with(auth(nonKtvActor, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new DisputeDecisionRequest("RESOLVED_REFUND", "Ghi ledger phải lỗi và rollback", 11))))
            .andExpect(status().is4xxClientError());
        drainOutbox();

        assertThat(jdbc.queryForObject("SELECT status FROM public.dispute_cases WHERE dispute_id = ?", String.class, dFail)).isEqualTo("WAITING_KTV_REVIEW");
        assertThat(jdbc.queryForObject("SELECT resolved_by FROM public.dispute_cases WHERE dispute_id = ?", Long.class, dFail)).isNull();
        assertThat(jdbc.queryForObject("SELECT status FROM public.orders WHERE order_id = ?", String.class, orderFail)).isEqualTo("DISPUTED");
        assertThat(jdbc.queryForObject("SELECT status FROM public.payments WHERE order_id = ?", String.class, orderFail)).isEqualTo("HELD");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM og_compat.penalty_ledger WHERE user_id = ?", Integer.class, sellerFail)).isEqualTo(0);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM public.outbox_events WHERE aggregate_id = ?", Integer.class, String.valueOf(sellerFail))).isEqualTo(0);
        assertThat(thresholdAlertsForTarget(ktvId, sellerFail)).isEmpty();
        assertThat(accountTrustFacade.reputation(sellerFail).score()).isEqualTo(100);
    }

    @Test
    @DisplayName("BR-UC52-04 concurrency: penalty vs new review & penalty vs star upgrade in BOTH orderings with controlled overlap")
    void concurrentPenaltyVsReviewRecoveryAndUpgradeBothOrderings() throws Exception {
        // Case A1: Penalty (-4) vs New 5-star Review (+5) — Recovery FIRST, Penalty SECOND (87 -> 92 -> 88)
        long b1 = createUser("uc52.c1." + UUID.randomUUID().toString().substring(0, 8) + "@test.local", "UC52 Conc A1", List.of("BUYER"));
        long conv1 = startConversation(b1, sellerId);
        manualPenalize(conv1, b1, 13, "Đưa về 87 (1 cảnh báo < 90)");
        assertThat(accountTrustFacade.reputation(b1).score()).isEqualTo(87);
        assertThat(thresholdAlertsForTarget(ktvId, b1)).hasSize(1);
        long ord1 = createDeliveredOrder(b1, sellerId);
        long rep1 = createPendingChatReport(b1, sellerId, conv1, "Báo cáo đồng thời A1");

        runOverlappingPair(
            tx1 -> {
                orderReviewService.submitReview(sellerId, new CreateReviewRequest(ord1, 5, "Phục hồi đồng thời trước"));
                return 200;
            },
            () -> {
                ktvChatModerationService.decide(rep1, ktvId, new ReportDecisionRequest("WARN", 4, null, "Phạt sau phục hồi"));
                return 200;
            }
        );
        drainOutbox();
        assertThat(accountTrustFacade.reputation(b1).score()).isEqualTo(88);
        assertThat(thresholdAlertsForTarget(ktvId, b1).stream().filter(a -> "REPUTATION_BELOW_90".equals(a.type())).count()).isEqualTo(2);

        // Case A2: Penalty (-4) vs New 5-star Review (+5) — Penalty FIRST, Recovery SECOND (92 -> 88 -> 93)
        long b2 = createUser("uc52.c2." + UUID.randomUUID().toString().substring(0, 8) + "@test.local", "UC52 Conc A2", List.of("BUYER"));
        long conv2 = startConversation(b2, sellerId);
        manualPenalize(conv2, b2, 8, "Đưa về 92 (0 cảnh báo)");
        assertThat(accountTrustFacade.reputation(b2).score()).isEqualTo(92);
        long ord2 = createDeliveredOrder(b2, sellerId);
        long rep2 = createPendingChatReport(b2, sellerId, conv2, "Báo cáo đồng thời A2");

        runOverlappingPair(
            tx1 -> {
                ktvChatModerationService.decide(rep2, ktvId, new ReportDecisionRequest("WARN", 4, null, "Phạt trước phục hồi"));
                return 200;
            },
            () -> {
                orderReviewService.submitReview(sellerId, new CreateReviewRequest(ord2, 5, "Phục hồi sau phạt"));
                return 200;
            }
        );
        drainOutbox();
        assertThat(accountTrustFacade.reputation(b2).score()).isEqualTo(93);
        assertThat(thresholdAlertsForTarget(ktvId, b2).stream().filter(a -> "REPUTATION_BELOW_90".equals(a.type())).count()).isEqualTo(1);
        assertThat(thresholdAlertsForTarget(ktvId, b2).stream().filter(a -> "REPUTATION_BELOW_80".equals(a.type())).count()).isEqualTo(0);

        // Case B1: Penalty (-4) vs Review Star Upgrade (2★ -> 5★) — Upgrade FIRST, Penalty SECOND (87 -> 92 -> 88)
        long b3 = createUser("uc52.c3." + UUID.randomUUID().toString().substring(0, 8) + "@test.local", "UC52 Conc B1", List.of("BUYER"));
        long conv3 = startConversation(b3, sellerId);
        manualPenalize(conv3, b3, 13, "Đưa về 87");
        long ord3 = createDeliveredOrder(b3, sellerId);
        orderReviewService.submitReview(sellerId, new CreateReviewRequest(ord3, 2, "Ban đầu 2 sao"));
        assertThat(accountTrustFacade.reputation(b3).score()).isEqualTo(87);
        long rep3 = createPendingChatReport(b3, sellerId, conv3, "Báo cáo đồng thời B1");

        runOverlappingPair(
            tx1 -> {
                orderReviewService.submitReview(sellerId, new CreateReviewRequest(ord3, 5, "Tăng sao lên 5 trước"));
                return 200;
            },
            () -> {
                ktvChatModerationService.decide(rep3, ktvId, new ReportDecisionRequest("WARN", 4, null, "Phạt sau tăng sao"));
                return 200;
            }
        );
        drainOutbox();
        assertThat(accountTrustFacade.reputation(b3).score()).isEqualTo(88);
        assertThat(thresholdAlertsForTarget(ktvId, b3).stream().filter(a -> "REPUTATION_BELOW_90".equals(a.type())).count()).isEqualTo(2);

        // Case B2: Penalty (-4) vs Review Star Upgrade (2★ -> 5★) — Penalty FIRST, Upgrade SECOND (92 -> 88 -> 93)
        long b4 = createUser("uc52.c4." + UUID.randomUUID().toString().substring(0, 8) + "@test.local", "UC52 Conc B2", List.of("BUYER"));
        long conv4 = startConversation(b4, sellerId);
        manualPenalize(conv4, b4, 8, "Đưa về 92");
        long ord4 = createDeliveredOrder(b4, sellerId);
        orderReviewService.submitReview(sellerId, new CreateReviewRequest(ord4, 2, "Ban đầu 2 sao"));
        assertThat(accountTrustFacade.reputation(b4).score()).isEqualTo(92);
        long rep4 = createPendingChatReport(b4, sellerId, conv4, "Báo cáo đồng thời B2");

        runOverlappingPair(
            tx1 -> {
                ktvChatModerationService.decide(rep4, ktvId, new ReportDecisionRequest("WARN", 4, null, "Phạt trước tăng sao"));
                return 200;
            },
            () -> {
                orderReviewService.submitReview(sellerId, new CreateReviewRequest(ord4, 5, "Tăng sao lên 5 sau"));
                return 200;
            }
        );
        drainOutbox();
        assertThat(accountTrustFacade.reputation(b4).score()).isEqualTo(93);
        assertThat(thresholdAlertsForTarget(ktvId, b4).stream().filter(a -> "REPUTATION_BELOW_90".equals(a.type())).count()).isEqualTo(1);
    }

    @Test
    @DisplayName("BR-UC52-04 lock order: chat sanction vs dispute penalty on the same user never deadlock (advisory lock before users row lock)")
    void concurrentChatSanctionVsDisputePenaltySameUserNoDeadlock() throws Exception {
        long buyer = createUser("uc52.mix.b." + UUID.randomUUID().toString().substring(0, 8) + "@test.local", "UC52 Mix Buyer", List.of("BUYER"));
        long seller = createUser("uc52.mix.s." + UUID.randomUUID().toString().substring(0, 8) + "@test.local", "UC52 Mix Seller", List.of("BUYER", "SELLER"));
        long conv = startConversation(buyer, seller);
        manualPenalize(conv, seller, 8, "Đưa seller về 92 trước kịch bản trộn");
        assertThat(accountTrustFacade.reputation(seller).score()).isEqualTo(92);
        long chatReport = createPendingChatReport(seller, buyer, conv, "Báo cáo trộn chat + tranh chấp");
        long dispute = createDisputedOrderWithHeldPayment(buyer, seller, new BigDecimal("200000.00"));

        var pool = Executors.newFixedThreadPool(2);
        CountDownLatch disputeHoldsReputationLock = new CountDownLatch(1);
        try {
            // T1 = dispute path: takes Reputation(seller) first, then (after T2 has started) writes the penalty,
            // whose og_guard_penalty_entry trigger locks the users row.
            Future<Integer> disputeTx = pool.submit(() -> new TransactionTemplate(txManager).execute(tx -> {
                accountTrustFacade.lockReputation(seller);
                disputeHoldsReputationLock.countDown();
                try {
                    Thread.sleep(400);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
                ktvDisputeService.submitDecision(dispute, ktvId,
                    new DisputeDecisionRequest("RETURN_APPROVED", "Lỗi người bán (kịch bản trộn)", 5));
                return 200;
            }));
            // T2 = chat path: before the fix it locked the users row first and then waited for Reputation(seller),
            // so T1's trigger and T2 waited on each other (PostgreSQL deadlock_detected).
            Future<Integer> chatTx = pool.submit(() -> {
                disputeHoldsReputationLock.await();
                ktvChatModerationService.decide(chatReport, ktvId, new ReportDecisionRequest("WARN", 4, null, "Phạt chat song song tranh chấp"));
                return 200;
            });
            assertThat(disputeTx.get()).isEqualTo(200);
            assertThat(chatTx.get()).isEqualTo(200);
        } finally {
            pool.shutdownNow();
        }
        drainOutbox();

        // 92 - 5 (dispute) - 4 (chat) = 83: exactly one < 90 crossing, no < 80 alert.
        assertThat(accountTrustFacade.reputation(seller).score()).isEqualTo(83);
        var alerts = thresholdAlertsForTarget(ktvId, seller);
        assertThat(alerts).hasSize(1).allSatisfy(a -> assertThat(a.type()).isEqualTo("REPUTATION_BELOW_90"));
    }

    @Test
    @DisplayName("Seller KPI: ledger-only reports created for dispute penalties are not counted as verified user reports")
    void disputePenaltyLedgerReportsAreExcludedFromSellerKpiVerifiedReports() throws Exception {
        long buyer = createUser("uc52.kpi.b." + UUID.randomUUID().toString().substring(0, 8) + "@test.local", "UC52 KPI Buyer", List.of("BUYER"));
        long seller = createUser("uc52.kpi.s." + UUID.randomUUID().toString().substring(0, 8) + "@test.local", "UC52 KPI Seller", List.of("BUYER", "SELLER"));
        long dispute = createDisputedOrderWithHeldPayment(buyer, seller, new BigDecimal("200000.00"));

        mvc.perform(post("/api/v1/ktv/disputes/{id}/decision", dispute)
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new DisputeDecisionRequest("RETURN_APPROVED", "Lỗi người bán (KPI)", 5))))
            .andExpect(status().isOk());

        // The ledger report exists (required by the penalty_ledger trigger) ...
        assertThat(jdbc.queryForObject(
            "SELECT COUNT(*) FROM og_compat.reports WHERE reported_user_id = ? AND incident_key LIKE 'DISPUTE_PENALTY:%'",
            Integer.class, seller)).isEqualTo(1);
        // ... but the same predicate SellerKpiRewardService.queryVerifiedReportsCount uses excludes it.
        assertThat(jdbc.queryForObject("""
            SELECT COUNT(DISTINCT COALESCE(NULLIF(btrim(r.incident_key), ''), 'REPORT:' || r.report_id))
            FROM og_compat.reports r
            WHERE r.reported_user_id = ?
              AND r.status = 'RESOLVED'
              AND r.resolved_by IS NOT NULL
              AND og_has_role(r.resolved_by, 'KTV')
              AND NOT starts_with(COALESCE(r.incident_key, ''), 'DISPUTE_PENALTY:')
            """, Integer.class, seller)).isZero();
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

    private long createPendingChatReport(long offenderId, long reporterId, long convId, String reason) {
        var msg = chatService.send(offenderId, convId, new Send(UUID.randomUUID(), "Trao đổi thông tin sản phẩm cần kiểm tra", null));
        chatService.reportMessage(reporterId, convId, msg.id(), new ReportMessage(reason));
        return jdbc.queryForObject("SELECT report_id FROM public.chat_moderation_reports WHERE flagged_message_id = ?", Long.class, msg.id());
    }

    private long createDisputedOrderWithHeldPayment(long buyerId, long sellerId, BigDecimal amount) {
        return new TransactionTemplate(txManager).execute(status -> {
            long orderId = jdbc.queryForObject("""
                INSERT INTO og_compat.orders(
                    checkout_group_id, buyer_id, seller_id, shipping_recipient_name, shipping_phone_number,
                    shipping_province, shipping_district, shipping_ward, shipping_detail_address,
                    subtotal, shipping_fee, total_amount, seller_proceeds,
                    voucher_discount_amount, buyer_system_fee, seller_system_fee,
                    payment_due_at, status, workflow_model, valid_delivered_at
                ) VALUES (
                    ?, ?, ?, 'UC52 Dispute Receiver', '0900000001',
                    'TP.HCM', 'Q1', 'P1', '123 Test St',
                    ?, 0, ?, ?,
                    0, 0, 0,
                    CURRENT_TIMESTAMP + INTERVAL '1 hour', 'DISPUTED', 'LEGACY_V14', CURRENT_TIMESTAMP
                ) RETURNING order_id
                """, Long.class, UUID.randomUUID(), buyerId, sellerId, amount, amount, amount);
            PaymentEntity payment = new PaymentEntity(orderId, amount, PaymentEntity.METHOD_VNPAY, java.time.Instant.now());
            payment.markHeld("TX_UC52_" + UUID.randomUUID(), java.time.Instant.now());
            paymentRepository.save(payment);
            long disputeId = disputeRepository.createDispute(
                orderId, buyerId, sellerId, "DAMAGED", "Sản phẩm có dấu hiệu lỗi khi nhận", List.of(), null
            );
            jdbc.update("UPDATE public.dispute_cases SET status = 'WAITING_KTV_REVIEW' WHERE dispute_id = ?", disputeId);
            return disputeId;
        });
    }

    private void runOverlappingPair(
        java.util.function.Function<org.springframework.transaction.TransactionStatus, Integer> firstInTx,
        Callable<Integer> secondIndependent
    ) throws Exception {
        var pool = Executors.newFixedThreadPool(2);
        CountDownLatch firstLocked = new CountDownLatch(1);
        try {
            Future<Integer> f1 = pool.submit(() -> new TransactionTemplate(txManager).execute(txStatus -> {
                Integer res = firstInTx.apply(txStatus);
                firstLocked.countDown();
                try {
                    Thread.sleep(180);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
                return res;
            }));
            Future<Integer> f2 = pool.submit(() -> {
                firstLocked.await();
                return secondIndependent.call();
            });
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

