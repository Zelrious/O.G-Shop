package com.oldbutgold.shop.modules.platform.infrastructure.persistence;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

@Repository
public class AdminBroadcastRepository {

    public record DispatchRow(
            UUID dispatchId,
            Long senderId,
            String senderName,
            String title,
            String content,
            String targetDataJson,
            long recipientCount,
            long readCount,
            Instant createdAt,
            String commandKey
    ) {}

    private final JdbcTemplate jdbcTemplate;
    private final ObjectMapper objectMapper;

    public AdminBroadcastRepository(JdbcTemplate jdbcTemplate, ObjectMapper objectMapper) {
        this.jdbcTemplate = jdbcTemplate;
        this.objectMapper = objectMapper;
    }

    public List<Long> findRecipientUserIds(String targetAudience) {
        return switch (targetAudience) {
            case "KTV_ONLY" -> jdbcTemplate.queryForList("""
                    SELECT DISTINCT u.user_id
                    FROM public.users u
                    JOIN og_compat.user_roles ur ON ur.user_id = u.user_id
                    JOIN og_compat.roles r ON r.role_id = ur.role_id
                    WHERE u.record_type = 'users'
                      AND u.deleted_at IS NULL
                      AND u.status = 'ACTIVE'
                      AND r.role_name = 'KTV'
                    ORDER BY u.user_id ASC
                    """, Long.class);
            case "SELLER_ONLY" -> jdbcTemplate.queryForList("""
                    SELECT DISTINCT u.user_id
                    FROM public.users u
                    JOIN og_compat.user_roles ur ON ur.user_id = u.user_id
                    JOIN og_compat.roles r ON r.role_id = ur.role_id
                    WHERE u.record_type = 'users'
                      AND u.deleted_at IS NULL
                      AND u.status = 'ACTIVE'
                      AND r.role_name = 'SELLER'
                      AND NOT EXISTS (
                          SELECT 1 FROM og_compat.user_roles ur2
                          JOIN og_compat.roles r2 ON r2.role_id = ur2.role_id
                          WHERE ur2.user_id = u.user_id AND r2.role_name IN ('ADMIN', 'KTV')
                      )
                    ORDER BY u.user_id ASC
                    """, Long.class);
            case "BUYER_ONLY" -> jdbcTemplate.queryForList("""
                    SELECT DISTINCT u.user_id
                    FROM public.users u
                    JOIN og_compat.user_roles ur ON ur.user_id = u.user_id
                    JOIN og_compat.roles r ON r.role_id = ur.role_id
                    WHERE u.record_type = 'users'
                      AND u.deleted_at IS NULL
                      AND u.status = 'ACTIVE'
                      AND r.role_name = 'BUYER'
                      AND NOT EXISTS (
                          SELECT 1 FROM og_compat.user_roles ur2
                          JOIN og_compat.roles r2 ON r2.role_id = ur2.role_id
                          WHERE ur2.user_id = u.user_id AND r2.role_name IN ('SELLER', 'ADMIN', 'KTV')
                      )
                    ORDER BY u.user_id ASC
                    """, Long.class);
            case "ALL_CUSTOMERS" -> jdbcTemplate.queryForList("""
                    SELECT DISTINCT u.user_id
                    FROM public.users u
                    JOIN og_compat.user_roles ur ON ur.user_id = u.user_id
                    JOIN og_compat.roles r ON r.role_id = ur.role_id
                    WHERE u.record_type = 'users'
                      AND u.deleted_at IS NULL
                      AND u.status = 'ACTIVE'
                      AND r.role_name IN ('BUYER', 'SELLER')
                      AND NOT EXISTS (
                          SELECT 1 FROM og_compat.user_roles ur2
                          JOIN og_compat.roles r2 ON r2.role_id = ur2.role_id
                          WHERE ur2.user_id = u.user_id AND r2.role_name IN ('ADMIN', 'KTV')
                      )
                    ORDER BY u.user_id ASC
                    """, Long.class);
            default -> jdbcTemplate.queryForList("""
                    SELECT DISTINCT u.user_id
                    FROM public.users u
                    JOIN og_compat.user_roles ur ON ur.user_id = u.user_id
                    JOIN og_compat.roles r ON r.role_id = ur.role_id
                    WHERE u.record_type = 'users'
                      AND u.deleted_at IS NULL
                      AND u.status = 'ACTIVE'
                      AND r.role_name IN ('BUYER', 'SELLER', 'KTV')
                      AND NOT EXISTS (
                          SELECT 1 FROM og_compat.user_roles ur2
                          JOIN og_compat.roles r2 ON r2.role_id = ur2.role_id
                          WHERE ur2.user_id = u.user_id AND r2.role_name = 'ADMIN'
                      )
                    ORDER BY u.user_id ASC
                    """, Long.class);
        };
    }

    public Optional<DispatchRow> findByCommandKey(String commandKey) {
        String sql = """
                SELECT
                    d.dispatch_id,
                    d.sender_id,
                    COALESCE(u.full_name, 'Quản trị viên #' || CAST(d.sender_id AS VARCHAR)) AS sender_name,
                    d.title,
                    d.content,
                    CAST(d.target_data AS TEXT) AS target_data_json,
                    (SELECT COUNT(*) FROM public.notifications n WHERE n.record_type = 'notifications' AND n.dispatch_id = d.dispatch_id) AS recipient_count,
                    (SELECT COUNT(*) FROM public.notifications n WHERE n.record_type = 'notifications' AND n.dispatch_id = d.dispatch_id AND n.is_read = TRUE) AS read_count,
                    d.created_at,
                    d.command_key
                FROM og_compat.notification_dispatches d
                LEFT JOIN og_compat.users u ON u.user_id = d.sender_id
                WHERE d.command_key = ?
                """;
        return jdbcTemplate.query(sql, (rs, rowNum) -> mapRow(rs), commandKey).stream().findFirst();
    }

