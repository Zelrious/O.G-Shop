package com.oldbutgold.shop.modules.catalog.application;

import com.oldbutgold.shop.shared.config.EmbeddingProperties;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

class SemanticRecommendationSupportTest {

    @Test
    void blendScore_normalizesHeuristicAndAppliesSemanticWeight() {
        double scoreA = SemanticRecommendationSupport.blendScore(6.0, 12.0, 0.8, 0.6);
        // 0.6 * 0.8 + 0.4 * (6 / 12) = 0.48 + 0.20 = 0.68
        assertThat(scoreA).isCloseTo(0.68, within(1e-9));

        double scoreWithoutVector = SemanticRecommendationSupport.blendScore(12.0, 12.0, 0.0, 0.6);
        // Ứng viên không có vector -> sim = 0 -> 0.6 * 0 + 0.4 * 1.0 = 0.40
        assertThat(scoreWithoutVector).isCloseTo(0.40, within(1e-9));
    }

    @Test
    void blendScore_withZeroWeight_matchesPureHeuristicOrderingAndExcludesSemanticOnly() {
        double highHeuristicNoVector = SemanticRecommendationSupport.blendScore(10.0, 10.0, 0.0, 0.0);
        double lowHeuristicHighVector = SemanticRecommendationSupport.blendScore(4.0, 10.0, 1.0, 0.0);
        double semanticOnly = SemanticRecommendationSupport.blendScore(0.0, 10.0, 0.99, 0.0);

        assertThat(highHeuristicNoVector).isCloseTo(1.0, within(1e-9));
        assertThat(lowHeuristicHighVector).isCloseTo(0.4, within(1e-9));
        assertThat(highHeuristicNoVector).isGreaterThan(lowHeuristicHighVector);
        assertThat(semanticOnly).isCloseTo(0.0, within(1e-9));
    }

    @Test
    void blendScore_handlesZeroMaxHeuristicWithoutNaN() {
        double score = SemanticRecommendationSupport.blendScore(0.0, 0.0, 0.75, 0.6);
        assertThat(score).isCloseTo(0.45, within(1e-9));
    }

    @Test
    void applyMinSimilarity_zeroesSimilarityBelowThreshold() {
        assertThat(SemanticRecommendationSupport.applyMinSimilarity(0.64, 0.65)).isZero();
        assertThat(SemanticRecommendationSupport.applyMinSimilarity(0.65, 0.65)).isEqualTo(0.65);
        assertThat(SemanticRecommendationSupport.applyMinSimilarity(0.9, 0.65)).isEqualTo(0.9);
        assertThat(SemanticRecommendationSupport.applyMinSimilarity(0.3, 0.0)).isEqualTo(0.3);
        assertThat(SemanticRecommendationSupport.applyMinSimilarity(1.4, 0.65)).isEqualTo(1.0);
    }

    @Test
    void blendScore_belowThreshold_keepsOnlyHeuristicPart() {
        double sim = SemanticRecommendationSupport.applyMinSimilarity(0.6, 0.65);
        assertThat(SemanticRecommendationSupport.blendScore(0.0, 4.0, sim, 0.6)).isZero();
        assertThat(SemanticRecommendationSupport.blendScore(2.0, 4.0, sim, 0.6)).isCloseTo(0.2, within(1e-9));
    }

