package com.oldbutgold.shop.modules.commerce.infrastructure.persistence;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;

@Repository
public class CartRepository {
    private static final String ENTITY_CART_CMD = "CART_CMD";
    private static final String ENTITY_CART_IMPORT = "CART_IMPORT";

    private final JdbcTemplate jdbc;

    public CartRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record CartHeader(long cartId, long userId, Instant createdAt, Instant updatedAt) {}

    public record CartItemRow(
            long cartId,
            long productId,
            int quantity,
            Instant addedAt,
            String title,
            BigDecimal listedPrice,
            int quantityAvailable,
            Boolean returnAllowed,
            String thumbnailUrl,
            String condition,
            long sellerId,
            String sellerName,
            String location,
            boolean requiresBuyerEkyc,
            String productStatus,
            Instant productDeletedAt,
            Long publicRevisionId,
            String workflowModel
    ) {}

    public void lockCart(long userId) {
        jdbc.queryForObject(
                "SELECT pg_advisory_xact_lock(hashtext('uc23_cart'), hashtext(?))",
                Object.class,
                Long.toString(userId)
        );
    }

    public boolean isActiveBuyerAccount(long userId) {
        Boolean active = jdbc.queryForObject("""
                SELECT EXISTS(
                    SELECT 1 FROM public.users u
                    WHERE u.record_type = 'users'
                      AND u.user_id = ?
                      AND u.deleted_at IS NULL
                      AND u.status = 'ACTIVE'
                      AND COALESCE(u.governance_state, 'ACTIVE') = 'ACTIVE'
                )
                """, Boolean.class, userId);
        return Boolean.TRUE.equals(active);
    }

    public Optional<CartHeader> findCartByUserId(long userId) {
        List<CartHeader> rows = jdbc.query("""
                SELECT cart_id, user_id, created_at, updated_at
                FROM og_compat.carts
                WHERE user_id = ?
                LIMIT 1
                """, (rs, n) -> new CartHeader(
                rs.getLong("cart_id"),
                rs.getLong("user_id"),
                rs.getTimestamp("created_at") != null ? rs.getTimestamp("created_at").toInstant() : Instant.now(),
                rs.getTimestamp("updated_at") != null ? rs.getTimestamp("updated_at").toInstant() : null
        ), userId);
        return rows.isEmpty() ? Optional.empty() : Optional.of(rows.getFirst());
    }

    public CartHeader ensureCart(long userId) {
        Optional<CartHeader> existing = findCartByUserId(userId);
        if (existing.isPresent()) {
            return existing.get();
        }
        Long cartId = jdbc.queryForObject("""
                INSERT INTO og_compat.carts(user_id, created_at, updated_at)
                VALUES(?, clock_timestamp(), clock_timestamp())
                RETURNING cart_id
                """, Long.class, userId);
        Instant now = Instant.now();
        return new CartHeader(cartId != null ? cartId : 0L, userId, now, now);
    }

    public void touchCart(long cartId) {
        jdbc.update("UPDATE og_compat.carts SET updated_at = clock_timestamp() WHERE cart_id = ?", cartId);
    }

    public Optional<Integer> findItemQuantity(long cartId, long productId) {
        List<Integer> rows = jdbc.query(
                "SELECT quantity FROM og_compat.cart_items WHERE cart_id = ? AND product_id = ?",
                (rs, n) -> rs.getInt(1),
                cartId, productId
        );
        return rows.isEmpty() ? Optional.empty() : Optional.of(rows.getFirst());
    }

    public void insertCartItem(long cartId, long productId, int quantity) {
        jdbc.update("""
                INSERT INTO og_compat.cart_items(cart_id, product_id, quantity, added_at)
                VALUES(?, ?, ?, clock_timestamp())
                """, cartId, productId, quantity);
    }

    public void updateCartItemQuantity(long cartId, long productId, int quantity) {
        jdbc.update("""
                UPDATE og_compat.cart_items
                SET quantity = ?
                WHERE cart_id = ? AND product_id = ?
                """, quantity, cartId, productId);
    }

