package com.oldbutgold.shop.modules.platform.infrastructure.persistence;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.platform.application.NotificationDtos;
import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade.Destination;
import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade.Notice;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.sql.Types;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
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
                    WHEN COALESCE(n.target_data->>'destination', '') IN ('SELLER_LISTING', 'KTV_MODERATION', 'PRODUCT_DETAIL', 'CART_ITEM')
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

    private static final Duration CHAT_MERGE_WINDOW = Duration.ofMinutes(5);
    private static final Set<String> CHAT_MESSAGE_TYPES = Set.of("CHAT_MESSAGE", "CHAT_MEDIA");
    private static final int MAX_APPLIED_EVENT_IDS = 100;

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final Clock clock;

    public boolean isPublicProduct(Long productId) {
        if (productId == null) return false;
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM og_compat.products
                  WHERE product_id=? AND deleted_at IS NULL AND status='ACTIVE' AND public_revision_id IS NOT NULL)
                """, Boolean.class, productId));
    }

    public NotificationRepository(JdbcTemplate jdbc, ObjectMapper json) {
        this(jdbc, json, Clock.systemUTC());
    }

    @Autowired
    public NotificationRepository(JdbcTemplate jdbc, ObjectMapper json, Clock clock) {
        this.jdbc = jdbc;
        this.json = json;
        this.clock = clock != null ? clock : Clock.systemUTC();
    }

    public void enqueue(String eventKey, long referenceId, List<Notice> notices) {
        if (notices.isEmpty()) return;
        UUID id = UUID.nameUUIDFromBytes(("og-listing:" + eventKey).getBytes(StandardCharsets.UTF_8));
        Destination firstDestination = notices.getFirst().destination();
        String aggregateType = firstDestination.referenceType().name();
        String eventType = firstDestination.outboxEventType();
        Instant eventTime = clock.instant();
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("notices", notices);
        payload.put("eventTime", eventTime.toString());
        jdbc.update("""
            INSERT INTO public.outbox_events(event_id,aggregate_type,aggregate_id,event_type,payload,occurred_at,available_at)
            VALUES(?,?,?,?,?::jsonb,?,CURRENT_TIMESTAMP) ON CONFLICT(event_id) DO NOTHING
            """, id, aggregateType, Long.toString(referenceId), eventType, encode(payload), Timestamp.from(eventTime));
    }

    private record OutboxRow(UUID eventId, Instant occurredAt, String payload, List<Notice> notices, Instant eventTime) {}

    private record ChatLockKey(long userId, long conversationId) {}

    private record ExistingChatNotification(
            long id,
            boolean read,
            Instant createdAt,
            long referenceRevision,
            UUID eventId,
            String targetDataJson
    ) {}

    public int dispatchBatch() {
        var rawEvents = jdbc.query("""
            SELECT event_id,occurred_at,payload::text FROM public.outbox_events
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
                  'BROADCAST_NOTIFICATION',
                  'CART_NOTIFICATION'
              )
              AND published_at IS NULL AND available_at<=CURRENT_TIMESTAMP
            ORDER BY occurred_at,event_id LIMIT 50 FOR UPDATE SKIP LOCKED
            """, (rs, row) -> {
            UUID eventId = rs.getObject(1, UUID.class);
            Timestamp occTs = rs.getTimestamp(2);
            Instant occurredAt = occTs != null ? occTs.toInstant() : clock.instant();
            String payload = rs.getString(3);
            List<Notice> notices = decode(payload);
            Instant eventTime = decodeEventTime(payload).orElse(occurredAt);
            return new OutboxRow(eventId, occurredAt, payload, notices, eventTime);
        });

        // Acquire advisory locks for all chat-message (recipientId, conversationId) pairs in deterministic ascending order
        // to eliminate any possibility of cross-worker deadlocks.
        Set<ChatLockKey> lockKeys = new LinkedHashSet<>();
        for (var event : rawEvents) {
            for (Notice n : event.notices()) {
                if (isChatMessageNotice(n)) {
                    lockKeys.add(new ChatLockKey(n.recipientId(), n.referenceId()));
                }
            }
        }
        lockKeys.stream()
                .sorted(Comparator.comparingLong(ChatLockKey::userId).thenComparingLong(ChatLockKey::conversationId))
                .forEach(k -> jdbc.queryForObject(
                        "SELECT pg_advisory_xact_lock(hashtext('uc47_chat_notif'), hashtext(?))",
                        Object.class,
                        k.userId() + ":" + k.conversationId()
                ));

        for (var event : rawEvents) {
            for (Notice n : event.notices()) {
                if (isChatMessageNotice(n)) {
                    dispatchChatMessageNotice(event.eventId(), n, event.eventTime());
                } else {
                    dispatchStandardNotice(event.eventId(), n);
                }
            }
            jdbc.update(
                    "UPDATE public.outbox_events SET published_at=GREATEST(occurred_at,CURRENT_TIMESTAMP),attempt_count=attempt_count+1,last_error=NULL WHERE event_id=?",
                    event.eventId()
            );
        }
        return rawEvents.size();
    }

    private boolean isChatMessageNotice(Notice n) {
        return n != null
                && CHAT_MESSAGE_TYPES.contains(n.type())
                && n.destination() == Destination.CONVERSATION
                && n.referenceId() != null
                && n.referenceId() > 0;
    }

    private void dispatchStandardNotice(UUID eventId, Notice n) {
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
            ps.setObject(7, eventId);
            ps.setLong(8, n.revision());
            ps.setString(9, encode(targetData));
            return ps;
        });
    }

    /**
     * Q3 fixed 5-minute window per (recipientId, conversationId) across TEXT/IMAGE/VIDEO:
     * - Exact eventId replay -> no-op.
     * - Out-of-order/older event than latest notification -> no-op (no duplicate row, no content regression).
     * - Unread latest notification within [created_at, created_at + 5m) -> update content in-place without extending created_at.
     * - Read latest notification or eventTime >= created_at + 5m or none -> insert new unread notification anchored at eventTime.
     */
    private void dispatchChatMessageNotice(UUID eventId, Notice n, Instant eventTime) {
        long recipientId = n.recipientId();
        long conversationId = n.referenceId();

        // Defense-in-depth: only deliver to an active customer participant of this conversation.
        if (!isConversationParticipant(conversationId, recipientId) || !isEligibleChatRecipient(recipientId)) {
            return;
        }

        // 1. Exact event replay check across all notifications for this recipient.
        String eventIdText = eventId.toString();
        Boolean alreadyApplied = jdbc.queryForObject("""
            SELECT EXISTS(
                SELECT 1 FROM public.notifications
                WHERE record_type = 'notifications'
                  AND user_id = ?
                  AND (
                      event_id = ?
                      OR COALESCE(target_data->'appliedEventIds', '[]'::jsonb) @> jsonb_build_array(?::text)
                  )
            )
            """, Boolean.class, recipientId, eventId, eventIdText);
        if (Boolean.TRUE.equals(alreadyApplied)) {
            return;
        }

        // 2. Lock the latest chat-message notification for (recipientId, conversationId) FOR UPDATE
        // so concurrent markRead/markAllRead and dispatch serialize cleanly on the notification row.
        var latestRows = jdbc.query("""
            SELECT notification_id, is_read, created_at, COALESCE(reference_revision, 0) AS reference_revision,
                   event_id, target_data::text
            FROM public.notifications
            WHERE record_type = 'notifications'
              AND user_id = ?
              AND reference_type = 'CONVERSATION'
              AND reference_id = ?
              AND type IN ('CHAT_MESSAGE', 'CHAT_MEDIA')
            ORDER BY created_at DESC, notification_id DESC
            LIMIT 1
            FOR UPDATE
            """, (rs, row) -> new ExistingChatNotification(
                rs.getLong("notification_id"),
                rs.getBoolean("is_read"),
                rs.getTimestamp("created_at").toInstant(),
                rs.getLong("reference_revision"),
                rs.getObject("event_id", UUID.class),
                rs.getString("target_data")
        ), recipientId, conversationId);

        ExistingChatNotification latest = latestRows.isEmpty() ? null : latestRows.getFirst();
        if (latest != null) {
            Map<String, Object> existingMeta = decodeTargetData(latest.targetDataJson());
            Instant latestLastEventTime = parseInstant(existingMeta.get("lastEventTime")).orElse(latest.createdAt());
            long latestLastMessageId = Math.max(latest.referenceRevision(), parseLong(existingMeta.get("lastMessageId")));

            // 3. Out-of-order / stale event: strictly older than latest applied event, or same timestamp with <= messageId.
            if (eventTime.isBefore(latestLastEventTime)
                    || (eventTime.equals(latestLastEventTime) && n.revision() <= latestLastMessageId)) {
                appendAppliedEventId(existingMeta, eventIdText);
                jdbc.update(
                        "UPDATE public.notifications SET target_data = ?::jsonb WHERE record_type = 'notifications' AND notification_id = ?",
                        encode(existingMeta),
                        latest.id()
                );
                return;
            }

            // 4. Within fixed 5-minute window [created_at, created_at + 5m) and still unread -> update in-place.
            Instant windowEnd = latest.createdAt().plus(CHAT_MERGE_WINDOW);
            if (!latest.read() && !eventTime.isBefore(latest.createdAt()) && eventTime.isBefore(windowEnd)) {
                existingMeta.put("destination", Destination.CONVERSATION.name());
                existingMeta.put("referenceType", Destination.CONVERSATION.referenceType().name());
                existingMeta.put("conversationId", conversationId);
                existingMeta.put("lastMessageId", n.revision());
                existingMeta.put("lastEventTime", eventTime.toString());
                appendAppliedEventId(existingMeta, eventIdText);
                int updated = jdbc.update("""
                    UPDATE public.notifications
                    SET type = ?,
                        title = ?,
                        content = ?,
                        reference_revision = ?,
                        target_data = ?::jsonb
                    WHERE record_type = 'notifications'
                      AND notification_id = ?
                      AND NOT is_read
                    """, n.type(), n.title(), n.content(), n.revision(), encode(existingMeta), latest.id());
                if (updated == 1) {
                    return;
                }
            }
        }

        // 5. No prior notification, or latest was already read, or eventTime >= windowEnd -> insert new unread notification.
        Map<String, Object> targetData = new LinkedHashMap<>();
        targetData.put("destination", Destination.CONVERSATION.name());
        targetData.put("referenceType", Destination.CONVERSATION.referenceType().name());
        targetData.put("conversationId", conversationId);
        targetData.put("lastMessageId", n.revision());
        targetData.put("lastEventTime", eventTime.toString());
        targetData.put("appliedEventIds", List.of(eventIdText));

        jdbc.update(con -> {
            var ps = con.prepareStatement("""
                INSERT INTO public.notifications(user_id,type,title,content,reference_type,reference_id,
                    created_at,event_id,reference_revision,target_data)
                VALUES(?,?,?,?,?,?,?,?,?,?::jsonb)
                ON CONFLICT(event_id,user_id) WHERE record_type='notifications' AND event_id IS NOT NULL DO NOTHING
                """);
            ps.setLong(1, recipientId);
            ps.setString(2, n.type());
            ps.setString(3, n.title());
            ps.setString(4, n.content());
            ps.setString(5, Destination.CONVERSATION.referenceType().name());
            ps.setLong(6, conversationId);
            ps.setTimestamp(7, Timestamp.from(eventTime));
            ps.setObject(8, eventId);
            ps.setLong(9, n.revision());
            ps.setString(10, encode(targetData));
            return ps;
        });
    }

    private boolean isEligibleChatRecipient(long userId) {
        Boolean eligible = jdbc.queryForObject("""
            SELECT EXISTS(
                SELECT 1 FROM og_compat.users u
                WHERE u.user_id = ?
                  AND u.deleted_at IS NULL
                  AND (public.og_has_role(u.user_id, 'BUYER') OR public.og_has_role(u.user_id, 'SELLER'))
                  AND NOT public.og_has_role(u.user_id, 'KTV')
                  AND NOT public.og_has_role(u.user_id, 'ADMIN')
            )
            """, Boolean.class, userId);
        return Boolean.TRUE.equals(eligible);
    }

    private Optional<Instant> decodeEventTime(String payload) {
        try {
            var node = json.readTree(payload).get("eventTime");
            if (node != null && node.isTextual() && !node.asText().isBlank()) {
                return Optional.of(Instant.parse(node.asText()));
            }
        } catch (Exception ignored) {}
        return Optional.empty();
    }

    private Map<String, Object> decodeTargetData(String raw) {
        if (raw == null || raw.isBlank()) return new LinkedHashMap<>();
        try {
            return new LinkedHashMap<>(json.readValue(raw, new TypeReference<Map<String, Object>>() {}));
        } catch (Exception ignored) {
            return new LinkedHashMap<>();
        }
    }

    private Optional<Instant> parseInstant(Object val) {
        if (val == null) return Optional.empty();
        try {
            return Optional.of(Instant.parse(Objects.toString(val)));
        } catch (Exception ignored) {
            return Optional.empty();
        }
    }

    private long parseLong(Object val) {
        if (val instanceof Number n) return n.longValue();
        if (val == null) return 0L;
        try {
            return Long.parseLong(val.toString());
        } catch (Exception ignored) {
            return 0L;
        }
    }

    private void appendAppliedEventId(Map<String, Object> meta, String eventIdText) {
        List<String> ids = new ArrayList<>();
        Object existing = meta.get("appliedEventIds");
        if (existing instanceof List<?> list) {
            for (Object item : list) {
                if (item != null) ids.add(item.toString());
            }
        }
        if (!ids.contains(eventIdText)) {
            ids.add(eventIdText);
        }
        if (ids.size() > MAX_APPLIED_EVENT_IDS) {
            ids = new ArrayList<>(ids.subList(ids.size() - MAX_APPLIED_EVENT_IDS, ids.size()));
        }
        meta.put("appliedEventIds", ids);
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
