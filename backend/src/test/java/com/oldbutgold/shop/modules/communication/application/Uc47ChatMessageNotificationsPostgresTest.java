package com.oldbutgold.shop.modules.communication.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.communication.api.ChatDtos.Send;
import com.oldbutgold.shop.modules.communication.api.ChatDtos.Start;
import com.oldbutgold.shop.modules.platform.application.NotificationDtos;
import com.oldbutgold.shop.modules.platform.application.NotificationService;
import com.oldbutgold.shop.shared.PostgresTestSafetyGuard;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Import(Uc47ChatMessageNotificationsPostgresTest.ControllableClockConfig.class)
@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", matches = ".+")
class Uc47ChatMessageNotificationsPostgresTest {

    static class MutableClock extends Clock {
        private final AtomicReference<Instant> current = new AtomicReference<>(Instant.parse("2026-12-04T10:00:00Z"));
        private final ZoneId zone = ZoneId.of("UTC");

        void set(Instant instant) {
            current.set(instant);
        }

        void plus(Duration delta) {
            current.updateAndGet(t -> t.plus(delta));
        }

        @Override
        public ZoneId getZone() {
            return zone;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current.get();
        }
    }

    @TestConfiguration
    static class ControllableClockConfig {
        @Bean
        @Primary
        MutableClock mutableClock() {
            return new MutableClock();
        }
    }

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
    @Autowired private NotificationService notificationService;
    @Autowired private ObjectMapper json;
    @Autowired private MutableClock clock;
    @Autowired private PlatformTransactionManager txManager;

    private long buyerId;
    private long sellerId;
    private long outsiderId;
    private long conv1Id;
    private long conv2Id;
    private Instant t0;

    @BeforeEach
    void setUp() {
        t0 = Instant.parse("2026-12-04T10:00:00Z");
        clock.set(t0);

        String suffix = UUID.randomUUID().toString().substring(0, 8);
        buyerId = createUser("uc47.buyer." + suffix + "@test.local", "UC47 Buyer " + suffix, List.of("BUYER"));
        sellerId = createUser("uc47.seller." + suffix + "@test.local", "UC47 Seller " + suffix, List.of("BUYER", "SELLER"));
        outsiderId = createUser("uc47.outsider." + suffix + "@test.local", "UC47 Outsider " + suffix, List.of("BUYER"));

        long catId = jdbc.queryForObject("SELECT category_id FROM public.categories ORDER BY category_id ASC LIMIT 1", Long.class);
        long prod1 = createProduct(sellerId, catId, "UC47 Product 1 " + suffix);
        long prod2 = createProduct(sellerId, catId, "UC47 Product 2 " + suffix);

        conv1Id = chatService.start(buyerId, new Start(prod1, null)).conversation().id();
        conv2Id = chatService.start(buyerId, new Start(prod2, null)).conversation().id();
    }