    public int deleteCartItem(long cartId, long productId) {
        return jdbc.update(
                "DELETE FROM og_compat.cart_items WHERE cart_id = ? AND product_id = ?",
                cartId, productId
        );
    }

    public List<Long> findCartProductIds(long cartId) {
        return jdbc.queryForList("""
                SELECT product_id
                FROM og_compat.cart_items
                WHERE cart_id = ?
                ORDER BY product_id ASC
                """, Long.class, cartId);
    }

    public int clearCartItems(long cartId) {
        return jdbc.update("DELETE FROM og_compat.cart_items WHERE cart_id = ?", cartId);
    }

    public List<CartItemRow> findCartItemsWithLiveProduct(long cartId) {
        return jdbc.query("""
                SELECT
                    ci.cart_id,
                    ci.product_id,
                    ci.quantity,
                    ci.added_at,
                    COALESCE(p.title, 'Sản phẩm #' || ci.product_id) AS title,
                    COALESCE(p.listed_price, 0) AS listed_price,
                    -- TASK-0137: LEGACY_V14 is one item; its stock is its status (see CartService.sellableQuantity).
                    CASE WHEN p.workflow_model = 'LEGACY_V14'
                         THEN CASE WHEN p.status = 'ACTIVE' THEN 1 ELSE 0 END
                         ELSE COALESCE(p.quantity_available, 0) END AS quantity_available,
                    p.return_allowed,
                    (
                        SELECT COALESCE(NULLIF(pm.thumbnail_url, ''), pm.media_url)
                        FROM og_compat.product_media pm
                        WHERE pm.product_id = ci.product_id
                        ORDER BY CASE WHEN pm.media_type = 'IMAGE' THEN 0 ELSE 1 END, pm.display_order ASC, pm.media_id ASC
                        LIMIT 1
                    ) AS thumbnail_url,
                    COALESCE(p.condition, 'GOOD') AS condition,
                    COALESCE(p.seller_id, 0) AS seller_id,
                    COALESCE(u.full_name, 'Người bán #' || COALESCE(p.seller_id, 0)) AS seller_name,
                    p.location,
                    COALESCE(p.requires_buyer_ekyc, FALSE) AS requires_buyer_ekyc,
                    p.status AS product_status,
                    p.deleted_at AS product_deleted_at,
                    p.public_revision_id,
                    p.workflow_model
                FROM og_compat.cart_items ci
                LEFT JOIN og_compat.products p ON p.product_id = ci.product_id
                LEFT JOIN og_compat.users u ON u.user_id = p.seller_id
                WHERE ci.cart_id = ?
                ORDER BY ci.added_at DESC, ci.product_id ASC
                """, (rs, n) -> {
            Timestamp addedTs = rs.getTimestamp("added_at");
            Timestamp deletedTs = rs.getTimestamp("product_deleted_at");
            return new CartItemRow(
                    rs.getLong("cart_id"),
                    rs.getLong("product_id"),
                    rs.getInt("quantity"),
                    addedTs != null ? addedTs.toInstant() : Instant.now(),
                    rs.getString("title"),
                    rs.getBigDecimal("listed_price"),
                    rs.getInt("quantity_available"),
                    rs.getObject("return_allowed", Boolean.class),
                    rs.getString("thumbnail_url"),
                    rs.getString("condition"),
                    rs.getLong("seller_id"),
                    rs.getString("seller_name"),
                    rs.getString("location"),
                    rs.getBoolean("requires_buyer_ekyc"),
                    rs.getString("product_status"),
                    deletedTs != null ? deletedTs.toInstant() : null,
                    rs.getObject("public_revision_id", Long.class),
                    rs.getString("workflow_model")
            );
        }, cartId);
    }

