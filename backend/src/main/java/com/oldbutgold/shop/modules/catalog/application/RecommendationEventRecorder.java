package com.oldbutgold.shop.modules.catalog.application;

import com.oldbutgold.shop.modules.catalog.api.CatalogDtos;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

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
     * Ghi lượt hiển thị cho mọi món trong danh sách và gắn {@code requestId} vào phản hồi.
     * Danh sách rỗng thì không ghi gì.
     */
    public CatalogDtos.RecommendationResponse recordImpressions(CatalogDtos.RecommendationResponse response,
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
                    ) VALUES (?::uuid, 'IMPRESSION', ?, ?, ?, ?, ?, ?)
                    ON CONFLICT (request_id, product_id, event_type) DO NOTHING
                    """,
                    rows);
            return response.withRequestId(requestId.toString());
        } catch (Exception ex) {
            log.warn("Không ghi được lượt hiển thị gợi ý (surface={}, source={}): {}",
                    surface, response.source(), ex.getMessage());
            return response;
        }
    }

    /**
     * Ghi lượt bấm. Chỉ nhận khi món đó nằm trong danh sách đã trả cho {@code requestId}, trong
     * {@link #CLICK_WINDOW}, và người bấm khớp người đã xem (danh sách của khách thì ai cũng bấm được).
     */
    public ClickResult recordClick(String requestId, long productId, Long viewerId) {
        UUID id;
        try {
            id = UUID.fromString(requestId);
        } catch (IllegalArgumentException | NullPointerException ex) {
            return ClickResult.NOT_FOUND;
        }
        String impressionFilter = """
                FROM public.recommendation_events
                WHERE request_id = ?::uuid AND product_id = ? AND event_type = 'IMPRESSION'
                  AND occurred_at >= now() - (?::bigint * interval '1 second')
                  AND (user_id IS NULL OR user_id = ?::bigint)
                """;
        long windowSeconds = CLICK_WINDOW.toSeconds();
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
}
