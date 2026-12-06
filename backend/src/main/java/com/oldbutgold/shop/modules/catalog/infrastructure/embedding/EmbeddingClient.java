package com.oldbutgold.shop.modules.catalog.infrastructure.embedding;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.oldbutgold.shop.shared.config.EmbeddingProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

import java.util.ArrayList;
import java.util.List;

/**
 * HTTP client nội bộ gọi dịch vụ embedding văn bản cho module Catalog (UC14 giai đoạn 3).
 * Mọi lỗi mạng, HTTP 4xx/5xx hoặc phản hồi sai số chiều đều được chuyển thành
 * {@link EmbeddingUnavailableException} để phía gọi tự lùi về thuật toán heuristic.
 */
@Component
public class EmbeddingClient {
    public static final int EXPECTED_DIMENSION = 1024;
    private static final String EMBED_PATH = "/api/v1/embeddings";
    private static final String INTERNAL_TOKEN_HEADER = "X-Internal-Token";

    private static final Logger log = LoggerFactory.getLogger(EmbeddingClient.class);

    private final RestClient restClient;
    private final int expectedDimension;
    private final String expectedModel;

    @Autowired
    public EmbeddingClient(EmbeddingProperties properties) {
        this(buildRestClient(properties), EXPECTED_DIMENSION, properties.modelName());
    }

    EmbeddingClient(RestClient restClient, int expectedDimension, String expectedModel) {
        this.restClient = restClient;
        this.expectedDimension = expectedDimension;
        this.expectedModel = expectedModel;
    }

    private static RestClient buildRestClient(EmbeddingProperties properties) {
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(properties.connectTimeout());
        requestFactory.setReadTimeout(properties.readTimeout());
        return RestClient.builder()
                .baseUrl(properties.baseUrl())
                .requestFactory(requestFactory)
                .defaultHeader(INTERNAL_TOKEN_HEADER, properties.internalToken())
                .build();
    }

    /**
     * Gọi {@code POST /api/v1/embeddings} theo lô và xác thực đủ số vector, đúng số chiều và giá trị hữu hạn.
     * Không ghi log nội dung văn bản hoặc token nội bộ.
     */
    public List<float[]> embed(List<String> texts) {
        if (texts == null || texts.isEmpty()) {
            return List.of();
        }
        for (int i = 0; i < texts.size(); i++) {
            String text = texts.get(i);
            if (text == null || text.isBlank()) {
                throw new EmbeddingUnavailableException("Văn bản đầu vào tại vị trí " + i + " bị rỗng.");
            }
        }

        try {
            EmbeddingResponse response = restClient.post()
                    .uri(EMBED_PATH)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(new EmbeddingRequest(texts))
                    .retrieve()
                    .body(EmbeddingResponse.class);

            if (response == null || response.vectors() == null) {
                throw new EmbeddingUnavailableException("Dịch vụ embedding không trả về dữ liệu vector.");
            }
            if (!expectedModel.equals(response.model())) {
                throw new EmbeddingUnavailableException("Model trả về không khớp với model embedding đã cấu hình.");
            }
            if (response.dim() != expectedDimension) {
                throw new EmbeddingUnavailableException(
                        "Số chiều vector không khớp: nhận " + response.dim() + ", kỳ vọng " + expectedDimension + "."
                );
            }
            if (response.vectors().size() != texts.size()) {
                throw new EmbeddingUnavailableException(
                        "Số lượng vector không khớp: nhận " + response.vectors().size() + ", kỳ vọng " + texts.size() + "."
                );
            }

            List<float[]> validated = new ArrayList<>(response.vectors().size());
            for (int i = 0; i < response.vectors().size(); i++) {
                float[] vector = response.vectors().get(i);
                if (vector == null || vector.length != expectedDimension) {
                    int actualLen = vector == null ? -1 : vector.length;
                    throw new EmbeddingUnavailableException(
                            "Vector tại vị trí " + i + " sai số chiều: nhận " + actualLen + ", kỳ vọng " + expectedDimension + "."
                    );
                }
                for (float value : vector) {
                    if (!Float.isFinite(value)) {
                        throw new EmbeddingUnavailableException("Vector tại vị trí " + i + " chứa giá trị không hữu hạn.");
                    }
                }
                validated.add(vector);
            }
            return List.copyOf(validated);
        } catch (EmbeddingUnavailableException ex) {
            throw ex;
        } catch (HttpStatusCodeException ex) {
            log.warn("Dịch vụ embedding trả về lỗi HTTP {} cho lô {} văn bản.", ex.getStatusCode(), texts.size());
            throw new EmbeddingUnavailableException("Dịch vụ embedding trả về lỗi HTTP " + ex.getStatusCode(), ex);
        } catch (RestClientException ex) {
            log.warn("Không thể gọi dịch vụ embedding cho lô {} văn bản: {}", texts.size(), ex.getMessage());
            throw new EmbeddingUnavailableException("Dịch vụ embedding không khả dụng.", ex);
        } catch (RuntimeException ex) {
            log.warn("Lỗi xử lý phản hồi từ dịch vụ embedding cho lô {} văn bản: {}", texts.size(), ex.getMessage());
            throw new EmbeddingUnavailableException("Phản hồi từ dịch vụ embedding không hợp lệ.", ex);
        }
    }

    private record EmbeddingRequest(List<String> texts) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    private record EmbeddingResponse(String model, int dim, List<float[]> vectors) {
    }

    /** Exception riêng của module Catalog khi không thể lấy vector embedding hợp lệ. */
    public static class EmbeddingUnavailableException extends RuntimeException {
        public EmbeddingUnavailableException(String message) {
            super(message);
        }

        public EmbeddingUnavailableException(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