    public long currentCartVersion(long userId) {
        Long version = jdbc.queryForObject("""
                SELECT COALESCE(MAX((new_values->>'version')::bigint), 0)
                FROM public.audit_logs
                WHERE record_type = 'audit_logs'
                  AND user_id = ?
                  AND entity_type = ?
                """, Long.class, userId, ENTITY_CART_CMD);
        return version != null ? version : 0L;
    }

    public long currentItemVersion(long userId, long productId) {
        Long version = jdbc.queryForObject("""
                SELECT COALESCE(MAX((new_values->>'version')::bigint), 0)
                FROM public.audit_logs
                WHERE record_type = 'audit_logs'
                  AND user_id = ?
                  AND entity_type = ?
                  AND entity_id = ?
                """, Long.class, userId, ENTITY_CART_CMD, productId);
        return version != null ? version : 0L;
    }

    public Map<Long, Long> currentItemVersions(long userId) {
        List<Map.Entry<Long, Long>> rows = jdbc.query("""
                SELECT entity_id, COALESCE(MAX((new_values->>'version')::bigint), 0) AS item_ver
                FROM public.audit_logs
                WHERE record_type = 'audit_logs'
                  AND user_id = ?
                  AND entity_type = ?
                  AND entity_id IS NOT NULL
                GROUP BY entity_id
                """, (rs, n) -> Map.entry(rs.getLong("entity_id"), rs.getLong("item_ver")), userId, ENTITY_CART_CMD);
        return rows.stream().collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue, Math::max));
    }

    public boolean hasExecutedCommand(long userId, String commandKey) {
        if (commandKey == null || commandKey.isBlank()) {
            return false;
        }
        Boolean exists = jdbc.queryForObject("""
                SELECT EXISTS(
                    SELECT 1 FROM public.audit_logs
                    WHERE record_type = 'audit_logs'
                      AND user_id = ?
                      AND entity_type = ?
                      AND request_id = ?
                )
                """, Boolean.class, userId, ENTITY_CART_CMD, commandKey);
        return Boolean.TRUE.equals(exists);
    }

    public long recordCommand(long userId, String action, Long productId, String commandKey, String newValuesJson) {
        long nextVersion = currentCartVersion(userId) + 1L;
        String payload = newValuesJson != null && !newValuesJson.isBlank()
                ? newValuesJson
                : "{}";
        jdbc.update("""
                INSERT INTO public.audit_logs(
                    user_id, action, entity_type, entity_id, new_values, request_id, created_at, record_type
                ) VALUES (
                    ?, ?, ?, ?, jsonb_set(?::jsonb, '{version}', to_jsonb(?::bigint), true), ?, clock_timestamp(), 'audit_logs'
                )
                """, userId, action, ENTITY_CART_CMD, productId, payload, nextVersion, commandKey);
        return nextVersion;
    }

    public Optional<String> findImportResultJson(long userId, String importKey) {
        if (importKey == null || importKey.isBlank()) {
            return Optional.empty();
        }
        List<String> rows = jdbc.query("""
                SELECT new_values::text
                FROM public.audit_logs
                WHERE record_type = 'audit_logs'
                  AND user_id = ?
                  AND entity_type = ?
                  AND request_id = ?
                ORDER BY log_id DESC
                LIMIT 1
                """, (rs, n) -> rs.getString(1), userId, ENTITY_CART_IMPORT, importKey);
        return rows.isEmpty() ? Optional.empty() : Optional.of(rows.getFirst());
    }

    public void recordImportResult(long userId, long cartId, String importKey, String summaryJson) {
        jdbc.update("""
                INSERT INTO public.audit_logs(
                    user_id, action, entity_type, entity_id, new_values, request_id, created_at, record_type
                ) VALUES (
                    ?, 'CART_IMPORT', ?, ?, ?::jsonb, ?, clock_timestamp(), 'audit_logs'
                )
                """, userId, ENTITY_CART_IMPORT, cartId, summaryJson, importKey);
    }
}

