package com.oldbutgold.shop.modules.communication.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.communication.api.ChatDtos.ReportMessage;
import com.oldbutgold.shop.modules.communication.api.ChatDtos.Send;
import com.oldbutgold.shop.modules.communication.api.ChatDtos.Start;
import com.oldbutgold.shop.modules.communication.api.ChatModerationDtos.BatchDecisionRequest;
import com.oldbutgold.shop.modules.communication.api.ChatModerationDtos.ManualFlagRequest;
import com.oldbutgold.shop.modules.communication.api.ChatModerationDtos.ReportDecisionRequest;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatModerationRepository;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatRepository;
import com.oldbutgold.shop.modules.platform.application.NotificationService;
import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataAccessResourceFailureException;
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
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
class Uc56ChatModerationNotificationsPostgresTest {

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
    @Autowired private ChatRepository chatRepository;
    @Autowired private KtvChatModerationService ktvModerationService;
    @Autowired private ChatModerationRepository moderationRepository;
    @Autowired private NotificationService notificationService;
    @Autowired private PlatformTransactionManager txManager;
    @Autowired private ObjectMapper json;

    private long buyerId;
    private long sellerId;
    private long outsiderId;
    private long ktvId;
    private long revokedKtvId;
    private long productId;
    private long conversationId;

    @BeforeEach
    void setUp() {
        String s = UUID.randomUUID().toString().substring(0, 8);
        buyerId = createUser("uc56_buyer_" + s + "@test.local", "UC56 Buyer", List.of("BUYER"));
        sellerId = createUser("uc56_seller_" + s + "@test.local", "UC56 Seller", List.of("BUYER", "SELLER"));
        outsiderId = createUser("uc56_other_" + s + "@test.local", "UC56 Outsider", List.of("BUYER"));
        ktvId = createUser("uc56_ktv_" + s + "@test.local", "UC56 Active KTV", List.of("KTV"));
        revokedKtvId = createUser("uc56_revoked_" + s + "@test.local", "UC56 Revoked KTV", List.of("KTV"));

        long catId = jdbc.queryForObject("SELECT category_id FROM public.categories ORDER BY category_id LIMIT 1", Long.class);
        productId = new TransactionTemplate(txManager).execute(status -> {
            long pid = jdbc.queryForObject("""
                INSERT INTO og_compat.products(seller_id, category_id, title, description, listed_price, currency, condition, status, quantity_total, quantity_held, quantity_sold, quantity_unavailable)
                VALUES(?, ?, ?, 'Mo ta UC56', ?, 'VND', 'GOOD', 'ACTIVE', 1, 0, 0, 0)
                RETURNING product_id
                """, Long.class, sellerId, catId, "UC56 Test Item " + s, new BigDecimal("250000"));
            jdbc.update("INSERT INTO public.product_categories(product_id, category_id, record_type) VALUES(?, ?, 'product_categories') ON CONFLICT DO NOTHING", pid, catId);
            return pid;
        });

        conversationId = chatService.start(buyerId, new Start(productId, null)).conversation().id();
        drainOutbox();
    }

    @Test
    @DisplayName("UC56 Q2: valid message passes; CRITICAL/HIGH/MEDIUM/LOW suspicious messages are blocked from peer, persisted durably with KTV notifications, and zero auto-penalties")
    void suspiciousLevelsBlockedDurablyWithZeroAutoPenaltiesAndKtvNotifications() throws Exception {
        // 1. Valid message sends normally and is visible to peer
        UUID validClientId = UUID.randomUUID();
        mvc.perform(post("/api/v1/chat/conversations/" + conversationId + "/messages")
                .with(auth(buyerId, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new Send(validClientId, "Chào shop, máy còn hộp không ạ?", null))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.content").value("Chào shop, máy còn hộp không ạ?"));

        int baselineRep = moderationRepository.getOffenderReputation(buyerId);
        assertThat(violationScore(buyerId)).isEqualTo(0);
        assertThat(chatRestrictedUntil(buyerId)).isNull();

        // 2. Test all 4 supported levels: CRITICAL, HIGH, MEDIUM, LOW
        List<Map.Entry<String, String>> suspiciousCases = List.of(
            Map.entry("CRITICAL", "kêu gọi lật đổ chế độ ngay"),
            Map.entry("HIGH", "tao chém chết mày luôn"),
            Map.entry("MEDIUM", "nhắn zalo 0912345678 giao dịch ngoài nhé"),
            Map.entry("LOW", "nói chuyện kiểu vcl thế")
        );

        for (var tc : suspiciousCases) {
            String level = tc.getKey();
            String rawText = tc.getValue();
            UUID clientId = UUID.randomUUID();

            // Send via HTTP -> 403 blocked
            mvc.perform(post("/api/v1/chat/conversations/" + conversationId + "/messages")
                    .with(auth(buyerId, "BUYER"))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(new Send(clientId, rawText, null))))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CRITICAL".equals(level) ? "MESSAGE_BLOCKED_SECURITY" : "MESSAGE_BLOCKED_MODERATION"));

            // Retry with exact same clientId -> still 403, ZERO duplicate report/log/notification
            mvc.perform(post("/api/v1/chat/conversations/" + conversationId + "/messages")
                    .with(auth(buyerId, "BUYER"))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(new Send(clientId, rawText, null))))
                .andExpect(status().isForbidden());

            // Retry with same clientId + DIFFERENT text -> 409 conflict
            mvc.perform(post("/api/v1/chat/conversations/" + conversationId + "/messages")
                    .with(auth(buyerId, "BUYER"))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(new Send(clientId, "Nội dung khác hẳn", null))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CHAT_CLIENT_ID_CONFLICT"));
        }

        // 3. Peer conversation view must ONLY contain the 1 valid message (ZERO suspicious messages leaked!)
        mvc.perform(get("/api/v1/chat/conversations/" + conversationId).with(auth(sellerId, "BUYER", "SELLER")))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.messages.items.length()").value(1))
            .andExpect(jsonPath("$.messages.items[0].content").value("Chào shop, máy còn hộp không ạ?"));

        // 4. Exactly 4 PENDING reports and 4 moderation logs persisted durably (including CRITICAL!)
        Integer reportCount = jdbc.queryForObject(
            "SELECT COUNT(*) FROM public.chat_moderation_reports WHERE conversation_id = ? AND offender_id = ? AND status = 'PENDING'",
            Integer.class, conversationId, buyerId);
        Integer logCount = jdbc.queryForObject(
            "SELECT COUNT(*) FROM public.chat_moderation_logs WHERE conversation_id = ? AND sender_id = ?",
            Integer.class, conversationId, buyerId);
        assertThat(reportCount).isEqualTo(4);
        assertThat(logCount).isEqualTo(4);

        // 5. Before KTV decision: ZERO auto-penalty! reputation, chat_violation_score, chat_restricted_until, status unchanged
        assertThat(moderationRepository.getOffenderReputation(buyerId)).isEqualTo(baselineRep);
        assertThat(violationScore(buyerId)).isEqualTo(0);
        assertThat(chatRestrictedUntil(buyerId)).isNull();
        assertThat(userStatus(buyerId)).isEqualTo("ACTIVE");

        // 6. Dispatch outbox twice (idempotent) -> active KTV receives exactly 4 KTV_CHAT_MODERATION notices without raw evidence
        drainOutbox();
        drainOutbox();
        var ktvPage = notificationService.list(ktvId, 0, 20);
        var modNotices = ktvPage.items().stream().filter(n -> "KTV_CHAT_MODERATION".equals(n.destination())).toList();
        assertThat(modNotices).hasSize(4);
        for (var notice : modNotices) {
            assertThat(notice.reportId()).isNotNull().isPositive();
            assertThat(notice.referenceType()).isEqualTo("CHAT_REPORT");
            assertThat(notice.content()).contains("#" + notice.reportId());
            // Raw evidence must NOT appear in notification text
            assertThat(notice.content()).doesNotContain("0912345678");
            assertThat(notice.content()).doesNotContain("chém chết");
            assertThat(notice.content()).doesNotContain("lật đổ");
            assertThat(notice.content()).doesNotContain("vcl");
        }
    }

    @Test
    @DisplayName("UC56: manual report idempotency, KTV single-decision concurrency guard, DISMISS invariance, and HTTP RBAC")
    void manualReportConcurrentDecisionAndAuthorizationGuards() throws Exception {
        // 1. Send valid message -> peer reports it twice -> 1 report & 1 KTV notification
        var sent = chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "Mình muốn trao đổi thêm về sản phẩm này", null));

