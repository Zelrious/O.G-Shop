package com.oldbutgold.shop.modules.catalog.application;

import com.oldbutgold.shop.modules.catalog.api.CatalogDtos;
import com.oldbutgold.shop.modules.catalog.infrastructure.embedding.EmbeddingClient;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.CategoryEntity;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.CategoryRepository;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductEntity;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductMediaRepository;
import com.oldbutgold.shop.modules.catalog.infrastructure.persistence.ProductRepository;
import com.oldbutgold.shop.modules.communication.application.NegotiatedCheckoutFacade;
import com.oldbutgold.shop.modules.identity.application.IdentityCatalogFacade;
import com.oldbutgold.shop.shared.config.EmbeddingProperties;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.jdbc.core.RowMapper;

import java.lang.reflect.Field;
import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class BuyerRecommendationSemanticFallbackTest {

    private static final long BUYER_ID = 900L;
    private static final long SELLER_A = 101L;
    private static final long SELLER_B = 102L;
    private static final long CAT_CAMERA = 10L;
    private static final long CAT_COLLECTIBLE = 20L;

    private StubJdbcTemplate jdbcTemplate;
    private ProductRepository productRepository;
    private CategoryRepository categoryRepository;
    private ProductMediaRepository productMediaRepository;
    private IdentityCatalogFacade identityCatalogFacade;
    private NegotiatedCheckoutFacade negotiatedCheckoutFacade;

    private ProductEntity sourceCanon;
    private ProductEntity peerSameCatLens;
    private ProductEntity peerSameCatTripod;
    private ProductEntity crossCatPentax;
    private Instant baseTime;

    @BeforeEach
    void setUp() throws Exception {
        baseTime = Instant.parse("2026-12-06T10:00:00Z");

        jdbcTemplate = new StubJdbcTemplate();
        productRepository = mock(ProductRepository.class);
        categoryRepository = mock(CategoryRepository.class);
        productMediaRepository = mock(ProductMediaRepository.class);
        identityCatalogFacade = mock(IdentityCatalogFacade.class);
        negotiatedCheckoutFacade = mock(NegotiatedCheckoutFacade.class);

        CategoryEntity catCamera = new CategoryEntity("Máy ảnh", "cameras", "Máy ảnh cũ", true, 1, baseTime);
        setField(catCamera, "id", CAT_CAMERA);
        CategoryEntity catCollectible = new CategoryEntity("Đồ sưu tầm", "collectibles", "Đồ cổ", true, 2, baseTime);
        setField(catCollectible, "id", CAT_COLLECTIBLE);

        sourceCanon = createProduct(1L, SELLER_A, CAT_CAMERA, "Máy ảnh film Canon AE-1", "Máy chụp film 35mm", baseTime);
        peerSameCatLens = createProduct(2L, SELLER_A, CAT_CAMERA, "Ống kính máy ảnh Canon 50mm", "Ống kính cho máy Canon", baseTime.plusSeconds(20));
        peerSameCatTripod = createProduct(3L, SELLER_B, CAT_CAMERA, "Chân đế tripod nhôm", "Phụ kiện gọn nhẹ", baseTime.plusSeconds(10));
        crossCatPentax = createProduct(4L, SELLER_B, CAT_COLLECTIBLE, "Pentax K1000 cổ điển", "Chụp phim cơ hoàn toàn", baseTime.plusSeconds(30));

        Map<Long, ProductEntity> productsById = Map.of(
                1L, sourceCanon,
                2L, peerSameCatLens,
                3L, peerSameCatTripod,
                4L, crossCatPentax
        );

        when(productRepository.findByIdAndStatusAndDeletedAtIsNull(1L, ProductEntity.STATUS_ACTIVE))
                .thenReturn(Optional.of(sourceCanon));
        when(productRepository.findAllById(any())).thenAnswer(invocation -> {
            Iterable<Long> ids = invocation.getArgument(0);
            List<ProductEntity> found = new ArrayList<>();
            for (Long id : ids) {
                ProductEntity p = productsById.get(id);
                if (p != null) {
                    found.add(p);
                }
            }
            return found;
        });

        when(categoryRepository.findAllById(any())).thenReturn(List.of(catCamera, catCollectible));
        when(productMediaRepository.findByProductIdInOrderByDisplayOrderAscIdAsc(any())).thenReturn(List.of());
        when(identityCatalogFacade.getSellerSummaries(any())).thenReturn(Map.of(
                SELLER_A, new IdentityCatalogFacade.SellerPublicSummary(SELLER_A, "Người bán A", "Uy tín"),
                SELLER_B, new IdentityCatalogFacade.SellerPublicSummary(SELLER_B, "Người bán B", "Uy tín")
        ));
        when(negotiatedCheckoutFacade.findPurchaseBlockedSellerIdsForBuyer(BUYER_ID)).thenReturn(Set.of());
        when(negotiatedCheckoutFacade.findActiveAcceptedOffersForBuyer(BUYER_ID)).thenReturn(Map.of());
        when(negotiatedCheckoutFacade.findOfferedProductsForBuyer(anyLong(), any(Instant.class))).thenReturn(Map.of());

        jdbcTemplate.heuristicCandidateIds = List.of(2L, 3L);
        jdbcTemplate.viewedProductId = 1L;
        jdbcTemplate.viewedAt = Instant.now().minusSeconds(60);
        jdbcTemplate.productCategories = Map.of(1L, CAT_CAMERA);
    }

    @Test
    void similarProducts_whenSemanticThrowsClientException_returnsExactDisabledResult() {
        BuyerRecommendationService disabledService = newServiceWithSupport(disabledSupport());
        CatalogDtos.RecommendationResponse expected = disabledService.similarProducts(1L, BUYER_ID, 8);

        SemanticRecommendationSupport failingSupport = mock(SemanticRecommendationSupport.class);
        when(failingSupport.isEnabled()).thenReturn(true);
        when(failingSupport.findSimilarNeighbors(1L, BUYER_ID, Set.of()))
                .thenThrow(new EmbeddingClient.EmbeddingUnavailableException("Dịch vụ embedding lỗi"));

        BuyerRecommendationService failingService = newServiceWithSupport(failingSupport);
        CatalogDtos.RecommendationResponse actual = failingService.similarProducts(1L, BUYER_ID, 8);

        assertThat(expected.items()).extracting(CatalogDtos.ProductSummaryResponse::productId).containsExactly(2L, 3L);
        assertThat(actual).isEqualTo(expected);
    }

    @Test
    void recommendForBuyer_whenSemanticThrowsClientException_returnsExactDisabledResult() {
        BuyerRecommendationService disabledService = newServiceWithSupport(disabledSupport());
        CatalogDtos.RecommendationResponse expected = disabledService.recommendForBuyer(BUYER_ID, 8);

        SemanticRecommendationSupport failingSupport = mock(SemanticRecommendationSupport.class);
        when(failingSupport.isEnabled()).thenReturn(true);
        when(failingSupport.findPersonalizedNeighbors(anyLong(), any(), any(), any(), any()))
                .thenThrow(new EmbeddingClient.EmbeddingUnavailableException("Dịch vụ embedding lỗi"));

        BuyerRecommendationService failingService = newServiceWithSupport(failingSupport);
        CatalogDtos.RecommendationResponse actual = failingService.recommendForBuyer(BUYER_ID, 8);

        assertThat(expected.source()).isEqualTo(CatalogDtos.RecommendationResponse.PERSONALIZED);
        assertThat(expected.items()).extracting(CatalogDtos.ProductSummaryResponse::productId).containsExactly(2L, 3L);
        assertThat(actual).isEqualTo(expected);
    }

    @Test
    void similarAndRecommend_whenEmbeddingSqlFails_fallBackToExactDisabledResult() {
        BuyerRecommendationService disabledService = newServiceWithSupport(disabledSupport());
        CatalogDtos.RecommendationResponse expectedSimilar = disabledService.similarProducts(1L, BUYER_ID, 8);
        CatalogDtos.RecommendationResponse expectedPersonal = disabledService.recommendForBuyer(BUYER_ID, 8);

        jdbcTemplate.failEmbeddingQueries = true;
        SemanticRecommendationSupport realEnabledSupport = new SemanticRecommendationSupport(
                jdbcTemplate, defaultEmbeddingProperties(), true, 0.6, 50
        );
        BuyerRecommendationService enabledService = newServiceWithSupport(realEnabledSupport);

        assertThat(enabledService.similarProducts(1L, BUYER_ID, 8)).isEqualTo(expectedSimilar);
        assertThat(enabledService.recommendForBuyer(BUYER_ID, 8)).isEqualTo(expectedPersonal);
    }

    @Test
    void similarProducts_whenSemanticEnabled_blendsAndPromotesCrossCategorySemanticMatch() {
        SemanticRecommendationSupport semanticSupport = mock(SemanticRecommendationSupport.class);
        when(semanticSupport.isEnabled()).thenReturn(true);
        when(semanticSupport.getSemanticWeight()).thenReturn(0.6);
        // Pentax K1000 khác danh mục (heuristic=0) nhưng rất gần về ngữ nghĩa (sim=0.95 -> final=0.57)
        // Chân máy cùng danh mục nhưng không gần về ngữ nghĩa (sim=0.10)
        // Ống kính cùng danh mục + có từ khóa Canon (heuristic max -> 0.4*1.0 + 0.6*0.2 = 0.52)
        when(semanticSupport.findSimilarNeighbors(1L, BUYER_ID, Set.of())).thenReturn(Map.of(
                4L, 0.95,
                2L, 0.20,
                3L, 0.10
        ));

        BuyerRecommendationService service = newServiceWithSupport(semanticSupport);
        CatalogDtos.RecommendationResponse response = service.similarProducts(1L, BUYER_ID, 8);

        assertThat(response.source()).isEqualTo(CatalogDtos.RecommendationResponse.SIMILAR);
        assertThat(response.items()).extracting(CatalogDtos.ProductSummaryResponse::productId)
                .containsExactly(4L, 2L, 3L);
    }

    @Test
    void existingSixArgConstructor_withoutSemanticSupport_keepsHeuristicBehavior() {
        BuyerRecommendationService legacyWired = new BuyerRecommendationService(
                jdbcTemplate,
                productRepository,
                categoryRepository,
                productMediaRepository,
                identityCatalogFacade,
                negotiatedCheckoutFacade
        );

        CatalogDtos.RecommendationResponse similar = legacyWired.similarProducts(1L, BUYER_ID, 8);
        assertThat(similar.items()).extracting(CatalogDtos.ProductSummaryResponse::productId)
                .containsExactly(2L, 3L);
    }

    private BuyerRecommendationService newServiceWithSupport(SemanticRecommendationSupport support) {
        BuyerRecommendationService service = new BuyerRecommendationService(
                jdbcTemplate,
                productRepository,
                categoryRepository,
                productMediaRepository,
                identityCatalogFacade,
                negotiatedCheckoutFacade
        );
        service.setSemanticRecommendationSupport(support);
        return service;
    }

    private SemanticRecommendationSupport disabledSupport() {
        return new SemanticRecommendationSupport(jdbcTemplate, defaultEmbeddingProperties(), false, 0.6, 50);
    }

    private static EmbeddingProperties defaultEmbeddingProperties() {
        return new EmbeddingProperties(
                "http://localhost:8002", "", "BAAI/bge-m3", Duration.ofSeconds(2), Duration.ofSeconds(30)
        );
    }

    private static ProductEntity createProduct(
            long id,
            long sellerId,
            long categoryId,
            String title,
            String description,
            Instant createdAt
    ) throws Exception {
        ProductEntity entity = new ProductEntity(
                sellerId, categoryId, title, description,
                BigDecimal.valueOf(500_000), "GOOD", "1 năm",
                null, null, null, "Hà Nội", createdAt
        );
        setField(entity, "id", id);
        setField(entity, "status", ProductEntity.STATUS_ACTIVE);
        entity.setPublicRevisionId(id);
        return entity;
    }

    private static void setField(Object target, String fieldName, Object value) throws Exception {
        Field field = target.getClass().getDeclaredField(fieldName);
        field.setAccessible(true);
        field.set(target, value);
    }

    /**
     * JdbcTemplate giả lập tối giản cho unit test không cần DB, tránh rủi ro khớp varargs của Mockito.
     */
    private static final class StubJdbcTemplate extends JdbcTemplate {
        List<Long> heuristicCandidateIds = List.of();
        long viewedProductId;
        Instant viewedAt;
        Map<Long, Long> productCategories = Map.of();
        boolean failEmbeddingQueries = false;

        @Override
        @SuppressWarnings("unchecked")
        public <T> List<T> queryForList(String sql, Class<T> elementType, Object... args) throws DataAccessException {
            if (Long.class.equals(elementType)) {
                return (List<T>) heuristicCandidateIds;
            }
            return List.of();
        }

        @Override
        public <T> List<T> query(String sql, RowMapper<T> rowMapper, Object... args) throws DataAccessException {
            if (sql.contains("product_embeddings")) {
                if (failEmbeddingQueries) {
                    throw new DataAccessResourceFailureException("Simulated pgvector failure");
                }
                return List.of();
            }
            if (sql.contains("interaction_events")) {
                try {
                    ResultSet rs = mock(ResultSet.class);
                    when(rs.getString(1)).thenReturn("VIEW");
                    when(rs.getObject(2)).thenReturn(viewedProductId);
                    when(rs.getLong(2)).thenReturn(viewedProductId);
                    when(rs.getString(3)).thenReturn(null);
                    when(rs.getTimestamp(4)).thenReturn(Timestamp.from(viewedAt));
                    when(rs.getLong(5)).thenReturn(1L);
                    when(rs.getArray(6)).thenReturn(null);
                    return List.of(rowMapper.mapRow(rs, 0));
                } catch (SQLException ex) {
                    throw new IllegalStateException(ex);
                }
            }
            return List.of();
        }

        @Override
        public void query(String sql, RowCallbackHandler rch, Object... args) throws DataAccessException {
            if (sql.contains("product_embeddings")) {
                if (failEmbeddingQueries) {
                    throw new DataAccessResourceFailureException("Simulated pgvector failure");
                }
                return;
            }
            if (sql.contains("product_categories") || sql.contains("FROM og_compat.products")) {
                for (Map.Entry<Long, Long> entry : productCategories.entrySet()) {
                    try {
                        ResultSet rs = mock(ResultSet.class);
                        when(rs.getLong(1)).thenReturn(entry.getKey());
                        when(rs.getLong(2)).thenReturn(entry.getValue());
                        when(rs.wasNull()).thenReturn(false);
                        rch.processRow(rs);
                    } catch (SQLException ex) {
                        throw new IllegalStateException(ex);
                    }
                }
            }
        }
    }
}
