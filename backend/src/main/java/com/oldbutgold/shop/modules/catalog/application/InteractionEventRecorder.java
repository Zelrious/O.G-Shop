package com.oldbutgold.shop.modules.catalog.application;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;

/**
 * Records real SEARCH and VIEW events into og_compat.interaction_events for UC80 reporting.
 * Failures are logged and never block marketplace browsing.
 */
@Component
public class InteractionEventRecorder {

    private static final Logger log = LoggerFactory.getLogger(InteractionEventRecorder.class);
    private final JdbcTemplate jdbcTemplate;

    public InteractionEventRecorder(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    public void recordProductView(Long userId, String guestFingerprint, long productId) {
        if (jdbcTemplate == null || jdbcTemplate.getDataSource() == null) {
            return;
        }
        try {
            String guestDigest = userId == null ? sha256Hex(guestFingerprint) : null;
            UUID eventId = UUID.randomUUID();
            jdbcTemplate.update(
                    """
                    INSERT INTO og_compat.interaction_events(
                        event_id, user_id, guest_session_digest, event_type, product_id, query_text, occurred_at, source_key
                    ) VALUES (?, ?, ?, 'VIEW', ?, NULL, ?, ?)
                    """,
                    eventId,
                    userId,
                    guestDigest,
                    productId,
                    Timestamp.from(Instant.now()),
                    "VIEW:" + productId + ":" + eventId
            );
        } catch (Exception ex) {
            log.debug("Could not record VIEW interaction event for product {}: {}", productId, ex.getMessage());
        }
    }

    public void recordProductSearch(Long userId, String guestFingerprint, String queryText, List<Long> matchedProductIds) {
        if (jdbcTemplate == null || jdbcTemplate.getDataSource() == null || queryText == null || queryText.isBlank()) {
            return;
        }
        String normalizedQuery = queryText.trim();
        if (normalizedQuery.length() > 200) {
            normalizedQuery = normalizedQuery.substring(0, 200);
        }
        String guestDigest = userId == null ? sha256Hex(guestFingerprint) : null;
        Timestamp now = Timestamp.from(Instant.now());
        try {
            if (matchedProductIds == null || matchedProductIds.isEmpty()) {
                UUID eventId = UUID.randomUUID();
                jdbcTemplate.update(
                        """
                        INSERT INTO og_compat.interaction_events(
                            event_id, user_id, guest_session_digest, event_type, product_id, query_text, occurred_at, source_key
                        ) VALUES (?, ?, ?, 'SEARCH', NULL, ?, ?, ?)
                        """,
                        eventId,
                        userId,
                        guestDigest,
                        normalizedQuery,
                        now,
                        "SEARCH:NONE:" + eventId
                );
                return;
            }
            for (Long productId : matchedProductIds.stream().distinct().limit(12).toList()) {
                UUID eventId = UUID.randomUUID();
                jdbcTemplate.update(
                        """
                        INSERT INTO og_compat.interaction_events(
                            event_id, user_id, guest_session_digest, event_type, product_id, query_text, occurred_at, source_key
                        ) VALUES (?, ?, ?, 'SEARCH', ?, ?, ?, ?)
                        """,
                        eventId,
                        userId,
                        guestDigest,
                        productId,
                        normalizedQuery,
                        now,
                        "SEARCH:" + productId + ":" + eventId
                );
            }
        } catch (Exception ex) {
            log.debug("Could not record SEARCH interaction event for query '{}': {}", normalizedQuery, ex.getMessage());
        }
    }

    private static String sha256Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest((input == null || input.isBlank() ? "anonymous" : input).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (Exception e) {
            return "0".repeat(64);
        }
    }
}

