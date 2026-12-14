package com.oldbutgold.shop.modules.communication.application;

import com.oldbutgold.shop.modules.communication.api.ChatDtos.*;
import com.oldbutgold.shop.modules.communication.api.ChatModerationDtos.BatchDecisionRequest;
import com.oldbutgold.shop.modules.communication.api.ChatModerationDtos.ManualFlagRequest;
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
                // Hook mô phỏng việc xảy ra trong lúc agent đang quét (ngoài transaction của worker).
                if (next instanceof java.util.function.Supplier<?> during) return (Verdict) during.get();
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

    // ===== Review PR #54 =====

    long reportCount(long id) { return id("SELECT count(*) FROM public.chat_moderation_reports WHERE flagged_message_id=?", id); }
    long pendingReports(long id) { return id("SELECT count(*) FROM public.chat_moderation_reports WHERE flagged_message_id=? AND status='PENDING'", id); }
    long ledger(long user) { return id("SELECT count(*) FROM og_compat.penalty_ledger WHERE user_id=?", user); }
    long ktvNotices() { return id("SELECT count(*) FROM public.notifications WHERE user_id=?", ktv); }
    long unreadFor(long actor) { return chat.list(actor, "", 0, 20).unread(); }
    void deliverByGrace(long id) {
        j.update("UPDATE public.messages SET created_at=CURRENT_TIMESTAMP-make_interval(secs=>?) WHERE message_id=?",
            ChatRepository.SCAN_PENDING_GRACE_SECONDS + 5, id);
    }
    /** Ảnh chờ quét quá 120 giây đã được giao, người nhận báo cáo; trả về mã hồ sơ của người nhận. */
    long pendingImageReportedByRecipient(long id) {
        deliverByGrace(id);
        chat.reportMessage(seller, conversation, id, new ReportMessage("Ảnh có số điện thoại"));
        return id("SELECT report_id FROM public.chat_moderation_reports WHERE flagged_message_id=? AND reporter_id=?", id, seller);
    }

    @Test void reviewKtvConfirmationBeforeScanMustRemainAuthoritative() {
        var sent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        long report = pendingImageReportedByRecipient(sent.id());
        ktvModeration.decide(report, ktv, new ReportDecisionRequest("WARN", 0, null, "Xác nhận ảnh vi phạm"));
        assertThat(status(sent.id())).isEqualTo("BLOCKED");
        assertThat(visibleTo(seller)).doesNotContain(sent.id());
        long reports = reportCount(sent.id()), notices = ktvNotices(), penalties = ledger(buyer);

        NEXT.set(new Verdict(Decision.ALLOW, "NONE", 0.99, "Ảnh sản phẩm"));
        scans.scan(sent.id());

        assertThat(status(sent.id())).isEqualTo("BLOCKED");
        assertThat(visibleTo(seller)).doesNotContain(sent.id());
        assertThat(reportCount(sent.id())).isEqualTo(reports);
        assertThat(ktvNotices()).isEqualTo(notices);
        assertThat(ledger(buyer)).isEqualTo(penalties);
        assertThat(scans.pending(50)).doesNotContain(sent.id());
    }

    @Test void reviewKtvDismissalBeforeScanMustNotBeReversedByAgent() {
        var sent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        long report = pendingImageReportedByRecipient(sent.id());
        ktvModeration.decide(report, ktv, new ReportDecisionRequest("DISMISS", 0, null, "Ảnh hộp máy"));
        assertThat(status(sent.id())).isEqualTo("RELEASED");
        long reports = reportCount(sent.id());

        NEXT.set(new Verdict(Decision.BLOCK, "CONTACT_INFO", 0.97, "Số điện thoại"));
        scans.scan(sent.id());

        assertThat(status(sent.id())).isEqualTo("RELEASED");
        assertThat(visibleTo(seller)).contains(sent.id());
        assertThat(reportCount(sent.id())).isEqualTo(reports);
        assertThat(pendingReports(sent.id())).isZero();
    }

    @Test void ktvDecisionWhileAgentIsRunningWinsInBothDirections() {
        for (boolean dismiss : new boolean[]{false, true}) {
            var sent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
            long report = pendingImageReportedByRecipient(sent.id());
            NEXT.set((java.util.function.Supplier<Verdict>) () -> {
                ktvModeration.decide(report, ktv, new ReportDecisionRequest(dismiss ? "DISMISS" : "WARN", 0, null, "Quyết định trong lúc agent quét"));
                return dismiss ? new Verdict(Decision.BLOCK, "CONTACT_INFO", 0.99, "Số điện thoại")
                    : new Verdict(Decision.ALLOW, "NONE", 0.99, "Ảnh sản phẩm");
            });
            scans.scan(sent.id());
            assertThat(status(sent.id())).isEqualTo(dismiss ? "RELEASED" : "BLOCKED");
            assertThat(reportCount(sent.id())).isEqualTo(1);
            assertThat(pendingReports(sent.id())).isZero();
        }
    }

    @Test void manualFlagAndBatchOnPendingImageAreRespectedByAgent() {
        var flagged = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        ktvModeration.manualFlagAndDecide(conversation, flagged.id(), ktv, new ManualFlagRequest("IMAGE_CONTACT_INFO", "WARN", 0, null, "Gắn cờ thủ công"));
        assertThat(status(flagged.id())).isEqualTo("BLOCKED");

        var batched = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        long batchReport = pendingImageReportedByRecipient(batched.id());
        ktvModeration.applyBatchDecision(new BatchDecisionRequest(conversation, List.of(batched.id()), List.of(batchReport), "DISMISS", 0, null, "Bác hàng loạt"), ktv);
        assertThat(status(batched.id())).isEqualTo("RELEASED");

        long reportsFlagged = reportCount(flagged.id()), reportsBatched = reportCount(batched.id());
        NEXT.set(new Verdict(Decision.ALLOW, "NONE", 0.99, "Ảnh sản phẩm"));
        scans.scan(flagged.id());
        NEXT.set(new Verdict(Decision.BLOCK, "CONTACT_INFO", 0.99, "Số điện thoại"));
        scans.scan(batched.id());

        assertThat(status(flagged.id())).isEqualTo("BLOCKED");
        assertThat(status(batched.id())).isEqualTo("RELEASED");
        assertThat(reportCount(flagged.id())).isEqualTo(reportsFlagged);
        assertThat(reportCount(batched.id())).isEqualTo(reportsBatched);
    }

    @Test void legacyKtvDecisionLeftPendingIsAppliedInsteadOfAgentVerdict() {
        var sent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        long report = pendingImageReportedByRecipient(sent.id());
        // Dữ liệu trước bản sửa: hồ sơ đã chốt nhưng ảnh vẫn PENDING.
        j.update("UPDATE public.chat_moderation_reports SET status='RESOLVED',decision_action='WARN',resolved_by=?,resolved_at=CURRENT_TIMESTAMP WHERE report_id=?", ktv, report);
        NEXT.set(new Verdict(Decision.ALLOW, "NONE", 0.99, "Ảnh sản phẩm"));
        scans.scan(sent.id());

        assertThat(status(sent.id())).isEqualTo("BLOCKED");
        assertThat(j.queryForObject("SELECT (media_metadata->'scan'->>'decidedBy')::bigint FROM public.messages WHERE message_id=?", Long.class, sent.id())).isEqualTo(ktv);
        assertThat(reportCount(sent.id())).isEqualTo(1);
    }

    @Test void concurrentAgentApplyAndKtvDecisionDoNotDeadlockAndEndConsistent() throws Exception {
        for (int i = 0; i < 5; i++) {
            var sent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
            long report = pendingImageReportedByRecipient(sent.id());
            var pool = java.util.concurrent.Executors.newSingleThreadExecutor();
            var ktvDone = new java.util.concurrent.atomic.AtomicReference<java.util.concurrent.Future<?>>();
            NEXT.set((java.util.function.Supplier<Verdict>) () -> {
                ktvDone.set(pool.submit(() -> ktvModeration.decide(report, ktv, new ReportDecisionRequest("DISMISS", 0, null, "Bác song song"))));
                return new Verdict(Decision.BLOCK, "CONTACT_INFO", 0.99, "Số điện thoại");
            });
            scans.scan(sent.id());
            ktvDone.get().get(30, java.util.concurrent.TimeUnit.SECONDS);
            pool.shutdown();
            // Thứ tự nào cũng vậy: KTV bác là quyết định cuối; hồ sơ agent (nếu kịp tạo) được đồng bộ theo, không còn hồ sơ chờ.
            assertThat(status(sent.id())).isEqualTo("RELEASED");
            assertThat(pendingReports(sent.id())).isZero();
            assertThat(visibleTo(seller)).contains(sent.id());
        }
    }

    /** Người nhận mở hội thoại: tải tin mới nhất rồi xác nhận đọc bằng mốc của chính lần tải đó (như frontend). */
    Detail open(long actor) {
        var d = chat.detail(actor, conversation, null, 50);
        chat.read(actor, conversation, d.messages().items().getLast().id(), d.readMark());
        return d;
    }
    long cursor(long actor) { return id("SELECT last_read_message_id FROM og_compat.conversation_user_state WHERE conversation_id=? AND user_id=?", conversation, actor); }
    List<Long> ids(Detail d) { return d.messages().items().stream().map(Message::id).toList(); }

    @Test void reviewLaterTextMustNotMarkUnseenPendingImageRead() {
        long latestBefore = open(seller).messages().items().getLast().id();
        var sent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        var text = chat.send(buyer, conversation, new Send(UUID.randomUUID(), "Shop xem ảnh nhé", null));
        open(seller);
        assertThat(unreadFor(seller)).isZero();

        NEXT.set(new Verdict(Decision.ALLOW, "NONE", 0.98, "Ảnh sản phẩm"));
        scans.scan(sent.id());
        assertThat(visibleTo(seller)).contains(sent.id());
        assertThat(unreadFor(seller)).isEqualTo(1);

        // Mở lại hội thoại mới xóa dấu; cursor không lùi nên các tin cũ không bị tính lại.
        var reopened = open(seller);
        assertThat(unreadFor(seller)).isZero();
        assertThat(cursor(seller)).isEqualTo(text.id());
        chat.read(seller, conversation, latestBefore, reopened.readMark());
        assertThat(cursor(seller)).isEqualTo(text.id());
        assertThat(unreadFor(seller)).isZero();
    }

    @Test void releasedAfterDismissAndGraceDeliveryAreUnreadUntilOpened() {
        var blocked = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        NEXT.set(new Verdict(Decision.BLOCK, "CONTACT_INFO", 0.96, "Số Zalo"));
        scans.scan(blocked.id());
        chat.send(buyer, conversation, new Send(UUID.randomUUID(), "Tin sau ảnh", null));
        open(seller);
        assertThat(unreadFor(seller)).isZero();

        ktvModeration.decide(report(blocked.id()), ktv, new ReportDecisionRequest("DISMISS", 0, null, "Ảnh hộp máy"));
        assertThat(unreadFor(seller)).isEqualTo(1);
        open(seller);
        assertThat(unreadFor(seller)).isZero();
    }

    @Test void graceDeliveredImageAfterLastReadIsUnreadUntilOpened() {
        // Ảnh chờ quét tự giao sau 120 giây, sau lần đọc gần nhất -> chưa đọc tới khi mở lại.
        var stalled = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        chat.send(buyer, conversation, new Send(UUID.randomUUID(), "Tin sau ảnh 2", null));
        open(seller);
        j.update("UPDATE og_compat.conversation_user_state SET last_read_at=CURRENT_TIMESTAMP-INTERVAL '60 seconds' WHERE conversation_id=? AND user_id=?", conversation, seller);
        deliverByGrace(stalled.id());
        assertThat(visibleTo(seller)).contains(stalled.id());
        assertThat(unreadFor(seller)).isEqualTo(1);
        open(seller);
        assertThat(unreadFor(seller)).isZero();
    }

    enum Delivery { AGENT_ALLOW, GRACE, KTV_RELEASE }

    /**
     * Re-review PR #54 (lỗi 1): GET detail chưa có ảnh N → ảnh N được giao → POST read xuất phát từ GET cũ.
     * Xác nhận đó không được xóa dấu chưa đọc của ảnh N; chỉ lần tải có ảnh N mới xóa. Cursor không lùi, tin khác không bị tính lại.
     */
    @org.junit.jupiter.params.ParameterizedTest @org.junit.jupiter.params.provider.EnumSource(Delivery.class)
    void rereviewReadAckFromBeforeDeliveryMustNotConsumeLateImage(Delivery delivery) {
        open(seller);
        var sent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        if (delivery == Delivery.KTV_RELEASE) {
            NEXT.set(new Verdict(Decision.BLOCK, "CONTACT_INFO", 0.96, "Số Zalo"));
            scans.scan(sent.id());
        }
        var text = chat.send(buyer, conversation, new Send(UUID.randomUUID(), "Tin N+1", null));

        var stale = chat.detail(seller, conversation, null, 50);
        assertThat(ids(stale)).contains(text.id()).doesNotContain(sent.id());
        assertThat(stale.conversation().unread()).isEqualTo(1);

        switch (delivery) {
            case AGENT_ALLOW -> { NEXT.set(new Verdict(Decision.ALLOW, "NONE", 0.98, "Ảnh sản phẩm")); scans.scan(sent.id()); }
            // Mốc tự giao rơi ngay sau mốc đọc của lần GET cũ (1 µs), tức ảnh hiện ra giữa GET và POST read.
            case GRACE -> j.update("UPDATE public.messages SET created_at=?::timestamptz+INTERVAL '1 microsecond'-make_interval(secs=>?) WHERE message_id=?",
                java.sql.Timestamp.from(stale.readMark()), ChatRepository.SCAN_PENDING_GRACE_SECONDS, sent.id());
            case KTV_RELEASE -> ktvModeration.decide(report(sent.id()), ktv, new ReportDecisionRequest("DISMISS", 0, null, "Ảnh hộp máy"));
        }
        assertThat(visibleTo(seller)).contains(sent.id());

        chat.read(seller, conversation, text.id(), stale.readMark());
        assertThat(cursor(seller)).isEqualTo(text.id());
        assertThat(unreadFor(seller)).isEqualTo(1);

        var fresh = open(seller);
        assertThat(ids(fresh)).contains(sent.id(), text.id());
        assertThat(unreadFor(seller)).isZero();
        // Xác nhận cũ tới muộn không làm lùi cursor hay mốc đọc.
        chat.read(seller, conversation, text.id(), stale.readMark());
        assertThat(cursor(seller)).isEqualTo(text.id());
        assertThat(unreadFor(seller)).isZero();
    }

    @Test void readWithoutMarkOnlyMovesCursor() {
        var sent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        NEXT.set(new Verdict(Decision.BLOCK, "CONTACT_INFO", 0.96, "Số Zalo"));
        scans.scan(sent.id());
        var text = chat.send(buyer, conversation, new Send(UUID.randomUUID(), "Tin sau ảnh", null));
        open(seller);
        ktvModeration.decide(report(sent.id()), ktv, new ReportDecisionRequest("DISMISS", 0, null, "Ảnh hộp máy"));
        chat.read(seller, conversation, text.id());
        assertThat(unreadFor(seller)).isEqualTo(1);
    }

    void awaitLockWaiter() {
        long deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(20);
        while (id("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'") == 0) {
            if (System.nanoTime() > deadline) throw new AssertionError("Không thấy transaction nào chờ khóa hội thoại");
            Thread.onSpinWait();
        }
    }

    /** KTV đã khóa hội thoại và cho ảnh hiện lại nhưng chưa commit: GET detail phải chờ, rồi trả ảnh kèm mốc đọc phủ ảnh đó. */
    @Test void detailWaitsForInFlightReleaseAndItsMarkCoversTheImage() throws Exception {
        var sent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        NEXT.set(new Verdict(Decision.BLOCK, "CONTACT_INFO", 0.96, "Số Zalo"));
        scans.scan(sent.id());
        var text = chat.send(buyer, conversation, new Send(UUID.randomUUID(), "Tin sau ảnh", null));
        open(seller);
        long report = report(sent.id());
        var decided = new java.util.concurrent.CountDownLatch(1);
        var commit = new java.util.concurrent.CountDownLatch(1);
        var pool = java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            var ktvTx = pool.submit(() -> new TransactionTemplate(manager).executeWithoutResult(s -> {
                ktvModeration.decide(report, ktv, new ReportDecisionRequest("DISMISS", 0, null, "Ảnh hộp máy"));
                decided.countDown();
                try { commit.await(); } catch (InterruptedException e) { throw new IllegalStateException(e); }
            }));
            decided.await(20, java.util.concurrent.TimeUnit.SECONDS);
            var load = pool.submit(() -> chat.detail(seller, conversation, null, 50));
            awaitLockWaiter();
            assertThat(load.isDone()).isFalse();
            commit.countDown();
            ktvTx.get(20, java.util.concurrent.TimeUnit.SECONDS);
            var d = load.get(20, java.util.concurrent.TimeUnit.SECONDS);
            assertThat(ids(d)).contains(sent.id());
            chat.read(seller, conversation, text.id(), d.readMark());
            assertThat(unreadFor(seller)).isZero();
        } finally { commit.countDown(); pool.shutdownNow(); }
    }

    /** GET detail đang giữ mốc đọc thì quyết định KTV phải chờ; ảnh hiện ra sau mốc nên xác nhận bằng mốc đó không xóa dấu. */
    @Test void releaseWaitsForInFlightDetailAndStaysUnreadForItsMark() throws Exception {
        var sent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        NEXT.set(new Verdict(Decision.BLOCK, "CONTACT_INFO", 0.96, "Số Zalo"));
        scans.scan(sent.id());
        var text = chat.send(buyer, conversation, new Send(UUID.randomUUID(), "Tin sau ảnh", null));
        open(seller);
        long report = report(sent.id());
        var loaded = new java.util.concurrent.CountDownLatch(1);
        var finish = new java.util.concurrent.CountDownLatch(1);
        var seen = new AtomicReference<Detail>();
        var pool = java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            var load = pool.submit(() -> new TransactionTemplate(manager).executeWithoutResult(s -> {
                seen.set(chat.detail(seller, conversation, null, 50));
                loaded.countDown();
                try { finish.await(); } catch (InterruptedException e) { throw new IllegalStateException(e); }
            }));
            loaded.await(20, java.util.concurrent.TimeUnit.SECONDS);
            var ktvTx = pool.submit(() -> ktvModeration.decide(report, ktv, new ReportDecisionRequest("DISMISS", 0, null, "Ảnh hộp máy")));
            awaitLockWaiter();
            assertThat(ktvTx.isDone()).isFalse();
            finish.countDown();
            load.get(20, java.util.concurrent.TimeUnit.SECONDS);
            ktvTx.get(20, java.util.concurrent.TimeUnit.SECONDS);
            assertThat(ids(seen.get())).doesNotContain(sent.id());
            chat.read(seller, conversation, text.id(), seen.get().readMark());
            assertThat(unreadFor(seller)).isEqualTo(1);
            assertThat(ids(open(seller))).contains(sent.id());
            assertThat(unreadFor(seller)).isZero();
        } finally { finish.countDown(); pool.shutdownNow(); }
    }

    /** Ảnh đang ẩn với người nhận (chờ quét hoặc bị agent chặn) rồi được giao theo {@code delivery}, sau khi người nhận đã đọc. */
    void deliverLate(Delivery delivery, long imageId) {
        switch (delivery) {
            case AGENT_ALLOW -> { NEXT.set(new Verdict(Decision.ALLOW, "NONE", 0.98, "Ảnh sản phẩm")); scans.scan(imageId); }
            // Mốc tự giao = bây giờ, tức sau lần đọc gần nhất.
            case GRACE -> j.update("UPDATE public.messages SET created_at=clock_timestamp()-make_interval(secs=>?) WHERE message_id=?",
                ChatRepository.SCAN_PENDING_GRACE_SECONDS, imageId);
            case KTV_RELEASE -> ktvModeration.decide(report(imageId), ktv, new ReportDecisionRequest("DISMISS", 0, null, "Ảnh hộp máy"));
        }
    }
    void hideFromRecipient(Delivery delivery, long imageId) {
        if (delivery == Delivery.KTV_RELEASE) { NEXT.set(new Verdict(Decision.BLOCK, "CONTACT_INFO", 0.96, "Số Zalo")); scans.scan(imageId); }
        // AGENT_ALLOW, GRACE: ảnh để nguyên PENDING (vừa gửi, chưa quá 120 giây).
    }

    /**
     * Review cuối PR #54: ảnh giao lại nằm ngoài 50 tin mới nhất. Đọc trang mới nhất (có hoặc không gửi phạm vi) không được xóa dấu;
     * chỉ khi người nhận tải trang lịch sử chứa ảnh và xác nhận đúng ảnh đó mới xóa. Cursor không lùi, tin khác không bị tính lại.
     */
    @org.junit.jupiter.params.ParameterizedTest @org.junit.jupiter.params.provider.EnumSource(Delivery.class)
    void finalReviewReadMarkMustNotAcknowledgeReleasedImageOutsideLoadedPage(Delivery delivery) {
        var image = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        hideFromRecipient(delivery, image.id());
        long last = 0;
        for (int i = 1; i <= 50; i++) last = chat.send(buyer, conversation, new Send(UUID.randomUUID(), "Tin mới hơn số " + i, null)).id();
        open(seller);
        assertThat(unreadFor(seller)).isZero();
        assertThat(cursor(seller)).isEqualTo(last);

        deliverLate(delivery, image.id());
        var latest = chat.detail(seller, conversation, null, 50);
        assertThat(ids(latest)).hasSize(50).doesNotContain(image.id());
        assertThat(latest.messages().nextBefore()).isNotNull();
        assertThat(latest.conversation().unread()).isEqualTo(1);
        assertThat(latest.messages().unseenIds()).isEmpty();

        // Xác nhận trang mới nhất: kèm phạm vi của trang, và kiểu cũ không kèm phạm vi.
        chat.read(seller, conversation, last, latest.readMark(), ids(latest).getFirst());
        assertThat(unreadFor(seller)).isEqualTo(1);
        chat.read(seller, conversation, last, latest.readMark());
        assertThat(unreadFor(seller)).isEqualTo(1);
        assertThat(cursor(seller)).isEqualTo(last);
        // Làm mới trang mới nhất nhiều lần vẫn giữ dấu.
        var again = open(seller);
        assertThat(again.messages().unseenIds()).isEmpty();
        assertThat(unreadFor(seller)).isEqualTo(1);

        var history = chat.detail(seller, conversation, latest.messages().nextBefore(), 50);
        assertThat(ids(history)).contains(image.id());
        assertThat(history.messages().unseenIds()).containsExactly(image.id());
        // Trang lịch sử tải trước khi ảnh hiện ra (mốc cũ) không xóa được dấu.
        chat.read(seller, conversation, image.id(), latest.readMark().minusSeconds(3600), image.id());
        assertThat(unreadFor(seller)).isEqualTo(1);

        chat.read(seller, conversation, image.id(), history.readMark(), image.id());
        assertThat(unreadFor(seller)).isZero();
        assertThat(cursor(seller)).isEqualTo(last);
        chat.read(seller, conversation, image.id(), history.readMark(), image.id());
        var after = open(seller);
        assertThat(after.messages().unseenIds()).isEmpty();
        assertThat(chat.detail(seller, conversation, latest.messages().nextBefore(), 50).messages().unseenIds()).isEmpty();
        assertThat(unreadFor(seller)).isZero();
        assertThat(cursor(seller)).isEqualTo(last);
    }

    /**
     * Review cuối PR #54 trên f1fc74f (biến thể con trỏ đứng trước ảnh): người nhận đã đọc tới tin ngay trước ảnh; ảnh bị ẩn; có thêm
     * 50 tin trong lúc người nhận chưa mở lại; ảnh được giao muộn; người nhận mở trang mới nhất (không có ảnh) và xác nhận trang đó.
     * Ảnh có id lớn hơn cursor cũ nhưng nằm ngoài trang không được tính đã xem: unread giữ 1 cho tới khi trang lịch sử chứa ảnh được
     * xác nhận. Cursor không lùi; gửi lại read của trang mới nhất (có hoặc không kèm phạm vi) không xóa dấu.
     */
    @org.junit.jupiter.params.ParameterizedTest @org.junit.jupiter.params.provider.EnumSource(Delivery.class)
    void finalReviewImageOutsidePageWhenCursorHasNotAdvancedPastIt(Delivery delivery) {
        long before = chat.send(buyer, conversation, new Send(UUID.randomUUID(), "Tin trước ảnh", null)).id();
        open(seller);
        assertThat(cursor(seller)).isEqualTo(before);
        assertThat(unreadFor(seller)).isZero();

        var image = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        hideFromRecipient(delivery, image.id());
        long last = 0;
        for (int i = 1; i <= 50; i++) last = chat.send(buyer, conversation, new Send(UUID.randomUUID(), "Tin mới hơn số " + i, null)).id();
        deliverLate(delivery, image.id());

        var latest = chat.detail(seller, conversation, null, 50);
        assertThat(ids(latest)).hasSize(50).doesNotContain(image.id());
        assertThat(ids(latest).getFirst()).isGreaterThan(image.id());
        assertThat(latest.conversation().unread()).isEqualTo(51);
        assertThat(latest.messages().unseenIds()).isEmpty();

        chat.read(seller, conversation, last, latest.readMark(), ids(latest).getFirst());
        assertThat(cursor(seller)).isEqualTo(last);
        assertThat(unreadFor(seller)).isEqualTo(1);
        chat.read(seller, conversation, last, latest.readMark());
        assertThat(unreadFor(seller)).isEqualTo(1);
        var again = open(seller);
        assertThat(again.messages().unseenIds()).isEmpty();
        assertThat(unreadFor(seller)).isEqualTo(1);
        assertThat(cursor(seller)).isEqualTo(last);

        var history = chat.detail(seller, conversation, latest.messages().nextBefore(), 50);
        assertThat(ids(history)).contains(image.id(), before);
        assertThat(history.messages().unseenIds()).containsExactly(image.id());
        chat.read(seller, conversation, image.id(), history.readMark(), image.id());
        assertThat(unreadFor(seller)).isZero();
        assertThat(cursor(seller)).isEqualTo(last);
        assertThat(chat.detail(seller, conversation, latest.messages().nextBefore(), 50).messages().unseenIds()).isEmpty();
        open(seller);
        assertThat(unreadFor(seller)).isZero();
        assertThat(cursor(seller)).isEqualTo(last);
    }

    /**
     * Tải trang lịch sử trước khi POST /read của trang mới nhất hoàn tất (cursor vẫn đứng trước ảnh):
     * unseenIds của trang lịch sử vẫn phải trả về ảnh chưa xem để client ghi nhận đúng khi người nhận xem ảnh.
     */
    @org.junit.jupiter.params.ParameterizedTest @org.junit.jupiter.params.provider.EnumSource(Delivery.class)
    void historyPageReportsUnseenScannedImageEvenBeforeLatestPageIsRead(Delivery delivery) {
        long before = chat.send(buyer, conversation, new Send(UUID.randomUUID(), "Tin trước ảnh", null)).id();
        open(seller);
        assertThat(cursor(seller)).isEqualTo(before);
        assertThat(unreadFor(seller)).isZero();

        var image = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        hideFromRecipient(delivery, image.id());
        long last = 0;
        for (int i = 1; i <= 50; i++) last = chat.send(buyer, conversation, new Send(UUID.randomUUID(), "Tin mới hơn số " + i, null)).id();
        deliverLate(delivery, image.id());

        var latest = chat.detail(seller, conversation, null, 50);
        var history = chat.detail(seller, conversation, latest.messages().nextBefore(), 50);
        assertThat(cursor(seller)).isEqualTo(before);
        assertThat(history.messages().unseenIds()).containsExactly(image.id());

        chat.read(seller, conversation, last, latest.readMark(), ids(latest).getFirst());
        assertThat(cursor(seller)).isEqualTo(last);
        assertThat(unreadFor(seller)).isEqualTo(1);

        chat.read(seller, conversation, image.id(), history.readMark(), image.id());
        assertThat(unreadFor(seller)).isZero();
        assertThat(cursor(seller)).isEqualTo(last);
    }

    /** Hai ảnh giao muộn nằm ở hai trang: xác nhận một ảnh không xóa dấu ảnh còn lại; ảnh trong trang mới nhất được xác nhận theo trang. */
    @Test void lateImagesOnDifferentPagesAreAcknowledgedSeparately() {
        var old = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        for (int i = 1; i <= 50; i++) chat.send(buyer, conversation, new Send(UUID.randomUUID(), "Tin giữa số " + i, null));
        var recent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        long last = chat.send(buyer, conversation, new Send(UUID.randomUUID(), "Tin cuối", null)).id();
        open(seller);
        assertThat(unreadFor(seller)).isZero();

        NEXT.set(new Verdict(Decision.ALLOW, "NONE", 0.98, "Ảnh sản phẩm"));
        scans.scan(old.id());
        NEXT.set(new Verdict(Decision.ALLOW, "NONE", 0.98, "Ảnh sản phẩm"));
        scans.scan(recent.id());
        assertThat(unreadFor(seller)).isEqualTo(2);

        var latest = chat.detail(seller, conversation, null, 50);
        assertThat(latest.messages().unseenIds()).containsExactly(recent.id());
        chat.read(seller, conversation, last, latest.readMark(), ids(latest).getFirst());
        assertThat(unreadFor(seller)).isEqualTo(1);
        assertThat(chat.detail(seller, conversation, null, 50).messages().unseenIds()).isEmpty();

        var history = chat.detail(seller, conversation, latest.messages().nextBefore(), 50);
        assertThat(history.messages().unseenIds()).containsExactly(old.id());
        chat.read(seller, conversation, old.id(), history.readMark(), old.id());
        assertThat(unreadFor(seller)).isZero();
        assertThat(cursor(seller)).isEqualTo(last);
    }

    /** Ảnh đã xem bị thu hồi rồi giao lại: phải xem lại; xác nhận bằng mốc của lần trước không đủ. Phạm vi ngược bị từ chối. */
    @Test void revokedThenReleasedImageMustBeSeenAgain() {
        var sent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        var text = chat.send(buyer, conversation, new Send(UUID.randomUUID(), "Tin sau ảnh", null));
        deliverByGrace(sent.id());
        var first = open(seller);
        assertThat(ids(first)).contains(sent.id());
        assertThat(unreadFor(seller)).isZero();

        NEXT.set(new Verdict(Decision.BLOCK, "CONTACT_INFO", 0.96, "Số Zalo"));
        scans.scan(sent.id());
        assertThat(visibleTo(seller)).doesNotContain(sent.id());
        ktvModeration.decide(report(sent.id()), ktv, new ReportDecisionRequest("DISMISS", 0, null, "Ảnh hộp máy"));
        assertThat(unreadFor(seller)).isEqualTo(1);

        chat.read(seller, conversation, text.id(), first.readMark(), sent.id());
        assertThat(unreadFor(seller)).isEqualTo(1);
        var released = chat.detail(seller, conversation, null, 50);
        assertThat(released.messages().unseenIds()).containsExactly(sent.id());
        chat.read(seller, conversation, text.id(), released.readMark(), ids(released).getFirst());
        assertThat(unreadFor(seller)).isZero();
        assertThatThrownBy(() -> chat.read(seller, conversation, sent.id(), released.readMark(), text.id()))
            .isInstanceOf(CommunicationException.class);
    }

    @Test void blockedPartnerImagesAreListedAsRevokedForRecipientOnly() {
        var sent = media.send(buyer, conversation, UUID.randomUUID(), image(), "");
        NEXT.set(new Verdict(Decision.REVIEW, "QR_CODE", 0.6, "Mã QR"));
        scans.scan(sent.id());
        assertThat(chat.detail(seller, conversation, null, 50).messages().revokedIds()).doesNotContain(sent.id());
        ktvModeration.decide(report(sent.id()), ktv, new ReportDecisionRequest("WARN", 0, null, "QR ngoài sàn"));
        assertThat(chat.detail(seller, conversation, null, 50).messages().revokedIds()).containsExactly(sent.id());
        assertThat(chat.detail(buyer, conversation, null, 50).messages().revokedIds()).isEmpty();
    }
}
