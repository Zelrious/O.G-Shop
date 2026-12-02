package com.oldbutgold.shop.modules.platform.application;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.platform.api.AdminAuditDtos;
import com.oldbutgold.shop.modules.platform.infrastructure.persistence.AdminAuditLogRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

@Service
public class AdminAuditLogService {

    private static final Set<String> ALLOWED_ROLES = Set.of("ALL", "ADMIN", "KTV", "SYSTEM", "USER");
    private static final List<String> SENSITIVE_KEY_TOKENS = List.of(
            "password", "passwd", "secret", "token", "otp", "cccd",
            "idcard", "id_number", "biometric", "selfie", "face_embedding", "digest", "hash"
    );
    private static final int DEFAULT_PAGE_SIZE = 25;
    private static final int MAX_PAGE_SIZE = 100;
    private static final int MAX_EXPORT_ROWS = 500;

    private final AdminAuditLogRepository repository;
    private final ObjectMapper objectMapper;

    public AdminAuditLogService(AdminAuditLogRepository repository, ObjectMapper objectMapper) {
        this.repository = repository;
        this.objectMapper = objectMapper;
    }

    @Transactional(readOnly = true)
    public AdminAuditDtos.AuditLogPageResponse listLogs(
            String actorRole,
            String entityType,
            String query,
            Instant from,
            Instant to,
            int page,
            int size
    ) {
        if (from != null && to != null && from.isAfter(to)) {
            throw new IllegalArgumentException("Thời gian bắt đầu không được lớn hơn thời gian kết thúc.");
        }
        int safePage = Math.max(0, page);
        int safeSize = size <= 0 ? DEFAULT_PAGE_SIZE : Math.min(size, MAX_PAGE_SIZE);
        String normalizedRole = normalizeRole(actorRole);
        String normalizedEntity = normalizeEntityType(entityType);
        String likePattern = toSafeLikePattern(query);

        long totalElements = repository.countFiltered(normalizedRole, normalizedEntity, likePattern, from, to);
        int totalPages = totalElements == 0 ? 0 : (int) Math.ceil((double) totalElements / safeSize);

        List<AdminAuditDtos.AuditLogItemResponse> items = totalElements == 0
                ? List.of()
                : repository.findFilteredPage(normalizedRole, normalizedEntity, likePattern, from, to, safeSize, safePage * safeSize)
                        .stream()
                        .map(this::toItem)
                        .toList();

        return new AdminAuditDtos.AuditLogPageResponse(items, safePage, safeSize, totalElements, totalPages);
    }

    @Transactional(readOnly = true)
    public String exportCsv(String actorRole, String entityType, String query, Instant from, Instant to) {
        if (from != null && to != null && from.isAfter(to)) {
            throw new IllegalArgumentException("Thời gian bắt đầu không được lớn hơn thời gian kết thúc.");
        }
        String normalizedRole = normalizeRole(actorRole);
        String normalizedEntity = normalizeEntityType(entityType);
        String likePattern = toSafeLikePattern(query);

        List<AdminAuditDtos.AuditLogItemResponse> rows = repository
                .findFilteredPage(normalizedRole, normalizedEntity, likePattern, from, to, MAX_EXPORT_ROWS, 0)
                .stream()
                .map(this::toItem)
                .toList();

        StringBuilder sb = new StringBuilder();
        sb.append('\uFEFF'); // UTF-8 BOM for Excel Vietnamese support
        sb.append("Log ID,Thoi gian,Nguoi tac dong,Vai tro,Hanh dong,Doi tuong,Ma yeu cau,Gia tri moi\n");
        for (AdminAuditDtos.AuditLogItemResponse item : rows) {
            sb.append(escapeCsv(String.valueOf(item.logId()))).append(',')
                    .append(escapeCsv(item.createdAt() != null ? item.createdAt().toString() : "")).append(',')
                    .append(escapeCsv(item.actorName())).append(',')
                    .append(escapeCsv(item.actorRole())).append(',')
                    .append(escapeCsv(item.action())).append(',')
                    .append(escapeCsv(item.targetLabel())).append(',')
                    .append(escapeCsv(item.requestId() != null ? item.requestId() : "")).append(',')
                    .append(escapeCsv(serializeForCsv(item.newValues())))
                    .append('\n');
        }
        return sb.toString();
    }

