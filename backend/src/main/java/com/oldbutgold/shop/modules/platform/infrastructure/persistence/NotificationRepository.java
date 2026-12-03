package com.oldbutgold.shop.modules.platform.infrastructure.persistence;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.platform.application.NotificationDtos;
import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade.Destination;
import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade.Notice;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

import java.nio.charset.StandardCharsets;
import java.sql.Types;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

@Repository
public class NotificationRepository {
    private static final String ITEM_SELECT = """
            SELECT
                n.notification_id AS id,
                n.type,
                n.title,
                n.content,
                n.is_read AS read,
                n.created_at AS "createdAt",
                n.read_at AS "readAt",
                COALESCE(
                    NULLIF(BTRIM(n.target_data->>'destination'), ''),
                    CASE
                        WHEN n.type IN ('ORDER_REVIEW_RECEIVED', 'ORDER_REVIEW_UPDATED') THEN 'ORDER_DETAIL'
                        WHEN n.type = 'ADMIN_BROADCAST' THEN 'ADMIN_BROADCAST'
                        WHEN n.type = 'UC50_FEE_POLICY_UPDATED' THEN 'ADMIN_SYSTEM_FEES'
                        WHEN n.type = 'UC49_SYSTEM_ISSUE' THEN 'SYSTEM_COMPLAINTS'
                        WHEN n.type IN ('DISPUTE_BUYER', 'DISPUTE_SELLER') AND n.reference_type IN ('ORDER', 'CASE') THEN 'ORDER_DETAIL'
                        ELSE NULL
                    END
                ) AS destination,
                COALESCE(
                    NULLIF(BTRIM(n.reference_type), ''),
                    NULLIF(BTRIM(n.target_data->>'referenceType'), '')
                ) AS "referenceType",
                COALESCE(
                    n.reference_id,
                    CASE WHEN (n.target_data->>'orderId') ~ '^[0-9]+$' THEN (n.target_data->>'orderId')::bigint END,
                    CASE WHEN (n.target_data->>'reportId') ~ '^[0-9]+$' THEN (n.target_data->>'reportId')::bigint END,
                    CASE WHEN (n.target_data->>'caseId') ~ '^[0-9]+$' THEN (n.target_data->>'caseId')::bigint END,
                    CASE WHEN (n.target_data->>'productId') ~ '^[0-9]+$' THEN (n.target_data->>'productId')::bigint END,
                    CASE WHEN (n.target_data->>'conversationId') ~ '^[0-9]+$' THEN (n.target_data->>'conversationId')::bigint END,
                    CASE WHEN (n.target_data->>'userId') ~ '^[0-9]+$' THEN (n.target_data->>'userId')::bigint END,
                    CASE WHEN (n.target_data->>'voucherId') ~ '^[0-9]+$' THEN (n.target_data->>'voucherId')::bigint END,
                    CASE WHEN (n.target_data->>'policyId') ~ '^[0-9]+$' THEN (n.target_data->>'policyId')::bigint END
                ) AS "referenceId",
                CASE
                    WHEN COALESCE(n.target_data->>'destination', '') = 'KTV_CHAT_MODERATION'
                         OR n.reference_type = 'CHAT_REPORT' THEN NULL
                    WHEN n.reference_type = 'PRODUCT' THEN n.reference_id
                    WHEN COALESCE(n.target_data->>'destination', '') IN ('SELLER_LISTING', 'KTV_MODERATION', 'PRODUCT_DETAIL')
                         AND (n.target_data->>'productId') ~ '^[0-9]+$' THEN (n.target_data->>'productId')::bigint
                    ELSE NULL
                END AS "productId",
                COALESCE(
                    CASE WHEN n.reference_type = 'USER' THEN n.reference_id END,
                    CASE WHEN (n.target_data->>'userId') ~ '^[0-9]+$' THEN (n.target_data->>'userId')::bigint END
                ) AS "targetUserId",
                COALESCE(
                    CASE WHEN n.reference_type = 'CONVERSATION' THEN n.reference_id END,
                    CASE WHEN (n.target_data->>'conversationId') ~ '^[0-9]+$' THEN (n.target_data->>'conversationId')::bigint END
                ) AS "conversationId",
                COALESCE(
                    o.order_id,
                    CASE WHEN n.reference_type = 'ORDER' THEN n.reference_id END,
                    CASE WHEN (n.target_data->>'orderId') ~ '^[0-9]+$' THEN (n.target_data->>'orderId')::bigint END,
                    c.order_id
                ) AS "orderId",
                CASE
                    WHEN o.buyer_id = n.user_id THEN 'BUYER'
                    WHEN o.seller_id = n.user_id THEN 'SELLER'
                    ELSE NULL
                END AS "orderRole",
                COALESCE(
                    CASE WHEN n.reference_type = 'CHAT_REPORT' THEN n.reference_id END,
                    CASE WHEN (n.target_data->>'reportId') ~ '^[0-9]+$' THEN (n.target_data->>'reportId')::bigint END
                ) AS "reportId",
                COALESCE(
                    CASE WHEN n.reference_type = 'CASE' THEN n.reference_id END,
                    CASE WHEN (n.target_data->>'caseId') ~ '^[0-9]+$' THEN (n.target_data->>'caseId')::bigint END
                ) AS "caseId",
                COALESCE(
                    CASE WHEN n.reference_type = 'VOUCHER' THEN n.reference_id END,
                    CASE WHEN (n.target_data->>'voucherId') ~ '^[0-9]+$' THEN (n.target_data->>'voucherId')::bigint END
                ) AS "voucherId",
                COALESCE(
                    CASE WHEN n.reference_type = 'FEE_POLICY' THEN n.reference_id END,
                    CASE WHEN (n.target_data->>'policyId') ~ '^[0-9]+$' THEN (n.target_data->>'policyId')::bigint END
                ) AS "policyId",
                COALESCE(
                    n.dispatch_id::text,
                    NULLIF(BTRIM(n.target_data->>'dispatchId'), '')
                ) AS "dispatchId"
            FROM public.notifications n
            LEFT JOIN og_compat.cases c
                ON n.reference_type = 'CASE'
               AND c.case_id = n.reference_id
            LEFT JOIN og_compat.orders o
                ON (
                    COALESCE(n.target_data->>'destination', '') = 'ORDER_DETAIL'
                    OR n.type IN ('ORDER_REVIEW_RECEIVED', 'ORDER_REVIEW_UPDATED', 'DISPUTE_BUYER', 'DISPUTE_SELLER')
                )
               AND o.order_id = COALESCE(
                    CASE WHEN n.reference_type = 'ORDER' THEN n.reference_id END,
                    CASE WHEN (n.target_data->>'orderId') ~ '^[0-9]+$' THEN (n.target_data->>'orderId')::bigint END,
                    c.order_id
                )
               AND n.user_id IN (o.buyer_id, o.seller_id)
            """;

