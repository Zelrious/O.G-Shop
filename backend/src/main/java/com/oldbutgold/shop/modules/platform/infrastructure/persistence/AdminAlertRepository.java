package com.oldbutgold.shop.modules.platform.infrastructure.persistence;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.platform.api.AdminAlertDtos;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@Repository
public class AdminAlertRepository {

    public record PaymentCaseSnapshot(Long caseId, String status, String caseType, Long orderId) {}

    private final JdbcTemplate jdbcTemplate;
    private final ObjectMapper objectMapper;

    public AdminAlertRepository(JdbcTemplate jdbcTemplate, ObjectMapper objectMapper) {
        this.jdbcTemplate = jdbcTemplate;
        this.objectMapper = objectMapper;
    }

    public List<AdminAlertDtos.PaymentAlertItemResponse> findPaymentAlerts(String statusFilter, int limit) {
        String statusPredicate = switch (statusFilter) {
            case "OPEN" -> " WHERE prc.status = 'OPEN' ";
            case "RESOLVED" -> " WHERE prc.status = 'RESOLVED' ";
            default -> "";
        };

        String sql = """
                SELECT
                    par.alert_id,
                    prc.case_id,
                    prc.order_id,
                    prc.payment_id,
                    prc.case_type,
                    COALESCE(par.alert_type, prc.case_type) AS alert_type,
                    COALESCE(par.severity, 'HIGH') AS severity,
                    COALESCE(par.status, 'PENDING') AS alert_status,
                    prc.status AS case_status,
                    prc.source_type,
                    prc.vnp_transaction_no,
                    prc.assigned_to,
                    prc.resolution_note,
                    prc.created_at,
                    prc.resolved_at
                FROM og_compat.payment_reconciliation_cases prc
                LEFT JOIN og_compat.payment_alert_requests par ON par.case_id = prc.case_id
                """ + statusPredicate + """
                ORDER BY
                    CASE WHEN prc.status = 'OPEN' THEN 0 ELSE 1 END ASC,
                    prc.created_at DESC,
                    prc.case_id DESC
                LIMIT ?
                """;
        return jdbcTemplate.query(sql, (rs, rowNum) -> new AdminAlertDtos.PaymentAlertItemResponse(
                rs.getObject("alert_id", Long.class),
                rs.getLong("case_id"),
                rs.getObject("order_id", Long.class),
                rs.getObject("payment_id", Long.class),
                rs.getString("case_type"),
                rs.getString("alert_type"),
                rs.getString("severity"),
                rs.getString("alert_status"),
                rs.getString("case_status"),
                rs.getString("source_type"),
                rs.getString("vnp_transaction_no"),
                rs.getString("assigned_to"),
                rs.getString("resolution_note"),
                toInstant(rs.getTimestamp("created_at")),
                toInstant(rs.getTimestamp("resolved_at"))
        ), limit);
    }

    public long countOpenPaymentCases() {
        Long count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM og_compat.payment_reconciliation_cases WHERE status = 'OPEN'",
                Long.class
        );
        return count != null ? count : 0L;
    }

    public Optional<PaymentCaseSnapshot> findPaymentCaseById(Long caseId) {
        List<PaymentCaseSnapshot> rows = jdbcTemplate.query("""
                SELECT case_id, status, case_type, order_id
                FROM og_compat.payment_reconciliation_cases
                WHERE case_id = ?
                """, (rs, rowNum) -> new PaymentCaseSnapshot(
                rs.getLong("case_id"),
                rs.getString("status"),
                rs.getString("case_type"),
                rs.getObject("order_id", Long.class)
        ), caseId);
        return rows.stream().findFirst();
    }

    public int resolvePaymentCase(Long caseId, String resolutionNote, String assignedTo, Long actorId, Instant now) {
        Timestamp ts = Timestamp.from(now);
        int updated = jdbcTemplate.update("""
                UPDATE og_compat.payment_reconciliation_cases
                SET status = 'RESOLVED',
                    resolution_note = ?,
                    assigned_to = ?,
                    assigned_user_id = ?,
                    resolved_at = ?
                WHERE case_id = ?
                  AND status <> 'RESOLVED'
                """, resolutionNote, assignedTo, actorId, ts, caseId);
        if (updated > 0) {
            jdbcTemplate.update("""
                    UPDATE og_compat.payment_alert_requests
                    SET status = 'SENT',
                        sent_at = COALESCE(sent_at, ?)
                    WHERE case_id = ?
                      AND status <> 'SENT'
                    """, ts, caseId);
        }
        return updated;
    }

    public void recordPaymentAlertAudit(
            Long actorId,
            Long caseId,
            String oldStatus,
            String resolutionNote,
            Instant now
    ) {
        Map<String, Object> oldValues = Map.of("status", oldStatus);
        Map<String, Object> newValues = new LinkedHashMap<>();
        newValues.put("status", "RESOLVED");
        newValues.put("resolutionNote", resolutionNote);
        jdbcTemplate.update("""
                INSERT INTO og_compat.audit_logs(user_id, action, entity_type, entity_id, old_values, new_values, created_at)
                VALUES (?, 'RESOLVE_PAYMENT_ALERT_CASE', 'PAYMENT_RECONCILIATION_CASE', ?, ?::jsonb, ?::jsonb, ?)
                """, actorId, caseId, toJson(oldValues), toJson(newValues), Timestamp.from(now));
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Không thể tuần tự hóa audit log cảnh báo.", e);
        }
    }

    private static Instant toInstant(Timestamp ts) {
        return ts != null ? ts.toInstant() : null;
    }
}