    AdminAuditDtos.AuditLogItemResponse toItem(AdminAuditLogRepository.AuditLogRow row) {
        String target = row.entityType()
                + (row.entityId() != null ? " #" + row.entityId() : "");
        return new AdminAuditDtos.AuditLogItemResponse(
                row.logId(),
                row.actorId(),
                row.actorName(),
                row.actorRole(),
                row.action(),
                row.entityType(),
                row.entityId(),
                target,
                parseAndSanitizeJson(row.oldValuesJson()),
                parseAndSanitizeJson(row.newValuesJson()),
                row.requestId(),
                row.createdAt()
        );
    }

    /**
     * BR-UC77-03: Ẩn toàn bộ giá trị nhạy cảm (mật khẩu, OTP, CCCD, token, sinh trắc học) khỏi kết quả tra cứu.
     */
    Map<String, Object> parseAndSanitizeJson(String rawJson) {
        if (rawJson == null || rawJson.isBlank()) {
            return Map.of();
        }
        try {
            Map<String, Object> parsed = objectMapper.readValue(rawJson, new TypeReference<>() {});
            return sanitizeMap(parsed);
        } catch (Exception e) {
            return Map.of("raw", "[UNPARSABLE_JSON]");
        }
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> sanitizeMap(Map<String, Object> source) {
        if (source == null || source.isEmpty()) {
            return Map.of();
        }
        Map<String, Object> result = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : source.entrySet()) {
            String key = entry.getKey();
            if (isSensitiveKey(key)) {
                result.put(key, "[REDACTED]");
                continue;
            }
            Object val = entry.getValue();
            if (val instanceof Map<?, ?> nested) {
                result.put(key, sanitizeMap((Map<String, Object>) nested));
            } else if (val instanceof List<?> list) {
                result.put(key, sanitizeList(list));
            } else {
                result.put(key, val);
            }
        }
        return result;
    }

    @SuppressWarnings("unchecked")
    private List<Object> sanitizeList(List<?> source) {
        List<Object> sanitized = new ArrayList<>(source.size());
        for (Object item : source) {
            if (item instanceof Map<?, ?> nested) {
                sanitized.add(sanitizeMap((Map<String, Object>) nested));
            } else if (item instanceof List<?> nestedList) {
                sanitized.add(sanitizeList(nestedList));
            } else {
                sanitized.add(item);
            }
        }
        return sanitized;
    }

    private boolean isSensitiveKey(String key) {
        if (key == null) return false;
        String lower = key.toLowerCase(Locale.ROOT);
        for (String token : SENSITIVE_KEY_TOKENS) {
            if (lower.contains(token)) {
                return true;
            }
        }
        return false;
    }

    private String serializeForCsv(Map<String, Object> values) {
        if (values == null || values.isEmpty()) {
            return "";
        }
        try {
            return objectMapper.writeValueAsString(values);
        } catch (Exception e) {
            return "";
        }
    }

    static String escapeCsv(String raw) {
        if (raw == null) {
            return "";
        }
        String value = raw;
        String trimmedStart = value.stripLeading();
        if (!trimmedStart.isEmpty()) {
            char first = trimmedStart.charAt(0);
            if (first == '=' || first == '+' || first == '-' || first == '@' || first == '\t' || first == '\r') {
                value = "'" + value;
            }
        }
        boolean needsQuote = value.contains(",") || value.contains("\"")
                || value.contains("\n") || value.contains("\r");
        if (needsQuote) {
            return "\"" + value.replace("\"", "\"\"") + "\"";
        }
        return value;
    }

    private String normalizeRole(String role) {
        if (role == null || role.isBlank()) {
            return "ALL";
        }
        String upper = role.trim().toUpperCase(Locale.ROOT);
        if (!ALLOWED_ROLES.contains(upper)) {
            throw new IllegalArgumentException("Vai trò chủ thể không hợp lệ: " + role);
        }
        return upper;
    }

    private String normalizeEntityType(String entityType) {
        if (entityType == null || entityType.isBlank() || "ALL".equalsIgnoreCase(entityType.trim())) {
            return "ALL";
        }
        return entityType.trim().toUpperCase(Locale.ROOT);
    }

    private String toSafeLikePattern(String query) {
        if (query == null || query.trim().isEmpty()) {
            return null;
        }
        String escaped = query.trim().toLowerCase(Locale.ROOT)
                .replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_");
        return "%" + escaped + "%";
    }
}
