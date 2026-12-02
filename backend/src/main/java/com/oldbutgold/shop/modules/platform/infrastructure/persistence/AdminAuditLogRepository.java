package com.oldbutgold.shop.modules.platform.infrastructure.persistence;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * Truy vấn chỉ đọc trên og_compat.audit_logs phục vụ UC77 (BR-UC77-01: tuyệt đối không sửa/xóa lịch sử).
 */
@Repository
public class AdminAuditLogRepository {

    public record AuditLogRow(
            Long logId,
            Long actorId,
            String actorName,
            String actorRole,
            String action,
            String entityType,
            Long entityId,
            String oldValuesJson,
            String newValuesJson,
            String requestId,
            Instant createdAt
    ) {}

    private static final String BASE_AUDIT_CTE = """
            WITH enriched_logs AS (
                SELECT
                    al.log_id,
                    al.user_id AS actor_id,
                    COALESCE(u.full_name, CASE WHEN al.user_id IS NULL THEN 'Hệ thống tự động' ELSE 'Tài khoản #' || CAST(al.user_id AS VARCHAR) END) AS actor_name,
                    CASE
                        WHEN al.user_id IS NULL THEN 'SYSTEM'
                        WHEN EXISTS (
                            SELECT 1 FROM og_compat.user_roles ur
                            JOIN og_compat.roles r ON r.role_id = ur.role_id
                            WHERE ur.user_id = al.user_id AND r.role_name = 'ADMIN'
                        ) THEN 'ADMIN'
                        WHEN EXISTS (
                            SELECT 1 FROM og_compat.user_roles ur
                            JOIN og_compat.roles r ON r.role_id = ur.role_id
                            WHERE ur.user_id = al.user_id AND r.role_name = 'KTV'
                        ) THEN 'KTV'
                        ELSE 'USER'
                    END AS actor_role,
                    al.action,
                    al.entity_type,
                    al.entity_id,
                    CAST(al.old_values AS TEXT) AS old_values_json,
                    CAST(al.new_values AS TEXT) AS new_values_json,
                    al.request_id,
                    al.created_at
                FROM og_compat.audit_logs al
                LEFT JOIN og_compat.users u ON u.user_id = al.user_id
            )
            """;

    private final JdbcTemplate jdbcTemplate;

    public AdminAuditLogRepository(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    public long countFiltered(String actorRole, String entityType, String likePattern, Instant from, Instant to) {
        List<Object> params = new ArrayList<>();
        String where = buildWhereClause(actorRole, entityType, likePattern, from, to, params);
        Long count = jdbcTemplate.queryForObject(
                BASE_AUDIT_CTE + "SELECT COUNT(*) FROM enriched_logs " + where,
                Long.class,
                params.toArray()
        );
        return count != null ? count : 0L;
    }

    public List<AuditLogRow> findFilteredPage(
            String actorRole,
            String entityType,
            String likePattern,
            Instant from,
            Instant to,
            int limit,
            int offset
    ) {
        List<Object> params = new ArrayList<>();
        String where = buildWhereClause(actorRole, entityType, likePattern, from, to, params);
        params.add(limit);
        params.add(offset);

        String sql = BASE_AUDIT_CTE + """
                SELECT
                    log_id, actor_id, actor_name, actor_role,
                    action, entity_type, entity_id,
                    old_values_json, new_values_json, request_id, created_at
                FROM enriched_logs
                """ + where + """
                 ORDER BY created_at DESC, log_id DESC
                LIMIT ? OFFSET ?
                """;
        return jdbcTemplate.query(sql, (rs, rowNum) -> new AuditLogRow(
                rs.getLong("log_id"),
                rs.getObject("actor_id", Long.class),
                rs.getString("actor_name"),
                rs.getString("actor_role"),
                rs.getString("action"),
                rs.getString("entity_type"),
                rs.getObject("entity_id", Long.class),
                rs.getString("old_values_json"),
                rs.getString("new_values_json"),
                rs.getString("request_id"),
                toInstant(rs.getTimestamp("created_at"))
        ), params.toArray());
    }

    private String buildWhereClause(
            String actorRole,
            String entityType,
            String likePattern,
            Instant from,
            Instant to,
            List<Object> params
    ) {
        List<String> predicates = new ArrayList<>();
        if (actorRole != null && !actorRole.isBlank() && !"ALL".equals(actorRole)) {
            predicates.add("actor_role = ?");
            params.add(actorRole);
        }
        if (entityType != null && !entityType.isBlank() && !"ALL".equals(entityType)) {
            predicates.add("UPPER(entity_type) = ?");
            params.add(entityType);
        }
        if (from != null) {
            predicates.add("created_at >= ?");
            params.add(Timestamp.from(from));
        }
        if (to != null) {
            predicates.add("created_at <= ?");
            params.add(Timestamp.from(to));
        }
        if (likePattern != null && !likePattern.isBlank()) {
            predicates.add("""
                    (
                        LOWER(actor_name) LIKE ? ESCAPE '\\'
                        OR LOWER(action) LIKE ? ESCAPE '\\'
                        OR LOWER(entity_type) LIKE ? ESCAPE '\\'
                        OR LOWER(COALESCE(CAST(entity_id AS VARCHAR), '')) LIKE ? ESCAPE '\\'
                        OR LOWER(CAST(log_id AS VARCHAR)) LIKE ? ESCAPE '\\'
                    )
                    """);
            for (int i = 0; i < 5; i++) {
                params.add(likePattern);
            }
        }
        return predicates.isEmpty() ? "" : " WHERE " + String.join(" AND ", predicates) + " ";
    }

    private static Instant toInstant(Timestamp ts) {
        return ts != null ? ts.toInstant() : null;
    }
}
