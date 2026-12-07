package com.oldbutgold.shop.modules.communication.application;

import com.oldbutgold.shop.modules.catalog.application.ConversationCatalogFacade;
import com.oldbutgold.shop.modules.commerce.application.ConversationCommerceFacade;
import com.oldbutgold.shop.modules.communication.application.ChatMediaInspector.Decision;
import com.oldbutgold.shop.modules.communication.application.ChatMediaInspector.Verdict;
import com.oldbutgold.shop.modules.communication.infrastructure.media.ChatMediaStorage;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatRepository;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatRepository.StoredMessage;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.OfferRepository;
import com.oldbutgold.shop.modules.identity.application.ConversationIdentityFacade;
import com.oldbutgold.shop.modules.platform.application.InteractionAuditFacade;
import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade;
import com.oldbutgold.shop.modules.trustsafety.application.ConversationEvidenceFacade;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.transaction.PlatformTransactionManager;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** TASK-0150: kiểm duyệt ảnh chat bằng agent (agent giả lập, không gọi nhà cung cấp thật). */
class ChatMediaScanServiceTest {
    private static final long MESSAGE = 77L, CONVERSATION = 10L, SENDER = 1L, RECIPIENT = 2L;
    private static final byte[] IMAGE = {1, 2, 3, 4};

    private final Instant now = Instant.parse("2026-12-07T03:00:00Z");
    private final Clock clock = Clock.fixed(now, ZoneOffset.UTC);
    private final ChatRepository repository = mock(ChatRepository.class);
    private final ChatMediaStorage storage = mock(ChatMediaStorage.class);
    private final ConversationIdentityFacade identity = mock(ConversationIdentityFacade.class);
    private final PlatformNotificationFacade notices = mock(PlatformNotificationFacade.class);
    private final ChatService chat = new ChatService(repository, mock(OfferRepository.class), mock(ConversationCatalogFacade.class),
        mock(ConversationCommerceFacade.class), identity, notices, mock(ConversationEvidenceFacade.class), clock,
        mock(InteractionAuditFacade.class), new TextModerator());

    /** Agent giả lập: trả lần lượt các kết luận/lỗi đã xếp, ghi lại dữ liệu nhận được. */
    private final List<Object> script = new java.util.ArrayList<>();
    private final AtomicInteger calls = new AtomicInteger();
    private byte[] receivedImage;
    private String receivedMime;
    private final ChatMediaInspector inspector = (image, mime) -> {
        calls.incrementAndGet();
        receivedImage = image;
        receivedMime = mime;
        Object next = script.removeFirst();
        if (next instanceof RuntimeException e) throw e;
        return (Verdict) next;
    };

    /** Trạng thái {@code media_metadata} của tin ảnh, cập nhật qua {@code updateScan} như DB. */
    private Map<String, Object> metadata;

    @BeforeEach
    void setup() {
        metadata = new LinkedHashMap<>(Map.of("managedBy", "CHAT_V31", "provider", "LOCAL", "mime", "image/png", "bytes", 4));
        metadata.put("scan", new LinkedHashMap<>(Map.of("status", "PENDING", "attempts", 0)));
        when(repository.lockMessage(MESSAGE)).thenAnswer(inv -> Optional.of(message(metadata)));
        doAnswer(inv -> {
            metadata.put("scan", new LinkedHashMap<>(inv.<Map<String, Object>>getArgument(1)));
            return null;
        }).when(repository).updateScan(eq(MESSAGE), anyMap());
        when(storage.read(any())).thenReturn(IMAGE);
        when(repository.createModerationReport(anyLong(), anyLong(), any(), any(), anyString(), anyString(), anyString(), anyString(), anyString()))
            .thenReturn(501L);
        when(repository.encode(any())).thenReturn("{}");
        when(identity.activeKtvIds()).thenReturn(List.of(9L));
    }

    private StoredMessage message(Map<String, Object> data) {
        return new StoredMessage(MESSAGE, CONVERSATION, SENDER, "IMAGE", "Đã gửi ảnh.", now.minusSeconds(5), null, null,
            "object-key", new LinkedHashMap<>(data), "ACTIVE", now.plusSeconds(86400));
    }

    private ChatMediaScanService service() {
        return service(inspector, true);
    }