    @Test
    void constructor_clampsMinSimilarityAndDefaultsToNoThresholdForLegacyConstructor() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        EmbeddingProperties props = mock(EmbeddingProperties.class);
        assertThat(new SemanticRecommendationSupport(jdbc, props, true, 0.6, 50, 0.65).getMinSimilarity()).isEqualTo(0.65);
        assertThat(new SemanticRecommendationSupport(jdbc, props, true, 0.6, 50, 1.7).getMinSimilarity()).isEqualTo(1.0);
        assertThat(new SemanticRecommendationSupport(jdbc, props, true, 0.6, 50).getMinSimilarity()).isZero();
    }

    @Test
    void distanceToSimilarity_clampsIntoUnitInterval() {
        assertThat(SemanticRecommendationSupport.distanceToSimilarity(0.0)).isCloseTo(1.0, within(1e-9));
        assertThat(SemanticRecommendationSupport.distanceToSimilarity(-0.05)).isCloseTo(1.0, within(1e-9));
        assertThat(SemanticRecommendationSupport.distanceToSimilarity(0.25)).isCloseTo(0.75, within(1e-9));
        assertThat(SemanticRecommendationSupport.distanceToSimilarity(1.0)).isCloseTo(0.0, within(1e-9));
        assertThat(SemanticRecommendationSupport.distanceToSimilarity(1.6)).isCloseTo(0.0, within(1e-9));
        assertThat(SemanticRecommendationSupport.distanceToSimilarity(Double.NaN)).isCloseTo(0.0, within(1e-9));
    }

    @Test
    void computePreferenceVector_appliesWeightsAndTimeDecayAndNormalizesL2() {
        Instant now = Instant.parse("2026-12-06T12:00:00Z");
        // Món 1: tín hiệu trả giá (trọng số 6) mới xảy ra hôm nay -> trọng số hiệu dụng = 6.0 * 1.0 = 6.0
        // Món 2: tín hiệu xem (trọng số 3) cách đây đúng 7 ngày (1 chu kỳ bán rã) -> 3.0 * 0.5 = 1.5
        List<SemanticRecommendationSupport.WeightedItem> history = List.of(
                new SemanticRecommendationSupport.WeightedItem(1L, 6.0, now),
                new SemanticRecommendationSupport.WeightedItem(2L, 3.0, now.minus(Duration.ofDays(7)))
        );
        Map<Long, float[]> vectors = Map.of(
                1L, new float[]{1.0f, 0.0f, 0.0f},
                2L, new float[]{0.0f, 1.0f, 0.0f}
        );

        Optional<float[]> result = SemanticRecommendationSupport.computePreferenceVector(history, vectors, now);
        assertThat(result).isPresent();
        float[] pref = result.get();
        assertThat(pref).hasSize(3);

        // Kỳ vọng: [6.0, 1.5, 0.0] chuẩn hóa L2 -> norm = sqrt(36 + 2.25) = sqrt(38.25)
        double expectedNorm = Math.sqrt(6.0 * 6.0 + 1.5 * 1.5);
        assertThat(pref[0]).isCloseTo((float) (6.0 / expectedNorm), within(1e-5f));
        assertThat(pref[1]).isCloseTo((float) (1.5 / expectedNorm), within(1e-5f));
        assertThat(pref[2]).isCloseTo(0.0f, within(1e-5f));

        double actualL2 = Math.sqrt(pref[0] * pref[0] + pref[1] * pref[1] + pref[2] * pref[2]);
        assertThat(actualL2).isCloseTo(1.0, within(1e-5));
    }

    @Test
    void computePreferenceVector_returnsEmptyWhenHistoryOrVectorsEmpty() {
        Instant now = Instant.parse("2026-12-06T12:00:00Z");
        Map<Long, float[]> vectors = Map.of(1L, new float[]{1.0f, 0.0f});

        assertThat(SemanticRecommendationSupport.computePreferenceVector(List.of(), vectors, now)).isEmpty();
        assertThat(SemanticRecommendationSupport.computePreferenceVector(
                List.of(new SemanticRecommendationSupport.WeightedItem(99L, 3.0, now)), vectors, now
        )).isEmpty();
        assertThat(SemanticRecommendationSupport.computePreferenceVector(
                List.of(new SemanticRecommendationSupport.WeightedItem(1L, 3.0, now)), Map.of(), now
        )).isEmpty();
    }

    @Test
    void vectorLiteral_roundTripsAccurately() {
        float[] original = new float[]{0.5f, -0.25f, 0.0f, 0.875f};
        String literal = SemanticRecommendationSupport.toVectorLiteral(original);
        assertThat(literal).isEqualTo("[0.5,-0.25,0.0,0.875]");

        float[] parsed = SemanticRecommendationSupport.parseVectorLiteral(literal);
        assertThat(parsed).containsExactly(original);
    }

    @Test
    void disabledSupport_returnsEmptyWithoutQueryingDatabase() {
        JdbcTemplate jdbcTemplate = mock(JdbcTemplate.class);
        EmbeddingProperties properties = new EmbeddingProperties(
                "http://localhost:8002", "", "BAAI/bge-m3", Duration.ofSeconds(2), Duration.ofSeconds(30)
        );
        SemanticRecommendationSupport support = new SemanticRecommendationSupport(
                jdbcTemplate, properties, false, 0.6, 50
        );

        assertThat(support.findSimilarNeighbors(10L, 1L, Set.of())).isEmpty();
        assertThat(support.findPersonalizedNeighbors(
                1L, Set.of(), Set.of(10L),
                List.of(new SemanticRecommendationSupport.WeightedItem(10L, 3.0, Instant.now())),
                Instant.now()
        )).isEmpty();
        verifyNoInteractions(jdbcTemplate);
    }
}
