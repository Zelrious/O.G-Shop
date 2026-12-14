package com.oldbutgold.shop.modules.communication.infrastructure.persistence;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.communication.api.ChatModerationDtos.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;

@Repository
public class ChatModerationRepository {

    private final JdbcTemplate jdbc;
    private final ObjectMapper json = new ObjectMapper();
    private volatile boolean reportsTableReady;

    public ChatModerationRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
        ensureReportsTableExists();
    }

    private void ensureReportsTableExists() {
        if (reportsTableReady) {
            return;
        }
        synchronized (this) {
            if (reportsTableReady) {
                return;
            }
            try {
                Integer colCount = jdbc.queryForObject("""
                    SELECT COUNT(*)
                    FROM information_schema.columns
                    WHERE table_schema = 'public'
                      AND table_name = 'chat_moderation_reports'
                      AND column_name = 'flagged_message_id'
                    """, Integer.class);
                if (colCount != null && colCount > 0) {
                    reportsTableReady = true;
                    return;
                }
            } catch (Exception ignored) {}
            try {
                jdbc.execute("""
                    CREATE TABLE IF NOT EXISTS public.chat_moderation_reports (
                      report_id BIGSERIAL PRIMARY KEY,
                      conversation_id BIGINT NOT NULL,
                      offender_id BIGINT NOT NULL,
                      reporter_id BIGINT NULL,
                      flagged_message_id BIGINT NULL,
                      violation_type VARCHAR(64) NOT NULL,
                      severity_level VARCHAR(32) NOT NULL DEFAULT 'MEDIUM',
                      status VARCHAR(32) NOT NULL DEFAULT 'PENDING',
                      flagged_content TEXT NOT NULL,
                      context_snippet TEXT NOT NULL,
                      decision_action VARCHAR(64) NULL,
                      reputation_penalty INT NOT NULL DEFAULT 0,
                      decision_note TEXT NULL,
                      resolved_by BIGINT NULL,
                      resolved_at TIMESTAMP WITH TIME ZONE NULL,
                      created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
                    )
                    """);
            } catch (Exception ignored) {}
            try {
                jdbc.execute("ALTER TABLE public.chat_moderation_reports ADD COLUMN IF NOT EXISTS flagged_message_id BIGINT NULL");
            } catch (Exception ignored) {}
            reportsTableReady = true;
        }
    }

    public List<ReportSummaryDto> searchReports(String status, String severity, String type, int page, int size) {
        return searchReports(null, status, severity, type, null, null, page, size);
    }

    public List<ReportSummaryDto> searchReports(String query, String status, String severity, String type,
                                                Boolean hasPenalty, Integer minViolationScore, int page, int size) {
        StringBuilder sql = new StringBuilder("""
            SELECT
                MAX(r.report_id) AS report_id,
                r.conversation_id,
                MAX(r.flagged_message_id) AS flagged_message_id,
                r.offender_id,
                u.full_name AS offender_name,
                u.email AS offender_email,
                MAX(r.reporter_id) AS reporter_id,
                MAX(r.violation_type) AS violation_type,
                CASE
                  WHEN MIN(CASE r.severity_level WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MEDIUM' THEN 3 ELSE 4 END) = 1 THEN 'CRITICAL'
                  WHEN MIN(CASE r.severity_level WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MEDIUM' THEN 3 ELSE 4 END) = 2 THEN 'HIGH'
                  WHEN MIN(CASE r.severity_level WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MEDIUM' THEN 3 ELSE 4 END) = 3 THEN 'MEDIUM'
                  ELSE 'LOW'
                END AS severity_level,
                CASE
                  WHEN MIN(CASE r.status WHEN 'PENDING' THEN 1 WHEN 'RESOLVED' THEN 2 ELSE 3 END) = 1 THEN 'PENDING'
                  WHEN MIN(CASE r.status WHEN 'PENDING' THEN 1 WHEN 'RESOLVED' THEN 2 ELSE 3 END) = 2 THEN 'RESOLVED'
                  ELSE 'DISMISSED'
                END AS status,
                MAX(r.flagged_content) AS flagged_content,
                MAX(r.created_at) AS created_at,
                COUNT(CASE WHEN r.status = 'PENDING' THEN 1 ELSE NULL END) AS pending_violation_count
            FROM public.chat_moderation_reports r
            LEFT JOIN public.users u ON u.user_id = r.offender_id
            WHERE 1=1
            """);

        List<Object> params = new ArrayList<>();
        appendFilters(sql, params, query, status, severity, type, hasPenalty, minViolationScore);

        sql.append("""
             GROUP BY r.conversation_id, r.offender_id, u.full_name, u.email
             ORDER BY CASE
                        WHEN MIN(CASE r.severity_level WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MEDIUM' THEN 3 ELSE 4 END) = 1 THEN 1
                        WHEN MIN(CASE r.severity_level WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MEDIUM' THEN 3 ELSE 4 END) = 2 THEN 2
                        WHEN MIN(CASE r.severity_level WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MEDIUM' THEN 3 ELSE 4 END) = 3 THEN 3
                        ELSE 4
                      END ASC,
                      MAX(r.created_at) DESC
             LIMIT ? OFFSET ?
            """);
        params.add(size);
        params.add((long) page * size);

        return jdbc.query(sql.toString(), (rs, n) -> new ReportSummaryDto(
            rs.getLong("report_id"),
            rs.getLong("conversation_id"),
            rs.getObject("flagged_message_id", Long.class),
            rs.getLong("offender_id"),
            rs.getString("offender_name") != null ? rs.getString("offender_name") : "Người dùng #" + rs.getLong("offender_id"),
            rs.getString("offender_email") != null ? rs.getString("offender_email") : "N/A",
            rs.getObject("reporter_id", Long.class),
            rs.getString("violation_type"),
            rs.getString("severity_level"),
            rs.getString("status"),
            rs.getString("flagged_content"),
            instant(rs, "created_at"),
            rs.getInt("pending_violation_count")
        ), params.toArray());
    }

    public long countReports(String status, String severity, String type) {
        return countReports(null, status, severity, type, null, null);
    }

    public long countReports(String query, String status, String severity, String type,
                             Boolean hasPenalty, Integer minViolationScore) {
        StringBuilder sql = new StringBuilder("""
            SELECT count(DISTINCT r.conversation_id)
            FROM public.chat_moderation_reports r
            LEFT JOIN public.users u ON u.user_id = r.offender_id
            WHERE 1=1
            """);
        List<Object> params = new ArrayList<>();
        appendFilters(sql, params, query, status, severity, type, hasPenalty, minViolationScore);
        Long count = jdbc.queryForObject(sql.toString(), Long.class, params.toArray());
        return count != null ? count : 0L;
    }

    private void appendFilters(StringBuilder sql, List<Object> params, String query, String status,
                               String severity, String type, Boolean hasPenalty, Integer minViolationScore) {
        if (query != null && !query.isBlank()) {
            String wildcard = "%" + com.oldbutgold.shop.shared.persistence.SqlLikePatterns.escape(query.trim()) + "%";
            sql.append(" AND (u.full_name ILIKE ? OR u.email ILIKE ? OR r.flagged_content ILIKE ?)");
            params.add(wildcard);
            params.add(wildcard);
            params.add(wildcard);
        }
        if (status != null && !status.isBlank() && !"ALL".equalsIgnoreCase(status)) {
            sql.append(" AND r.status = ?");
            params.add(status.toUpperCase(Locale.ROOT));
        }
        if (severity != null && !severity.isBlank() && !"ALL".equalsIgnoreCase(severity)) {
            sql.append(" AND r.severity_level = ?");
            params.add(severity.toUpperCase(Locale.ROOT));
        }
        if (type != null && !type.isBlank() && !"ALL".equalsIgnoreCase(type)) {
            sql.append(" AND r.violation_type = ?");
            params.add(type);
        }
        if (Boolean.TRUE.equals(hasPenalty)) {
            sql.append(" AND (r.reputation_penalty > 0 OR r.decision_action IN ('WARN', 'RESTRICT_CHAT', 'LOCK_ACCOUNT'))");
        } else if (Boolean.FALSE.equals(hasPenalty)) {
            sql.append(" AND (r.reputation_penalty = 0 AND (r.decision_action IS NULL OR r.decision_action = 'DISMISS'))");
        }
        if (minViolationScore != null && minViolationScore > 0) {
            sql.append(" AND COALESCE(u.chat_violation_score, 0) >= ?");
            params.add(minViolationScore);
        }
    }

    public int countPendingReports() {
        try {
            Integer count = jdbc.queryForObject("SELECT count(DISTINCT conversation_id) FROM public.chat_moderation_reports WHERE status = 'PENDING'", Integer.class);
            return count != null ? count : 0;
        } catch (Exception e) {
            return 0;
        }
    }

    public Optional<ReportDetailDto> findReportById(long reportId) {
        String sql = """
            SELECT r.report_id, r.conversation_id, r.flagged_message_id, r.offender_id,
                   u.full_name AS offender_name, u.email AS offender_email,
                   COALESCE(u.chat_violation_score, 0) AS violation_score,
                   u.chat_restricted_until,
                   r.reporter_id, r.violation_type, r.severity_level, r.status, r.flagged_content, r.context_snippet,
                   r.decision_action, r.reputation_penalty, r.decision_note, r.resolved_by,
                   res.full_name AS resolver_name, r.resolved_at, r.created_at
            FROM public.chat_moderation_reports r
            LEFT JOIN public.users u ON u.user_id = r.offender_id
            LEFT JOIN public.users res ON res.user_id = r.resolved_by
            WHERE r.report_id = ?
            """;

        return jdbc.query(sql, (rs, n) -> {
            long offenderId = rs.getLong("offender_id");
            long conversationId = rs.getLong("conversation_id");
            String flaggedContent = rs.getString("flagged_content");
            // Privacy guard (TASK-0126): do NOT expose surrounding unflagged normal messages in contextSnippet
            String unmaskedSnippet = "[]";
            int reputation = getOffenderReputation(offenderId);
            return new ReportDetailDto(
                rs.getLong("report_id"),
                conversationId,
                rs.getObject("flagged_message_id", Long.class),
                offenderId,
                rs.getString("offender_name") != null ? rs.getString("offender_name") : "Người dùng #" + offenderId,
                rs.getString("offender_email") != null ? rs.getString("offender_email") : "N/A",
                rs.getInt("violation_score"),
                reputation,
                instant(rs, "chat_restricted_until"),
                rs.getObject("reporter_id", Long.class),
                rs.getString("violation_type"),
                rs.getString("severity_level"),
                rs.getString("status"),
                flaggedContent,
                unmaskedSnippet,
                rs.getString("decision_action"),
                rs.getInt("reputation_penalty"),
                rs.getString("decision_note"),
                rs.getObject("resolved_by", Long.class),
                rs.getString("resolver_name"),
                instant(rs, "resolved_at"),
                instant(rs, "created_at")
            );
        }, reportId).stream().findFirst();
    }

    private String unmaskContextSnippet(long conversationId, long offenderId, String flaggedContent, String contextSnippet) {
        if (contextSnippet == null || !contextSnippet.contains("***")) {
            return contextSnippet;
        }
        try {
            Map<String, String> unmaskMap = new HashMap<>();
            var logRows = jdbc.query(
                "SELECT original_content, masked_content FROM public.chat_moderation_logs WHERE conversation_id = ? ORDER BY log_id DESC LIMIT 20",
                (rs, i) -> Map.entry(rs.getString("masked_content"), rs.getString("original_content")),
                conversationId
            );
            for (var entry : logRows) {
                if (entry.getKey() != null && entry.getValue() != null) {
                    unmaskMap.putIfAbsent(entry.getKey(), entry.getValue());
                }
            }

            try {
                var metaRows = jdbc.query(
                    "SELECT content, media_metadata->>'rawContent' as raw_content FROM og_compat.messages WHERE conversation_id = ? AND media_metadata->>'rawContent' IS NOT NULL",
                    (rs, i) -> Map.entry(rs.getString("content"), rs.getString("raw_content")),
                    conversationId
                );
                for (var entry : metaRows) {
                    if (entry.getKey() != null && entry.getValue() != null) {
                        unmaskMap.putIfAbsent(entry.getKey(), entry.getValue());
                    }
                }
            } catch (Exception ignored) {}

            String result = contextSnippet;
            for (var entry : unmaskMap.entrySet()) {
                if (entry.getKey() != null && !entry.getKey().isBlank()) {
                    result = result.replace("\"" + entry.getKey() + "\"", "\"" + entry.getValue().replace("\"", "\\\"") + "\"");
                }
            }
            if (result.contains("\"***\"") && flaggedContent != null && !flaggedContent.isBlank()) {
                result = result.replace("\"***\"", "\"" + flaggedContent.replace("\"", "\\\"") + "\"");
            }
            return result;
        } catch (Exception e) {
            return contextSnippet;
        }
    }

    public int getOffenderReputation(long userId) {
        try {
            Integer penalties = jdbc.queryForObject(
                "SELECT COALESCE(sum(points_delta), 0) FROM og_compat.penalty_ledger WHERE user_id = ?",
                Integer.class, userId
            );
            return Math.max(0, 100 - (penalties != null ? penalties : 0));
        } catch (Exception e) {
            try {
                Integer penalties = jdbc.queryForObject(
                    "SELECT COALESCE(sum(points_delta), 0) FROM public.penalty_ledger WHERE user_id = ?",
                    Integer.class, userId
                );
                return Math.max(0, 100 - (penalties != null ? penalties : 0));
            } catch (Exception ex) {
                return 100;
            }
        }
    }

    public boolean isActiveKtv(long userId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS(
                SELECT 1 FROM public.users u
                WHERE u.record_type = 'users'
                  AND u.user_id = ?
                  AND u.deleted_at IS NULL
                  AND u.status = 'ACTIVE'
                  AND COALESCE(u.governance_state, 'ACTIVE') = 'ACTIVE'
                  AND public.og_has_role(u.user_id, 'KTV')
            )
            """, Boolean.class, userId));
    }

    public void lockConversation(long conversationId) {
        jdbc.query(
            "SELECT conversation_id FROM public.conversations WHERE record_type = 'conversations' AND conversation_id = ? FOR UPDATE",
            (rs, n) -> rs.getLong(1),
            conversationId
        );
    }

    public Optional<Long> findReportConversationId(long reportId) {
        return jdbc.query(
            "SELECT conversation_id FROM public.chat_moderation_reports WHERE report_id = ?",
            (rs, n) -> rs.getLong(1),
            reportId
        ).stream().findFirst();
    }

    public record LockedReportSummary(
        long reportId,
        long conversationId,
        long offenderId,
        Long flaggedMessageId,
        String status,
        String decisionAction,
        int reputationPenalty,
        String decisionNote,
        Long resolvedBy,
        Instant resolvedAt
    ) {
        public LockedReportSummary(long reportId, long conversationId, long offenderId, Long flaggedMessageId, String status) {
            this(reportId, conversationId, offenderId, flaggedMessageId, status, null, 0, null, null, null);
        }
    }

    public record LegacyIncidentAnomaly(
        long conversationId,
        long offenderId,
        long flaggedMessageId,
        String anomalyType,
        List<Long> reportIds,
        int decidedCount,
        int totalReputationPenalty
    ) {}

    private LockedReportSummary mapLockedSummary(ResultSet rs, int n) throws SQLException {
        return new LockedReportSummary(
            rs.getLong("report_id"),
            rs.getLong("conversation_id"),
            rs.getLong("offender_id"),
            rs.getObject("flagged_message_id", Long.class),
            rs.getString("status"),
            rs.getString("decision_action"),
            rs.getInt("reputation_penalty"),
            rs.getString("decision_note"),
            rs.getObject("resolved_by", Long.class),
            instant(rs, "resolved_at")
        );
    }

    public List<LockedReportSummary> findReportsByIdsForUpdate(List<Long> reportIds) {
        if (reportIds == null || reportIds.isEmpty()) return List.of();
        String inSql = String.join(",", Collections.nCopies(reportIds.size(), "?"));
        return jdbc.query(
            "SELECT report_id, conversation_id, offender_id, flagged_message_id, status, "
                + "decision_action, reputation_penalty, decision_note, resolved_by, resolved_at "
                + "FROM public.chat_moderation_reports WHERE report_id IN (" + inSql + ") ORDER BY report_id ASC FOR UPDATE",
            this::mapLockedSummary,
            reportIds.toArray()
        );
    }

    public List<LockedReportSummary> findReportsByMessageIdsForUpdate(List<Long> messageIds) {
        if (messageIds == null || messageIds.isEmpty()) return List.of();
        String inSql = String.join(",", Collections.nCopies(messageIds.size(), "?"));
        return jdbc.query(
            "SELECT report_id, conversation_id, offender_id, flagged_message_id, status, "
                + "decision_action, reputation_penalty, decision_note, resolved_by, resolved_at "
                + "FROM public.chat_moderation_reports WHERE flagged_message_id IN (" + inSql + ") ORDER BY report_id ASC FOR UPDATE",
            this::mapLockedSummary,
            messageIds.toArray()
        );
    }

    public List<LockedReportSummary> findReportsByIncidentForUpdate(long conversationId, long offenderId, long flaggedMessageId) {
        ensureReportsTableExists();
        return jdbc.query("""
            SELECT report_id, conversation_id, offender_id, flagged_message_id, status,
                   decision_action, reputation_penalty, decision_note, resolved_by, resolved_at
            FROM public.chat_moderation_reports
            WHERE conversation_id = ?
              AND offender_id = ?
              AND flagged_message_id = ?
            ORDER BY report_id ASC
            FOR UPDATE
            """,
            this::mapLockedSummary,
            conversationId, offenderId, flaggedMessageId
        );
    }

    public List<LockedReportSummary> findReportsByIncident(long conversationId, long offenderId, long flaggedMessageId) {
        ensureReportsTableExists();
        return jdbc.query("""
            SELECT report_id, conversation_id, offender_id, flagged_message_id, status,
                   decision_action, reputation_penalty, decision_note, resolved_by, resolved_at
            FROM public.chat_moderation_reports
            WHERE conversation_id = ?
              AND offender_id = ?
              AND flagged_message_id = ?
            ORDER BY report_id ASC
            """,
            this::mapLockedSummary,
            conversationId, offenderId, flaggedMessageId
        );
    }

    public int syncPendingReportsFromDecision(List<Long> pendingReportIds, String targetStatus, String decisionAction,
                                              String decisionNote, Long resolvedBy, Instant resolvedAt) {
        if (pendingReportIds == null || pendingReportIds.isEmpty()) return 0;
        ensureReportsTableExists();
        int synced = 0;
        for (Long rId : pendingReportIds) {
            if (rId == null) continue;
            synced += jdbc.update("""
                UPDATE public.chat_moderation_reports
                SET status = ?,
                    decision_action = ?,
                    reputation_penalty = 0,
                    decision_note = ?,
                    resolved_by = ?,
                    resolved_at = ?
                WHERE report_id = ? AND status = 'PENDING'
                """,
                targetStatus,
                decisionAction,
                decisionNote,
                resolvedBy,
                resolvedAt != null ? Timestamp.from(resolvedAt) : null,
                rId
            );
        }
        return synced;
    }

    public String findResolverName(Long userId) {
        if (userId == null) return null;
        return jdbc.query(
            "SELECT full_name FROM public.users WHERE user_id = ?",
            (rs, n) -> rs.getString("full_name"),
            userId
        ).stream().findFirst().orElse(null);
    }

    public List<LegacyIncidentAnomaly> findLegacyIncidentAnomalies() {
        ensureReportsTableExists();
        List<LockedReportSummary> allDecidedWithMessage = jdbc.query("""
            SELECT report_id, conversation_id, offender_id, flagged_message_id, status,
                   decision_action, reputation_penalty, decision_note, resolved_by, resolved_at
            FROM public.chat_moderation_reports
            WHERE flagged_message_id IS NOT NULL
              AND status <> 'PENDING'
            ORDER BY conversation_id ASC, offender_id ASC, flagged_message_id ASC, report_id ASC
            """,
            this::mapLockedSummary
        );

        Map<String, List<LockedReportSummary>> grouped = new LinkedHashMap<>();
        for (var r : allDecidedWithMessage) {
            String key = r.conversationId() + ":" + r.offenderId() + ":" + r.flaggedMessageId();
            grouped.computeIfAbsent(key, k -> new ArrayList<>()).add(r);
        }

        List<LegacyIncidentAnomaly> anomalies = new ArrayList<>();
        for (var group : grouped.values()) {
            if (group.size() <= 1) continue;
            Set<String> distinctDecisions = new LinkedHashSet<>();
            int penalizedCount = 0;
            int totalPenalty = 0;
            List<Long> ids = new ArrayList<>();
            for (var r : group) {
                ids.add(r.reportId());
                distinctDecisions.add(Objects.toString(r.status(), "") + "|" + Objects.toString(r.decisionAction(), ""));
                if ("RESOLVED".equals(r.status()) && r.reputationPenalty() > 0) {
                    penalizedCount++;
                    totalPenalty += r.reputationPenalty();
                }
            }
            if (distinctDecisions.size() > 1) {
                var first = group.getFirst();
                anomalies.add(new LegacyIncidentAnomaly(
                    first.conversationId(), first.offenderId(), first.flaggedMessageId(),
                    "CONFLICTING_DECISIONS", ids, group.size(), totalPenalty
                ));
            } else if (penalizedCount > 1) {
                var first = group.getFirst();
                anomalies.add(new LegacyIncidentAnomaly(
                    first.conversationId(), first.offenderId(), first.flaggedMessageId(),
                    "MULTIPLE_SANCTIONS", ids, group.size(), totalPenalty
                ));
            }
        }
        return anomalies;
    }

    public List<LockedReportSummary> findPendingReportsByConversationForUpdate(long conversationId) {
        return jdbc.query(
            "SELECT report_id, conversation_id, offender_id, flagged_message_id, status, "
                + "decision_action, reputation_penalty, decision_note, resolved_by, resolved_at "
                + "FROM public.chat_moderation_reports WHERE conversation_id = ? AND status = 'PENDING' ORDER BY report_id ASC FOR UPDATE",
            this::mapLockedSummary,
            conversationId
        );
    }

    public record MessageOwnerInfo(long messageId, long conversationId, long senderId) {}

    public List<MessageOwnerInfo> findMessagesByIds(List<Long> messageIds) {
        if (messageIds == null || messageIds.isEmpty()) return List.of();
        String inSql = String.join(",", Collections.nCopies(messageIds.size(), "?"));
        return jdbc.query(
            "SELECT message_id, conversation_id, sender_id FROM og_compat.messages WHERE message_id IN (" + inSql + ") ORDER BY message_id ASC",
            (rs, n) -> new MessageOwnerInfo(
                rs.getLong("message_id"),
                rs.getLong("conversation_id"),
                rs.getLong("sender_id")
            ),
            messageIds.toArray()
        );
    }
    public Optional<ReportDetailDto> findReportForUpdate(long reportId) {
        List<Long> locked = jdbc.query(
            "SELECT report_id FROM public.chat_moderation_reports WHERE report_id = ? FOR UPDATE",
            (rs, n) -> rs.getLong(1),
            reportId
        );
        if (locked.isEmpty()) {
            return Optional.empty();
        }
        return findReportById(reportId);
    }

    /**
     * Đồng bộ trạng thái quét ảnh theo quyết định KTV (TASK-0150, sửa review PR #54).
     * Quyết định của KTV là cuối cùng, kể cả khi agent chưa quét xong ({@code PENDING}):
     * <ul>
     *   <li>Xác nhận vi phạm: ảnh đang chờ hoặc đã giao (PENDING/CLEAN/REVIEW/UNSCANNED/RELEASED) → {@code BLOCKED}.</li>
     *   <li>Bác nghi vấn: ảnh đang chờ hoặc bị chặn (PENDING/BLOCKED) → {@code RELEASED}.</li>
     * </ul>
     * Ghi {@code decidedBy/decidedAt}, lưu {@code previousStatus} (để tính thời điểm ảnh hiện ra cho người nhận) và bỏ
     * {@code claimedAtMs}; worker đang quét sẽ thấy ảnh không còn PENDING và bỏ kết quả agent.
     * Ảnh không có trạng thái quét (gửi khi tắt tính năng) không bị đổi.
     */
    public int syncImageScanAfterDecision(long messageId, boolean dismissed, long ktvUserId, Instant now) {
        String target = dismissed ? "RELEASED" : "BLOCKED";
        String from = dismissed ? "('BLOCKED','PENDING')" : "('PENDING','CLEAN','REVIEW','UNSCANNED','RELEASED')";
        return jdbc.update("""
            UPDATE public.messages
               SET media_metadata = jsonb_set(media_metadata, '{scan}',
                     ((media_metadata->'scan') - 'claimedAtMs') || jsonb_build_object('status', ?::text, 'decidedBy', ?::bigint,
                       'decidedAt', ?::text, 'previousStatus', media_metadata->'scan'->>'status')
                     -- Ảnh hiện lại: đóng giờ DB khi đang giữ khóa hội thoại (xem ChatRepository.readSnapshot).
                     || CASE WHEN ?::text = 'RELEASED' THEN jsonb_build_object('visibleAt', clock_timestamp()::text) ELSE '{}'::jsonb END, true)
             WHERE record_type = 'messages' AND message_id = ? AND message_type = 'IMAGE'
               AND media_metadata->'scan'->>'status' IN """ + from,
            target, ktvUserId, now.toString(), target, messageId);
    }

    public int applyDecision(long reportId, String action, int reputationPenalty, String decisionNote, long ktvUserId, Instant now) {
        String newStatus = "DISMISS".equalsIgnoreCase(action) ? "DISMISSED" : "RESOLVED";
        return jdbc.update("""
            UPDATE public.chat_moderation_reports
            SET status = ?, decision_action = ?, reputation_penalty = ?, decision_note = ?, resolved_by = ?, resolved_at = ?
            WHERE report_id = ? AND status = 'PENDING'
            """, newStatus, action, reputationPenalty, decisionNote, ktvUserId, Timestamp.from(now), reportId);
    }

    public void incrementConfirmedViolationScore(long offenderId) {
        jdbc.update("UPDATE public.users SET chat_violation_score = COALESCE(chat_violation_score, 0) + 1 WHERE user_id = ?", offenderId);
    }

    public void applyPenalty(long offenderId, int pointsDelta, String reason, long ktvUserId) {
        if (pointsDelta <= 0) return;
        UUID entryId = UUID.randomUUID();
        String safeReason = (reason != null && !reason.isBlank()) ? reason : "KTV xử phạt vi phạm tin nhắn (UC56/UC74)";
        Long policyId = ensureDefaultPenaltyPolicy(ktvUserId);
        Long ledgerReportId = jdbc.queryForObject("""
            INSERT INTO og_compat.reports(reporter_id, reported_user_id, reason, description, status, resolution_note, resolved_by, resolved_at)
            VALUES(?, ?, 'OTHER', ?, 'RESOLVED', ?, ?, clock_timestamp())
            RETURNING report_id
            """, Long.class, ktvUserId, offenderId, safeReason, safeReason, ktvUserId);
        jdbc.update("""
            INSERT INTO og_compat.penalty_ledger(entry_id, user_id, report_id, policy_id, points_delta, reason, decided_by, created_at, command_key)
            VALUES(?, ?, ?, ?, ?, ?, ?, clock_timestamp(), ?)
            """, entryId, offenderId, ledgerReportId, policyId, pointsDelta, safeReason, ktvUserId, "chat-moderation-penalty:" + entryId);
    }

    private Long ensureDefaultPenaltyPolicy(long actorId) {
        List<Long> existing = jdbc.query(
            "SELECT policy_id FROM og_compat.penalty_policies ORDER BY policy_id ASC LIMIT 1",
            (rs, n) -> rs.getLong(1)
        );
        if (!existing.isEmpty()) {
            return existing.getFirst();
        }
        return jdbc.queryForObject("""
            INSERT INTO og_compat.penalty_policies(policy_code, thresholds, created_by, created_at)
            VALUES('CHAT_MODERATION_DEFAULT', '[]'::jsonb, ?, clock_timestamp())
            RETURNING policy_id
            """, Long.class, actorId);
    }

    public void restrictChat(long offenderId, Instant until) {
        jdbc.update("UPDATE public.users SET chat_restricted_until = ? WHERE user_id = ?",
            until == null ? null : Timestamp.from(until), offenderId);
    }

    public void lockAccount(long offenderId, Instant until) {
        jdbc.update("UPDATE public.users SET status = 'LOCKED', chat_restricted_until = ? WHERE user_id = ?",
            until == null ? null : Timestamp.from(until), offenderId);
    }

    // =========================================================================
    // Privacy-Restricted Flagged/Reported Messages Stream for KTV (TASK-0126)
    // Only returns messages flagged by the system OR actively reported by users.
    // Normal private messages in the conversation are NEVER returned to KTV.
    // =========================================================================
    public boolean isMessageReportedOrFlagged(long messageId) {
        try {
            Boolean exists = jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM public.chat_moderation_reports WHERE flagged_message_id = ?)",
                Boolean.class, messageId
            );
            return Boolean.TRUE.equals(exists);
        } catch (Exception e) {
            return false;
        }
    }

    public ConversationChunkResponse getConversationChunkForKtv(long conversationId, Long aroundMessageId,
                                                                Long before, Long after, int size) {
        int limit = Math.max(10, Math.min(100, size <= 0 ? 60 : size));

        // 1. Build log unmask lookup map (scoped to flagged messages in this conversation)
        Map<String, String> logUnmasks = new HashMap<>();
        try {
            var logRows = jdbc.query(
                "SELECT original_content, masked_content FROM public.chat_moderation_logs WHERE conversation_id = ? ORDER BY log_id DESC LIMIT 50",
                (rs, i) -> Map.entry(rs.getString("masked_content"), rs.getString("original_content")),
                conversationId
            );
            for (var entry : logRows) {
                if (entry.getKey() != null && entry.getValue() != null) {
                    logUnmasks.putIfAbsent(entry.getKey(), entry.getValue());
                }
            }
        } catch (Exception ignored) {}

        // 2. INNER JOIN chat_moderation_reports so ONLY system-flagged or user-reported messages are visible to KTV
        List<KtvMessageItemDto> messages = queryMessageBatch(
            "SELECT m.*, u.full_name, u.avatar_url, r.report_id, r.violation_type, r.severity_level, r.status AS report_status, r.reporter_id " +
            "FROM og_compat.messages m " +
            "INNER JOIN (" +
            "  SELECT flagged_message_id, MAX(report_id) AS report_id, MAX(violation_type) AS violation_type, " +
            "         MAX(severity_level) AS severity_level, MAX(reporter_id) AS reporter_id, " +
            "         CASE WHEN MIN(CASE status WHEN 'RESOLVED' THEN 1 WHEN 'DISMISSED' THEN 2 ELSE 3 END) = 1 THEN 'RESOLVED' " +
            "              WHEN MIN(CASE status WHEN 'RESOLVED' THEN 1 WHEN 'DISMISSED' THEN 2 ELSE 3 END) = 2 THEN 'DISMISSED' " +
            "              ELSE 'PENDING' END AS status " +
            "  FROM public.chat_moderation_reports " +
            "  WHERE conversation_id = ? AND flagged_message_id IS NOT NULL " +
            "  GROUP BY flagged_message_id" +
            ") r ON r.flagged_message_id = m.message_id " +
            "LEFT JOIN public.users u ON u.user_id = m.sender_id " +
            "WHERE m.conversation_id = ? AND m.deleted_at IS NULL " +
            "ORDER BY m.message_id ASC LIMIT ?",
            logUnmasks, conversationId, conversationId, limit
        );

        if (messages.isEmpty()) {
            return new ConversationChunkResponse(conversationId, List.of(), false, false, null, null, aroundMessageId);
        }

        long minId = messages.getFirst().messageId();
        long maxId = messages.getLast().messageId();

        // Privacy enforcement: never expose older/newer private transcript pagination
        return new ConversationChunkResponse(conversationId, messages, false, false, minId, maxId, aroundMessageId);
    }

    private List<KtvMessageItemDto> queryMessageBatch(String sql, Map<String, String> logUnmasks, Object... params) {
        return jdbc.query(sql, (rs, n) -> {
            long msgId = rs.getLong("message_id");
            long convId = rs.getLong("conversation_id");
            long senderId = rs.getLong("sender_id");
            String senderName = rs.getString("full_name") != null ? rs.getString("full_name") : "Người dùng #" + senderId;
            String senderAvatar = rs.getString("avatar_url");
            String type = rs.getString("message_type");
            String storedContent = rs.getString("content");
            String mediaMetadataStr = rs.getString("media_metadata");

            String rawContent = null;
            String metaViolationType = null;
            String metaSeverityLevel = null;
            String metaModerationStatus = null;
            if (mediaMetadataStr != null && !mediaMetadataStr.isBlank()) {
                try {
                    Map<String, Object> meta = json.readValue(mediaMetadataStr, new TypeReference<>() {});
                    if (meta.containsKey("rawContent")) {
                        rawContent = Objects.toString(meta.get("rawContent"), null);
                    }
                    if (meta.containsKey("violationType")) {
                        metaViolationType = Objects.toString(meta.get("violationType"), null);
                    }
                    if (meta.containsKey("severityLevel")) {
                        metaSeverityLevel = Objects.toString(meta.get("severityLevel"), null);
                    }
                    if (meta.containsKey("moderationStatus")) {
                        metaModerationStatus = Objects.toString(meta.get("moderationStatus"), null);
                    }
                } catch (Exception ignored) {}
            }

            boolean isMasked = false;
            String content = storedContent != null ? storedContent : "";
            String maskedContent = null;

            if (rawContent != null && !rawContent.isBlank()) {
                content = rawContent;
                isMasked = true;
                maskedContent = storedContent;
            } else if (logUnmasks.containsKey(storedContent)) {
                content = logUnmasks.get(storedContent);
                isMasked = true;
                maskedContent = storedContent;
            } else if (storedContent != null && (storedContent.contains("***") || storedContent.contains("[SĐT") || storedContent.contains("[Liên kết"))) {
                isMasked = true;
                maskedContent = storedContent;
                if (!logUnmasks.isEmpty()) {
                    content = logUnmasks.values().iterator().next();
                }
            }

            Long reportId = rs.getObject("report_id", Long.class);
            String reportViolationType = rs.getString("violation_type");
            String reportSeverityLevel = rs.getString("severity_level");
            String reportStatus = rs.getString("report_status");

            boolean hasViolation = reportId != null
                || "MASKED".equalsIgnoreCase(metaModerationStatus)
                || isMasked
                || (mediaMetadataStr != null && mediaMetadataStr.contains("violationType"));

            boolean isMaskedForUsers = isMasked || hasViolation;

            String violationType = reportViolationType;
            if (violationType == null || violationType.isBlank()) {
                violationType = metaViolationType;
            }
            if ((violationType == null || violationType.isBlank()) && hasViolation) {
                violationType = "CONTACT_LEAK";
            }

            String severityLevel = reportSeverityLevel;
            if (severityLevel == null || severityLevel.isBlank()) {
                severityLevel = metaSeverityLevel;
            }
            if ((severityLevel == null || severityLevel.isBlank()) && hasViolation) {
                severityLevel = "MEDIUM";
            }

            String moderationStatus = reportStatus;
            if (moderationStatus == null && metaModerationStatus != null) {
                moderationStatus = metaModerationStatus;
            } else if (moderationStatus == null && hasViolation) {
                moderationStatus = "PENDING";
            }

            Long reporterId = null;
            try {
                reporterId = rs.getObject("reporter_id", Long.class);
            } catch (Exception ignored) {}
            String reportSource = reporterId != null ? "USER_REPORTED" : "SYSTEM_AUTO";

            return new KtvMessageItemDto(
                msgId, convId, senderId, senderName, senderAvatar, type,
                content, maskedContent, isMaskedForUsers, hasViolation, reportId,
                violationType, severityLevel, moderationStatus,
                instant(rs, "created_at"), reporterId, reportSource
            );
        }, params);
    }

    // =========================================================================
    // User Violation History (UC56 / UC74)
    // =========================================================================
    public Optional<UserViolationHistoryResponse> getUserViolationHistory(long userId) {
        String userSql = """
            SELECT user_id, full_name, email, COALESCE(chat_violation_score, 0) AS violation_score,
                   chat_restricted_until, status
            FROM public.users
            WHERE user_id = ?
            """;

        return jdbc.query(userSql, (rs, n) -> {
            String fullName = rs.getString("full_name") != null ? rs.getString("full_name") : "Người dùng #" + userId;
            String email = rs.getString("email") != null ? rs.getString("email") : "N/A";
            int violationScore = rs.getInt("violation_score");
            Instant restrictedUntil = instant(rs, "chat_restricted_until");
            String accountStatus = rs.getString("status") != null ? rs.getString("status") : "ACTIVE";
            int reputation = getOffenderReputation(userId);

            String reportsSql = """
                SELECT r.report_id, r.conversation_id, r.flagged_message_id, r.violation_type, r.severity_level,
                       r.status, r.flagged_content, r.decision_action, r.reputation_penalty, r.decision_note,
                       res.full_name AS resolver_name, r.resolved_at, r.created_at
                FROM public.chat_moderation_reports r
                LEFT JOIN public.users res ON res.user_id = r.resolved_by
                WHERE r.offender_id = ?
                ORDER BY r.created_at DESC
                """;

            List<UserViolationHistoryItemDto> reports = jdbc.query(reportsSql, (rrs, m) -> new UserViolationHistoryItemDto(
                rrs.getLong("report_id"),
                rrs.getLong("conversation_id"),
                rrs.getObject("flagged_message_id", Long.class),
                rrs.getString("violation_type"),
                rrs.getString("severity_level"),
                rrs.getString("status"),
                rrs.getString("flagged_content"),
                rrs.getString("decision_action"),
                rrs.getInt("reputation_penalty"),
                rrs.getString("decision_note"),
                rrs.getString("resolver_name"),
                instant(rrs, "resolved_at"),
                instant(rrs, "created_at")
            ), userId);

            return new UserViolationHistoryResponse(
                userId, fullName, email, reputation, violationScore, restrictedUntil, accountStatus, reports
            );
        }, userId).stream().findFirst();
    }

    // =========================================================================
    // Manual Flagging & Sanction Execution
    // =========================================================================
    public Optional<Map<String, Object>> findMessageInfo(long messageId) {
        String sql = "SELECT message_id, conversation_id, sender_id, content, media_metadata, created_at FROM og_compat.messages WHERE message_id = ?";
        return jdbc.query(sql, (rs, n) -> {
            Map<String, Object> map = new HashMap<>();
            map.put("messageId", rs.getLong("message_id"));
            map.put("conversationId", rs.getLong("conversation_id"));
            map.put("senderId", rs.getLong("sender_id"));
            map.put("content", rs.getString("content"));
            map.put("mediaMetadata", rs.getString("media_metadata"));
            map.put("createdAt", instant(rs, "created_at"));
            return map;
        }, messageId).stream().findFirst();
    }

    public long createManualReport(long conversationId, long messageId, long offenderId, long ktvId,
                                   String violationType, String action, int penalty, String note,
                                   String rawText, String contextJson) {
        ensureReportsTableExists();
        boolean dismissed = "DISMISS".equalsIgnoreCase(action);
        String targetStatus = dismissed ? "DISMISSED" : "RESOLVED";
        int effectivePenalty = dismissed ? 0 : Math.max(0, penalty);
        return jdbc.queryForObject("""
            INSERT INTO public.chat_moderation_reports(conversation_id, offender_id, reporter_id,
                                                       flagged_message_id, violation_type, severity_level,
                                                       status, flagged_content, context_snippet,
                                                       decision_action, reputation_penalty, decision_note,
                                                       resolved_by, resolved_at, created_at)
            VALUES(?, ?, ?, ?, ?, 'HIGH', ?, ?, ?, ?, ?, ?, ?, clock_timestamp(), clock_timestamp())
            RETURNING report_id
            """, Long.class, conversationId, offenderId, ktvId, messageId, violationType, targetStatus, rawText,
            contextJson, action, effectivePenalty, note, ktvId);
    }

    // =========================================================================
    // Batch Moderation Decision & Pending Violations (UC56 / UC74)
    // =========================================================================
    public Long findOffenderIdForConversation(long conversationId, List<Long> messageIds, List<Long> reportIds) {
        if (reportIds != null && !reportIds.isEmpty()) {
            try {
                String inSql = String.join(",", Collections.nCopies(reportIds.size(), "?"));
                Long offender = jdbc.queryForObject(
                    "SELECT offender_id FROM public.chat_moderation_reports WHERE report_id IN (" + inSql + ") LIMIT 1",
                    Long.class, reportIds.toArray()
                );
                if (offender != null && offender > 0) return offender;
            } catch (Exception ignored) {}
        }
        if (messageIds != null && !messageIds.isEmpty()) {
            try {
                String inSql = String.join(",", Collections.nCopies(messageIds.size(), "?"));
                Long sender = jdbc.queryForObject(
                    "SELECT sender_id FROM og_compat.messages WHERE message_id IN (" + inSql + ") LIMIT 1",
                    Long.class, messageIds.toArray()
                );
                if (sender != null && sender > 0) return sender;
            } catch (Exception ignored) {}
        }
        try {
            Long offender = jdbc.queryForObject(
                "SELECT offender_id FROM public.chat_moderation_reports WHERE conversation_id = ? ORDER BY report_id DESC LIMIT 1",
                Long.class, conversationId
            );
            if (offender != null && offender > 0) return offender;
        } catch (Exception ignored) {}

        try {
            Long buyerId = jdbc.queryForObject(
                "SELECT buyer_id FROM og_compat.conversations WHERE conversation_id = ?",
                Long.class, conversationId
            );
            if (buyerId != null && buyerId > 0) return buyerId;
        } catch (Exception ignored) {}

        return 0L;
    }

    public int resolveBatchReports(long conversationId, long offenderId, List<Long> messageIds, List<Long> reportIds,
                                   String action, int penalty, String note, long ktvUserId, Instant now) {
        ensureReportsTableExists();
        boolean dismissed = "DISMISS".equalsIgnoreCase(action);
        String newStatus = dismissed ? "DISMISSED" : "RESOLVED";
        int effectivePenalty = dismissed ? 0 : Math.max(0, penalty);
        Set<Long> processedMessageIds = new HashSet<>();
        Set<Long> updatedReportIds = new HashSet<>();
        int count = 0;

        // 1. Update existing PENDING reports explicitly passed in reportIds
        if (reportIds != null && !reportIds.isEmpty()) {
            for (Long rId : reportIds) {
                if (rId == null || !updatedReportIds.add(rId)) continue;
                int repPenalty = (count == 0) ? effectivePenalty : 0;
                int updated = jdbc.update("""
                    UPDATE public.chat_moderation_reports
                    SET status = ?, decision_action = ?, reputation_penalty = ?, decision_note = ?, resolved_by = ?, resolved_at = ?
                    WHERE report_id = ? AND conversation_id = ? AND offender_id = ? AND status = 'PENDING'
                    """, newStatus, action, repPenalty, note, ktvUserId, Timestamp.from(now), rId, conversationId, offenderId);
                if (updated > 0) count++;
            }
            String inSql = String.join(",", Collections.nCopies(reportIds.size(), "?"));
            List<Long> reportLinkedMsgIds = jdbc.query(
                "SELECT DISTINCT flagged_message_id FROM public.chat_moderation_reports WHERE report_id IN (" + inSql + ") AND flagged_message_id IS NOT NULL",
                (rs, n) -> rs.getLong("flagged_message_id"),
                reportIds.toArray()
            );
            for (Long mId : reportLinkedMsgIds) {
                List<Long> siblingPendingIds = jdbc.query(
                    "SELECT report_id FROM public.chat_moderation_reports WHERE conversation_id = ? AND offender_id = ? AND flagged_message_id = ? AND status = 'PENDING' ORDER BY report_id ASC",
                    (rs, n) -> rs.getLong("report_id"),
                    conversationId, offenderId, mId
                );
                for (Long sibId : siblingPendingIds) {
                    if (!updatedReportIds.add(sibId)) continue;
                    String sibNote = "[Đồng bộ xử lý hàng loạt] " + note;
                    int updated = jdbc.update("""
                        UPDATE public.chat_moderation_reports
                        SET status = ?, decision_action = ?, reputation_penalty = 0, decision_note = ?, resolved_by = ?, resolved_at = ?
                        WHERE report_id = ? AND status = 'PENDING'
                        """, newStatus, action, sibNote, ktvUserId, Timestamp.from(now), sibId);
                    if (updated > 0) count++;
                }
                processedMessageIds.add(mId);
            }
        }

        // 2. Also resolve any existing PENDING reports in this conversation matching messageIds
        if (messageIds != null && !messageIds.isEmpty()) {
            for (Long mId : messageIds) {
                if (mId == null || mId <= 0 || processedMessageIds.contains(mId)) continue;
                List<Long> matchedReportIds = jdbc.query(
                    "SELECT report_id FROM public.chat_moderation_reports WHERE conversation_id = ? AND flagged_message_id = ? AND status = 'PENDING' ORDER BY report_id ASC",
                    (rs, n) -> rs.getLong("report_id"),
                    conversationId, mId
                );
                if (!matchedReportIds.isEmpty()) {
                    for (Long rId : matchedReportIds) {
                        if (!updatedReportIds.add(rId)) continue;
                        int repPenalty = (count == 0) ? effectivePenalty : 0;
                        int updated = jdbc.update("""
                            UPDATE public.chat_moderation_reports
                            SET status = ?, decision_action = ?, reputation_penalty = ?, decision_note = ?, resolved_by = ?, resolved_at = ?
                            WHERE report_id = ? AND status = 'PENDING'
                            """, newStatus, action, repPenalty, note, ktvUserId, Timestamp.from(now), rId);
                        if (updated > 0) count++;
                    }
                    processedMessageIds.add(mId);
                }
            }

            // 3. For any messageId that had NO report record yet, create a resolved/dismissed report for audit trail
            for (Long mId : messageIds) {
                if (mId == null || mId <= 0 || processedMessageIds.contains(mId)) continue;
                var msgOpt = findMessageInfo(mId);
                if (msgOpt.isPresent()) {
                    Map<String, Object> msg = msgOpt.get();
                    long senderId = ((Number) msg.get("senderId")).longValue();
                    String raw = Objects.toString(msg.get("content"), "");
                    String metaStr = (String) msg.get("mediaMetadata");
                    String vType = "CONTACT_LEAK";
                    if (metaStr != null && !metaStr.isBlank()) {
                        try {
                            Map<String, Object> meta = json.readValue(metaStr, new TypeReference<>() {});
                            if (meta.containsKey("rawContent")) raw = Objects.toString(meta.get("rawContent"), raw);
                            if (meta.containsKey("violationType")) vType = Objects.toString(meta.get("violationType"), vType);
                        } catch (Exception ignored) {}
                    }
                    int repPenalty = (count == 0) ? effectivePenalty : 0;
                    jdbc.update("""
                        INSERT INTO public.chat_moderation_reports(
                            conversation_id, offender_id, reporter_id, flagged_message_id, violation_type,
                            severity_level, status, flagged_content, context_snippet, decision_action,
                            reputation_penalty, decision_note, resolved_by, resolved_at, created_at
                        )
                        VALUES(?, ?, NULL, ?, ?, 'MEDIUM', ?, ?, '[]', ?, ?, ?, ?, ?, clock_timestamp())
                        """, conversationId, senderId > 0 ? senderId : offenderId, mId, vType, newStatus,
                        raw, action, repPenalty, note, ktvUserId, Timestamp.from(now));
                    count++;
                    processedMessageIds.add(mId);
                }
            }
        }

        // 4. Fallback if no specific IDs passed
        if ((reportIds == null || reportIds.isEmpty()) && (messageIds == null || messageIds.isEmpty())) {
            List<Long> allPending = jdbc.query(
                "SELECT report_id FROM public.chat_moderation_reports WHERE conversation_id = ? AND offender_id = ? AND status = 'PENDING' ORDER BY report_id ASC",
                (rs, n) -> rs.getLong("report_id"),
                conversationId, offenderId
            );
            for (Long rId : allPending) {
                int repPenalty = (count == 0) ? effectivePenalty : 0;
                int updated = jdbc.update("""
                    UPDATE public.chat_moderation_reports
                    SET status = ?, decision_action = ?, reputation_penalty = ?, decision_note = ?, resolved_by = ?, resolved_at = ?
                    WHERE report_id = ? AND status = 'PENDING'
                    """, newStatus, action, repPenalty, note, ktvUserId, Timestamp.from(now), rId);
                if (updated > 0) count++;
            }
        }

        return count;
    }

    public List<PendingViolationDto> findPendingViolations(long conversationId) {
        String sql = """
            SELECT
                COALESCE(r.flagged_message_id, 0) AS message_id,
                r.report_id,
                r.violation_type,
                r.severity_level,
                r.flagged_content,
                r.created_at
            FROM public.chat_moderation_reports r
            WHERE r.conversation_id = ? AND r.status = 'PENDING'
            ORDER BY r.created_at DESC
            """;

        List<PendingViolationDto> reports = new ArrayList<>(jdbc.query(sql, (rs, n) -> new PendingViolationDto(
            rs.getLong("message_id"),
            rs.getObject("report_id", Long.class),
            rs.getString("violation_type"),
            rs.getString("severity_level"),
            rs.getString("flagged_content"),
            instant(rs, "created_at")
        ), conversationId));

        Set<Long> recordedMessageIds = new HashSet<>();
        for (var p : reports) {
            if (p.messageId() > 0) recordedMessageIds.add(p.messageId());
        }

        try {
            String msgSql = """
                SELECT message_id, content, media_metadata, created_at
                FROM og_compat.messages
                WHERE conversation_id = ? AND deleted_at IS NULL AND media_metadata->>'moderationStatus' = 'MASKED'
                ORDER BY message_id DESC
                """;
            List<PendingViolationDto> extraMsgs = jdbc.query(msgSql, (rs, n) -> {
                long mId = rs.getLong("message_id");
                if (recordedMessageIds.contains(mId)) return null;
                String metaStr = rs.getString("media_metadata");
                String raw = rs.getString("content");
                String vType = "CONTACT_LEAK";
                String sev = "MEDIUM";
                if (metaStr != null && !metaStr.isBlank()) {
                    try {
                        Map<String, Object> meta = json.readValue(metaStr, new TypeReference<>() {});
                        if (meta.containsKey("rawContent")) raw = Objects.toString(meta.get("rawContent"), raw);
                        if (meta.containsKey("violationType")) vType = Objects.toString(meta.get("violationType"), vType);
                        if (meta.containsKey("severityLevel")) sev = Objects.toString(meta.get("severityLevel"), sev);
                    } catch (Exception ignored) {}
                }
                return new PendingViolationDto(mId, null, vType, sev, raw, instant(rs, "created_at"));
            }, conversationId);

            for (var m : extraMsgs) {
                if (m != null) reports.add(m);
            }
        } catch (Exception ignored) {}

        return reports;
    }

    private Instant instant(ResultSet r, String column) throws SQLException {
        Timestamp t = r.getTimestamp(column);
        return t == null ? null : t.toInstant();
    }
}
