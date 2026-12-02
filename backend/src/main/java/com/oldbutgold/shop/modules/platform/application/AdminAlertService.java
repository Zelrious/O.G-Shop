package com.oldbutgold.shop.modules.platform.application;

import com.oldbutgold.shop.modules.platform.api.AdminAlertDtos;
import com.oldbutgold.shop.modules.platform.infrastructure.persistence.AdminAlertRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.NoSuchElementException;
import java.util.Set;

@Service
public class AdminAlertService {

    private static final Set<String> ALLOWED_STATUSES = Set.of("ALL", "OPEN", "RESOLVED");
    private static final int DEFAULT_LIMIT = 50;

    private final AdminAlertRepository alertRepository;
    private final NotificationService notificationService;
    private final Clock clock;

    @Autowired
    public AdminAlertService(AdminAlertRepository alertRepository, NotificationService notificationService) {
        this(alertRepository, notificationService, Clock.systemUTC());
    }

    public AdminAlertService(AdminAlertRepository alertRepository, NotificationService notificationService, Clock clock) {
        this.alertRepository = alertRepository;
        this.notificationService = notificationService;
        this.clock = clock != null ? clock : Clock.systemUTC();
    }

    @Transactional(readOnly = true)
    public AdminAlertDtos.AdminAlertsOverviewResponse getOverview(Long adminUserId, String statusFilter) {
        String normalizedStatus = normalizeStatus(statusFilter);
        List<AdminAlertDtos.PaymentAlertItemResponse> paymentAlerts =
                alertRepository.findPaymentAlerts(normalizedStatus, DEFAULT_LIMIT);
        long openPaymentCount = alertRepository.countOpenPaymentCases();

        NotificationDtos.Page notifPage = notificationService.list(adminUserId, 0, DEFAULT_LIMIT);
        List<AdminAlertDtos.AdminNotificationAlertResponse> adminNotifications = notifPage.items().stream()
                .map(item -> new AdminAlertDtos.AdminNotificationAlertResponse(
                        item.id(),
                        item.type(),
                        item.title(),
                        item.content(),
                        item.read(),
                        item.createdAt(),
                        item.readAt(),
                        item.destination(),
                        item.productId(),
                        item.userId(),
                        item.orderId()
                ))
                .toList();

        return new AdminAlertDtos.AdminAlertsOverviewResponse(
                openPaymentCount,
                notifPage.unreadCount(),
                paymentAlerts,
                adminNotifications
        );
    }

    @Transactional
    public AdminAlertDtos.ResolvePaymentCaseResponse resolvePaymentCase(
            Long adminUserId,
            String adminIdentifier,
            Long caseId,
            AdminAlertDtos.ResolvePaymentCaseRequest request
    ) {
        String note = request.resolutionNote() != null ? request.resolutionNote().trim() : "";
        if (note.length() < 5) {
            throw new IllegalArgumentException("Ghi chú xử lý sự cố cần ít nhất 5 ký tự.");
        }

        AdminAlertRepository.PaymentCaseSnapshot existing = alertRepository.findPaymentCaseById(caseId)
                .orElseThrow(() -> new NoSuchElementException("Không tìm thấy hồ sơ cảnh báo thanh toán #" + caseId));

        if ("RESOLVED".equals(existing.status())) {
            throw new IllegalStateException("Hồ sơ cảnh báo thanh toán #" + caseId + " đã được xử lý trước đó.");
        }

        Instant now = clock.instant();
        String assignedLabel = adminIdentifier != null && !adminIdentifier.isBlank()
                ? adminIdentifier
                : "ADMIN#" + adminUserId;

        alertRepository.resolvePaymentCase(caseId, note, assignedLabel, adminUserId, now);
        alertRepository.recordPaymentAlertAudit(adminUserId, caseId, existing.status(), note, now);

        return new AdminAlertDtos.ResolvePaymentCaseResponse(
                caseId,
                "RESOLVED",
                note,
                now,
                "Đã đánh dấu xử lý hoàn tất cảnh báo đối soát thanh toán #" + caseId + "."
        );
    }

    private String normalizeStatus(String status) {
        if (status == null || status.isBlank()) {
            return "ALL";
        }
        String upper = status.trim().toUpperCase(Locale.ROOT);
        if (!ALLOWED_STATUSES.contains(upper)) {
            throw new IllegalArgumentException("Trạng thái lọc cảnh báo không hợp lệ: " + status);
        }
        return upper;
    }
}
