package com.oldbutgold.shop.modules.platform.api;

import java.time.Instant;
import java.util.List;
import java.util.Map;

public final class AdminAuditDtos {
    private AdminAuditDtos() {}

    public record AuditLogItemResponse(
            Long logId,
            Long actorId,
            String actorName,
            String actorRole,
            String action,
            String entityType,
            Long entityId,
            String targetLabel,
            Map<String, Object> oldValues,
            Map<String, Object> newValues,
            String requestId,
            Instant createdAt
    ) {}

    public record AuditLogPageResponse(
            List<AuditLogItemResponse> items,
            int page,
            int size,
            long totalElements,
            int totalPages
    ) {}
}
