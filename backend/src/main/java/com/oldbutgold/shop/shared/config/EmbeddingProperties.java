package com.oldbutgold.shop.shared.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.time.Duration;

/**
 * Cấu hình kết nối tới dịch vụ embedding nội bộ (UC14 giai đoạn 3).
 * {@code internalToken} có thể rỗng khi tính năng gợi ý ngữ nghĩa đang tắt.
 */
@ConfigurationProperties(prefix = "app.embedding")
public record EmbeddingProperties(
        String baseUrl,
        String internalToken,
        String modelName,
        Duration connectTimeout,
        Duration readTimeout
) {
    public static final String DEFAULT_BASE_URL = "http://localhost:8002";
    public static final String DEFAULT_MODEL_NAME = "BAAI/bge-m3";
    public static final Duration DEFAULT_CONNECT_TIMEOUT = Duration.ofSeconds(2);
    public static final Duration DEFAULT_READ_TIMEOUT = Duration.ofSeconds(30);

    public EmbeddingProperties {
        baseUrl = (baseUrl == null || baseUrl.isBlank()) ? DEFAULT_BASE_URL : baseUrl.trim();
        internalToken = internalToken == null ? "" : internalToken;
        modelName = (modelName == null || modelName.isBlank()) ? DEFAULT_MODEL_NAME : modelName.trim();
        connectTimeout = connectTimeout != null ? connectTimeout : DEFAULT_CONNECT_TIMEOUT;
        readTimeout = readTimeout != null ? readTimeout : DEFAULT_READ_TIMEOUT;
    }
}
