package com.oldbutgold.shop.modules.communication.infrastructure.agent;

import com.fasterxml.jackson.databind.JsonNode;
import com.oldbutgold.shop.modules.communication.application.ChatMediaInspector;
import com.oldbutgold.shop.modules.communication.infrastructure.agent.InspectionSupport.MediaInspectionException;
import com.oldbutgold.shop.modules.communication.infrastructure.agent.InspectionSupport.Prepared;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

import java.time.Duration;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Agent kiểm duyệt ảnh chat chạy mô hình thị giác cục bộ qua Ollama ({@code POST /api/chat}; TASK-0150).
 *
 * <p>Chỉ bật khi {@code app.chat.media-scan.provider=ollama}. Không cần khóa API, ảnh không rời máy chủ.
 * Kết quả lấy theo structured output ({@code format} = JSON schema). Mô hình phải hỗ trợ ảnh
 * (ví dụ {@code gemma3:4b}, {@code qwen2.5vl:7b}). Lượt gọi đầu có thể chậm vì Ollama nạp mô hình vào GPU.
 */
@Component
@ConditionalOnProperty(name = "app.chat.media-scan.provider", havingValue = "ollama")
public class OllamaChatMediaInspector implements ChatMediaInspector {

    private final RestClient http;
    private final String model;
    private final int maxTokens;
    private final int maxDimension;
    private final String keepAlive;

    @Autowired
    public OllamaChatMediaInspector(
        @Value("${app.chat.media-scan.ollama.base-url:http://localhost:11434}") String baseUrl,
        @Value("${app.chat.media-scan.ollama.model:gemma3:4b}") String model,
        @Value("${app.chat.media-scan.ollama.max-tokens:512}") int maxTokens,
        @Value("${app.chat.media-scan.ollama.max-dimension:1024}") int maxDimension,
        @Value("${app.chat.media-scan.ollama.keep-alive:30m}") String keepAlive,
        @Value("${app.chat.media-scan.ollama.connect-timeout:3s}") Duration connectTimeout,
        @Value("${app.chat.media-scan.ollama.read-timeout:50s}") Duration readTimeout) {
        this(InspectionSupport.client(baseUrl, connectTimeout, readTimeout, "app.chat.media-scan.ollama.read-timeout").build(),
            model, maxTokens, maxDimension, keepAlive);
    }

    OllamaChatMediaInspector(RestClient http, String model, int maxTokens, int maxDimension, String keepAlive) {
        if (model == null || model.isBlank()) throw new IllegalStateException("app.chat.media-scan.ollama.model không được rỗng");
        if (maxTokens < 128) throw new IllegalStateException("app.chat.media-scan.ollama.max-tokens phải ≥ 128");
        if (maxDimension < 200) throw new IllegalStateException("app.chat.media-scan.ollama.max-dimension phải ≥ 200");
        this.http = http;
        this.model = model.strip();
        this.maxTokens = maxTokens;
        this.maxDimension = maxDimension;
        this.keepAlive = keepAlive == null || keepAlive.isBlank() ? "30m" : keepAlive.strip();
    }

    @Override
    public Verdict inspect(byte[] image, String mime) {
        Prepared prepared = InspectionSupport.prepare(image, mime, maxDimension);
        JsonNode response;
        try {
            response = http.post().uri("/api/chat").contentType(MediaType.APPLICATION_JSON)
                .body(requestBody(prepared)).retrieve().body(JsonNode.class);
        } catch (RestClientResponseException e) {
            throw new MediaInspectionException("Ollama trả HTTP " + e.getStatusCode().value());
        }
        return parse(response);
    }

    Map<String, Object> requestBody(Prepared prepared) {
        Map<String, Object> schema = new LinkedHashMap<>();
        schema.put("type", "object");
        schema.put("properties", Map.of(
            "decision", Map.of("type", "string", "enum", InspectionSupport.DECISIONS),
            "category", Map.of("type", "string", "enum", InspectionSupport.CATEGORIES),
            "confidence", Map.of("type", "number"),
            "reason", Map.of("type", "string")));
        schema.put("required", List.of("decision", "category", "confidence", "reason"));

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", model);
        body.put("stream", false);
        body.put("format", schema);
        body.put("keep_alive", keepAlive);
        body.put("options", Map.of("temperature", 0, "num_predict", maxTokens));
        body.put("messages", List.of(
            Map.of("role", "system", "content", InspectionSupport.SYSTEM_PROMPT),
            Map.of("role", "user", "content", InspectionSupport.USER_PROMPT,
                "images", List.of(Base64.getEncoder().encodeToString(prepared.bytes())))));
        return body;
    }

    Verdict parse(JsonNode response) {
        if (response == null) throw new MediaInspectionException("Ollama không trả dữ liệu");
        String done = response.path("done_reason").asText("stop");
        if (!"stop".equals(done)) throw new MediaInspectionException("Ollama dừng bất thường: " + done);
        return InspectionSupport.verdict(response.path("message").path("content").asText(""), "Ollama");
    }
}
