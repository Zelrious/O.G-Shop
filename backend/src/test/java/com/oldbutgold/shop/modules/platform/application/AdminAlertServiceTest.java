package com.oldbutgold.shop.modules.platform.application;

import com.oldbutgold.shop.modules.platform.api.AdminAlertDtos;
import com.oldbutgold.shop.modules.platform.infrastructure.persistence.AdminAlertRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("AdminAlertServiceTest - Operational & Payment Reconciliation Alerts")
class AdminAlertServiceTest {

    private AdminAlertRepository alertRepository;
    private NotificationService notificationService;
    private Instant now;
    private AdminAlertService service;

    @BeforeEach
    void setUp() {
        alertRepository = mock(AdminAlertRepository.class);
        notificationService = mock(NotificationService.class);
        now = Instant.parse("2026-12-02T03:00:00Z");
        service = new AdminAlertService(alertRepository, notificationService, Clock.fixed(now, ZoneOffset.UTC));
    }

    @Test
    @DisplayName("getOverview merges payment reconciliation alerts and admin inbox notifications")
    void getOverview_mergesSources() {
        var paymentAlert = new AdminAlertDtos.PaymentAlertItemResponse(
                1L, 77L, 501L, 301L, "MISMATCH_CHARGE", "MISMATCH_CHARGE", "CRITICAL",
                "PENDING", "OPEN", "IPN_EVENT", "VNP123", null, null, now, null
        );
        when(alertRepository.findPaymentAlerts("OPEN", 50)).thenReturn(List.of(paymentAlert));
        when(alertRepository.countOpenPaymentCases()).thenReturn(1L);
        when(notificationService.list(1L, 0, 50)).thenReturn(new NotificationDtos.Page(
                List.of(new NotificationDtos.Item(
                        11L, "UC50_FEE_POLICY_UPDATED", "Đổi phí", "Đã đổi phí",
                        false, now, null, "ADMIN_SYSTEM_FEES", null, null, null, null, null
                )),
                0, 50, 1L, 1L
        ));

        var overview = service.getOverview(1L, "open");

        assertThat(overview.openPaymentAlertsCount()).isEqualTo(1L);
        assertThat(overview.unreadAdminNotificationsCount()).isEqualTo(1L);
        assertThat(overview.paymentAlerts()).hasSize(1);
        assertThat(overview.adminNotifications()).hasSize(1);
    }

    @Test
    @DisplayName("resolvePaymentCase validates note, prevents double resolve, and writes audit")
    void resolvePaymentCase_validatesAndResolves() {
        assertThatThrownBy(() -> service.resolvePaymentCase(1L, "admin@ogshop.vn", 77L,
                new AdminAlertDtos.ResolvePaymentCaseRequest("ok")))
                .isInstanceOf(IllegalArgumentException.class);

        when(alertRepository.findPaymentCaseById(999L)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.resolvePaymentCase(1L, "admin@ogshop.vn", 999L,
                new AdminAlertDtos.ResolvePaymentCaseRequest("Đã kiểm tra hoàn tất")))
                .isInstanceOf(NoSuchElementException.class);

        when(alertRepository.findPaymentCaseById(78L)).thenReturn(Optional.of(
                new AdminAlertRepository.PaymentCaseSnapshot(78L, "RESOLVED", "MISMATCH_CHARGE", 501L)
        ));
        assertThatThrownBy(() -> service.resolvePaymentCase(1L, "admin@ogshop.vn", 78L,
                new AdminAlertDtos.ResolvePaymentCaseRequest("Đã kiểm tra hoàn tất")))
                .isInstanceOf(IllegalStateException.class);

        when(alertRepository.findPaymentCaseById(77L)).thenReturn(Optional.of(
                new AdminAlertRepository.PaymentCaseSnapshot(77L, "OPEN", "MISMATCH_CHARGE", 501L)
        ));

        var res = service.resolvePaymentCase(1L, "admin@ogshop.vn", 77L,
                new AdminAlertDtos.ResolvePaymentCaseRequest("Đã đối soát VNPay thành công"));

        assertThat(res.status()).isEqualTo("RESOLVED");
        verify(alertRepository).resolvePaymentCase(77L, "Đã đối soát VNPay thành công", "admin@ogshop.vn", 1L, now);
        verify(alertRepository).recordPaymentAlertAudit(1L, 77L, "OPEN", "Đã đối soát VNPay thành công", now);
    }
}