        mvc.perform(post("/api/v1/chat/conversations/" + conversationId + "/messages/" + sent.id() + "/report")
                .with(auth(sellerId, "BUYER", "SELLER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ReportMessage("Nghi ngờ spam"))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("REPORTED"));

        mvc.perform(post("/api/v1/chat/conversations/" + conversationId + "/messages/" + sent.id() + "/report")
                .with(auth(sellerId, "BUYER", "SELLER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ReportMessage("Báo cáo lần 2"))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("ALREADY_REPORTED"));

        drainOutbox();
        Long reportId = jdbc.queryForObject(
            "SELECT report_id FROM public.chat_moderation_reports WHERE flagged_message_id = ?", Long.class, sent.id());
        assertThat(reportId).isNotNull();
        var ktvNotices = notificationService.list(ktvId, 0, 20).items().stream()
            .filter(n -> reportId.equals(n.reportId())).toList();
        assertThat(ktvNotices).hasSize(1);
        long ktvNotifId = ktvNotices.getFirst().id();

        // 2. HTTP authorization checks:
        // Out-of-scope Buyer/Seller cannot access KTV moderation endpoints
        mvc.perform(get("/api/v1/ktv/chat-moderation/reports/" + reportId).with(auth(outsiderId, "BUYER")))
            .andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/ktv/chat-moderation/reports/" + reportId + "/decision")
                .with(auth(sellerId, "BUYER", "SELLER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ReportDecisionRequest("WARN", 5, null, "hack"))))
            .andExpect(status().isForbidden());

        // Different recipient cannot resolve KTV's notification
        mvc.perform(get("/api/v1/notifications/" + ktvNotifId + "/target").with(auth(outsiderId, "BUYER")))
            .andExpect(status().isNotFound());

        // Revoked KTV (removed KTV role in DB, still presenting stale KTV JWT) -> 403 on KTV API & FORBIDDEN on /target
        var revokedNotice = notificationService.list(revokedKtvId, 0, 20).items().stream()
            .filter(n -> reportId.equals(n.reportId())).findFirst().orElseThrow();
        jdbc.update("DELETE FROM public.user_roles WHERE user_id = ? AND role_id = (SELECT role_id FROM public.roles WHERE role_name = 'KTV')", revokedKtvId);
        mvc.perform(get("/api/v1/notifications/" + revokedNotice.id() + "/target").with(auth(revokedKtvId, "KTV")))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("FORBIDDEN"));
        mvc.perform(get("/api/v1/ktv/chat-moderation/reports/" + reportId).with(auth(revokedKtvId, "KTV")))
            .andExpect(status().isForbidden());

        // 3. Concurrent KTV decisions on the same report -> strictly 1 succeeds, 1 gets 409 REPORT_ALREADY_DECIDED, penalty applied ONCE
        int repBefore = moderationRepository.getOffenderReputation(buyerId);
        var pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        Callable<Integer> decideTask = () -> {
            ready.countDown();
            go.await();
            try {
                ktvModerationService.decide(reportId, ktvId, new ReportDecisionRequest("RESTRICT_CHAT", 10, 7, "Xác nhận vi phạm UC56"));
                return 200;
            } catch (CommunicationException ex) {
                return ex.status();
            }
        };
        Future<Integer> f1 = pool.submit(decideTask);
        Future<Integer> f2 = pool.submit(decideTask);
        ready.await();
        go.countDown();
        List<Integer> statuses = List.of(f1.get(), f2.get());
        pool.shutdownNow();

        assertThat(statuses).containsExactlyInAnyOrder(200, 409);
        assertThat(moderationRepository.getOffenderReputation(buyerId)).isEqualTo(repBefore - 10);
        assertThat(violationScore(buyerId)).isEqualTo(1);
        assertThat(chatRestrictedUntil(buyerId)).isNotNull();

        drainOutbox();
        var buyerSanctionNotices = notificationService.list(buyerId, 0, 20).items().stream()
            .filter(n -> "CHAT_SANCTION".equals(n.type())).toList();
        assertThat(buyerSanctionNotices).hasSize(1);

        // 4. DISMISS decision on a second report keeps reputation, violation_score, chat_restricted_until unchanged
        jdbc.update("UPDATE public.users SET chat_restricted_until = NULL WHERE user_id = ?", buyerId);
        int repBeforeDismiss = moderationRepository.getOffenderReputation(buyerId);
        int scoreBeforeDismiss = violationScore(buyerId);
        assertThatThrownBy(() -> chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "nhắn zalo 0987654321", null)))
            .isInstanceOf(CommunicationException.class);
        Long secondReportId = jdbc.queryForObject(
            "SELECT MAX(report_id) FROM public.chat_moderation_reports WHERE conversation_id = ? AND status = 'PENDING'",
            Long.class, conversationId);

        mvc.perform(post("/api/v1/ktv/chat-moderation/reports/" + secondReportId + "/decision")
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ReportDecisionRequest("DISMISS", 15, 7, "Bác nghi vấn, không vi phạm"))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("DISMISSED"))
            .andExpect(jsonPath("$.reputationPenalty").value(0));

        assertThat(moderationRepository.getOffenderReputation(buyerId)).isEqualTo(repBeforeDismiss);
        assertThat(violationScore(buyerId)).isEqualTo(scoreBeforeDismiss);
        assertThat(chatRestrictedUntil(buyerId)).isNull();
    }

    @Test
    @DisplayName("UC56: gracefully persists PENDING report when no active KTV exists, and propagates error on DB save failure")
    void noActiveKtvStillPersistsAndDbFailureDoesNotClaimSuccess() {
        // Temporarily deactivate all active KTVs in test DB inside this test, then restore in finally
        List<Long> activeKtvs = jdbc.queryForList(
            "SELECT user_id FROM public.users WHERE record_type = 'users' AND status = 'ACTIVE' AND public.og_has_role(user_id, 'KTV')",
            Long.class);
        try {
            if (!activeKtvs.isEmpty()) {
                jdbc.update("UPDATE public.users SET status = 'LOCKED' WHERE user_id = ANY(?)",
                    (Object) activeKtvs.toArray(new Long[0]));
            }
            assertThatThrownBy(() -> chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "chuyển khoản riêng đi", null)))
                .isInstanceOf(CommunicationException.class)
                .satisfies(ex -> assertThat(((CommunicationException) ex).status()).isEqualTo(403));

            Integer pendingWhenNoKtv = jdbc.queryForObject(
                "SELECT COUNT(*) FROM public.chat_moderation_reports WHERE conversation_id = ? AND status = 'PENDING'",
                Integer.class, conversationId);
            assertThat(pendingWhenNoKtv).isEqualTo(1);
        } finally {
            if (!activeKtvs.isEmpty()) {
                jdbc.update("UPDATE public.users SET status = 'ACTIVE' WHERE user_id = ANY(?)",
                    (Object) activeKtvs.toArray(new Long[0]));
            }
        }

        // Persistence failure must propagate runtime exception (never return 403 claiming report was saved)
        ChatRepository failingRepo = mock(ChatRepository.class);
        var thread = new ChatRepository.Thread(conversationId, buyerId, sellerId, productId, "Item", null, java.time.Instant.now(), "ACTIVE");
        when(failingRepo.owned(buyerId, conversationId, false)).thenReturn(java.util.Optional.of(thread));
        when(failingRepo.owned(buyerId, conversationId, true)).thenReturn(java.util.Optional.of(thread));
        when(failingRepo.replay(anyLong(), any())).thenReturn(java.util.Optional.empty());
        when(failingRepo.findBlockedReportByClientId(anyLong(), anyLong(), any())).thenReturn(java.util.Optional.empty());
        when(failingRepo.logModerationReturningId(anyLong(), anyLong(), anyString(), anyString(), anyString(), anyString()))
            .thenThrow(new DataAccessResourceFailureException("Simulated DB failure"));

        ChatService isolated = new ChatService(
            failingRepo,
            mock(com.oldbutgold.shop.modules.communication.infrastructure.persistence.OfferRepository.class),
            mock(com.oldbutgold.shop.modules.catalog.application.ConversationCatalogFacade.class),
            mock(com.oldbutgold.shop.modules.commerce.application.ConversationCommerceFacade.class),
            mock(com.oldbutgold.shop.modules.identity.application.ConversationIdentityFacade.class),
            mock(com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade.class),
            mock(com.oldbutgold.shop.modules.trustsafety.application.ConversationEvidenceFacade.class),
            java.time.Clock.systemUTC(),
            mock(com.oldbutgold.shop.modules.platform.application.InteractionAuditFacade.class),
            new TextModerator()
        );
        assertThatThrownBy(() -> isolated.send(buyerId, conversationId, new Send(UUID.randomUUID(), "nhắn zalo 0901234567", null)))
            .isInstanceOf(DataAccessResourceFailureException.class);
    }

    @Test
    @DisplayName("UC56/UC74: prevents duplicate sanctions across decide(), applyBatchDecision(), and manualFlagAndDecide() under retries & concurrent pairs")
    void threeEntrypointsPreventDuplicateSanctionsUnderRetriesAndConcurrency() throws Exception {
        // Pair 1: decide() <-> applyBatchDecision() on same report
        var msg1 = chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "Tin 1 cho pair decide vs batch", null));
        chatService.reportMessage(sellerId, conversationId, msg1.id(), new ReportMessage("Bao cao 1"));
        long report1 = jdbc.queryForObject(
            "SELECT report_id FROM public.chat_moderation_reports WHERE flagged_message_id = ?", Long.class, msg1.id());

