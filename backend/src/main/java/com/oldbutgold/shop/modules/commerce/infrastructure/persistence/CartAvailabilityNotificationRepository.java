package com.oldbutgold.shop.modules.commerce.infrastructure.persistence;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public class CartAvailabilityNotificationRepository {
    public static final String ENTITY_UC36_EPISODE = "UC36_EPISODE";
    public static final String NOTIFICATION_TYPE = "CART_ITEM_UNAVAILABLE";

    private final JdbcTemplate jdbc;

    public CartAvailabilityNotificationRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record ProductAvailabilityRow(
            long productId,
            long sellerId,
            String title,
            String status,
            Instant deletedAt,
            Long publicRevisionId,
            String workflowModel,
            int quantityTotal,
            int quantityHeld,
            int quantitySold,
            int quantityUnavailable,
            int quantityAvailable
    ) {}

    public record CartOwnerItemRow(long userId, long productId, String title) {}

    public Optional<ProductAvailabilityRow> findProductAvailability(long productId) {
        List<ProductAvailabilityRow> rows = jdbc.query("""
                SELECT
                    p.product_id,
                    p.seller_id,
                    COALESCE(p.title, 'Sản phẩm #' || p.product_id) AS title,
                    p.status,
                    p.deleted_at,
                    p.public_revision_id,
                    p.workflow_model,
                    COALESCE(p.quantity_total, 0) AS quantity_total,
                    COALESCE(p.quantity_held, 0) AS quantity_held,
                    COALESCE(p.quantity_sold, 0) AS quantity_sold,
                    COALESCE(p.quantity_unavailable, 0) AS quantity_unavailable,
                    COALESCE(p.quantity_available, 0) AS quantity_available
                FROM og_compat.products p
                WHERE p.product_id = ?
                """, (rs, n) -> {
            Timestamp del = rs.getTimestamp("deleted_at");
            return new ProductAvailabilityRow(
                    rs.getLong("product_id"),
                    rs.getLong("seller_id"),
                    rs.getString("title"),
                    rs.getString("status"),
                    del != null ? del.toInstant() : null,
                    rs.getObject("public_revision_id", Long.class),
                    rs.getString("workflow_model"),
                    rs.getInt("quantity_total"),
                    rs.getInt("quantity_held"),
                    rs.getInt("quantity_sold"),
                    rs.getInt("quantity_unavailable"),
                    rs.getInt("quantity_available")
            );
        }, productId);
        return rows.isEmpty() ? Optional.empty() : Optional.of(rows.getFirst());
    }

    /**
     * Returns active buyers (BUYER or SELLER role, status ACTIVE) who currently have {@code productId}
     * in their persistent DB cart, ordered deterministically by user_id ASC.
     */
    public List<Long> findActiveCartOwnersForProduct(long productId) {
        return jdbc.queryForList("""
                SELECT DISTINCT c.user_id
                FROM og_compat.cart_items ci
                JOIN og_compat.carts c ON c.cart_id = ci.cart_id
                JOIN public.users u ON u.user_id = c.user_id AND u.status = 'ACTIVE'
                WHERE ci.product_id = ?
                  AND EXISTS (
                      SELECT 1
                      FROM public.user_roles ur
                      JOIN public.roles r ON r.role_id = ur.role_id
                      WHERE ur.user_id = u.user_id
                        AND r.role_name IN ('BUYER', 'SELLER')
                  )
                ORDER BY c.user_id ASC
                """, Long.class, productId);
    }

    /**
     * Returns all products owned by {@code sellerId} currently present in {@code buyerId}'s DB cart,
     * if {@code buyerId} is an active buyer account.
     */
    public List<CartOwnerItemRow> findActiveBuyerCartItemsFromSeller(long buyerId, long sellerId) {
        return jdbc.query("""
                SELECT c.user_id, ci.product_id, COALESCE(p.title, 'Sản phẩm #' || ci.product_id) AS title
                FROM og_compat.cart_items ci
                JOIN og_compat.carts c ON c.cart_id = ci.cart_id
                JOIN og_compat.products p ON p.product_id = ci.product_id
                JOIN public.users u ON u.user_id = c.user_id AND u.status = 'ACTIVE'
                WHERE c.user_id = ?
                  AND p.seller_id = ?
                  AND EXISTS (
                      SELECT 1
                      FROM public.user_roles ur
                      JOIN public.roles r ON r.role_id = ur.role_id
                      WHERE ur.user_id = u.user_id
                        AND r.role_name IN ('BUYER', 'SELLER')
                  )
                ORDER BY ci.product_id ASC
                """, (rs, n) -> new CartOwnerItemRow(
                rs.getLong("user_id"),
                rs.getLong("product_id"),
                rs.getString("title")
        ), buyerId, sellerId);
    }

    public void lockRecipientProduct(long userId, long productId) {
        jdbc.queryForObject(
                "SELECT pg_advisory_xact_lock(hashtext('uc36_cart_unavail'), hashtext(?))",
                Object.class,
                userId + ":" + productId
        );
    }

    public void lockProductEpisode(long productId) {
        jdbc.queryForObject(
                "SELECT pg_advisory_xact_lock(hashtext('uc36_product_ep'), hashtext(?))",
                Object.class,
                Long.toString(productId)
        );
    }

    public void lockPairBlockEpisode(long userA, long userB) {
        long lo = Math.min(userA, userB);
        long hi = Math.max(userA, userB);
        jdbc.queryForObject(
                "SELECT pg_advisory_xact_lock(hashtext('uc36_block_ep'), hashtext(?))",
                Object.class,
                lo + ":" + hi
        );
    }

    public boolean isPairPurchaseBlocked(long userA, long userB) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (
                    SELECT 1 FROM public.seller_buyer_blocks
                    WHERE ((seller_id = ? AND buyer_id = ?) OR (seller_id = ? AND buyer_id = ?))
                      AND unblocked_at IS NULL
                      AND COALESCE(block_scope, 'ALL') IN ('PURCHASE', 'ALL')
                )
                """, Boolean.class, userA, userB, userB, userA));
    }

    /**
     * Current episode number for product-level availability transitions.
     * Increments whenever a product transitions back to buyable (re-available),
     * preventing permanent lock on (userId, productId, reason) while deduplicating
     * retries and concurrent triggers within the same unavailability episode.
     */
    public long currentProductEpisode(long productId) {
        Long cnt = jdbc.queryForObject("""
                SELECT COUNT(*)
                FROM public.audit_logs
                WHERE record_type = 'audit_logs'
                  AND entity_type = ?
                  AND entity_id = ?
                  AND action = 'UC36_PRODUCT_REAVAILABLE'
                """, Long.class, ENTITY_UC36_EPISODE, productId);
        return cnt != null ? cnt : 0L;
    }

    public boolean hasUnavailabilityNotificationInProductEpisode(long productId, long episodeNo) {
        Boolean exists = jdbc.queryForObject("""
                SELECT EXISTS(
                    SELECT 1
                    FROM public.notifications
                    WHERE record_type = 'notifications'
                      AND type = ?
                      AND reference_type = 'PRODUCT'
                      AND reference_id = ?
                      AND COALESCE((target_data->>'episode')::bigint, -1) = ?
                      AND COALESCE(target_data->>'reason', '') <> 'BLOCKED'
                )
                """, Boolean.class, NOTIFICATION_TYPE, productId, episodeNo);
        return Boolean.TRUE.equals(exists);
    }

    public void recordProductReavailableIfNeeded(long productId, String triggerSource, String triggerRef) {
        lockProductEpisode(productId);
        long currentEp = currentProductEpisode(productId);
        // Only advance episode if at least one UC36 notification was emitted in the current episode,
        // keeping audit_logs compact when products are repeatedly edited while already available.
        if (!hasUnavailabilityNotificationInProductEpisode(productId, currentEp)) {
            return;
        }
        String payload = "{\"productId\":" + productId
                + ",\"nextEpisode\":" + (currentEp + 1)
                + ",\"triggerSource\":\"" + escapeJson(triggerSource) + "\"}";
        jdbc.update("""
                INSERT INTO public.audit_logs(
                    user_id, action, entity_type, entity_id, new_values, request_id, created_at, record_type
                ) VALUES (
                    NULL, 'UC36_PRODUCT_REAVAILABLE', ?, ?, ?::jsonb, ?, clock_timestamp(), 'audit_logs'
                )
                """, ENTITY_UC36_EPISODE, productId, payload, triggerRef);
    }

    public long currentPairBlockEpisode(long userA, long userB) {
        String pairKey = Math.min(userA, userB) + ":" + Math.max(userA, userB);
        Long cnt = jdbc.queryForObject("""
                SELECT COUNT(*)
                FROM public.audit_logs
                WHERE record_type = 'audit_logs'
                  AND entity_type = ?
                  AND action = 'UC36_BLOCK_CLEARED'
                  AND request_id = ?
                """, Long.class, ENTITY_UC36_EPISODE, pairKey);
        return cnt != null ? cnt : 0L;
    }

    public boolean hasBlockNotificationInPairEpisode(long userA, long userB, long episodeNo) {
        String pairKey = Math.min(userA, userB) + ":" + Math.max(userA, userB);
        Boolean exists = jdbc.queryForObject("""
                SELECT EXISTS(
                    SELECT 1
                    FROM public.notifications
                    WHERE record_type = 'notifications'
                      AND type = ?
                      AND COALESCE(target_data->>'reason', '') = 'BLOCKED'
                      AND COALESCE(target_data->>'pairKey', '') = ?
                      AND COALESCE((target_data->>'episode')::bigint, -1) = ?
                )
                """, Boolean.class, NOTIFICATION_TYPE, pairKey, episodeNo);
        return Boolean.TRUE.equals(exists);
    }

    public void recordPairBlockClearedIfNeeded(long userA, long userB, String triggerRef) {
        lockPairBlockEpisode(userA, userB);
        long currentEp = currentPairBlockEpisode(userA, userB);
        if (!hasBlockNotificationInPairEpisode(userA, userB, currentEp)) {
            return;
        }
        String pairKey = Math.min(userA, userB) + ":" + Math.max(userA, userB);
        String payload = "{\"pairKey\":\"" + pairKey + "\",\"nextEpisode\":" + (currentEp + 1) + "}";
        jdbc.update("""
                INSERT INTO public.audit_logs(
                    user_id, action, entity_type, entity_id, new_values, request_id, created_at, record_type
                ) VALUES (
                    NULL, 'UC36_BLOCK_CLEARED', ?, NULL, ?::jsonb, ?, clock_timestamp(), 'audit_logs'
                )
                """, ENTITY_UC36_EPISODE, payload, pairKey);
    }

    /**
     * Atomically inserts an in-app notification in the caller's transaction.
     * Uses deterministic UUIDv3 event_id + PostgreSQL unique partial index (event_id, user_id)
     * so retries and concurrent workers never create duplicate notifications for the same event.
     */
    public boolean insertNotificationIfAbsent(
            long recipientUserId,
            long productId,
            String eventKey,
            String title,
            String content,
            String targetDataJson,
            Instant occurredAt
    ) {
        UUID eventId = UUID.nameUUIDFromBytes(("og-uc36:" + eventKey).getBytes(StandardCharsets.UTF_8));
        Timestamp ts = Timestamp.from(occurredAt);
        jdbc.update("""
                INSERT INTO public.outbox_events(
                    event_id, aggregate_type, aggregate_id, event_type, payload, occurred_at, available_at, published_at
                ) VALUES (?, 'PRODUCT', ?, 'CART_NOTIFICATION', ?::jsonb, ?, ?, ?)
                ON CONFLICT(event_id) DO NOTHING
                """, eventId, Long.toString(productId), targetDataJson, ts, ts, ts);

        int inserted = jdbc.update(con -> {
            var ps = con.prepareStatement("""
                    INSERT INTO public.notifications(
                        user_id, type, title, content, reference_type, reference_id,
                        created_at, event_id, reference_revision, target_data
                    ) VALUES (?, ?, ?, ?, 'PRODUCT', ?, ?, ?, 1, ?::jsonb)
                    ON CONFLICT(event_id, user_id) WHERE record_type = 'notifications' AND event_id IS NOT NULL
                    DO NOTHING
                    """);
            ps.setLong(1, recipientUserId);
            ps.setString(2, NOTIFICATION_TYPE);
            ps.setString(3, title);
            ps.setString(4, content);
            ps.setLong(5, productId);
            ps.setTimestamp(6, ts);
            ps.setObject(7, eventId);
            ps.setString(8, targetDataJson);
            return ps;
        });
        return inserted > 0;
    }

    private static String escapeJson(String raw) {
        if (raw == null) return "";
        return raw.replace("\\", "\\\\").replace("\"", "\\\"");
    }
}

