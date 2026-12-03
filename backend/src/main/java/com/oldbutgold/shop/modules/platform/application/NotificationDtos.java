package com.oldbutgold.shop.modules.platform.application;

import java.time.Instant;
import java.util.List;

public final class NotificationDtos {
    private NotificationDtos() {}

    public record Item(
            long id,
            String type,
            String title,
            String content,
            boolean read,
            Instant createdAt,
            Instant readAt,
            String destination,
            String referenceType,
            Long referenceId,
            Long productId,
            Long userId,
            Long conversationId,
            Long orderId,
            String orderRole,
            Long reportId,
            Long caseId,
            Long voucherId,
            Long policyId,
            String dispatchId
    ) {
        public Item(
                long id, String type, String title, String content, boolean read, Instant createdAt,
                Instant readAt, String destination, Long productId, Long userId, Long conversationId,
                Long orderId, String orderRole
        ) {
            this(id, type, title, content, read, createdAt, readAt, destination,
                    null, null, productId, userId, conversationId, orderId, orderRole,
                    null, null, null, null, null);
        }

        public Item(
                long id, String type, String title, String content, boolean read, Instant createdAt,
                Instant readAt, String destination, Long productId, Long userId, Long conversationId
        ) {
            this(id, type, title, content, read, createdAt, readAt, destination,
                    productId, userId, conversationId, null, null);
        }

        public Item(
                long id, String type, String title, String content, boolean read, Instant createdAt,
                Instant readAt, String destination, Long productId, Long userId
        ) {
            this(id, type, title, content, read, createdAt, readAt, destination,
                    productId, userId, null);
        }
    }

    public record Page(List<Item> items, int page, int size, long totalElements, long unreadCount) {}

    public record TargetResolution(
            long notificationId,
            String status,
            String destination,
            String referenceType,
            Long referenceId,
            String targetPath,
            String fallbackPath,
            String nextStepPath,
            String reason
    ) {}
}