    private static final RowMapper<NotificationDtos.Item> ITEM_MAPPER = (rs, row) -> new NotificationDtos.Item(
            rs.getLong("id"),
            rs.getString("type"),
            rs.getString("title"),
            rs.getString("content"),
            rs.getBoolean("read"),
            rs.getTimestamp("createdAt").toInstant(),
            rs.getTimestamp("readAt") == null ? null : rs.getTimestamp("readAt").toInstant(),
            rs.getString("destination"),
            rs.getString("referenceType"),
            rs.getObject("referenceId", Long.class),
            rs.getObject("productId", Long.class),
            rs.getObject("targetUserId", Long.class),
            rs.getObject("conversationId", Long.class),
            rs.getObject("orderId", Long.class),
            rs.getString("orderRole"),
            rs.getObject("reportId", Long.class),
            rs.getObject("caseId", Long.class),
            rs.getObject("voucherId", Long.class),
            rs.getObject("policyId", Long.class),
            rs.getString("dispatchId")
    );

    public record ProductAccessInfo(long productId, long sellerId, String status, boolean deleted) {}

    public record OrderAccessInfo(long orderId, long buyerId, long sellerId) {}

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public NotificationRepository(JdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public void enqueue(String eventKey, long referenceId, List<Notice> notices) {
        if (notices.isEmpty()) return;
        UUID id = UUID.nameUUIDFromBytes(("og-listing:" + eventKey).getBytes(StandardCharsets.UTF_8));
        Destination firstDestination = notices.getFirst().destination();
        String aggregateType = firstDestination.referenceType().name();
        String eventType = firstDestination.outboxEventType();
        jdbc.update("""
            INSERT INTO public.outbox_events(event_id,aggregate_type,aggregate_id,event_type,payload)
            VALUES(?,?,?,?,?::jsonb) ON CONFLICT(event_id) DO NOTHING
            """, id, aggregateType, Long.toString(referenceId), eventType, encode(Map.of("notices", notices)));
    }

    public int dispatchBatch() {
        var events = jdbc.query("""
            SELECT event_id,payload::text FROM public.outbox_events
            WHERE record_type='outbox_events'
              AND event_type IN (
                  'LISTING_NOTIFICATION',
                  'ACCOUNT_NOTIFICATION',
                  'CHAT_NOTIFICATION',
                  'VOUCHER_NOTIFICATION',
                  'ORDER_NOTIFICATION',
                  'ESCROW_NOTIFICATION',
                  'CHAT_MODERATION_NOTIFICATION',
                  'CASE_NOTIFICATION',
                  'SYSTEM_FEE_NOTIFICATION',
                  'BROADCAST_NOTIFICATION'
              )
              AND published_at IS NULL AND available_at<=CURRENT_TIMESTAMP
            ORDER BY occurred_at,event_id LIMIT 50 FOR UPDATE SKIP LOCKED
            """, (rs, row) -> Map.entry(rs.getObject(1, UUID.class), rs.getString(2)));
        for (var event : events) {
            for (Notice n : decode(event.getValue())) {
                Destination dest = n.destination();
                Long refId = (n.referenceId() != null && n.referenceId() > 0) ? n.referenceId() : null;
                String logicalRefType = (refId == null && dest == Destination.KTV_ESCROW)
                        ? "ESCROW"
                        : dest.referenceType().name();
                String columnRefType = refId != null ? logicalRefType : null;
                Map<String, Object> targetData = new LinkedHashMap<>();
                targetData.put("destination", dest.name());
                targetData.put("referenceType", logicalRefType);
                if (refId != null && dest.idField() != null && !dest.idField().isBlank()) {
                    targetData.put(dest.idField(), refId);
                }
                jdbc.update(con -> {
                    var ps = con.prepareStatement("""
                        INSERT INTO public.notifications(user_id,type,title,content,reference_type,reference_id,
                            event_id,reference_revision,target_data)
                        VALUES(?,?,?,?,?,?,?,?,?::jsonb)
                        ON CONFLICT(event_id,user_id) WHERE record_type='notifications' AND event_id IS NOT NULL DO NOTHING
                        """);
                    ps.setLong(1, n.recipientId());
                    ps.setString(2, n.type());
                    ps.setString(3, n.title());
                    ps.setString(4, n.content());
                    if (columnRefType != null) {
                        ps.setString(5, columnRefType);
                    } else {
                        ps.setNull(5, Types.VARCHAR);
                    }
                    if (refId != null) {
                        ps.setLong(6, refId);
                    } else {
                        ps.setNull(6, Types.BIGINT);
                    }
                    ps.setObject(7, event.getKey());
                    ps.setLong(8, n.revision());
                    ps.setString(9, encode(targetData));
                    return ps;
                });
            }
            jdbc.update(
                    "UPDATE public.outbox_events SET published_at=GREATEST(occurred_at,CURRENT_TIMESTAMP),attempt_count=attempt_count+1,last_error=NULL WHERE event_id=?",
                    event.getKey()
            );
        }
        return events.size();
    }

    public List<NotificationDtos.Item> list(long userId, int page, int size) {
        return jdbc.query(
                ITEM_SELECT + """
                WHERE n.record_type='notifications' AND n.user_id=?
                ORDER BY n.created_at DESC, n.notification_id DESC LIMIT ? OFFSET ?
                """,
                ITEM_MAPPER,
                userId,
                size,
                (long) page * size
        );
    }

    public Optional<NotificationDtos.Item> findByIdForUser(long userId, long notificationId) {
        var rows = jdbc.query(
                ITEM_SELECT + """
                WHERE n.record_type='notifications' AND n.user_id=? AND n.notification_id=?
                LIMIT 1
                """,
                ITEM_MAPPER,
                userId,
                notificationId
        );
        return rows.stream().findFirst();
    }

    public long count(long userId, boolean unread) {
        Long count = jdbc.queryForObject(
                "SELECT count(*) FROM public.notifications WHERE record_type='notifications' AND user_id=?" + (unread ? " AND NOT is_read" : ""),
                Long.class,
                userId
        );
        return count == null ? 0L : count;
    }

    public boolean markRead(long userId, long id) {
        return jdbc.update("""
            UPDATE public.notifications SET is_read=true,read_at=COALESCE(read_at,GREATEST(created_at,CURRENT_TIMESTAMP))
            WHERE record_type='notifications' AND notification_id=? AND user_id=?
            """, id, userId) == 1;
    }

    public int markAllRead(long userId) {
        return jdbc.update("""
            UPDATE public.notifications SET is_read=true,read_at=COALESCE(read_at,GREATEST(created_at,CURRENT_TIMESTAMP))
            WHERE record_type='notifications' AND user_id=? AND NOT is_read
            """, userId);
    }

    public Set<String> findUserRoles(long userId) {
        var roles = jdbc.queryForList("""
            SELECT r.role_name
            FROM og_compat.user_roles ur
            JOIN og_compat.roles r USING(role_id)
            WHERE ur.user_id = ?
            """, String.class, userId);
        return Set.copyOf(roles);
    }

    public boolean isSellerActive(long userId) {
        Boolean active = jdbc.queryForObject("""
            SELECT EXISTS(
                SELECT 1 FROM og_compat.users u
                WHERE u.user_id = ? AND u.status = 'ACTIVE' AND u.deleted_at IS NULL
            ) AND public.og_has_role(?, 'SELLER')
            """, Boolean.class, userId, userId);
        return Boolean.TRUE.equals(active);
    }

    public Optional<ProductAccessInfo> findProductAccessInfo(long productId) {
        var rows = jdbc.query("""
            SELECT product_id, seller_id, status, (deleted_at IS NOT NULL) AS deleted
            FROM og_compat.products
            WHERE product_id = ?
            LIMIT 1
            """, (rs, row) -> new ProductAccessInfo(
                rs.getLong("product_id"),
                rs.getLong("seller_id"),
                rs.getString("status"),
                rs.getBoolean("deleted")
        ), productId);
        return rows.stream().findFirst();
    }

    public Optional<OrderAccessInfo> findOrderAccessInfo(long orderId) {
        var rows = jdbc.query("""
            SELECT order_id, buyer_id, seller_id
            FROM og_compat.orders
            WHERE order_id = ?
            LIMIT 1
            """, (rs, row) -> new OrderAccessInfo(
                rs.getLong("order_id"),
                rs.getLong("buyer_id"),
                rs.getLong("seller_id")
        ), orderId);
        return rows.stream().findFirst();
    }

    public boolean chatReportExists(long reportId) {
        Boolean tableExists = jdbc.queryForObject(
                "SELECT to_regclass('public.chat_moderation_reports') IS NOT NULL",
                Boolean.class
        );
        if (!Boolean.TRUE.equals(tableExists)) {
            return false;
        }
        Boolean exists = jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM public.chat_moderation_reports WHERE report_id = ?)",
                Boolean.class,
                reportId
        );
        return Boolean.TRUE.equals(exists);
    }

    public boolean caseExists(long caseId) {
        Boolean exists = jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM og_compat.cases WHERE case_id = ?)",
                Boolean.class,
                caseId
        );
        return Boolean.TRUE.equals(exists);
    }

    public boolean isConversationParticipant(long conversationId, long userId) {
        Boolean exists = jdbc.queryForObject("""
            SELECT EXISTS(
                SELECT 1 FROM og_compat.conversations
                WHERE conversation_id = ? AND ? IN (buyer_id, seller_id)
            )
            """, Boolean.class, conversationId, userId);
        return Boolean.TRUE.equals(exists);
    }

    public boolean conversationExists(long conversationId) {
        Boolean exists = jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM og_compat.conversations WHERE conversation_id = ?)",
                Boolean.class,
                conversationId
        );
        return Boolean.TRUE.equals(exists);
    }

    public boolean userExists(long targetUserId) {
        Boolean exists = jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM og_compat.users WHERE user_id = ? AND deleted_at IS NULL)",
                Boolean.class,
                targetUserId
        );
        return Boolean.TRUE.equals(exists);
    }

    private String encode(Object value) {
        try {
            return json.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Cannot encode notification", e);
        }
    }

    private List<Notice> decode(String value) {
        try {
            return json.readValue(json.readTree(value).get("notices").toString(), new TypeReference<>() {});
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Cannot decode notification", e);
        }
    }
}
