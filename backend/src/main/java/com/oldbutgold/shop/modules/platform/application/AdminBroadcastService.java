package com.oldbutgold.shop.modules.platform.application;

import com.oldbutgold.shop.modules.platform.api.AdminBroadcastDtos;
import com.oldbutgold.shop.modules.platform.infrastructure.persistence.AdminBroadcastRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

@Service
public class AdminBroadcastService {

    private static final Set<String> ALLOWED_AUDIENCES = Set.of(
            "ALL_USERS", "ALL_CUSTOMERS", "BUYER_ONLY", "SELLER_ONLY", "KTV_ONLY"
    );
    private static final Set<String> ALLOWED_PRIORITIES = Set.of("NORMAL", "HIGH", "URGENT");
    private static final int DEFAULT_PAGE_SIZE = 20;
    private static final int MAX_PAGE_SIZE = 50;

    private final AdminBroadcastRepository repository;
    private final Clock clock;

    @Autowired
    public AdminBroadcastService(AdminBroadcastRepository repository) {
        this(repository, Clock.systemUTC());
    }

    public AdminBroadcastService(AdminBroadcastRepository repository, Clock clock) {
        this.repository = repository;
        this.clock = clock != null ? clock : Clock.systemUTC();
    }

    @Transactional(readOnly = true)
    public AdminBroadcastDtos.BroadcastPageResponse listDispatches(int page, int size) {
        int safePage = Math.max(0, page);
        int safeSize = size <= 0 ? DEFAULT_PAGE_SIZE : Math.min(size, MAX_PAGE_SIZE);

        long totalElements = repository.countDispatches();
        int totalPages = totalElements == 0 ? 0 : (int) Math.ceil((double) totalElements / safeSize);

        List<AdminBroadcastDtos.BroadcastItemResponse> items = totalElements == 0
                ? List.of()
                : repository.listDispatches(safeSize, safePage * safeSize)
                        .stream()
                        .map(this::toItem)
                        .toList();

        return new AdminBroadcastDtos.BroadcastPageResponse(items, safePage, safeSize, totalElements, totalPages);
    }

    @Transactional(readOnly = true)
    public AdminBroadcastDtos.BroadcastPreviewResponse previewRecipients(String targetAudience) {
        String normalizedAudience = normalizeAudience(targetAudience);
        List<Long> recipients = repository.findRecipientUserIds(normalizedAudience);
        return new AdminBroadcastDtos.BroadcastPreviewResponse(normalizedAudience, recipients.size());
    }

    /**
     * UC58 + UC57: Lưu notification_dispatches và phát thông báo chưa đọc tới đúng danh sách người nhận.
     */
    @Transactional
    public AdminBroadcastDtos.SendBroadcastResponse sendBroadcast(
            Long senderId,
            AdminBroadcastDtos.SendBroadcastRequest request
    ) {
        String title = request.title() != null ? request.title().trim() : "";
        String content = request.content() != null ? request.content().trim() : "";
        if (title.isEmpty() || content.isEmpty()) {
            throw new IllegalArgumentException("Tiêu đề và nội dung thông báo không được để trống (BR-UC58-02).");
        }
        String audience = normalizeAudience(request.targetAudience());
        String priority = normalizePriority(request.priority());
        String destination = request.destination() != null && !request.destination().isBlank()
                ? request.destination().trim()
                : null;
        String commandKey = request.commandKey() != null && !request.commandKey().isBlank()
                ? request.commandKey().trim()
                : "ADMIN-BROADCAST:" + UUID.randomUUID();

        // Idempotent replay protection (BR-UC57-03)
        Optional<AdminBroadcastRepository.DispatchRow> existing = repository.findByCommandKey(commandKey);
        if (existing.isPresent()) {
            AdminBroadcastDtos.BroadcastItemResponse mapped = toItem(existing.get());
            return new AdminBroadcastDtos.SendBroadcastResponse(
                    mapped.dispatchId(),
                    mapped.title(),
                    mapped.targetAudience(),
                    mapped.priority(),
                    mapped.recipientCount(),
                    mapped.createdAt(),
                    true,
                    "Thông báo này đã được gửi trước đó (idempotent replay)."
            );
        }

        List<Long> recipients = repository.findRecipientUserIds(audience);
        if (recipients.isEmpty()) {
            throw new IllegalStateException(
                    "Không có người nhận hợp lệ nào đang hoạt động thuộc nhóm đối tượng " + audience + " (BR-UC58-02)."
            );
        }

        Instant now = clock.instant();
        UUID dispatchId = UUID.nameUUIDFromBytes(("dispatch:" + commandKey).getBytes(StandardCharsets.UTF_8));
        UUID eventId = UUID.nameUUIDFromBytes(("event:" + commandKey).getBytes(StandardCharsets.UTF_8));

        Map<String, Object> targetData = new LinkedHashMap<>();
        targetData.put("targetAudience", audience);
        targetData.put("priority", priority);
        if (destination != null) {
            targetData.put("destination", destination);
        }

        repository.createDispatchAndDeliver(
                dispatchId,
                eventId,
                senderId,
                title,
                content,
                targetData,
                commandKey,
                recipients,
                now
        );

        return new AdminBroadcastDtos.SendBroadcastResponse(
                dispatchId,
                title,
                audience,
                priority,
                recipients.size(),
                now,
                false,
                "Đã phát thông báo \"" + title + "\" thành công tới " + recipients.size() + " người nhận."
        );
    }

    private AdminBroadcastDtos.BroadcastItemResponse toItem(AdminBroadcastRepository.DispatchRow row) {
        Map<String, Object> targetData = repository.parseTargetData(row.targetDataJson());
        String audience = asString(targetData.get("targetAudience"), "ALL_USERS");
        String priority = asString(targetData.get("priority"), "NORMAL");
        String destination = asString(targetData.get("destination"), null);

        return new AdminBroadcastDtos.BroadcastItemResponse(
                row.dispatchId(),
                row.senderId(),
                row.senderName(),
                row.title(),
                row.content(),
                audience,
                priority,
                destination,
                row.recipientCount(),
                row.readCount(),
                row.createdAt(),
                row.commandKey()
        );
    }

    private String normalizeAudience(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new IllegalArgumentException("Đối tượng nhận thông báo không được để trống.");
        }
        String upper = raw.trim().toUpperCase(Locale.ROOT);
        if ("ALL".equals(upper)) {
            return "ALL_USERS";
        }
        if (!ALLOWED_AUDIENCES.contains(upper)) {
            throw new IllegalArgumentException(
                    "Đối tượng nhận thông báo không hợp lệ: " + raw + ". Cho phép: ALL_USERS, ALL_CUSTOMERS, BUYER_ONLY, SELLER_ONLY, KTV_ONLY."
            );
        }
        return upper;
    }

    private String normalizePriority(String raw) {
        if (raw == null || raw.isBlank()) {
            return "NORMAL";
        }
        String upper = raw.trim().toUpperCase(Locale.ROOT);
        if (!ALLOWED_PRIORITIES.contains(upper)) {
            throw new IllegalArgumentException("Mức độ ưu tiên không hợp lệ: " + raw + ". Cho phép: NORMAL, HIGH, URGENT.");
        }
        return upper;
    }

    private static String asString(Object val, String fallback) {
        return val != null && !val.toString().isBlank() ? val.toString() : fallback;
    }
}