        int rep0 = moderationRepository.getOffenderReputation(buyerId);
        List<Integer> pair1 = runConcurrentPair(
            () -> {
                ktvModerationService.decide(report1, ktvId, new ReportDecisionRequest("RESTRICT_CHAT", 5, 7, "decide vs batch"));
                return 200;
            },
            () -> {
                ktvModerationService.applyBatchDecision(
                    new BatchDecisionRequest(conversationId, List.of(msg1.id()), List.of(report1), "RESTRICT_CHAT", 5, 7, "batch vs decide"),
                    ktvId
                );
                return 200;
            }
        );
        assertThat(pair1).containsExactlyInAnyOrder(200, 409);
        assertThat(moderationRepository.getOffenderReputation(buyerId)).isEqualTo(rep0 - 5);
        assertThat(violationScore(buyerId)).isEqualTo(1);
        assertThat(penaltyLedgerCount(buyerId)).isEqualTo(1);
        drainOutbox();
        assertThat(sanctionNoticeCount(buyerId)).isEqualTo(1);

        // Retry via HTTP on both decide and batch -> 409
        mvc.perform(post("/api/v1/ktv/chat-moderation/reports/" + report1 + "/decision")
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ReportDecisionRequest("WARN", 5, null, "retry decide"))))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("REPORT_ALREADY_DECIDED"));
        mvc.perform(post("/api/v1/ktv/chat-moderation/batch-decision")
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new BatchDecisionRequest(conversationId, List.of(msg1.id()), List.of(report1), "WARN", 5, null, "retry batch"))))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("REPORT_ALREADY_DECIDED"));

        // Pair 2: decide() <-> manualFlagAndDecide() on same reported message
        jdbc.update("UPDATE public.users SET chat_restricted_until = NULL WHERE user_id = ?", buyerId);
        var msg2 = chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "Tin 2 cho pair decide vs manual", null));
        chatService.reportMessage(sellerId, conversationId, msg2.id(), new ReportMessage("Bao cao 2"));
        long report2 = jdbc.queryForObject(
            "SELECT report_id FROM public.chat_moderation_reports WHERE flagged_message_id = ?", Long.class, msg2.id());

        List<Integer> pair2 = runConcurrentPair(
            () -> {
                ktvModerationService.decide(report2, ktvId, new ReportDecisionRequest("WARN", 6, null, "decide vs manual"));
                return 200;
            },
            () -> {
                ktvModerationService.manualFlagAndDecide(
                    conversationId, msg2.id(), ktvId,
                    new ManualFlagRequest("HARASSMENT_THREAT", "WARN", 6, null, "manual vs decide")
                );
                return 200;
            }
        );
        assertThat(pair2).containsExactlyInAnyOrder(200, 409);
        assertThat(moderationRepository.getOffenderReputation(buyerId)).isEqualTo(rep0 - 11);
        assertThat(violationScore(buyerId)).isEqualTo(2);
        assertThat(penaltyLedgerCount(buyerId)).isEqualTo(2);
        drainOutbox();
        assertThat(sanctionNoticeCount(buyerId)).isEqualTo(2);

        // Retry manualFlag via HTTP on already-decided msg2 -> 409
        mvc.perform(post("/api/v1/ktv/chat-moderation/conversations/" + conversationId + "/messages/" + msg2.id() + "/manual-flag")
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ManualFlagRequest("HARASSMENT_THREAT", "WARN", 6, null, "retry manual"))))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("REPORT_ALREADY_DECIDED"));

        // Pair 3: applyBatchDecision() <-> manualFlagAndDecide() on unflagged message
        var msg3 = chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "Tin 3 cho pair batch vs manual", null));
        List<Integer> pair3 = runConcurrentPair(
            () -> {
                ktvModerationService.applyBatchDecision(
                    new BatchDecisionRequest(conversationId, List.of(msg3.id()), List.of(), "RESTRICT_CHAT", 4, 14, "batch vs manual"),
                    ktvId
                );
                return 200;
            },
            () -> {
                ktvModerationService.manualFlagAndDecide(
                    conversationId, msg3.id(), ktvId,
                    new ManualFlagRequest("PHONE_LEAK", "RESTRICT_CHAT", 4, 14, "manual vs batch")
                );
                return 200;
            }
        );
        assertThat(pair3).containsExactlyInAnyOrder(200, 409);
        assertThat(moderationRepository.getOffenderReputation(buyerId)).isEqualTo(rep0 - 15);
        assertThat(violationScore(buyerId)).isEqualTo(3);
        assertThat(penaltyLedgerCount(buyerId)).isEqualTo(3);
        drainOutbox();
        assertThat(sanctionNoticeCount(buyerId)).isEqualTo(3);
    }

    @Test
    @DisplayName("UC56/UC74: DISMISS forces zero penalty across all 3 HTTP APIs and batch rejects mixed conversation/offender payloads")
    void dismissIsSideEffectFreeAcrossAllThreeApisAndBatchRejectsMixedScope() throws Exception {
        // Set existing restriction & baseline to verify DISMISS preserves existing user state
        java.time.Instant existingBan = java.time.Instant.now().plus(java.time.Duration.ofDays(3)).truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        jdbc.update("UPDATE public.users SET chat_restricted_until = ? WHERE user_id = ?", java.sql.Timestamp.from(existingBan), buyerId);

        int baselineRep = moderationRepository.getOffenderReputation(buyerId);
        int baselineScore = violationScore(buyerId);
        int baselineLedger = penaltyLedgerCount(buyerId);

        // Prepare 3 messages/reports (reset restriction briefly to send, then restore existingBan before DISMISS)
        jdbc.update("UPDATE public.users SET chat_restricted_until = NULL WHERE user_id = ?", buyerId);
        var m1 = chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "Tin A cho DISMISS decide", null));
        var m2 = chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "Tin B cho DISMISS batch", null));
        var m3 = chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "Tin C cho DISMISS manual", null));
        chatService.reportMessage(sellerId, conversationId, m1.id(), new ReportMessage("Nghi van 1"));
        chatService.reportMessage(sellerId, conversationId, m2.id(), new ReportMessage("Nghi van 2"));
        long r1 = jdbc.queryForObject("SELECT report_id FROM public.chat_moderation_reports WHERE flagged_message_id = ?", Long.class, m1.id());
        long r2 = jdbc.queryForObject("SELECT report_id FROM public.chat_moderation_reports WHERE flagged_message_id = ?", Long.class, m2.id());
        jdbc.update("UPDATE public.users SET chat_restricted_until = ? WHERE user_id = ?", java.sql.Timestamp.from(existingBan), buyerId);

        // 1. DISMISS with non-zero penalty via decide()
        mvc.perform(post("/api/v1/ktv/chat-moderation/reports/" + r1 + "/decision")
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ReportDecisionRequest("DISMISS", 15, 30, "Bác qua decide"))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("DISMISSED"))
            .andExpect(jsonPath("$.reputationPenalty").value(0))
            .andExpect(jsonPath("$.resolvedBy").value(ktvId));

        // 2. DISMISS with non-zero penalty via applyBatchDecision()
        mvc.perform(post("/api/v1/ktv/chat-moderation/batch-decision")
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new BatchDecisionRequest(conversationId, List.of(m2.id()), List.of(r2), "DISMISS", 20, 30, "Bác qua batch"))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.action").value("DISMISS"))
            .andExpect(jsonPath("$.reputationPenalty").value(0));

        // 3. DISMISS with non-zero penalty via manualFlagAndDecide()
        mvc.perform(post("/api/v1/ktv/chat-moderation/conversations/" + conversationId + "/messages/" + m3.id() + "/manual-flag")
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ManualFlagRequest("PHONE_LEAK", "DISMISS", 10, 14, "Bác qua manual"))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("DISMISSED"))
            .andExpect(jsonPath("$.decisionAction").value("DISMISS"))
            .andExpect(jsonPath("$.reputationPenalty").value(0))
            .andExpect(jsonPath("$.resolvedBy").value(ktvId));

        // Verify ZERO side effects on reputation, violationScore, penalty_ledger, existing chat_restricted_until, and sanction notices
        drainOutbox();
        assertThat(moderationRepository.getOffenderReputation(buyerId)).isEqualTo(baselineRep);
        assertThat(violationScore(buyerId)).isEqualTo(baselineScore);
        assertThat(penaltyLedgerCount(buyerId)).isEqualTo(baselineLedger);
        assertThat(sanctionNoticeCount(buyerId)).isEqualTo(0);
        assertThat(userStatus(buyerId)).isEqualTo("ACTIVE");
        java.sql.Timestamp actualBan = jdbc.queryForObject("SELECT chat_restricted_until FROM public.users WHERE user_id = ?", java.sql.Timestamp.class, buyerId);
        assertThat(actualBan.toInstant()).isEqualTo(existingBan);

        // 4. Batch rejects mixed conversation or mixed offender payloads with 400 and ZERO mutations
        jdbc.update("UPDATE public.users SET chat_restricted_until = NULL WHERE user_id = ?", buyerId);
        long otherConvId = chatService.start(outsiderId, new Start(productId, null)).conversation().id();
        var otherMsg = chatService.send(outsiderId, otherConvId, new Send(UUID.randomUUID(), "Tin hoi thoai khac", null));
        chatService.reportMessage(sellerId, otherConvId, otherMsg.id(), new ReportMessage("Bao cao khac"));
        long otherReportId = jdbc.queryForObject("SELECT report_id FROM public.chat_moderation_reports WHERE flagged_message_id = ?", Long.class, otherMsg.id());

        var buyerMsg4 = chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "Tin 4 hop le", null));
        var sellerMsg = chatService.send(sellerId, conversationId, new Send(UUID.randomUUID(), "Tin cua seller", null));

        // Mix report from other conversation
        mvc.perform(post("/api/v1/ktv/chat-moderation/batch-decision")
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new BatchDecisionRequest(conversationId, List.of(), List.of(otherReportId), "WARN", 5, null, "mix report"))))
            .andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.code").value("BATCH_SCOPE_MISMATCH"));

        // Mix message from other conversation
        mvc.perform(post("/api/v1/ktv/chat-moderation/batch-decision")
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new BatchDecisionRequest(conversationId, List.of(buyerMsg4.id(), otherMsg.id()), List.of(), "WARN", 5, null, "mix conv"))))
            .andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.code").value("BATCH_SCOPE_MISMATCH"));

        // Mix messages from two different senders (buyer + seller) in same conversation
        mvc.perform(post("/api/v1/ktv/chat-moderation/batch-decision")
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new BatchDecisionRequest(conversationId, List.of(buyerMsg4.id(), sellerMsg.id()), List.of(), "WARN", 5, null, "mix offender"))))
            .andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.code").value("BATCH_OFFENDER_MISMATCH"));

        assertThat(moderationRepository.getOffenderReputation(buyerId)).isEqualTo(baselineRep);
        assertThat(penaltyLedgerCount(buyerId)).isEqualTo(baselineLedger);
    }

    @Test
    @DisplayName("UC56 incident-level guard: manualFlag -> partner re-report -> all 3 decision APIs blocked for sanction & DISMISS, while another message still succeeds")
    void manualFlagThenPartnerReReportBlocksAllThreeDecisionApisForSanctionAndDismiss() throws Exception {
        // 1. Sanction case: KTV manually flags & restricts buyer on msg1
        var msg1 = chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "Tin nhắn bị KTV gắn cờ xử phạt", null));
        mvc.perform(post("/api/v1/ktv/chat-moderation/conversations/{convId}/messages/{msgId}/manual-flag", conversationId, msg1.id())
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ManualFlagRequest("HARASSMENT_THREAT", "RESTRICT_CHAT", 7, 14, "Xử phạt thủ công"))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("RESOLVED"))
            .andExpect(jsonPath("$.decisionAction").value("RESTRICT_CHAT"))
            .andExpect(jsonPath("$.reputationPenalty").value(7));
        drainOutbox();

        long reportId1 = jdbc.queryForObject(
            "SELECT report_id FROM public.chat_moderation_reports WHERE conversation_id = ? AND flagged_message_id = ?",
            Long.class, conversationId, msg1.id()
        );
        int repCountAfterManual1 = jdbc.queryForObject(
            "SELECT COUNT(*) FROM public.chat_moderation_reports WHERE conversation_id = ? AND flagged_message_id = ?",
            Integer.class, conversationId, msg1.id()
        );
        long ktvNoticeCountBefore = notificationService.list(ktvId, 0, 50).items().size();

        // Partner tries to re-report the exact same message -> returns ALREADY_DECIDED, creates 0 new reports & 0 KTV notices
        mvc.perform(post("/api/v1/chat/conversations/{convId}/messages/{msgId}/report", conversationId, msg1.id())
                .with(auth(sellerId, "BUYER", "SELLER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ReportMessage("Đối tác báo cáo lại cùng tin"))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("ALREADY_DECIDED"));
        drainOutbox();

        assertThat(jdbc.queryForObject(
            "SELECT COUNT(*) FROM public.chat_moderation_reports WHERE conversation_id = ? AND flagged_message_id = ?",
            Integer.class, conversationId, msg1.id()
        )).isEqualTo(repCountAfterManual1);
        assertThat(notificationService.list(ktvId, 0, 50).items().size()).isEqualTo(ktvNoticeCountBefore);

        // Attempt all 3 KTV decision APIs on the same incident -> all return 409 REPORT_ALREADY_DECIDED
        mvc.perform(post("/api/v1/ktv/chat-moderation/reports/{id}/decision", reportId1)
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ReportDecisionRequest("WARN", 5, null, "retry decide"))))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("REPORT_ALREADY_DECIDED"));
        mvc.perform(post("/api/v1/ktv/chat-moderation/batch-decision")
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new BatchDecisionRequest(conversationId, List.of(msg1.id()), List.of(), "WARN", 5, null, "retry batch"))))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("REPORT_ALREADY_DECIDED"));
        mvc.perform(post("/api/v1/ktv/chat-moderation/conversations/{convId}/messages/{msgId}/manual-flag", conversationId, msg1.id())
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ManualFlagRequest("HARASSMENT_THREAT", "WARN", 5, null, "retry manual"))))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("REPORT_ALREADY_DECIDED"));

        drainOutbox();
        assertThat(moderationRepository.getOffenderReputation(buyerId)).isEqualTo(93);
        assertThat(penaltyLedgerCount(buyerId)).isEqualTo(1);
        assertThat(violationScore(buyerId)).isEqualTo(1);
        assertThat(chatRestrictedUntil(buyerId)).isNotNull();
        assertThat(sanctionNoticeCount(buyerId)).isEqualTo(1);

        // 2. DISMISS case on msg2 (clear chat restriction so buyer can send msg2 & msg3)
        jdbc.update("UPDATE public.users SET chat_restricted_until = NULL WHERE user_id = ?", buyerId);
        var msg2 = chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "Tin nhắn bị gắn cờ nhưng KTV bác", null));
        var msg3 = chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "Tin nhắn khác vẫn xử lý bình thường", null));

        mvc.perform(post("/api/v1/ktv/chat-moderation/conversations/{convId}/messages/{msgId}/manual-flag", conversationId, msg2.id())
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ManualFlagRequest("PHONE_LEAK", "DISMISS", 10, 14, "Bác nghi vấn thủ công"))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("DISMISSED"))
            .andExpect(jsonPath("$.decisionAction").value("DISMISS"))
            .andExpect(jsonPath("$.reputationPenalty").value(0));

        long reportId2 = jdbc.queryForObject(
            "SELECT report_id FROM public.chat_moderation_reports WHERE conversation_id = ? AND flagged_message_id = ?",
            Long.class, conversationId, msg2.id()
        );

        // Partner re-reports msg2 -> ALREADY_DECIDED, zero new report
        mvc.perform(post("/api/v1/chat/conversations/{convId}/messages/{msgId}/report", conversationId, msg2.id())
                .with(auth(sellerId, "BUYER", "SELLER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ReportMessage("Báo cáo lại tin đã DISMISS"))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("ALREADY_DECIDED"));

        // All 3 APIs return 409 REPORT_ALREADY_DECIDED
        mvc.perform(post("/api/v1/ktv/chat-moderation/reports/{id}/decision", reportId2)
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ReportDecisionRequest("WARN", 5, null, "retry after dismiss"))))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("REPORT_ALREADY_DECIDED"));
        mvc.perform(post("/api/v1/ktv/chat-moderation/batch-decision")
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new BatchDecisionRequest(conversationId, List.of(msg2.id()), List.of(), "WARN", 5, null, "retry batch after dismiss"))))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("REPORT_ALREADY_DECIDED"));
        mvc.perform(post("/api/v1/ktv/chat-moderation/conversations/{convId}/messages/{msgId}/manual-flag", conversationId, msg2.id())
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ManualFlagRequest("PHONE_LEAK", "WARN", 5, null, "retry manual after dismiss"))))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("REPORT_ALREADY_DECIDED"));

        drainOutbox();
        assertThat(moderationRepository.getOffenderReputation(buyerId)).isEqualTo(93);
        assertThat(penaltyLedgerCount(buyerId)).isEqualTo(1);
        assertThat(violationScore(buyerId)).isEqualTo(1);
        assertThat(chatRestrictedUntil(buyerId)).isNull();
        assertThat(sanctionNoticeCount(buyerId)).isEqualTo(1);

        // 3. Another message (msg3) in the same conversation is STILL processed normally
        mvc.perform(post("/api/v1/chat/conversations/{convId}/messages/{msgId}/report", conversationId, msg3.id())
                .with(auth(sellerId, "BUYER", "SELLER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ReportMessage("Báo cáo tin khác"))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("REPORTED"));
        long reportId3 = jdbc.queryForObject(
            "SELECT report_id FROM public.chat_moderation_reports WHERE conversation_id = ? AND flagged_message_id = ?",
            Long.class, conversationId, msg3.id()
        );
        mvc.perform(post("/api/v1/ktv/chat-moderation/reports/{id}/decision", reportId3)
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ReportDecisionRequest("WARN", 4, null, "Xử lý tin khác bình thường"))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("RESOLVED"))
            .andExpect(jsonPath("$.reputationPenalty").value(4));
        drainOutbox();
        assertThat(moderationRepository.getOffenderReputation(buyerId)).isEqualTo(89);
        assertThat(penaltyLedgerCount(buyerId)).isEqualTo(2);
        assertThat(violationScore(buyerId)).isEqualTo(2);
        assertThat(sanctionNoticeCount(buyerId)).isEqualTo(2);
    }

    @Test
    @DisplayName("UC56 legacy multi-report fixtures: stale PENDING reflects existing decision without re-sanction; conflicting/multi-sanctioned incidents flagged for reconciliation")
    void legacyMultiReportFixturesReflectExistingDecisionAndDetectAnomalies() throws Exception {
        var msgResolvedLegacy = chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "Tin legacy đã RESOLVED có hồ sơ PENDING dư", null));
        var msgDismissedLegacy = chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "Tin legacy đã DISMISSED có hồ sơ PENDING dư", null));
        var msgConflicting = chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "Tin legacy mâu thuẫn quyết định", null));
        var msgMultiSanctioned = chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "Tin legacy đã bị phạt nhiều lần", null));

        // Fixture 1: 1 RESOLVED + 2 stale PENDING for msgResolvedLegacy
        long decidedId1 = jdbc.queryForObject("""
            INSERT INTO public.chat_moderation_reports(
                conversation_id, offender_id, reporter_id, flagged_message_id, violation_type, severity_level,
                status, flagged_content, context_snippet, decision_action, reputation_penalty, decision_note,
                resolved_by, resolved_at, created_at
            ) VALUES (?, ?, ?, ?, 'HARASSMENT_THREAT', 'HIGH', 'RESOLVED', ?, '[]', 'WARN', 6, 'Quyết định gốc hồ sơ cũ', ?, NOW(), NOW())
            RETURNING report_id
            """, Long.class, conversationId, buyerId, ktvId, msgResolvedLegacy.id(), msgResolvedLegacy.content(), ktvId);
        long stalePending1 = chatRepository.createModerationReport(
            conversationId, buyerId, sellerId, msgResolvedLegacy.id(), "USER_REPORTED", "MEDIUM", "PENDING", msgResolvedLegacy.content(), "[]"
        );
        long stalePending2 = chatRepository.createModerationReport(
            conversationId, buyerId, sellerId, msgResolvedLegacy.id(), "USER_REPORTED", "MEDIUM", "PENDING", msgResolvedLegacy.content(), "[]"
        );

        // Read on stalePending1 immediately reflects canonical decision
        mvc.perform(get("/api/v1/ktv/chat-moderation/reports/{id}", stalePending1)
                .with(auth(ktvId, "KTV")))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("RESOLVED"))
            .andExpect(jsonPath("$.decisionAction").value("WARN"))
            .andExpect(jsonPath("$.resolvedBy").value(ktvId))
            .andExpect(jsonPath("$.decisionNote").value("[Đồng bộ từ hồ sơ #" + decidedId1 + "] Quyết định gốc hồ sơ cũ"));

        // Write via decide() on stalePending1 -> 409 REPORT_ALREADY_DECIDED, syncs stalePending1 & stalePending2 in DB with 0 penalty & 0 new sanctions
        int ledgerBefore = penaltyLedgerCount(buyerId);
        int scoreBefore = violationScore(buyerId);
        long noticesBefore = sanctionNoticeCount(buyerId);

        mvc.perform(post("/api/v1/ktv/chat-moderation/reports/{id}/decision", stalePending1)
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ReportDecisionRequest("RESTRICT_CHAT", 15, 30, "Cố phạt lại hồ sơ cũ"))))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("REPORT_ALREADY_DECIDED"));

        for (long sid : List.of(stalePending1, stalePending2)) {
            Map<String, Object> row = jdbc.queryForMap(
                "SELECT status, decision_action, reputation_penalty, decision_note, resolved_by FROM public.chat_moderation_reports WHERE report_id = ?",
                sid
            );
            assertThat(row.get("status")).isEqualTo("RESOLVED");
            assertThat(row.get("decision_action")).isEqualTo("WARN");
            assertThat(((Number) row.get("reputation_penalty")).intValue()).isEqualTo(0);
            assertThat(row.get("resolved_by")).isEqualTo(ktvId);
            assertThat(row.get("decision_note").toString()).contains("#" + decidedId1).contains("Quyết định gốc hồ sơ cũ");
        }
        drainOutbox();
        assertThat(penaltyLedgerCount(buyerId)).isEqualTo(ledgerBefore);
        assertThat(violationScore(buyerId)).isEqualTo(scoreBefore);
        assertThat(chatRestrictedUntil(buyerId)).isNull();
        assertThat(sanctionNoticeCount(buyerId)).isEqualTo(noticesBefore);

        // Fixture 2: 1 DISMISSED + 1 stale PENDING for msgDismissedLegacy -> batch-decision returns 409 and syncs stale row to DISMISSED
        long decidedDismissId = jdbc.queryForObject("""
            INSERT INTO public.chat_moderation_reports(
                conversation_id, offender_id, reporter_id, flagged_message_id, violation_type, severity_level,
                status, flagged_content, context_snippet, decision_action, reputation_penalty, decision_note,
                resolved_by, resolved_at, created_at
            ) VALUES (?, ?, ?, ?, 'PHONE_LEAK', 'MEDIUM', 'DISMISSED', ?, '[]', 'DISMISS', 0, 'Đã bác hồ sơ cũ', ?, NOW(), NOW())
            RETURNING report_id
            """, Long.class, conversationId, buyerId, ktvId, msgDismissedLegacy.id(), msgDismissedLegacy.content(), ktvId);
        long staleDismissPending = chatRepository.createModerationReport(
            conversationId, buyerId, sellerId, msgDismissedLegacy.id(), "USER_REPORTED", "MEDIUM", "PENDING", msgDismissedLegacy.content(), "[]"
        );

        mvc.perform(post("/api/v1/ktv/chat-moderation/batch-decision")
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new BatchDecisionRequest(conversationId, List.of(), List.of(staleDismissPending), "WARN", 10, null, "Cố phạt lại sau DISMISS"))))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("REPORT_ALREADY_DECIDED"));

        Map<String, Object> syncedDismissRow = jdbc.queryForMap(
            "SELECT status, decision_action, reputation_penalty, decision_note, resolved_by FROM public.chat_moderation_reports WHERE report_id = ?",
            staleDismissPending
        );
        assertThat(syncedDismissRow.get("status")).isEqualTo("DISMISSED");
        assertThat(syncedDismissRow.get("decision_action")).isEqualTo("DISMISS");
        assertThat(((Number) syncedDismissRow.get("reputation_penalty")).intValue()).isEqualTo(0);
        assertThat(syncedDismissRow.get("resolved_by")).isEqualTo(ktvId);
        assertThat(syncedDismissRow.get("decision_note").toString()).contains("#" + decidedDismissId);

        // Fixture 3: Conflicting legacy decisions (RESOLVED/WARN vs DISMISSED/DISMISS) & Multi-sanctioned legacy incident (2x RESOLVED penalty 5)
        jdbc.update("""
            INSERT INTO public.chat_moderation_reports(
                conversation_id, offender_id, reporter_id, flagged_message_id, violation_type, severity_level,
                status, flagged_content, context_snippet, decision_action, reputation_penalty, decision_note,
                resolved_by, resolved_at, created_at
            ) VALUES
            (?, ?, ?, ?, 'PHONE_LEAK', 'MEDIUM', 'RESOLVED', ?, '[]', 'WARN', 5, 'Phạt lần 1', ?, NOW(), NOW()),
            (?, ?, ?, ?, 'PHONE_LEAK', 'MEDIUM', 'DISMISSED', ?, '[]', 'DISMISS', 0, 'Bác mâu thuẫn', ?, NOW(), NOW())
            """,
            conversationId, buyerId, ktvId, msgConflicting.id(), msgConflicting.content(), ktvId,
            conversationId, buyerId, sellerId, msgConflicting.id(), msgConflicting.content(), ktvId
        );
        long conflictPending = chatRepository.createModerationReport(
            conversationId, buyerId, sellerId, msgConflicting.id(), "USER_REPORTED", "MEDIUM", "PENDING", msgConflicting.content(), "[]"
        );

        jdbc.update("""
            INSERT INTO public.chat_moderation_reports(
                conversation_id, offender_id, reporter_id, flagged_message_id, violation_type, severity_level,
                status, flagged_content, context_snippet, decision_action, reputation_penalty, decision_note,
                resolved_by, resolved_at, created_at
            ) VALUES
            (?, ?, ?, ?, 'PHONE_LEAK', 'MEDIUM', 'RESOLVED', ?, '[]', 'WARN', 5, 'Phạt trùng 1', ?, NOW(), NOW()),
            (?, ?, ?, ?, 'PHONE_LEAK', 'MEDIUM', 'RESOLVED', ?, '[]', 'WARN', 5, 'Phạt trùng 2', ?, NOW(), NOW())
            """,
            conversationId, buyerId, ktvId, msgMultiSanctioned.id(), msgMultiSanctioned.content(), ktvId,
            conversationId, buyerId, sellerId, msgMultiSanctioned.id(), msgMultiSanctioned.content(), ktvId
        );
        long multiPending = chatRepository.createModerationReport(
            conversationId, buyerId, sellerId, msgMultiSanctioned.id(), "USER_REPORTED", "MEDIUM", "PENDING", msgMultiSanctioned.content(), "[]"
        );

        var anomalies = ktvModerationService.findLegacyIncidentAnomalies();
        assertThat(anomalies).anySatisfy(a -> {
            assertThat(a.flaggedMessageId()).isEqualTo(msgConflicting.id());
            assertThat(a.anomalyType()).isEqualTo("CONFLICTING_DECISIONS");
            assertThat(a.decidedCount()).isEqualTo(2);
        });
        assertThat(anomalies).anySatisfy(a -> {
            assertThat(a.flaggedMessageId()).isEqualTo(msgMultiSanctioned.id());
            assertThat(a.anomalyType()).isEqualTo("MULTIPLE_SANCTIONS");
            assertThat(a.decidedCount()).isEqualTo(2);
            assertThat(a.totalReputationPenalty()).isEqualTo(10);
        });

        // Attempting new decision on conflicting / multi-sanctioned legacy incident returns 409 LEGACY_MODERATION_CONFLICT
        mvc.perform(post("/api/v1/ktv/chat-moderation/reports/{id}/decision", conflictPending)
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ReportDecisionRequest("WARN", 5, null, "attempt conflict"))))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("LEGACY_MODERATION_CONFLICT"));
        mvc.perform(post("/api/v1/ktv/chat-moderation/reports/{id}/decision", multiPending)
                .with(auth(ktvId, "KTV"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new ReportDecisionRequest("WARN", 5, null, "attempt multi"))))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("LEGACY_MODERATION_CONFLICT"));

        assertThat(penaltyLedgerCount(buyerId)).isEqualTo(ledgerBefore);
        assertThat(violationScore(buyerId)).isEqualTo(scoreBefore);
    }

    @Test
    @DisplayName("UC56 concurrency: reportMessage vs manualFlagAndDecide AND two KTVs deciding two legacy PENDING reports for same message")
    void concurrentReportVsManualFlagAndTwoKtvsDecidingSiblingLegacyReports() throws Exception {
        long ktv2Id = createUser("uc56.ktv2." + UUID.randomUUID() + "@test.local", "UC56 KTV 2", List.of("KTV"));

        // Concurrency 1: Partner reportMessage() vs KTV manualFlagAndDecide() on same message in independent transactions
        var msgA = chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "Tin đồng thời báo cáo và gắn cờ thủ công", null));
        List<Integer> pair1 = runConcurrentPair(
            () -> {
                var res = chatService.reportMessage(sellerId, conversationId, msgA.id(), new ReportMessage("Báo cáo đồng thời"));
                return Set.of("REPORTED", "ALREADY_DECIDED", "ALREADY_REPORTED").contains(res.status()) ? 200 : 500;
            },
            () -> {
                ktvModerationService.manualFlagAndDecide(
                    conversationId, msgA.id(), ktvId,
                    new ManualFlagRequest("HARASSMENT_THREAT", "RESTRICT_CHAT", 8, 14, "Gắn cờ đồng thời")
                );
                return 200;
            }
        );
        assertThat(pair1).containsExactlyInAnyOrder(200, 200);
        drainOutbox();

        int pendingMsgA = jdbc.queryForObject(
            "SELECT COUNT(*) FROM public.chat_moderation_reports WHERE conversation_id = ? AND flagged_message_id = ? AND status = 'PENDING'",
            Integer.class, conversationId, msgA.id()
        );
        int resolvedMsgA = jdbc.queryForObject(
            "SELECT COUNT(*) FROM public.chat_moderation_reports WHERE conversation_id = ? AND flagged_message_id = ? AND status = 'RESOLVED'",
            Integer.class, conversationId, msgA.id()
        );
        assertThat(pendingMsgA).isEqualTo(0);
        assertThat(resolvedMsgA).isEqualTo(1);
        assertThat(moderationRepository.getOffenderReputation(buyerId)).isEqualTo(92);
        assertThat(penaltyLedgerCount(buyerId)).isEqualTo(1);
        assertThat(violationScore(buyerId)).isEqualTo(1);
        assertThat(chatRestrictedUntil(buyerId)).isNotNull();
        assertThat(sanctionNoticeCount(buyerId)).isEqualTo(1);

        // Concurrency 2: Two legacy PENDING reports (r1, r2) for msgB -> two different KTVs call decide(r1) & decide(r2) concurrently
        jdbc.update("UPDATE public.users SET chat_restricted_until = NULL WHERE user_id = ?", buyerId);
        var msgB = chatService.send(buyerId, conversationId, new Send(UUID.randomUUID(), "Tin có 2 hồ sơ PENDING cũ cho 2 KTV xử lý đồng thời", null));
        long legacyPendingA = chatRepository.createModerationReport(
            conversationId, buyerId, sellerId, msgB.id(), "USER_REPORTED", "MEDIUM", "PENDING", msgB.content(), "[]"
        );
        long legacyPendingB = chatRepository.createModerationReport(
            conversationId, buyerId, null, msgB.id(), "PHONE_LEAK", "MEDIUM", "PENDING", msgB.content(), "[]"
        );

        List<Integer> pair2 = runConcurrentPair(
            () -> {
                ktvModerationService.decide(legacyPendingA, ktvId, new ReportDecisionRequest("WARN", 6, null, "KTV 1 xử lý hồ sơ A"));
                return 200;
            },
            () -> {
                ktvModerationService.decide(legacyPendingB, ktv2Id, new ReportDecisionRequest("WARN", 6, null, "KTV 2 xử lý hồ sơ B"));
                return 200;
            }
        );
        assertThat(pair2).containsExactlyInAnyOrder(200, 409);
        drainOutbox();

        List<Map<String, Object>> msgBRows = jdbc.queryForList(
            "SELECT report_id, status, decision_action, reputation_penalty, resolved_by FROM public.chat_moderation_reports WHERE conversation_id = ? AND flagged_message_id = ? ORDER BY report_id ASC",
            conversationId, msgB.id()
        );
        assertThat(msgBRows).hasSize(2);
        assertThat(msgBRows).allSatisfy(row -> {
            assertThat(row.get("status")).isEqualTo("RESOLVED");
            assertThat(row.get("decision_action")).isEqualTo("WARN");
        });
        // Same winning KTV recorded on both rows, and penalty sum across both rows is strictly 6 (6 on primary, 0 on synced sibling)
        assertThat(msgBRows.get(0).get("resolved_by")).isEqualTo(msgBRows.get(1).get("resolved_by"));
        int penaltySumMsgB = msgBRows.stream().mapToInt(r -> ((Number) r.get("reputation_penalty")).intValue()).sum();
        assertThat(penaltySumMsgB).isEqualTo(6);

        assertThat(moderationRepository.getOffenderReputation(buyerId)).isEqualTo(86);
        assertThat(penaltyLedgerCount(buyerId)).isEqualTo(2);
        assertThat(violationScore(buyerId)).isEqualTo(2);
        assertThat(sanctionNoticeCount(buyerId)).isEqualTo(2);
    }

    private List<Integer> runConcurrentPair(Callable<Integer> first, Callable<Integer> second) throws Exception {
        var pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        Callable<Integer> wrapFirst = () -> {
            ready.countDown();
            go.await();
            try { return first.call(); } catch (CommunicationException ex) { return ex.status(); }
        };
        Callable<Integer> wrapSecond = () -> {
            ready.countDown();
            go.await();
            try { return second.call(); } catch (CommunicationException ex) { return ex.status(); }
        };
        Future<Integer> f1 = pool.submit(wrapFirst);
        Future<Integer> f2 = pool.submit(wrapSecond);
        ready.await();
        go.countDown();
        List<Integer> res = List.of(f1.get(), f2.get());
        pool.shutdownNow();
        return res;
    }

    private int penaltyLedgerCount(long userId) {
        Integer c = jdbc.queryForObject("SELECT COUNT(*) FROM og_compat.penalty_ledger WHERE user_id = ?", Integer.class, userId);
        return c != null ? c : 0;
    }

    private long sanctionNoticeCount(long userId) {
        return notificationService.list(userId, 0, 50).items().stream()
            .filter(n -> "CHAT_SANCTION".equals(n.type()))
            .count();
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

    private int violationScore(long userId) {
        Integer v = jdbc.queryForObject("SELECT COALESCE(chat_violation_score, 0) FROM public.users WHERE user_id = ?", Integer.class, userId);
        return v != null ? v : 0;
    }

    private Object chatRestrictedUntil(long userId) {
        return jdbc.queryForObject("SELECT chat_restricted_until FROM public.users WHERE user_id = ?", Object.class, userId);
    }

    private String userStatus(long userId) {
        return jdbc.queryForObject("SELECT status FROM public.users WHERE user_id = ?", String.class, userId);
    }

    private void drainOutbox() {
        while (notificationService.dispatchBatch() > 0) {
            // drain all pending outbox batches
        }
    }
}
