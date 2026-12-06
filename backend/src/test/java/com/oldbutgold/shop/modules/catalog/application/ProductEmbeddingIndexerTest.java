package com.oldbutgold.shop.modules.catalog.application;

import com.oldbutgold.shop.modules.catalog.infrastructure.embedding.EmbeddingClient;
import com.oldbutgold.shop.shared.config.EmbeddingProperties;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

class ProductEmbeddingIndexerTest {

    private static final String MODEL_NAME = "BAAI/bge-m3";

    private JdbcTemplate jdbcTemplate;
    private EmbeddingClient embeddingClient;
    private EmbeddingProperties properties;

    @BeforeEach
    void setUp() {
        jdbcTemplate = mock(JdbcTemplate.class);
        embeddingClient = mock(EmbeddingClient.class);
        properties = new EmbeddingProperties(
                "http://localhost:8002",
                "test-token",
                MODEL_NAME,
                Duration.ofSeconds(2),
                Duration.ofSeconds(30)
        );
    }

    @Test
    @SuppressWarnings("unchecked")
    void indexBatch_indexesOnlyMissingOrHashOrModelMismatchProducts() {
        String unchangedText = ProductEmbeddingIndexer.buildEmbeddingText(
                1L, "Máy ảnh Canon AE-1", "Máy ảnh, Đồ cổ", "GOOD", "Hoạt động tốt"
        );
        String unchangedHash = ProductEmbeddingIndexer.computeContentHash(MODEL_NAME, unchangedText);

        List<ProductEmbeddingIndexer.ActiveProductRow> rows = List.of(
                // Đã khớp model + hash -> phải bỏ qua
                new ProductEmbeddingIndexer.ActiveProductRow(
                        1L, "Máy ảnh Canon AE-1", "Hoạt động tốt", "GOOD", "Máy ảnh, Đồ cổ", MODEL_NAME, unchangedHash
                ),
                // Chưa có dòng trong product_embeddings -> phải lập chỉ mục
                new ProductEmbeddingIndexer.ActiveProductRow(
                        2L, "Pentax K1000 cổ", "Máy film cơ hoàn toàn", "LIKE_NEW", "Máy ảnh", null, null
                ),
                // Đã có vector nhưng nội dung đổi (content_hash khác) -> phải lập chỉ mục lại
                new ProductEmbeddingIndexer.ActiveProductRow(
                        3L, "Bàn phím cơ Keychron K2", "Đã thay switch nâu", "GOOD", "Điện tử", MODEL_NAME, "0".repeat(64)
                ),
                // Model cũ khác model hiện tại -> phải lập chỉ mục lại
                new ProductEmbeddingIndexer.ActiveProductRow(
                        4L, "Đồng hồ Seiko 5", "Máy automatic zin", "FAIR", "Phụ kiện", "old-model", "a".repeat(64)
                )
        );

        when(jdbcTemplate.query(anyString(), any(RowMapper.class), eq(MODEL_NAME))).thenReturn(rows);
        when(embeddingClient.embed(anyList())).thenReturn(List.of(
                new float[]{1.0f, 0.0f},
                new float[]{0.0f, 1.0f},
                new float[]{0.6f, 0.8f}
        ));

        ProductEmbeddingIndexer indexer = new ProductEmbeddingIndexer(jdbcTemplate, embeddingClient, properties, true);
        int indexed = indexer.indexBatch();

        assertThat(indexed).isEqualTo(3);

        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<String>> textsCaptor = ArgumentCaptor.forClass(List.class);
        verify(embeddingClient).embed(textsCaptor.capture());
        List<String> sentTexts = textsCaptor.getValue();
        assertThat(sentTexts).hasSize(3);
        assertThat(sentTexts.get(0)).isEqualTo("Pentax K1000 cổ. Máy ảnh. Tình trạng: LIKE_NEW. Máy film cơ hoàn toàn");
        assertThat(sentTexts.get(1)).isEqualTo("Bàn phím cơ Keychron K2. Điện tử. Tình trạng: GOOD. Đã thay switch nâu");
        assertThat(sentTexts.get(2)).isEqualTo("Đồng hồ Seiko 5. Phụ kiện. Tình trạng: FAIR. Máy automatic zin");

        verify(jdbcTemplate).query(anyString(), any(RowMapper.class), eq(MODEL_NAME));
        verify(jdbcTemplate).update(
                anyString(), eq(2L), eq(MODEL_NAME),
                eq(ProductEmbeddingIndexer.computeContentHash(MODEL_NAME, sentTexts.get(0))),
                eq("[1.0,0.0]")
        );
        verify(jdbcTemplate).update(
                anyString(), eq(3L), eq(MODEL_NAME),
                eq(ProductEmbeddingIndexer.computeContentHash(MODEL_NAME, sentTexts.get(1))),
                eq("[0.0,1.0]")
        );
        verify(jdbcTemplate).update(
                anyString(), eq(4L), eq(MODEL_NAME),
                eq(ProductEmbeddingIndexer.computeContentHash(MODEL_NAME, sentTexts.get(2))),
                eq("[0.6,0.8]")
        );
        verifyNoMoreInteractions(jdbcTemplate);
    }