    @Test
    @DisplayName("UC47 text/image/video notifications: participant-only, UC60 routing, UC56 block/media failure/clientId replay produce zero duplicate notices")
    void textImageVideoRoutingAndSecurityGuards() throws Exception {
        // 1. Valid text message via HTTP -> Seller receives 1 CHAT_MESSAGE notice, Buyer & Outsider receive 0
        UUID textClientId = UUID.randomUUID();
        mvc.perform(post("/api/v1/chat/conversations/{id}/messages", conv1Id)
                .with(auth(buyerId, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new Send(textClientId, "Chào shop, máy còn nguyên zin không?", null))))
            .andExpect(status().isOk());
        drainOutbox();

        NotificationDtos.Page sellerPage1 = notificationService.list(sellerId, 0, 20);
        assertThat(sellerPage1.items()).hasSize(1);
        assertThat(sellerPage1.unreadCount()).isEqualTo(1L);
        NotificationDtos.Item n1 = sellerPage1.items().getFirst();
        assertThat(n1.type()).isEqualTo("CHAT_MESSAGE");
        assertThat(n1.destination()).isEqualTo("CONVERSATION");
        assertThat(n1.conversationId()).isEqualTo(conv1Id);
        assertThat(n1.title()).contains("UC47 Buyer");
        assertThat(n1.content()).isEqualTo("Chào shop, máy còn nguyên zin không?");
        assertThat(notificationService.list(buyerId, 0, 20).items()).isEmpty();
        assertThat(notificationService.list(outsiderId, 0, 20).items()).isEmpty();

        // UC60 target resolution: Seller ALLOWED -> /messages?conversationId=conv1Id; Outsider -> 404
        mvc.perform(get("/api/v1/notifications/{id}/target", n1.id()).with(auth(sellerId, "BUYER", "SELLER")))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("ALLOWED"))
            .andExpect(jsonPath("$.destination").value("CONVERSATION"))
            .andExpect(jsonPath("$.referenceId").value(conv1Id))
            .andExpect(jsonPath("$.targetPath").value("/messages?conversationId=" + conv1Id));
        mvc.perform(get("/api/v1/notifications/{id}/target", n1.id()).with(auth(outsiderId, "BUYER")))
            .andExpect(status().isNotFound());

        // 2. Retry same clientId -> idempotent, zero new notification
        clock.plus(Duration.ofSeconds(10));
        mvc.perform(post("/api/v1/chat/conversations/{id}/messages", conv1Id)
                .with(auth(buyerId, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new Send(textClientId, "Chào shop, máy còn nguyên zin không?", null))))
            .andExpect(status().isOk());
        drainOutbox();
        assertThat(notificationService.list(sellerId, 0, 20).items()).hasSize(1);

