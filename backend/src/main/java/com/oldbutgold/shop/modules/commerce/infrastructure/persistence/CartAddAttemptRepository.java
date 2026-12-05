package com.oldbutgold.shop.modules.commerce.infrastructure.persistence;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.sql.Timestamp;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/** UC37 command results are separate from CART_CMD, so a rejection never advances item versions. */
@Repository
public class CartAddAttemptRepository {
    public record Result(long productId, int quantity, int status, String message) {}
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public CartAddAttemptRepository(JdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public Optional<Result> find(long buyerId, String key) {
        return jdbc.query("""
                SELECT new_values::text FROM public.audit_logs
                WHERE record_type='audit_logs' AND entity_type='CART_ADD_ATTEMPT'
                  AND user_id=? AND request_id=? ORDER BY log_id DESC LIMIT 1
                """, (rs, n) -> decode(rs.getString(1)), buyerId, key).stream().findFirst();
    }

    public boolean matchesLegacyAdd(long buyerId, String key, long productId, int quantity) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM public.audit_logs
                  WHERE record_type='audit_logs' AND entity_type='CART_CMD'
                    AND user_id=? AND request_id=? AND action='CART_ADD' AND entity_id=?
                    AND (new_values->>'delta')::int=?)
                """, Boolean.class, buyerId, key, productId, quantity));
    }

    public void record(long buyerId, String key, Result result) {
        jdbc.update("""
                INSERT INTO public.audit_logs(user_id, action, entity_type, entity_id, new_values, request_id, record_type)
                VALUES (?, 'CART_ADD_RESULT', 'CART_ADD_ATTEMPT', ?, ?::jsonb, ?, 'audit_logs')
                """, buyerId, result.productId(), encode(result), key);
    }

    /** A cart-holder already notified by UC36 need not get a second notice for the same stock episode. */
    public boolean alreadyNotifiedByUc36(long buyerId, long productId, String reason, long episode) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM public.notifications
                  WHERE record_type='notifications' AND user_id=? AND reference_id=?
                    AND type='CART_ITEM_UNAVAILABLE' AND target_data->>'reason'=?
                    AND (target_data->>'episode')::bigint=?)
                """, Boolean.class, buyerId, productId, reason, episode));
    }

    /**
     * Dedupe key for a rejected add: one notice per (buyer, requested product, reason, stock state).
     * Repeated clicks (each with a fresh commandKey) while nothing changed reuse the same notice;
     * any later sale, release, status/visibility change or UC36 episode yields a new state and a new notice.
     */
    public String rejectionNoticeKey(long buyerId, long requestedProductId, String reason, long uc36Episode) {
        String state = jdbc.query("""
                SELECT p.status || '|' || (p.deleted_at IS NULL) || '|' || COALESCE(p.public_revision_id::text, '-')
                       || '|' || COALESCE(p.quantity_available, 0)
                       || '|' || COALESCE((SELECT max(oi.order_item_id) FROM og_compat.order_items oi
                                           WHERE oi.product_id = p.product_id), 0)
                FROM og_compat.products p WHERE p.product_id = ?
                """, (rs, n) -> rs.getString(1), requestedProductId).stream().findFirst().orElse("missing");
        return buyerId + ":" + requestedProductId + ":" + reason + ":" + uc36Episode + ":" + state;
    }

    public void notifyRejected(long buyerId, String dedupeKey, Long publicProductId, String content, Instant now) {
        UUID event = UUID.nameUUIDFromBytes(("og-uc37:" + dedupeKey).getBytes(StandardCharsets.UTF_8));
        String referenceType = publicProductId == null ? null : "PRODUCT";
        String target = publicProductId == null
                ? encode(Map.of("destination", "MARKETPLACE", "referenceType", "NONE"))
                : encode(Map.of("destination", "PRODUCT_DETAIL", "referenceType", "PRODUCT", "productId", publicProductId));
        Timestamp time = Timestamp.from(now);
        jdbc.update("""
                INSERT INTO public.outbox_events(event_id, aggregate_type, aggregate_id, event_type, payload,
                    occurred_at, available_at, published_at)
                VALUES (?, ?, ?, 'CART_NOTIFICATION', ?::jsonb, ?, ?, ?) ON CONFLICT(event_id) DO NOTHING
                """, event, publicProductId == null ? "NONE" : referenceType,
                publicProductId == null ? Long.toString(buyerId) : publicProductId.toString(), target, time, time, time);
        jdbc.update("""
                INSERT INTO public.notifications(user_id, type, title, content, reference_type, reference_id,
                    created_at, event_id, reference_revision, target_data)
                VALUES (?, 'CART_ADD_UNAVAILABLE', 'Chưa thể thêm mặt hàng vào giỏ', ?, ?, ?, ?, ?, 1, ?::jsonb)
                ON CONFLICT(event_id,user_id) WHERE record_type='notifications' AND event_id IS NOT NULL DO NOTHING
                """, buyerId, content, referenceType, publicProductId, time, event, target);
    }

    private String encode(Object value) {
        try { return json.writeValueAsString(value); }
        catch (JsonProcessingException ex) { throw new IllegalStateException("Cannot serialize cart add result", ex); }
    }

    private Result decode(String value) {
        try { return json.readValue(value, Result.class); }
        catch (JsonProcessingException ex) { throw new IllegalStateException("Cannot read cart add result", ex); }
    }
}
