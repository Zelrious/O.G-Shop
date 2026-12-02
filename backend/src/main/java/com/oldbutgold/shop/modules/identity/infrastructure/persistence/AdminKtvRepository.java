package com.oldbutgold.shop.modules.identity.infrastructure.persistence;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@Repository
public class AdminKtvRepository {

    public record KtvAccountRow(
            Long userId,
            String fullName,
            String email,
            String phoneNumber,
            String status,
            long casesResolvedCount,
            Instant createdAt,
            Instant updatedAt
    ) {}

    public record StatusCounts(long activeCount, long inactiveCount) {}

    private static final String KTV_FILTER_CTE = """
            WITH ktv_users AS (
                SELECT
                    u.user_id,
                    u.full_name,
                    u.email,
                    u.phone_number,
                    u.status,
                    (
                        (SELECT COUNT(*) FROM og_compat.product_moderation_decisions pmd WHERE pmd.reviewer_id = u.user_id)
                        + (SELECT COUNT(*) FROM og_compat.ekyc_decisions ed WHERE ed.reviewed_by = u.user_id)
                        + (SELECT COUNT(*) FROM og_compat.case_decisions cd WHERE cd.reviewed_by = u.user_id)
                    ) AS cases_resolved_count,
                    u.created_at,
                    u.updated_at
                FROM public.users u
                WHERE u.record_type = 'users'
                  AND u.deleted_at IS NULL
                  AND EXISTS (
                      SELECT 1
                      FROM og_compat.user_roles ur
                      JOIN og_compat.roles r ON r.role_id = ur.role_id
                      WHERE ur.user_id = u.user_id
                        AND r.role_name = 'KTV'
                  )
            )
            """;

    private final JdbcTemplate jdbcTemplate;
    private final ObjectMapper objectMapper;

    public AdminKtvRepository(JdbcTemplate jdbcTemplate, ObjectMapper objectMapper) {
        this.jdbcTemplate = jdbcTemplate;
        this.objectMapper = objectMapper;
    }

    public StatusCounts fetchStatusCounts() {
        String sql = KTV_FILTER_CTE + """
                SELECT
                    COALESCE(SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END), 0) AS active_count,
                    COALESCE(SUM(CASE WHEN status <> 'ACTIVE' THEN 1 ELSE 0 END), 0) AS inactive_count
                FROM ktv_users
                """;
        return jdbcTemplate.queryForObject(sql, (rs, rowNum) ->
                new StatusCounts(rs.getLong("active_count"), rs.getLong("inactive_count")));
    }

    public long countFiltered(String statusFilter, String likePattern) {
        List<Object> params = new ArrayList<>();
        String where = buildWhereClause(statusFilter, likePattern, params);
        Long count = jdbcTemplate.queryForObject(
                KTV_FILTER_CTE + "SELECT COUNT(*) FROM ktv_users " + where,
                Long.class,
                params.toArray()
        );
        return count != null ? count : 0L;
    }

    public List<KtvAccountRow> findFilteredPage(String statusFilter, String likePattern, int limit, int offset) {
        List<Object> params = new ArrayList<>();
        String where = buildWhereClause(statusFilter, likePattern, params);
        params.add(limit);
        params.add(offset);

        String sql = KTV_FILTER_CTE + """
                SELECT user_id, full_name, email, phone_number, status, cases_resolved_count, created_at, updated_at
                FROM ktv_users
                """ + where + """
                 ORDER BY created_at DESC, user_id DESC
                LIMIT ? OFFSET ?
                """;
        return jdbcTemplate.query(sql, (rs, rowNum) -> new KtvAccountRow(
                rs.getLong("user_id"),
                rs.getString("full_name"),
                rs.getString("email"),
                rs.getString("phone_number"),
                rs.getString("status"),
                rs.getLong("cases_resolved_count"),
                toInstant(rs.getTimestamp("created_at")),
                toInstant(rs.getTimestamp("updated_at"))
        ), params.toArray());
    }

    public Optional<KtvAccountRow> findKtvById(Long userId) {
        String sql = KTV_FILTER_CTE + """
                SELECT user_id, full_name, email, phone_number, status, cases_resolved_count, created_at, updated_at
                FROM ktv_users
                WHERE user_id = ?
                """;
        List<KtvAccountRow> rows = jdbcTemplate.query(sql, (rs, rowNum) -> new KtvAccountRow(
                rs.getLong("user_id"),
                rs.getString("full_name"),
                rs.getString("email"),
                rs.getString("phone_number"),
                rs.getString("status"),
                rs.getLong("cases_resolved_count"),
                toInstant(rs.getTimestamp("created_at")),
                toInstant(rs.getTimestamp("updated_at"))
        ), userId);
        return rows.stream().findFirst();
    }