    public long countDispatches() {
        Long count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM og_compat.notification_dispatches",
                Long.class
        );
        return count != null ? count : 0L;
    }

    public List<DispatchRow> listDispatches(int limit, int offset) {
        String sql = """
                SELECT
                    d.dispatch_id,
                    d.sender_id,
                    COALESCE(u.full_name, 'Quản trị viên #' || CAST(d.sender_id AS VARCHAR)) AS sender_name,
                    d.title,
                    d.content,
                    CAST(d.target_data AS TEXT) AS target_data_json,
                    (SELECT COUNT(*) FROM public.notifications n WHERE n.record_type = 'notifications' AND n.dispatch_id = d.dispatch_id) AS recipient_count,
                    (SELECT COUNT(*) FROM public.notifications n WHERE n.record_type = 'notifications' AND n.dispatch_id = d.dispatch_id AND n.is_read = TRUE) AS read_count,
                    d.created_at,
                    d.command_key
                FROM og_compat.notification_dispatches d
                LEFT JOIN og_compat.users u ON u.user_id = d.sender_id
                ORDER BY d.created_at DESC
                LIMIT ? OFFSET ?
                """;
        return jdbcTemplate.query(sql, (rs, rowNum) -> mapRow(rs), limit, offset);
    }

    public void createDispatchAndDeliver(
            UUID dispatchId,
            UUID eventId,
            Long senderId,
            String title,
            String content,
            Map<String, Object> targetData,
            String commandKey,
            List<Long> recipientIds,
            Instant now
    ) {
        Timestamp ts = Timestamp.from(now);
        String targetJson = toJson(targetData);

        // 1. Outbox event (FK constraint on og_compat.notification_dispatches.event_id)
        Map<String, Object> outboxPayload = new LinkedHashMap<>();
        outboxPayload.put("dispatchId", dispatchId.toString());
        outboxPayload.put("senderId", senderId);
        outboxPayload.put("title", title);
        outboxPayload.put("recipientCount", recipientIds.size());
        jdbcTemplate.update("""
                INSERT INTO public.outbox_events(
                    event_id, aggregate_type, aggregate_id, event_type,
                    payload, occurred_at, available_at, published_at, attempt_count
                )
                VALUES (?, 'BROADCAST', ?, 'ADMIN_BROADCAST', ?::jsonb, ?, ?, ?, 1)
                ON CONFLICT (event_id) DO NOTHING
                """, eventId, dispatchId.toString(), toJson(outboxPayload), ts, ts, ts);

        // 2. Notification dispatch master record
        jdbcTemplate.update("""
                INSERT INTO og_compat.notification_dispatches(
                    dispatch_id, sender_id, event_id, title, content, target_data, created_at, command_key
                )
                VALUES (?, ?, ?, ?, ?, ?::jsonb, ?, ?)
                """, dispatchId, senderId, eventId, title, content, targetJson, ts, commandKey);

        // 3. Deliver unread notifications to each eligible recipient (BR-UC57-03 dedup via ON CONFLICT)
        jdbcTemplate.batchUpdate("""
                INSERT INTO public.notifications(
                    user_id, type, title, content, reference_type,
                    event_id, dispatch_id, sender_id, target_data, is_read, created_at, record_type
                )
                VALUES (?, 'ADMIN_BROADCAST', ?, ?, 'BROADCAST', ?, ?, ?, ?::jsonb, FALSE, ?, 'notifications')
                ON CONFLICT (event_id, user_id) WHERE record_type = 'notifications' AND event_id IS NOT NULL DO NOTHING
                """, recipientIds, 100, (ps, userId) -> {
            ps.setLong(1, userId);
            ps.setString(2, title);
            ps.setString(3, content);
            ps.setObject(4, eventId);
            ps.setObject(5, dispatchId);
            ps.setLong(6, senderId);
            ps.setString(7, targetJson);
            ps.setTimestamp(8, ts);
        });

        // 4. Audit log (UC77)
        Map<String, Object> auditValues = new LinkedHashMap<>();
        auditValues.put("dispatchId", dispatchId.toString());
        auditValues.put("title", title);
        auditValues.put("targetAudience", targetData.get("targetAudience"));
        auditValues.put("priority", targetData.get("priority"));
        auditValues.put("recipientCount", recipientIds.size());
        jdbcTemplate.update("""
                INSERT INTO og_compat.audit_logs(user_id, action, entity_type, entity_id, old_values, new_values, request_id, created_at)
                VALUES (?, 'SEND_ADMIN_BROADCAST', 'NOTIFICATION_DISPATCH', NULL, '{}'::jsonb, ?::jsonb, ?, ?)
                """, senderId, toJson(auditValues), commandKey, ts);
    }

    public Map<String, Object> parseTargetData(String rawJson) {
        if (rawJson == null || rawJson.isBlank()) {
            return Map.of();
        }
        try {
            return objectMapper.readValue(rawJson, new TypeReference<>() {});
        } catch (Exception e) {
            return Map.of();
        }
    }

    private DispatchRow mapRow(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new DispatchRow(
                rs.getObject("dispatch_id", UUID.class),
                rs.getObject("sender_id", Long.class),
                rs.getString("sender_name"),
                rs.getString("title"),
                rs.getString("content"),
                rs.getString("target_data_json"),
                rs.getLong("recipient_count"),
                rs.getLong("read_count"),
                toInstant(rs.getTimestamp("created_at")),
                rs.getString("command_key")
        );
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Không thể tuần tự hóa thông báo broadcast.", e);
        }
    }

    private static Instant toInstant(Timestamp ts) {
        return ts != null ? ts.toInstant() : null;
    }
}
