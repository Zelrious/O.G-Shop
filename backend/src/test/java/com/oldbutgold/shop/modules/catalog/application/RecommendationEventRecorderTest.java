package com.oldbutgold.shop.modules.catalog.application;

import com.oldbutgold.shop.modules.catalog.api.CatalogDtos;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class RecommendationEventRecorderTest {

    private static CatalogDtos.ProductSummaryResponse item(long id) {
        return new CatalogDtos.ProductSummaryResponse(id, "Món " + id, null, "VND", "GOOD", null, null,
                null, null, false, null, List.of(), null, null);
    }

    @Test
    void impressionFailureKeepsResponseWithoutRequestId() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.batchUpdate(anyString(), anyList())).thenThrow(new DataAccessResourceFailureException("db down"));
        RecommendationEventRecorder recorder = new RecommendationEventRecorder(jdbc);
        var response = new CatalogDtos.RecommendationResponse(List.of(item(1), item(2)), 2, "POPULAR");

        var result = recorder.recordImpressions(response, RecommendationEventRecorder.SURFACE_HOME, 7L, null);

        assertThat(result.items()).hasSize(2);
        assertThat(result.requestId()).isNull();
    }

    @Test
    void emptyListIsNotRecorded() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        RecommendationEventRecorder recorder = new RecommendationEventRecorder(jdbc);
        var response = new CatalogDtos.RecommendationResponse(List.of(), 0, "SIMILAR");

        var result = recorder.recordImpressions(response, RecommendationEventRecorder.SURFACE_PRODUCT_DETAIL, null, 5L);

        assertThat(result.requestId()).isNull();
        verifyNoInteractions(jdbc);
    }

    @Test
    void successGivesRequestId() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        RecommendationEventRecorder recorder = new RecommendationEventRecorder(jdbc);
        var response = new CatalogDtos.RecommendationResponse(List.of(item(3)), 1, "SIMILAR");

        var result = recorder.recordImpressions(response, RecommendationEventRecorder.SURFACE_PRODUCT_DETAIL, null, 5L);

        assertThat(result.requestId()).hasSize(36);
    }

    @Test
    void malformedRequestIdIsNotFoundWithoutQuery() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        RecommendationEventRecorder recorder = new RecommendationEventRecorder(jdbc);

        assertThat(recorder.recordClick("abc", 1L, null)).isEqualTo(RecommendationEventRecorder.ClickResult.NOT_FOUND);
        verifyNoInteractions(jdbc);
    }
}
