package com.oldbutgold.shop.modules.catalog.application;

import com.oldbutgold.shop.modules.catalog.api.CatalogDtos;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * TASK-0146: ghi lượt hiển thị (IMPRESSION) và lượt bấm (CLICK) của danh sách gợi ý UC14
 * vào public.recommendation_events để đo tỉ lệ bấm theo nguồn và nơi hiển thị.
 *
 * <p>Ghi lượt hiển thị không bao giờ làm hỏng API gợi ý: lỗi chỉ được log và danh sách
 * vẫn trả về, khi đó {@code requestId} là null và client không gửi lượt bấm.
 */
@Component
public class RecommendationEventRecorder {

    private static final Logger log = LoggerFactory.getLogger(RecommendationEventRecorder.class);

    public static final String SURFACE_HOME = "HOME";
    public static final String SURFACE_PRODUCT_DETAIL = "PRODUCT_DETAIL";

    /** Lượt bấm chỉ được nhận trong khoảng này kể từ lúc danh sách được trả. */
    static final Duration CLICK_WINDOW = Duration.ofHours(24);

    public enum ClickResult { RECORDED, DUPLICATE, NOT_FOUND }

    private final JdbcTemplate jdbcTemplate;

    public RecommendationEventRecorder(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    /**
     * Lưu danh sách đã trả và gắn {@code requestId} vào phản hồi để xác nhận hiển thị sau đó.
     * Danh sách rỗng thì không ghi gì.
     */
    public CatalogDtos.RecommendationResponse recordDelivery(CatalogDtos.RecommendationResponse response,
                                                                String surface,
                                                                Long viewerId,
                                                                Long anchorProductId) {
        if (response == null || response.items() == null || response.items().isEmpty()) {
            return response;
        }
        try {
            UUID requestId = UUID.randomUUID();
            List<Object[]> rows = new ArrayList<>(response.items().size());
            int position = 0;
            for (CatalogDtos.ProductSummaryResponse item : response.items()) {
                rows.add(new Object[]{requestId, surface, response.source(), item.productId(), anchorProductId,
                        position++, viewerId});
            }
            jdbcTemplate.batchUpdate(
                    """
                    INSERT INTO public.recommendation_events(
                        request_id, event_type, surface, source, product_id, anchor_product_id, position, user_id
                    ) VALUES (?::uuid, 'SERVED', ?, ?, ?, ?, ?, ?)
                    ON CONFLICT (request_id, product_id, event_type) DO NOTHING
                    """,
                    rows);
            return response.withRequestId(requestId.toString());
        } catch (Exception ex) {
            log.warn("Không lưu được danh sách gợi ý đã trả (surface={}, source={}): {}",
                    surface, response.source(), ex.getMessage());
            return response;
        }
    }

    /** Xác nhận danh sách đã được giao diện hiển thị. Gửi lặp không tăng số lượt hiển thị. */
    public void confirmImpressions(String requestId, Long viewerId) {
        UUID id = parseRequestId(requestId);
        if (id == null) {
            return;
        }
        jdbcTemplate.update("""
                UPDATE public.recommendation_events
                SET event_type = 'IMPRESSION', occurred_at = now()
                WHERE request_id = ?::uuid AND event_type = 'SERVED'
                  AND occurred_at >= now() - (?::bigint * interval '1 second')
                  AND (user_id IS NULL OR user_id = ?::bigint)
                """, id, CLICK_WINDOW.toSeconds(), viewerId);
    }

    /**
     * Ghi lượt bấm trong cửa sổ theo dõi của danh sách đã trả cho người xem.
     * Khi lượt bấm tới trước yêu cầu xác nhận, chỉ xác nhận món đã bấm.
     */
    @Transactional
    public ClickResult recordClick(String requestId, long productId, Long viewerId) {
        UUID id = parseRequestId(requestId);
        if (id == null) {
            return ClickResult.NOT_FOUND;
        }
        long windowSeconds = CLICK_WINDOW.toSeconds();
        jdbcTemplate.update("""
                UPDATE public.recommendation_events
                SET event_type = 'IMPRESSION', occurred_at = now()
                WHERE request_id = ?::uuid AND product_id = ? AND event_type = 'SERVED'
                  AND occurred_at >= now() - (?::bigint * interval '1 second')
                  AND (user_id IS NULL OR user_id = ?::bigint)
                """, id, productId, windowSeconds, viewerId);
        String impressionFilter = """
                FROM public.recommendation_events
                WHERE request_id = ?::uuid AND product_id = ? AND event_type = 'IMPRESSION'
                  AND occurred_at >= now() - (?::bigint * interval '1 second')
                  AND (user_id IS NULL OR user_id = ?::bigint)
                """;
        Integer impressions = jdbcTemplate.queryForObject(
                "SELECT count(*) " + impressionFilter, Integer.class, id, productId, windowSeconds, viewerId);
        if (impressions == null || impressions == 0) {
            return ClickResult.NOT_FOUND;
        }
        int inserted = jdbcTemplate.update(
                """
                INSERT INTO public.recommendation_events(
                    request_id, event_type, surface, source, product_id, anchor_product_id, position, user_id
                )
                SELECT request_id, 'CLICK', surface, source, product_id, anchor_product_id, position, user_id
                """ + impressionFilter + """
                ON CONFLICT (request_id, product_id, event_type) DO NOTHING
                """,
                id, productId, windowSeconds, viewerId);
        return inserted > 0 ? ClickResult.RECORDED : ClickResult.DUPLICATE;
    }

    private static UUID parseRequestId(String requestId) {
        try {
            return requestId == null ? null : UUID.fromString(requestId);
        } catch (IllegalArgumentException ex) {
            return null;
        }
    }
}