    public boolean existsByEmail(String normalizedEmail) {
        Boolean exists = jdbcTemplate.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM public.users WHERE record_type = 'users' AND LOWER(email) = ?)",
                Boolean.class,
                normalizedEmail
        );
        return Boolean.TRUE.equals(exists);
    }

    public boolean existsByPhoneNumberExcluding(String phoneNumber, Long excludeUserId) {
        if (phoneNumber == null || phoneNumber.isBlank()) {
            return false;
        }
        if (excludeUserId == null) {
            Boolean exists = jdbcTemplate.queryForObject(
                    "SELECT EXISTS(SELECT 1 FROM public.users WHERE record_type = 'users' AND phone_number = ?)",
                    Boolean.class,
                    phoneNumber
            );
            return Boolean.TRUE.equals(exists);
        }
        Boolean exists = jdbcTemplate.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM public.users WHERE record_type = 'users' AND phone_number = ? AND user_id <> ?)",
                Boolean.class,
                phoneNumber,
                excludeUserId
        );
        return Boolean.TRUE.equals(exists);
    }

    public Short findKtvRoleId() {
        List<Short> ids = jdbcTemplate.queryForList(
                "SELECT role_id FROM og_compat.roles WHERE role_name = 'KTV'",
                Short.class
        );
        return ids.isEmpty() ? null : ids.getFirst();
    }

    public Long createKtvUser(
            String email,
            String passwordHash,
            String fullName,
            String phoneNumber,
            Short ktvRoleId,
            Long grantedBy,
            Instant now
    ) {
        Timestamp ts = Timestamp.from(now);
        Long userId = jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.users(
                    email, password_hash, full_name, phone_number, status,
                    email_verified_at, identity_workflow, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, 'ACTIVE', ?, 'UC83', ?, ?)
                RETURNING user_id
                """, Long.class, email, passwordHash, fullName, phoneNumber, ts, ts, ts);
        if (userId == null) {
            throw new IllegalStateException("Không thể tạo tài khoản KTV.");
        }
        jdbcTemplate.update("""
                INSERT INTO og_compat.user_roles(user_id, role_id, granted_at, granted_by)
                VALUES (?, ?, ?, ?)
                """, userId, ktvRoleId, ts, grantedBy);
        return userId;
    }

    public int updateKtvProfile(Long userId, String fullName, String phoneNumber, Instant now) {
        return jdbcTemplate.update("""
                UPDATE public.users
                SET full_name = ?,
                    phone_number = ?,
                    updated_at = ?
                WHERE record_type = 'users'
                  AND user_id = ?
                  AND deleted_at IS NULL
                """, fullName, phoneNumber, Timestamp.from(now), userId);
    }

    public int updateKtvStatus(Long userId, String newStatus, boolean invalidateSessions, Instant now) {
        Timestamp ts = Timestamp.from(now);
        int updated = jdbcTemplate.update("""
                UPDATE public.users
                SET status = ?,
                    credential_version = CASE WHEN ? THEN credential_version + 1 ELSE credential_version END,
                    updated_at = ?
                WHERE record_type = 'users'
                  AND user_id = ?
                  AND deleted_at IS NULL
                """, newStatus, invalidateSessions, ts, userId);
        if (updated > 0 && invalidateSessions) {
            revokeAllRefreshSessions(userId, ts);
        }
        return updated;
    }

    public int resetKtvPassword(Long userId, String passwordHash, Instant now) {
        Timestamp ts = Timestamp.from(now);
        int updated = jdbcTemplate.update("""
                UPDATE public.users
                SET password_hash = ?,
                    credential_version = credential_version + 1,
                    updated_at = ?
                WHERE record_type = 'users'
                  AND user_id = ?
                  AND deleted_at IS NULL
                """, passwordHash, ts, userId);
        if (updated > 0) {
            revokeAllRefreshSessions(userId, ts);
        }
        return updated;
    }

    public void recordAudit(
            Long actorId,
            String action,
            Long targetUserId,
            Map<String, Object> oldValues,
            Map<String, Object> newValues,
            Instant now
    ) {
        jdbcTemplate.update("""
                INSERT INTO og_compat.audit_logs(user_id, action, entity_type, entity_id, old_values, new_values, created_at)
                VALUES (?, ?, 'KTV_ACCOUNT', ?, ?::jsonb, ?::jsonb, ?)
                """, actorId, action, targetUserId, toJson(oldValues), toJson(newValues), Timestamp.from(now));
    }

    private void revokeAllRefreshSessions(Long userId, Timestamp now) {
        jdbcTemplate.update("""
                UPDATE og_compat.refresh_sessions
                SET revoked_at = COALESCE(revoked_at, ?)
                WHERE user_id = ?
                  AND revoked_at IS NULL
                """, now, userId);
    }

    private String buildWhereClause(String statusFilter, String likePattern, List<Object> params) {
        List<String> predicates = new ArrayList<>();
        if ("ACTIVE".equals(statusFilter)) {
            predicates.add("status = 'ACTIVE'");
        } else if ("INACTIVE".equals(statusFilter) || "DEACTIVATED".equals(statusFilter)) {
            predicates.add("status <> 'ACTIVE'");
        }
        if (likePattern != null && !likePattern.isBlank()) {
            predicates.add("""
                    (
                        LOWER(full_name) LIKE ? ESCAPE '\\'
                        OR LOWER(email) LIKE ? ESCAPE '\\'
                        OR LOWER(COALESCE(phone_number, '')) LIKE ? ESCAPE '\\'
                        OR CAST(user_id AS VARCHAR) LIKE ? ESCAPE '\\'
                    )
                    """);
            for (int i = 0; i < 4; i++) {
                params.add(likePattern);
            }
        }
        return predicates.isEmpty() ? "" : " WHERE " + String.join(" AND ", predicates) + " ";
    }

    private String toJson(Map<String, Object> map) {
        if (map == null) {
            return "{}";
        }
        try {
            return objectMapper.writeValueAsString(map);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Không thể tuần tự hóa audit log KTV.", e);
        }
    }

    private static Instant toInstant(Timestamp ts) {
        return ts != null ? ts.toInstant() : null;
    }
}
