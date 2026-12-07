package com.oldbutgold.shop.modules.communication.application;

import com.oldbutgold.shop.modules.communication.api.ChatDtos.*;
import com.oldbutgold.shop.modules.communication.api.ChatModerationDtos.ReportDecisionRequest;
import com.oldbutgold.shop.modules.communication.application.ChatMediaInspector.Decision;
import com.oldbutgold.shop.modules.communication.application.ChatMediaInspector.Verdict;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatRepository;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.*;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.*;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.*;

/**
 * TASK-0150 trên PostgreSQL thật: ảnh chờ agent bị ẩn với người nhận ở danh sách tin, số chưa đọc, xem trước
 * và API tải tệp; kết luận của agent và quyết định KTV đổi trạng thái giao ảnh. Agent là bản giả lập trong test.
 */
@SpringBootTest @ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "OGSHOP_CHAT_TEST_DB_URL", matches = ".+")
class ChatImageScanPostgresTest {
    @DynamicPropertySource static void database(DynamicPropertyRegistry p) {
        String url = System.getenv("OGSHOP_CHAT_TEST_DB_URL");
        if (!url.matches("jdbc:postgresql://127\\.0\\.0\\.1:[0-9]+/ogshop_chat_test")) throw new IllegalStateException("Dedicated chat test DB required");
        p.add("spring.datasource.url", () -> url);
        p.add("spring.datasource.username", () -> System.getenv("OGSHOP_TEST_DB_USER"));
        p.add("spring.datasource.password", () -> System.getenv("OGSHOP_TEST_DB_PASSWORD"));
        p.add("spring.datasource.hikari.connection-init-sql", () -> "SET search_path TO og_compat,public");
        p.add("spring.flyway.enabled", com.oldbutgold.shop.shared.PostgresTestSafetyGuard::isFlywayOptInEnabled);
        p.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
        p.add("app.chat.upload-dir", () -> "target/chat-test-private");
        p.add("app.cloudinary.url", () -> "");
        p.add("app.cloudinary.cloud-name", () -> "");
        // Bật quét ảnh; worker nền gần như không chạy để test gọi scan() trực tiếp, không có tranh chấp thời gian.
        p.add("app.chat.media-scan.enabled", () -> "true");
        p.add("app.chat.media-scan.poll-ms", () -> "86400000");
    }

    static final AtomicReference<Object> NEXT = new AtomicReference<>();

    @TestConfiguration
    static class FakeAgent {
        @Bean ChatMediaInspector chatMediaInspector() {
            return (image, mime) -> {
                Object next = NEXT.get();
                if (next instanceof RuntimeException e) throw e;
                return (Verdict) next;
            };
        }
    }

    @Autowired ChatService chat;
    @Autowired ChatMediaService media;
    @Autowired ChatMediaScanService scans;
    @Autowired KtvChatModerationService ktvModeration;
    @Autowired JdbcTemplate j;
    @Autowired PlatformTransactionManager manager;
    long buyer, seller, ktv, product, conversation;

