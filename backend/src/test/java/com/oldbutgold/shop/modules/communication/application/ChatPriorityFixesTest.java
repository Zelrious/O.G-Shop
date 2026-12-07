package com.oldbutgold.shop.modules.communication.application;

import com.oldbutgold.shop.modules.catalog.application.ConversationCatalogFacade;
import com.oldbutgold.shop.modules.commerce.application.ConversationCommerceFacade;
import com.oldbutgold.shop.modules.communication.api.ChatDtos;
import com.oldbutgold.shop.modules.communication.infrastructure.media.ChatMediaStorage;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatRepository;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.OfferRepository;
import com.oldbutgold.shop.modules.identity.application.ConversationIdentityFacade;
import com.oldbutgold.shop.modules.platform.application.InteractionAuditFacade;
import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade;
import com.oldbutgold.shop.modules.trustsafety.application.ConversationEvidenceFacade;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.transaction.PlatformTransactionManager;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** Bốn lỗi ưu tiên của module chat (TASK-0148): A1 cấm chat/trả giá, B1 chú thích media, C1 giữ media bị tố cáo. */
class ChatPriorityFixesTest {
    private final Instant now = Instant.parse("2026-12-07T03:00:00Z");
    private final Clock clock = Clock.fixed(now, ZoneOffset.UTC);
    private final ChatRepository chatRepo = mock(ChatRepository.class);
    private final OfferRepository offerRepo = mock(OfferRepository.class);
    private final ConversationCatalogFacade catalog = mock(ConversationCatalogFacade.class);
    private final ConversationCommerceFacade commerce = mock(ConversationCommerceFacade.class);
    private final ConversationIdentityFacade identity = mock(ConversationIdentityFacade.class);
    private final PlatformNotificationFacade notices = mock(PlatformNotificationFacade.class);
    private final ConversationEvidenceFacade evidence = mock(ConversationEvidenceFacade.class);
    private final ChatMediaStorage storage = mock(ChatMediaStorage.class);
    private final ChatService chat = new ChatService(chatRepo, offerRepo, catalog, commerce, identity, notices, evidence, clock,
        mock(InteractionAuditFacade.class), new TextModerator());
    private final ChatRepository.Thread thread = new ChatRepository.Thread(10L, 1L, 2L, 50L, "Máy ảnh", null, now, "ACTIVE");
    private final ChatMediaService media = new ChatMediaService(chat, chatRepo, storage, commerce, evidence, clock, mock(PlatformTransactionManager.class));

