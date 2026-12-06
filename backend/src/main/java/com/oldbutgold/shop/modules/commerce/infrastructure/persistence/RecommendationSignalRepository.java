package com.oldbutgold.shop.modules.commerce.infrastructure.persistence;

import com.oldbutgold.shop.modules.commerce.application.RecommendationSignalFacade.ProductTouch;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;

@Repository
public class RecommendationSignalRepository {
    private static final int MAX_ROWS = 50;
    private final JdbcTemplate jdbc;

    public RecommendationSignalRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public List<ProductTouch> cartProducts(long buyerId) {
        return jdbc.query("""
                SELECT ci.product_id, MAX(ci.added_at)
                FROM og_compat.cart_items ci
                JOIN og_compat.carts c ON c.cart_id = ci.cart_id
                WHERE c.user_id = ?
                GROUP BY ci.product_id
                ORDER BY MAX(ci.added_at) DESC, ci.product_id DESC
                LIMIT ?
                """, (rs, n) -> new ProductTouch(rs.getLong(1), rs.getTimestamp(2).toInstant()), buyerId, MAX_ROWS);
    }

    public List<ProductTouch> purchasedProducts(long buyerId, Instant since) {
        return jdbc.query("""
                SELECT oi.product_id, MAX(o.created_at)
                FROM og_compat.orders o
                JOIN og_compat.order_items oi ON oi.order_id = o.order_id
                WHERE o.buyer_id = ?
                  AND o.created_at >= ?
                  AND o.status NOT IN ('PAYMENT_PENDING', 'CANCELLED', 'REFUNDED', 'EXPIRED')
                GROUP BY oi.product_id
                ORDER BY MAX(o.created_at) DESC, oi.product_id DESC
                LIMIT ?
                """, (rs, n) -> new ProductTouch(rs.getLong(1), rs.getTimestamp(2).toInstant()),
                buyerId, Timestamp.from(since), MAX_ROWS);
    }
}