    long id(String sql, Object... args) { return j.queryForObject(sql, Long.class, args); }
    long user(String... roles) {
        long id = id("INSERT INTO og_compat.users(email,password_hash,full_name) VALUES(?,'{noop}chat-test-1234','Scan QA') RETURNING user_id", UUID.randomUUID() + "@example.invalid");
        for (String role : roles) j.update("INSERT INTO og_compat.user_roles(user_id,role_id) SELECT ?,role_id FROM og_compat.roles WHERE role_name=?", id, role);
        return id;
    }
    MockMultipartFile image() {
        return new MockMultipartFile("file", "qa.png", "image/png",
            Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1cAAAAASUVORK5CYII="));
    }

    @BeforeEach void setup() {
        NEXT.set(null);
        buyer = user("BUYER"); seller = user("SELLER"); ktv = user("KTV");
        product = new TransactionTemplate(manager).execute(s -> {
            long p = id("INSERT INTO og_compat.products(seller_id,category_id,title,description,listed_price,condition,status,workflow_model) VALUES(?,(SELECT min(category_id) FROM og_compat.categories),'Scan camera','QA fixture',100000,'GOOD','ACTIVE','LEGACY_V14') RETURNING product_id", seller);
            j.update("INSERT INTO og_compat.product_categories(product_id,category_id) SELECT ?,min(category_id) FROM og_compat.categories", p);
            return p;
        });
        conversation = chat.start(buyer, new Start(product, null)).conversation().id();
        chat.send(buyer, conversation, new Send(UUID.randomUUID(), "Shop ơi máy còn không?", null));
    }

    List<Long> visibleTo(long actor) { return chat.detail(actor, conversation, null, 50).messages().items().stream().map(Message::id).toList(); }
    Message mine(long id) { return chat.detail(buyer, conversation, null, 50).messages().items().stream().filter(m -> m.id() == id).findFirst().orElseThrow(); }
    String status(long id) { return j.queryForObject("SELECT media_metadata->'scan'->>'status' FROM public.messages WHERE message_id=?", String.class, id); }
    long report(long id) { return id("SELECT report_id FROM public.chat_moderation_reports WHERE flagged_message_id=? AND reporter_id IS NULL", id); }

    @Test void pendingImageIsHiddenFromRecipientUntilAgentAllows() {
        var sent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        assertThat(sent.scanStatus()).isEqualTo("PENDING");
        assertThat(status(sent.id())).isEqualTo("PENDING");
        assertThat(scans.pending(50)).contains(sent.id());

        assertThat(visibleTo(buyer)).contains(sent.id());
        assertThat(visibleTo(seller)).doesNotContain(sent.id());
        long unreadBefore = chat.list(seller, "", 0, 20).unread();
        assertThat(chat.list(seller, "", 0, 20).items().getFirst().preview()).isNotEqualTo("Hình ảnh");
        assertThatThrownBy(() -> media.read(seller, sent.id())).isInstanceOf(CommunicationException.class)
            .satisfies(e -> assertThat(((CommunicationException) e).code()).isEqualTo("CHAT_MEDIA_NOT_FOUND"));

        NEXT.set(new Verdict(Decision.ALLOW, "NONE", 0.98, "Ảnh sản phẩm"));
        scans.scan(sent.id());

        assertThat(status(sent.id())).isEqualTo("CLEAN");
        assertThat(scans.pending(50)).doesNotContain(sent.id());
        assertThat(visibleTo(seller)).contains(sent.id());
        assertThat(chat.list(seller, "", 0, 20).unread()).isEqualTo(unreadBefore + 1);
        assertThat(chat.list(seller, "", 0, 20).items().getFirst().preview()).isEqualTo("Hình ảnh");
        assertThat(media.read(seller, sent.id()).bytes()).isNotEmpty();
        assertThat(mine(sent.id()).scanStatus()).isNull();
        assertThat(j.queryForObject("SELECT count(*) FROM public.chat_moderation_reports WHERE flagged_message_id=?", Long.class, sent.id())).isZero();
    }

    @Test void blockedImageStaysHiddenUntilKtvDismisses() {
        var sent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        NEXT.set(new Verdict(Decision.BLOCK, "CONTACT_INFO", 0.96, "Ảnh chụp số Zalo"));
        scans.scan(sent.id());

        assertThat(status(sent.id())).isEqualTo("BLOCKED");
        assertThat(visibleTo(seller)).doesNotContain(sent.id());
        assertThat(mine(sent.id()).scanStatus()).isEqualTo("BLOCKED");
        long report = report(sent.id());
        assertThat(j.queryForMap("SELECT violation_type,severity_level,status,offender_id FROM public.chat_moderation_reports WHERE report_id=?", report))
            .containsEntry("violation_type", "IMAGE_CONTACT_INFO").containsEntry("severity_level", "HIGH")
            .containsEntry("status", "PENDING").containsEntry("offender_id", buyer);
        // Hồ sơ gắn tin ảnh nên media được giữ làm bằng chứng và KTV đọc được ảnh.
        assertThat(ktvModeration.readMessageMedia(sent.id()).bytes()).isNotEmpty();

        ktvModeration.decide(report, ktv, new ReportDecisionRequest("DISMISS", 0, null, "Ảnh hộp máy, không có liên hệ"));
        assertThat(status(sent.id())).isEqualTo("RELEASED");
        assertThat(visibleTo(seller)).contains(sent.id());
        assertThat(media.read(seller, sent.id()).bytes()).isNotEmpty();
    }

    @Test void reviewImageIsDeliveredAndHiddenWhenKtvConfirmsViolation() {
        var sent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        NEXT.set(new Verdict(Decision.REVIEW, "QR_CODE", 0.6, "Có thể là mã QR chuyển khoản"));
        scans.scan(sent.id());

        assertThat(status(sent.id())).isEqualTo("REVIEW");
        assertThat(visibleTo(seller)).contains(sent.id());
        long report = report(sent.id());

        ktvModeration.decide(report, ktv, new ReportDecisionRequest("WARN", 0, null, "Mã QR chuyển khoản ngoài sàn"));
        assertThat(status(sent.id())).isEqualTo("BLOCKED");
        assertThat(visibleTo(seller)).doesNotContain(sent.id());
    }

    @Test void agentOutageDeliversAfterRetriesAndReportsToKtv() {
        var sent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        NEXT.set(new IllegalStateException("provider timeout"));
        scans.scan(sent.id());
        assertThat(status(sent.id())).isEqualTo("PENDING");
        assertThat(visibleTo(seller)).doesNotContain(sent.id());

        scans.scan(sent.id());
        assertThat(status(sent.id())).isEqualTo("UNSCANNED");
        assertThat(visibleTo(seller)).contains(sent.id());
        assertThat(j.queryForObject("SELECT violation_type FROM public.chat_moderation_reports WHERE report_id=?", String.class, report(sent.id())))
            .isEqualTo("IMAGE_SCAN_UNAVAILABLE");
    }

    @Test void stalledPendingImageBecomesVisibleAfterGracePeriod() {
        var sent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        assertThat(visibleTo(seller)).doesNotContain(sent.id());
        j.update("UPDATE public.messages SET created_at=CURRENT_TIMESTAMP-make_interval(secs=>?) WHERE message_id=?",
            ChatRepository.SCAN_PENDING_GRACE_SECONDS + 5, sent.id());
        assertThat(visibleTo(seller)).contains(sent.id());
        assertThat(status(sent.id())).isEqualTo("PENDING");
    }

    // Ảnh không có trạng thái quét (gửi khi tắt tính năng, dữ liệu cũ) vẫn hiển thị và được tính chưa đọc.
    @Test void imageWithoutScanStateStaysVisibleAndUnread() {
        var sent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        j.update("UPDATE public.messages SET media_metadata=media_metadata-'scan' WHERE message_id=?", sent.id());
        long unread = chat.list(seller, "", 0, 20).unread();
        assertThat(visibleTo(seller)).contains(sent.id());
        assertThat(unread).isEqualTo(2);
        assertThat(chat.list(seller, "", 0, 20).items().getFirst().preview()).isEqualTo("Hình ảnh");
        assertThat(media.read(seller, sent.id()).bytes()).isNotEmpty();
    }

    @Test void textIsNotQueuedForImageScan() {
        assertThat(j.queryForObject("SELECT count(*) FROM public.messages WHERE conversation_id=? AND media_metadata->'scan' IS NOT NULL", Long.class, conversation)).isZero();
        assertThat(visibleTo(seller)).hasSize(1);
    }
}
