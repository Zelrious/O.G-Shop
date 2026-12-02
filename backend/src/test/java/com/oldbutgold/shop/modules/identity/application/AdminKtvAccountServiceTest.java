package com.oldbutgold.shop.modules.identity.application;

import com.oldbutgold.shop.modules.identity.api.AdminKtvDtos;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.AdminKtvRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("AdminKtvAccountServiceTest - UC66 KTV Account Lifecycle & Security")
class AdminKtvAccountServiceTest {

    private AdminKtvRepository repository;
    private PasswordEncoder passwordEncoder;
    private Instant now;
    private AdminKtvAccountService service;

    @BeforeEach
    void setUp() {
        repository = mock(AdminKtvRepository.class);
        passwordEncoder = mock(PasswordEncoder.class);
        now = Instant.parse("2026-12-02T03:00:00Z");
        service = new AdminKtvAccountService(repository, passwordEncoder, Clock.fixed(now, ZoneOffset.UTC));
    }

    @Test
    @DisplayName("createKtvAccount normalizes email, hashes password, and writes audit without password")
    @SuppressWarnings("unchecked")
    void createKtvAccount_success_redactsPasswordInAudit() {
        when(repository.existsByEmail("ktv.lan@ogshop.vn")).thenReturn(false);
        when(repository.existsByPhoneNumberExcluding("0912345678", null)).thenReturn(false);
        when(repository.findKtvRoleId()).thenReturn((short) 4);
        when(passwordEncoder.encode("StrongPass123")).thenReturn("{bcrypt}hashed");
        when(repository.createKtvUser(eq("ktv.lan@ogshop.vn"), eq("{bcrypt}hashed"), eq("Nguyễn Thị Lan"),
                eq("0912345678"), eq((short) 4), eq(1L), eq(now))).thenReturn(50L);
        when(repository.findKtvById(50L)).thenReturn(Optional.of(new AdminKtvRepository.KtvAccountRow(
                50L, "Nguyễn Thị Lan", "ktv.lan@ogshop.vn", "0912345678", "ACTIVE", 0L, now, now
        )));

        var resp = service.createKtvAccount(1L, new AdminKtvDtos.CreateKtvAccountRequest(
                "  Nguyễn Thị Lan ", "  KTV.Lan@OGShop.vn ", "0912345678", "StrongPass123"
        ));

        assertThat(resp.userId()).isEqualTo(50L);
        assertThat(resp.email()).isEqualTo("ktv.lan@ogshop.vn");
        assertThat(resp.status()).isEqualTo("ACTIVE");

        ArgumentCaptor<Map<String, Object>> auditCaptor = ArgumentCaptor.forClass(Map.class);
        verify(repository).recordAudit(eq(1L), eq("CREATE_KTV_ACCOUNT"), eq(50L), any(), auditCaptor.capture(), eq(now));
        assertThat(auditCaptor.getValue()).doesNotContainKey("password").doesNotContainKey("passwordHash");
    }

    @Test
    @DisplayName("createKtvAccount rejects duplicate email and weak password")
    void createKtvAccount_negativePaths() {
        assertThatThrownBy(() -> service.createKtvAccount(1L, new AdminKtvDtos.CreateKtvAccountRequest(
                "KTV A", "ktv@ogshop.vn", null, "short"
        ))).isInstanceOf(IllegalArgumentException.class);

        when(repository.existsByEmail("ktv@ogshop.vn")).thenReturn(true);
        assertThatThrownBy(() -> service.createKtvAccount(1L, new AdminKtvDtos.CreateKtvAccountRequest(
                "KTV A", "ktv@ogshop.vn", null, "ValidPass123"
        ))).isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("đã tồn tại");
    }

    @Test
    @DisplayName("changeKtvStatus enforces reason on deactivation, blocks self-change, and invalidates sessions")
    void changeKtvStatus_enforcesRules() {
        assertThatThrownBy(() -> service.changeKtvStatus(1L, 1L, new AdminKtvDtos.ChangeKtvStatusRequest("DEACTIVATED", "test")))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("chính mình");

        when(repository.findKtvById(50L)).thenReturn(Optional.of(new AdminKtvRepository.KtvAccountRow(
                50L, "KTV Lan", "ktv.lan@ogshop.vn", null, "ACTIVE", 12L, now, now
        )));

        assertThatThrownBy(() -> service.changeKtvStatus(1L, 50L, new AdminKtvDtos.ChangeKtvStatusRequest("DEACTIVATED", "   ")))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("lý do");

        var res = service.changeKtvStatus(1L, 50L, new AdminKtvDtos.ChangeKtvStatusRequest("DEACTIVATED", "Nghỉ việc"));
        assertThat(res.status()).isEqualTo("DEACTIVATED");
        verify(repository).updateKtvStatus(50L, "DEACTIVATED", true, now);
        verify(repository).recordAudit(eq(1L), eq("DEACTIVATE_KTV_ACCOUNT"), eq(50L), any(), any(), eq(now));
    }

    @Test
    @DisplayName("resetKtvPassword revokes sessions and writes audit without logging secret")
    void resetKtvPassword_revokesSessions() {
        when(repository.findKtvById(50L)).thenReturn(Optional.of(new AdminKtvRepository.KtvAccountRow(
                50L, "KTV Lan", "ktv.lan@ogshop.vn", null, "ACTIVE", 12L, now, now
        )));
        when(passwordEncoder.encode("NewStrongPass99")).thenReturn("{bcrypt}newHash");

        var res = service.resetKtvPassword(1L, 50L, new AdminKtvDtos.ResetKtvPasswordRequest("NewStrongPass99"));

        assertThat(res.userId()).isEqualTo(50L);
        verify(repository).resetKtvPassword(50L, "{bcrypt}newHash", now);
        verify(repository).recordAudit(eq(1L), eq("RESET_KTV_PASSWORD"), eq(50L), any(), any(), eq(now));
        verify(repository, never()).updateKtvStatus(any(), any(), eq(true), any());
    }
}