    private MockMultipartFile png() {
        return new MockMultipartFile("file", "qa.png", "image/png",
            Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1cAAAAASUVORK5CYII="));
    }

    private void participant(long actor) {
        when(chatRepo.owned(eq(actor), eq(10L), anyBoolean())).thenReturn(Optional.of(thread));
        when(chatRepo.quota(10L, actor)).thenReturn(new ChatDtos.Quota(0, 0, 0, 5, 1, 47185920L, "2026-12-07"));
    }

    @Test
    @DisplayName("A1: người bị KTV cấm chat (chat_restricted_until) không gửi được đề nghị giá")
    void proposeRejectedWhileChatRestricted() {
        participant(1L);
        when(catalog.product(50L, true)).thenReturn(Optional.of(new ConversationCatalogFacade.Product(
            50L, 2L, "Máy ảnh", new BigDecimal("100000"), null, "ACTIVE", 1L, null, 1, true, false, false, 1L)));
        when(chatRepo.getChatRestrictedUntil(1L)).thenReturn(now.plus(Duration.ofDays(7)));
        var offers = new OfferService(chat, chatRepo, offerRepo, commerce, notices, clock);

        assertThatThrownBy(() -> offers.propose(1L, 10L, new ChatDtos.Proposal(UUID.randomUUID(), new BigDecimal("80000"), null)))
            .isInstanceOf(CommunicationException.class)
            .satisfies(ex -> assertThat(((CommunicationException) ex).code()).isEqualTo("CHAT_RESTRICTED"));
        verify(offerRepo, never()).create(anyLong(), anyLong(), any(), any(), any(), any(), any(), any(), any());
        verify(chatRepo, never()).append(anyLong(), anyLong(), any(), anyString(), anyString(), any(), any(), any(), any(), any());
    }

    @Test
    @DisplayName("B1: chú thích ảnh chứa SĐT bị chặn, tạo hồ sơ KTV và không tải tệp lên kho")
    void captionWithPhoneIsBlockedBeforeUpload() {
        participant(1L);
        when(chatRepo.createModerationReport(anyLong(), anyLong(), any(), any(), anyString(), anyString(), anyString(), anyString(), any()))
            .thenReturn(77L);

        assertThatThrownBy(() -> media.send(1L, 10L, UUID.randomUUID(), png(), "Zalo mình 0912 345 678 nhé"))
            .isInstanceOf(CommunicationException.class)
            .satisfies(ex -> {
                var ce = (CommunicationException) ex;
                assertThat(ce.status()).isEqualTo(403);
                assertThat(ce.code()).isEqualTo("MESSAGE_BLOCKED_MODERATION");
                assertThat(ce.getMessage()).contains("#77");
            });
        verify(chatRepo).createModerationReport(eq(10L), eq(1L), isNull(), isNull(), anyString(), anyString(), eq("PENDING"),
            eq("Zalo mình 0912 345 678 nhé"), any());
        verify(storage, never()).store(any(), anyString(), anyString());
        verify(chatRepo, never()).append(anyLong(), anyLong(), any(), anyString(), anyString(), any(), any(), any(), any(), any());
    }

    @Test
    @DisplayName("B1: gửi lại cùng clientId của chú thích đã bị chặn trả lại hồ sơ cũ, không tạo hồ sơ mới")
    void blockedCaptionRetryReusesReport() {
        participant(1L);
        UUID client = UUID.randomUUID();
        when(chatRepo.findBlockedReportByClientId(10L, 1L, client)).thenReturn(Optional.of(
            new ChatRepository.BlockedReportMatch(77L, "PHONE_LEAK", "MEDIUM", "Zalo mình 0912 345 678 nhé")));

        assertThatThrownBy(() -> media.send(1L, 10L, client, png(), "Zalo mình 0912 345 678 nhé"))
            .isInstanceOf(CommunicationException.class)
            .satisfies(ex -> assertThat(ex.getMessage()).contains("#77"));
        verify(chatRepo, never()).createModerationReport(anyLong(), anyLong(), any(), any(), anyString(), anyString(), anyString(), anyString(), any());
        verify(storage, never()).store(any(), anyString(), anyString());
    }

    @Test
    @DisplayName("B1: chú thích bình thường vẫn gửi được ảnh")
    void cleanCaptionStillUploads() {
        participant(1L);
        when(storage.store(any(), anyString(), anyString())).thenReturn(new ChatMediaStorage.Asset("obj", "LOCAL", "image/png", 10, "IMAGE"));
        when(chatRepo.append(anyLong(), anyLong(), any(), anyString(), anyString(), any(), any(), any(), any(), any())).thenReturn(900L);
        when(chatRepo.message(900L)).thenReturn(Optional.of(new ChatRepository.StoredMessage(900L, 10L, 1L, "IMAGE", "Máy còn đẹp nha", now,
            null, null, "obj", Map.of("managedBy", "CHAT_V31", "mime", "image/png", "bytes", 10), "ACTIVE", now.plus(Duration.ofDays(7)))));

        assertThat(media.send(1L, 10L, UUID.randomUUID(), png(), "Máy còn đẹp nha").id()).isEqualTo(900L);
        verify(storage).store(any(), eq("image/png"), eq("IMAGE"));
    }

    @Test
    @DisplayName("C1: media của tin đang có hồ sơ kiểm duyệt chat được giữ, không bị dọn sau 7 ngày")
    void reportedMediaIsRetained() {
        when(chatRepo.thread(10L)).thenReturn(Optional.of(thread));
        var message = new ChatRepository.StoredMessage(901L, 10L, 2L, "IMAGE", "Đã gửi ảnh.", now.minus(Duration.ofDays(8)),
            null, null, "obj", Map.of("managedBy", "CHAT_V31"), "ACTIVE", now.minus(Duration.ofDays(1)));

        assertThat(media.retained(message)).isFalse();
        when(chatRepo.hasModerationHold(901L)).thenReturn(true);
        assertThat(media.retained(message)).isTrue();
    }
}
