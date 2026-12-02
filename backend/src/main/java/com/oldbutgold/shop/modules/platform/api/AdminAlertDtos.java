package com.oldbutgold.shop.modules.platform.api;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.util.List;

public final class AdminAlertDtos {
    private AdminAlertDtos() {}

    public record PaymentAlertItemResponse(
            Long alertId,
            Long caseId,
            Long orderId,
            Long paymentId,
            String caseType,
            String alertType,
            String severity,
            String alertStatus,
            String caseStatus,
            String sourceType,
            String vnpTransactionNo,
            String assignedTo,
            String resolutionNote,
            Instant createdAt,
            Instant resolvedAt
    ) {}

    public record AdminNotificationAlertResponse(
            Long id,
            String type,
            String title,
            String content,
            boolean read,
            Instant createdAt,
            Instant readAt,
            String destination,
            Long productId,
            Long targetUserId,
            Long orderId
    ) {}

    public record AdminAlertsOverviewResponse(
            long openPaymentAlertsCount,
            long unreadAdminNotificationsCount,
            List<PaymentAlertItemResponse> paymentAlerts,
            List<AdminNotificationAlertResponse> adminNotifications
    ) {}

    public record ResolvePaymentCaseRequest(
            @NotBlank(message = "Nội dung ghi chú xử lý không được để trống.")
            @Size(min = 5, max = 1000, message = "Ghi chú xử lý cần từ 5 đến 1000 ký tự.")
            String resolutionNote
    ) {}

    public record ResolvePaymentCaseResponse(
            Long caseId,
            String status,
            String resolutionNote,
            Instant resolvedAt,
            String message
    ) {}
}