        // 3. UC56-blocked suspicious message -> 403, zero CHAT_MESSAGE notification for Seller
        clock.plus(Duration.ofSeconds(10));
        mvc.perform(post("/api/v1/chat/conversations/{id}/messages", conv1Id)
                .with(auth(buyerId, "BUYER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(new Send(UUID.randomUUID(), "nhắn zalo 0912345678 chuyển khoản ngoài", null))))
            .andExpect(status().isForbidden());
        drainOutbox();
        NotificationDtos.Page afterBlocked = notificationService.list(sellerId, 0, 20);
        assertThat(afterBlocked.items()).hasSize(1);
        assertThat(afterBlocked.items().getFirst().content()).doesNotContain("0912345678");

        // 4. Failed media upload (corrupt bytes) -> 400, zero notification change
        MockMultipartFile badMedia = new MockMultipartFile("file", "bad.mp4", "video/mp4", "not-an-mp4".getBytes(StandardCharsets.UTF_8));
        mvc.perform(multipart("/api/v1/chat/conversations/{id}/media", conv1Id)
                .file(badMedia)
                .param("clientId", UUID.randomUUID().toString())
                .with(auth(buyerId, "BUYER")))
            .andExpect(status().isBadRequest());
        drainOutbox();
        assertThat(notificationService.list(sellerId, 0, 20).items().getFirst().content())
            .isEqualTo("Chào shop, máy còn nguyên zin không?");

        // 5. Valid PNG image within 5-minute window -> merges into same unread notification with safe image label
        clock.plus(Duration.ofSeconds(30));
        MockMultipartFile pngFile = new MockMultipartFile("file", "photo.png", "image/png", tinyPngBytes());
        mvc.perform(multipart("/api/v1/chat/conversations/{id}/media", conv1Id)
                .file(pngFile)
                .param("clientId", UUID.randomUUID().toString())
                .with(auth(buyerId, "BUYER")))
            .andExpect(status().isOk());
        drainOutbox();

        NotificationDtos.Page afterImg = notificationService.list(sellerId, 0, 20);
        assertThat(afterImg.items()).hasSize(1);
        assertThat(afterImg.unreadCount()).isEqualTo(1L);
        assertThat(afterImg.items().getFirst().id()).isEqualTo(n1.id());
        assertThat(afterImg.items().getFirst().type()).isEqualTo("CHAT_MEDIA");
        assertThat(afterImg.items().getFirst().content()).isEqualTo("Đối tác đã gửi hình ảnh.");
        assertThat(afterImg.items().getFirst().createdAt()).isEqualTo(t0);

        // 6. Seller marks read, then Buyer sends valid MP4 video -> creates NEW unread notification with safe video label
        notificationService.markRead(sellerId, n1.id());
        clock.plus(Duration.ofSeconds(30));
        MockMultipartFile mp4File = new MockMultipartFile("file", "clip.mp4", "video/mp4", tinyValidMp4Bytes());
        mvc.perform(multipart("/api/v1/chat/conversations/{id}/media", conv1Id)
                .file(mp4File)
                .param("clientId", UUID.randomUUID().toString())
                .with(auth(buyerId, "BUYER")))
            .andExpect(status().isOk());
        drainOutbox();

        NotificationDtos.Page afterVideo = notificationService.list(sellerId, 0, 20);
        assertThat(afterVideo.items()).hasSize(2);
        assertThat(afterVideo.unreadCount()).isEqualTo(1L);
        assertThat(afterVideo.items().getFirst().type()).isEqualTo("CHAT_MEDIA");
        assertThat(afterVideo.items().getFirst().content()).isEqualTo("Đối tác đã gửi video.");
        assertThat(afterVideo.items().getFirst().read()).isFalse();
    }

    @Test
    @DisplayName("UC47 Q3 fixed 5-minute window: before 5m merges without extending window, at/after 5m creates new, read creates new, two conversations independent")
    void fixedFiveMinuteWindowBoundariesReadStateAndIndependentConversations() {
        // T0: msg1 -> creates notif1 anchored at T0
        chatService.send(buyerId, conv1Id, new Send(UUID.randomUUID(), "Chào shop sản phẩm này còn không ạ", null));
        drainOutbox();
        var p0 = notificationService.list(sellerId, 0, 20);
        assertThat(p0.items()).hasSize(1);
        long notif1Id = p0.items().getFirst().id();
        assertThat(p0.items().getFirst().createdAt()).isEqualTo(t0);
        assertThat(p0.items().getFirst().content()).isEqualTo("Chào shop sản phẩm này còn không ạ");

        // T0 + 4m59s: msg2 -> merges into notif1, createdAt remains T0 (window NOT extended)
        clock.set(t0.plus(Duration.ofMinutes(4)).plusSeconds(59));
        chatService.send(buyerId, conv1Id, new Send(UUID.randomUUID(), "Mình muốn hỏi thêm về phụ kiện kèm theo", null));
        drainOutbox();
        var p1 = notificationService.list(sellerId, 0, 20);
        assertThat(p1.items()).hasSize(1);
        assertThat(p1.unreadCount()).isEqualTo(1L);
        assertThat(p1.items().getFirst().id()).isEqualTo(notif1Id);
        assertThat(p1.items().getFirst().createdAt()).isEqualTo(t0);
        assertThat(p1.items().getFirst().content()).isEqualTo("Mình muốn hỏi thêm về phụ kiện kèm theo");

        // T0 + 4m59.5s: msg3 -> still within [T0, T0+5m), merges without extending window
        clock.set(t0.plus(Duration.ofMinutes(4)).plusSeconds(59).plusMillis(500));
        chatService.send(buyerId, conv1Id, new Send(UUID.randomUUID(), "Hộp gốc của máy vẫn còn đầy đủ chứ", null));
        drainOutbox();
        var p2 = notificationService.list(sellerId, 0, 20);
        assertThat(p2.items()).hasSize(1);
        assertThat(p2.items().getFirst().createdAt()).isEqualTo(t0);
        assertThat(p2.items().getFirst().content()).isEqualTo("Hộp gốc của máy vẫn còn đầy đủ chứ");

        // T0 + 5m00s (EXACT 5-minute mark): msg4 -> creates NEW notification notif2 anchored at T0+5m00s
        Instant tAt5m = t0.plus(Duration.ofMinutes(5));
        clock.set(tAt5m);
        chatService.send(buyerId, conv1Id, new Send(UUID.randomUUID(), "Shop có hỗ trợ giao nhanh nội thành không", null));
        drainOutbox();
        var p3 = notificationService.list(sellerId, 0, 20);
        assertThat(p3.items()).hasSize(2);
        assertThat(p3.unreadCount()).isEqualTo(2L);
        long notif2Id = p3.items().getFirst().id();
        assertThat(notif2Id).isNotEqualTo(notif1Id);
        assertThat(p3.items().getFirst().createdAt()).isEqualTo(tAt5m);
        assertThat(p3.items().getFirst().content()).isEqualTo("Shop có hỗ trợ giao nhanh nội thành không");

        // Mark notif2 read, then at T0 + 5m30s (within notif2's 5m window) send msg5 -> creates NEW notif3 because notif2 is read
        notificationService.markRead(sellerId, notif2Id);
        clock.set(tAt5m.plusSeconds(30));
        chatService.send(buyerId, conv1Id, new Send(UUID.randomUUID(), "Cảm ơn shop đã phản hồi rất sớm", null));
        drainOutbox();
        var p4 = notificationService.list(sellerId, 0, 20);
        assertThat(p4.items()).hasSize(3);
        assertThat(p4.unreadCount()).isEqualTo(2L); // notif1 (unread) + notif3 (unread)
        assertThat(p4.items().getFirst().content()).isEqualTo("Cảm ơn shop đã phản hồi rất sớm");

        // T0 + 10m31s (strictly after notif3's 5m window): msg6 -> creates NEW notif4
        clock.set(tAt5m.plusSeconds(30).plus(Duration.ofMinutes(5)).plusSeconds(1));
        chatService.send(buyerId, conv1Id, new Send(UUID.randomUUID(), "Mình chốt đặt mua món này trên sàn nhé", null));
        drainOutbox();
        var p5 = notificationService.list(sellerId, 0, 20);
        assertThat(p5.items()).hasSize(4);
        assertThat(p5.unreadCount()).isEqualTo(3L);
        assertThat(p5.items().getFirst().content()).isEqualTo("Mình chốt đặt mua món này trên sàn nhé");

        // Independent conversation conv2 at T0 + 10m32s -> creates its own notification without merging into conv1
        clock.plus(Duration.ofSeconds(1));
        chatService.send(buyerId, conv2Id, new Send(UUID.randomUUID(), "Hỏi thêm về món đồ ở cuộc trò chuyện kế tiếp", null));
        drainOutbox();
        var p6 = notificationService.list(sellerId, 0, 20);
        assertThat(p6.items()).hasSize(5);
        assertThat(p6.unreadCount()).isEqualTo(4L);
        assertThat(p6.items().getFirst().conversationId()).isEqualTo(conv2Id);
        assertThat(p6.items().getFirst().content()).isEqualTo("Hỏi thêm về món đồ ở cuộc trò chuyện kế tiếp");
    }

    @Test
    @DisplayName("UC47 outbox replay & out-of-order delivery: replaying old event does not create duplicate or regress newer preview")
    void outboxReplayAndOutOfOrderEvents() {
        // Enqueue msgOld at T0+1m and msgNew at T0+3m (without dispatching yet)
        clock.set(t0.plus(Duration.ofMinutes(1)));
        var msgOld = chatService.send(buyerId, conv1Id, new Send(UUID.randomUUID(), "Tin cũ lúc T0+1m", null));

        clock.set(t0.plus(Duration.ofMinutes(3)));
        var msgNew = chatService.send(buyerId, conv1Id, new Send(UUID.randomUUID(), "Tin mới hơn lúc T0+3m", null));

        // Simulate out-of-order delivery: mark msgOld temporarily unavailable so msgNew dispatches FIRST
        UUID oldEventId = UUID.nameUUIDFromBytes(("og-listing:chat-message:" + msgOld.id()).getBytes(StandardCharsets.UTF_8));
        UUID newEventId = UUID.nameUUIDFromBytes(("og-listing:chat-message:" + msgNew.id()).getBytes(StandardCharsets.UTF_8));
        jdbc.update("UPDATE public.outbox_events SET available_at = CURRENT_TIMESTAMP + INTERVAL '1 hour' WHERE event_id = ?", oldEventId);
        drainOutbox();

        var afterNew = notificationService.list(sellerId, 0, 20);
        assertThat(afterNew.items()).hasSize(1);
        assertThat(afterNew.items().getFirst().content()).isEqualTo("Tin mới hơn lúc T0+3m");

        // Now msgOld becomes available and is dispatched late -> MUST NOT create new row & MUST NOT overwrite msgNew
        jdbc.update("UPDATE public.outbox_events SET available_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE event_id = ?", oldEventId);
        drainOutbox();

        var afterLateOld = notificationService.list(sellerId, 0, 20);
        assertThat(afterLateOld.items()).hasSize(1);
        assertThat(afterLateOld.unreadCount()).isEqualTo(1L);
        assertThat(afterLateOld.items().getFirst().content()).isEqualTo("Tin mới hơn lúc T0+3m");

        // Replay already-processed newEventId (reset published_at = NULL) -> idempotent no-op
        jdbc.update("UPDATE public.outbox_events SET published_at = NULL WHERE event_id = ?", newEventId);
        drainOutbox();

        var afterReplay = notificationService.list(sellerId, 0, 20);
        assertThat(afterReplay.items()).hasSize(1);
        assertThat(afterReplay.unreadCount()).isEqualTo(1L);
        assertThat(afterReplay.items().getFirst().content()).isEqualTo("Tin mới hơn lúc T0+3m");
    }

    @Test
    @DisplayName("UC47 concurrency: simultaneous messages, two outbox workers, and concurrent markRead vs dispatch produce consistent counts with zero deadlock")
    void concurrentMessagesTwoWorkersAndConcurrentMarkReadNoDeadlock() throws Exception {
        // 1. Two messages sent concurrently in independent transactions for conv1
        runConcurrentPair(
            () -> {
                chatService.send(buyerId, conv1Id, new Send(UUID.randomUUID(), "Tin đồng thời A", null));
                return 1;
            },
            () -> {
                chatService.send(buyerId, conv1Id, new Send(UUID.randomUUID(), "Tin đồng thời B", null));
                return 1;
            }
        );

        // 2. Two independent outbox workers dispatch the same pending events concurrently
        runConcurrentPair(
            () -> {
                new TransactionTemplate(txManager).executeWithoutResult(s -> notificationService.dispatchBatch());
                return 1;
            },
            () -> {
                new TransactionTemplate(txManager).executeWithoutResult(s -> notificationService.dispatchBatch());
                return 1;
            }
        );
        drainOutbox();

        var afterTwoWorkers = notificationService.list(sellerId, 0, 20);
        assertThat(afterTwoWorkers.items()).hasSize(1);
        assertThat(afterTwoWorkers.unreadCount()).isEqualTo(1L);
        assertThat(afterTwoWorkers.items().getFirst().content()).isIn("Tin đồng thời A", "Tin đồng thời B");
        long notifId = afterTwoWorkers.items().getFirst().id();

        // 3. New message arrives within 5m and dispatches concurrently with Seller calling markRead(notifId)
        clock.plus(Duration.ofSeconds(30));
        chatService.send(buyerId, conv1Id, new Send(UUID.randomUUID(), "Tin mới lúc đang đánh dấu đã đọc", null));

        runConcurrentPair(
            () -> {
                new TransactionTemplate(txManager).executeWithoutResult(s -> notificationService.dispatchBatch());
                return 1;
            },
            () -> {
                new TransactionTemplate(txManager).executeWithoutResult(s -> notificationService.markRead(sellerId, notifId));
                return 1;
            }
        );
        drainOutbox();

        var finalPage = notificationService.list(sellerId, 0, 20);
        long dbUnread = jdbc.queryForObject(
            "SELECT COUNT(*) FROM public.notifications WHERE record_type='notifications' AND user_id=? AND NOT is_read",
            Long.class, sellerId
        );
        assertThat(finalPage.unreadCount()).isEqualTo(dbUnread);
        assertThat(finalPage.items().getFirst().content()).isEqualTo("Tin mới lúc đang đánh dấu đã đọc");
        if (finalPage.items().size() == 2) {
            // markRead committed first -> new unread notification created for the new message
            assertThat(finalPage.unreadCount()).isEqualTo(1L);
            assertThat(finalPage.items().getFirst().read()).isFalse();
            assertThat(finalPage.items().get(1).read()).isTrue();
        } else {
            // dispatch updated notifId first, then markRead marked it read
            assertThat(finalPage.items()).hasSize(1);
            assertThat(finalPage.unreadCount()).isEqualTo(0L);
            assertThat(finalPage.items().getFirst().read()).isTrue();
        }
    }

    private void runConcurrentPair(Callable<Integer> first, Callable<Integer> second) throws Exception {
        var pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        try {
            Future<Integer> f1 = pool.submit(() -> {
                ready.countDown();
                go.await();
                return first.call();
            });
            Future<Integer> f2 = pool.submit(() -> {
                ready.countDown();
                go.await();
                return second.call();
            });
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
            // drain all pending batches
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

    private long createProduct(long ownerId, long categoryId, String title) {
        return new TransactionTemplate(txManager).execute(status -> {
            long pid = jdbc.queryForObject("""
                INSERT INTO og_compat.products(seller_id, category_id, title, description, listed_price, currency, condition, status, quantity_total, quantity_held, quantity_sold, quantity_unavailable)
                VALUES(?, ?, ?, 'UC47 test product', ?, 'VND', 'GOOD', 'ACTIVE', 1, 0, 0, 0)
                RETURNING product_id
                """, Long.class, ownerId, categoryId, title, new BigDecimal("150000"));
            jdbc.update("INSERT INTO public.product_categories(product_id, category_id, record_type) VALUES(?, ?, 'product_categories') ON CONFLICT DO NOTHING", pid, categoryId);
            return pid;
        });
    }

    private byte[] tinyPngBytes() throws Exception {
        BufferedImage img = new BufferedImage(2, 2, BufferedImage.TYPE_INT_RGB);
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        ImageIO.write(img, "png", baos);
        return baos.toByteArray();
    }

    private byte[] tinyValidMp4Bytes() {
        // ftyp box (20 bytes) + moov box containing mvhd v0 (8 + 8 + 100 = 116 bytes) with scale=1000, duration=5000 (5s)
        ByteBuffer mvhd = ByteBuffer.allocate(108).order(ByteOrder.BIG_ENDIAN);
        mvhd.putInt(108);
        mvhd.put("mvhd".getBytes(StandardCharsets.US_ASCII));
        mvhd.put((byte) 0); // version 0
        mvhd.put(new byte[3]); // flags
        mvhd.putInt(0); // creation_time
        mvhd.putInt(0); // modification_time
        mvhd.putInt(1000); // timescale
        mvhd.putInt(5000); // duration = 5 seconds
        mvhd.position(108);

        ByteBuffer buf = ByteBuffer.allocate(20 + 8 + 108).order(ByteOrder.BIG_ENDIAN);
        buf.putInt(20);
        buf.put("ftyp".getBytes(StandardCharsets.US_ASCII));
        buf.put("isom".getBytes(StandardCharsets.US_ASCII));
        buf.putInt(0);
        buf.put("isom".getBytes(StandardCharsets.US_ASCII));
        buf.putInt(8 + 108);
        buf.put("moov".getBytes(StandardCharsets.US_ASCII));
        buf.put(mvhd.array());
        return buf.array();
    }
}