    @Test
    @SuppressWarnings("unchecked")
    void indexBatch_capsEachRunAt32Products() {
        List<ProductEmbeddingIndexer.ActiveProductRow> rows = new ArrayList<>();
        for (long i = 1; i <= 40; i++) {
            rows.add(new ProductEmbeddingIndexer.ActiveProductRow(
                    i, "Sản phẩm " + i, "Mô tả " + i, "GOOD", "Điện tử", null, null
            ));
        }
        List<float[]> vectors = new ArrayList<>();
        for (int i = 0; i < 32; i++) {
            vectors.add(new float[]{1.0f, 0.0f});
        }

        when(jdbcTemplate.query(anyString(), any(RowMapper.class), eq(MODEL_NAME))).thenReturn(rows);
        when(embeddingClient.embed(anyList())).thenReturn(vectors);

        ProductEmbeddingIndexer indexer = new ProductEmbeddingIndexer(jdbcTemplate, embeddingClient, properties, true);
        int indexed = indexer.indexBatch();

        assertThat(indexed).isEqualTo(32);

        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<String>> textsCaptor = ArgumentCaptor.forClass(List.class);
        verify(embeddingClient).embed(textsCaptor.capture());
        assertThat(textsCaptor.getValue()).hasSize(32);
    }

    @Test
    @SuppressWarnings("unchecked")
    void indexBatch_whenClientThrows_doesNotWriteToDbAndDoesNotRethrow() {
        List<ProductEmbeddingIndexer.ActiveProductRow> rows = List.of(
                new ProductEmbeddingIndexer.ActiveProductRow(
                        10L, "Máy nghe nhạc Sony", "Còn nguyên hộp", "GOOD", "Điện tử", null, null
                )
        );

        when(jdbcTemplate.query(anyString(), any(RowMapper.class), eq(MODEL_NAME))).thenReturn(rows);
        when(embeddingClient.embed(anyList()))
                .thenThrow(new EmbeddingClient.EmbeddingUnavailableException("Dịch vụ embedding không phản hồi"));

        ProductEmbeddingIndexer indexer = new ProductEmbeddingIndexer(jdbcTemplate, embeddingClient, properties, true);

        assertThatCode(() -> {
            int indexed = indexer.indexBatch();
            assertThat(indexed).isZero();
        }).doesNotThrowAnyException();

        verify(jdbcTemplate).query(anyString(), any(RowMapper.class), eq(MODEL_NAME));
        verifyNoMoreInteractions(jdbcTemplate);
    }

    @Test
    void indexBatch_whenDisabled_doesNotCallClientOrDatabase() {
        ProductEmbeddingIndexer indexer = new ProductEmbeddingIndexer(jdbcTemplate, embeddingClient, properties, false);

        int indexed = indexer.indexBatch();

        assertThat(indexed).isZero();
        verifyNoInteractions(embeddingClient, jdbcTemplate);
    }

    @Test
    void buildEmbeddingText_truncatesLongDescriptionAt2000Chars() {
        String longDesc = "a".repeat(2500);
        String text = ProductEmbeddingIndexer.buildEmbeddingText(1L, "Tiêu đề", "Danh mục", "GOOD", longDesc);

        String prefix = "Tiêu đề. Danh mục. Tình trạng: GOOD. ";
        assertThat(text).startsWith(prefix);
        assertThat(text.length()).isEqualTo(prefix.length() + 2000);
    }
}
