package com.oldbutgold.shop.modules.platform.application;

import com.oldbutgold.shop.modules.platform.api.AdminBroadcastDtos;
import com.oldbutgold.shop.modules.platform.infrastructure.persistence.AdminBroadcastRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("AdminBroadcastServiceTest - UC57 & UC58 Preview, Delivery & Idempotency")
class AdminBroadcastServiceTest {

    private AdminBroadcastRepository repository;
    private Instant now;
    private AdminBroadcastService service;

    @BeforeEach
    void setUp() {
        repository = mock(AdminBroadcastRepository.class);
        now = Instant.parse("2026-12-02T03:00:00Z");
        service = new AdminBroadcastService(repository, Clock.fixed(now, ZoneOffset.UTC));
    }

    @Test
    @DisplayName("sendBroadcast replays idempotently when commandKey already exists (BR-UC57-03)")
    void sendBroadcast_idempotentReplay() {
        UUID existingId = UUID.randomUUID();
        when(repository.findByCommandKey("CMD-B-1")).thenReturn(Optional.of(
                new AdminBroadcastRepository.DispatchRow(
                        existingId, 1L, "Admin", "Bảo trì", "Nội dung",
                        "{\"targetAudience\":\"KTV_ONLY\",\"priority\":\"HIGH\"}", 4L, 2L, now, "CMD-B-1"
                )
        ));
        when(repository.parseTargetData(any())).thenReturn(Map.of("targetAudience", "KTV_ONLY", "priority", "HIGH"));

        var res = service.sendBroadcast(1L, new AdminBroadcastDtos.SendBroadcastRequest(
                "Bảo trì", "Nội dung", "KTV_ONLY", "HIGH", null, "CMD-B-1"
        ));

        assertThat(res.idempotentReplay()).isTrue();
        assertThat(res.dispatchId()).isEqualTo(existingId);
        assertThat(res.recipientCount()).isEqualTo(4L);
        verify(repository, never()).createDispatchAndDeliver(any(), any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    @DisplayName("sendBroadcast fails closed when no active recipients exist (BR-UC58-02)")
    void sendBroadcast_emptyRecipients_throws() {
        when(repository.findByCommandKey("CMD-EMPTY")).thenReturn(Optional.empty());
        when(repository.findRecipientUserIds("KTV_ONLY")).thenReturn(List.of());

        assertThatThrownBy(() -> service.sendBroadcast(1L, new AdminBroadcastDtos.SendBroadcastRequest(
                "Thông báo", "Nội dung", "KTV_ONLY", "NORMAL", null, "CMD-EMPTY"
        ))).isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("Không có người nhận hợp lệ");
    }

    @Test
    @DisplayName("sendBroadcast delivers notifications to resolved recipients and returns count")
    void sendBroadcast_success() {
        when(repository.findByCommandKey("CMD-OK")).thenReturn(Optional.empty());
        when(repository.findRecipientUserIds("SELLER_ONLY")).thenReturn(List.of(10L, 11L, 12L));

        var res = service.sendBroadcast(1L, new AdminBroadcastDtos.SendBroadcastRequest(
                "Chính sách mới", "Cập nhật từ 01/01", "SELLER_ONLY", "URGENT", null, "CMD-OK"
        ));

        assertThat(res.idempotentReplay()).isFalse();
        assertThat(res.recipientCount()).isEqualTo(3L);
        assertThat(res.targetAudience()).isEqualTo("SELLER_ONLY");
        verify(repository).createDispatchAndDeliver(
                any(UUID.class), any(UUID.class), eq(1L), eq("Chính sách mới"), eq("Cập nhật từ 01/01"),
                any(), eq("CMD-OK"), eq(List.of(10L, 11L, 12L)), eq(now)
        );
    }
}