    @SuppressWarnings("unchecked")
    private ChatMediaScanService service(ChatMediaInspector agent, boolean enabled) {
        ObjectProvider<ChatMediaInspector> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(agent);
        return new ChatMediaScanService(repository, storage, chat, provider, clock, mock(PlatformTransactionManager.class), enabled, 0.8, 2);
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> scan() { return (Map<String, Object>) metadata.get("scan"); }

    @Test
    @DisplayName("Agent cho qua: CLEAN, không tạo hồ sơ KTV; agent chỉ nhận bytes ảnh và MIME")
    void allowMarksClean() {
        script.add(new Verdict(Decision.ALLOW, "NONE", 0.97, "Ảnh sản phẩm"));
        service().scan(MESSAGE);
        assertThat(scan()).containsEntry("status", "CLEAN").containsEntry("attempts", 1).doesNotContainKey("claimedAtMs");
        assertThat(receivedImage).isEqualTo(IMAGE);
        assertThat(receivedMime).isEqualTo("image/png");
        verify(repository, never()).createModerationReport(anyLong(), anyLong(), any(), any(), anyString(), anyString(), anyString(), anyString(), anyString());
    }

    @Test
    @DisplayName("Agent cho qua nhưng nêu nhóm vi phạm (tự mâu thuẫn): xử lý như REVIEW, vẫn giao, hồ sơ KTV MEDIUM")
    void allowWithViolationCategoryBecomesReview() {
        script.add(new Verdict(Decision.ALLOW, "QR_CODE", 1.0, "Ảnh chứa mã QR thanh toán trực tiếp"));
        service().scan(MESSAGE);
        assertThat(scan()).containsEntry("status", "REVIEW").containsEntry("decision", "ALLOW")
            .containsEntry("adjusted", "ALLOW_WITH_VIOLATION_CATEGORY").containsEntry("reportId", 501L);
        verify(repository).createModerationReport(anyLong(), anyLong(), isNull(), eq(MESSAGE), eq("IMAGE_QR_CODE"), eq("MEDIUM"),
            anyString(), anyString(), anyString());
        assertThat(ChatMediaScan.hiddenFrom(message(metadata), RECIPIENT, now)).isFalse();
    }

    @Test
    @DisplayName("Agent chặn chắc chắn: BLOCKED + hồ sơ KTV mức HIGH gắn tin ảnh + báo KTV")
    void confidentBlockHidesAndReports() {
        script.add(new Verdict(Decision.BLOCK, "contact_info", 0.95, "Ảnh có số điện thoại 09xx"));
        service().scan(MESSAGE);
        assertThat(scan()).containsEntry("status", "BLOCKED").containsEntry("category", "CONTACT_INFO").containsEntry("reportId", 501L);
        verify(repository).createModerationReport(eq(CONVERSATION), eq(SENDER), isNull(), eq(MESSAGE), eq("IMAGE_CONTACT_INFO"),
            eq("HIGH"), eq("PENDING"), startsWith("[Ảnh #77]"), anyString());
        verify(notices).enqueue(eq("chat-moderation-report:501"), eq(501L), anyList());
        assertThat(ChatMediaScan.hiddenFrom(message(metadata), RECIPIENT, now)).isTrue();
        assertThat(ChatMediaScan.visibleStatus(message(metadata), SENDER, now)).isEqualTo("BLOCKED");
    }

    @Test
    @DisplayName("Agent chặn nhưng độ tin cậy dưới ngưỡng, hoặc REVIEW: vẫn giao, hồ sơ KTV mức MEDIUM")
    void weakBlockOrReviewDeliversAndReports() {
        script.add(new Verdict(Decision.BLOCK, "QR_CODE", 0.55, "Có thể là mã QR"));
        service().scan(MESSAGE);
        assertThat(scan()).containsEntry("status", "REVIEW");
        verify(repository).createModerationReport(anyLong(), anyLong(), isNull(), eq(MESSAGE), eq("IMAGE_QR_CODE"), eq("MEDIUM"),
            anyString(), anyString(), anyString());
        assertThat(ChatMediaScan.hiddenFrom(message(metadata), RECIPIENT, now)).isFalse();
    }

    @Test
    @DisplayName("Agent lỗi: lần 1 giữ PENDING để thử lại; hết lượt thì UNSCANNED, vẫn giao và chuyển KTV mức LOW")
    void failuresRetryThenDeliverWithReview() {
        script.add(new IllegalStateException("timeout"));
        script.add(new IllegalStateException("timeout"));
        var scans = service();

        scans.scan(MESSAGE);
        assertThat(scan()).containsEntry("status", "PENDING").containsEntry("attempts", 1)
            .containsEntry("lastError", "IllegalStateException").doesNotContainKey("claimedAtMs");
        verify(repository, never()).createModerationReport(anyLong(), anyLong(), any(), any(), anyString(), anyString(), anyString(), anyString(), anyString());

        scans.scan(MESSAGE);
        assertThat(scan()).containsEntry("status", "UNSCANNED").containsEntry("attempts", 2);
        verify(repository).createModerationReport(anyLong(), anyLong(), isNull(), eq(MESSAGE), eq("IMAGE_SCAN_UNAVAILABLE"), eq("LOW"),
            anyString(), anyString(), anyString());
        assertThat(ChatMediaScan.hiddenFrom(message(metadata), RECIPIENT, now)).isFalse();
    }

    @Test
    @DisplayName("Ảnh đang được worker khác nhận (chưa quá 60 giây) hoặc đã có kết luận: không gọi agent")
    void skipsClaimedOrFinishedImages() {
        scan().put("claimedAtMs", now.toEpochMilli() - 10_000);
        service().scan(MESSAGE);
        assertThat(calls.get()).isZero();

        metadata.put("scan", new LinkedHashMap<>(Map.of("status", "CLEAN", "attempts", 1)));
        service().scan(MESSAGE);
        assertThat(calls.get()).isZero();
        verify(repository, never()).updateScan(anyLong(), anyMap());
    }

    @Test
    @DisplayName("Lượt nhận đã bị worker khác thay (quá hạn nhận) thì kết luận cũ không ghi đè")
    void staleClaimDoesNotOverwrite() {
        ChatMediaInspector slow = (image, mime) -> {
            // Trong lúc agent chạy, worker khác nhận lại ảnh với mốc nhận khác.
            scan().put("claimedAtMs", now.toEpochMilli() + 1);
            return new Verdict(Decision.ALLOW, "NONE", 0.9, "");
        };
        service(slow, true).scan(MESSAGE);
        assertThat(scan()).containsEntry("status", "PENDING");
    }

    @Test
    @DisplayName("Bật tính năng mà chưa cấu hình agent thì ứng dụng không khởi động; kết luận agent được chuẩn hóa")
    void configurationAndVerdictValidation() {
        assertThatThrownBy(() -> service(null, true)).isInstanceOf(IllegalStateException.class)
            .hasMessageContaining("CHAT_MEDIA_SCAN_PROVIDER");
        assertThat(service(null, false).enabled()).isFalse();
        assertThat(new Verdict(Decision.REVIEW, "weapon", 0.5, "  a\n b ").category()).isEqualTo("OTHER");
        assertThat(new Verdict(Decision.REVIEW, null, 0.5, "  a\n b ").reason()).isEqualTo("a b");
        assertThatThrownBy(() -> new Verdict(Decision.ALLOW, "NONE", 1.5, "")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Verdict(null, "NONE", 0.5, "")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("Ảnh chờ quét ẩn với người nhận tối đa 120 giây; người gửi luôn thấy và biết đang chờ")
    void pendingVisibilityHasGracePeriod() {
        var fresh = message(metadata);
        assertThat(ChatMediaScan.hiddenFrom(fresh, RECIPIENT, now)).isTrue();
        assertThat(ChatMediaScan.hiddenFrom(fresh, SENDER, now)).isFalse();
        assertThat(ChatMediaScan.visibleStatus(fresh, SENDER, now)).isEqualTo("PENDING");
        assertThat(ChatMediaScan.visibleStatus(fresh, RECIPIENT, now)).isNull();
        assertThat(ChatMediaScan.hiddenFrom(fresh, RECIPIENT, now.plusSeconds(ChatRepository.SCAN_PENDING_GRACE_SECONDS))).isFalse();
        var text = new StoredMessage(1L, CONVERSATION, SENDER, "TEXT", "x", now, null, null, null, Map.of(), "ACTIVE", null);
        assertThat(ChatMediaScan.hiddenFrom(text, RECIPIENT, now)).isFalse();
    }

    @Test
    @DisplayName("Người nhận không tải được ảnh đang chờ quét qua API media")
    void recipientCannotDownloadPendingImage() {
        var media = new ChatMediaService(chat, repository, storage, mock(ConversationCommerceFacade.class),
            mock(ConversationEvidenceFacade.class), clock, mock(PlatformTransactionManager.class));
        when(identity.customer(anyLong())).thenReturn(null);
        when(repository.ownedMessage(RECIPIENT, MESSAGE)).thenReturn(Optional.of(message(metadata)));
        when(repository.owned(eq(RECIPIENT), eq(CONVERSATION), anyBoolean()))
            .thenReturn(Optional.of(new ChatRepository.Thread(CONVERSATION, SENDER, RECIPIENT, 50L, "Máy ảnh", null, now, "ACTIVE")));
        assertThatThrownBy(() -> media.read(RECIPIENT, MESSAGE)).isInstanceOf(CommunicationException.class)
            .satisfies(e -> assertThat(((CommunicationException) e).code()).isEqualTo("CHAT_MEDIA_NOT_FOUND"));
        verify(storage, never()).read(any());
    }
}
