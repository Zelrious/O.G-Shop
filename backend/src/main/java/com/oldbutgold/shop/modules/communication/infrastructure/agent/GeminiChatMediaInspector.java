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
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Agent kiểm duyệt ảnh chat dùng Google Gemini ({@code generateContent}, gọi HTTP bằng {@link RestClient}; TASK-0150).
 *
 * <p>Chỉ bật khi {@code app.chat.media-scan.provider=gemini}. Kết quả lấy theo {@code responseSchema}
 * (JSON). Gemini chặn vì an toàn ({@code promptFeedback.blockReason} hoặc {@code finishReason} SAFETY…) → {@code REVIEW}.
 *
 * <p>Lưu ý quyền riêng tư: ở gói miễn phí, Google có thể dùng dữ liệu gửi lên để cải thiện sản phẩm. Chỉ dùng
 * gói miễn phí với ảnh mẫu khi phát triển; vận hành thật cần gói trả phí.
 */
@Component
@ConditionalOnProperty(name = "app.chat.media-scan.provider", havingValue = "gemini")
public class GeminiChatMediaInspector implements ChatMediaInspector {
    private static final Set<String> SAFETY_STOPS =
        Set.of("SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "IMAGE_SAFETY", "RECITATION");

    private final RestClient http;
    private final String model;
    private final int maxTokens;
    private final int maxDimension;

    @Autowired
    public GeminiChatMediaInspector(
        @Value("${app.chat.media-scan.gemini.api-key:}") String apiKey,
        @Value("${app.chat.media-scan.gemini.base-url:https://generativelanguage.googleapis.com}") String baseUrl,
        @Value("${app.chat.media-scan.gemini.model:gemini-3.5-flash}") String model,
        @Value("${app.chat.media-scan.gemini.max-tokens:4096}") int maxTokens,
        @Value("${app.chat.media-scan.gemini.max-dimension:1568}") int maxDimension,
        @Value("${app.chat.media-scan.gemini.connect-timeout:5s}") Duration connectTimeout,
        @Value("${app.chat.media-scan.gemini.read-timeout:40s}") Duration readTimeout) {
        this(buildClient(apiKey, baseUrl, connectTimeout, readTimeout), model, maxTokens, maxDimension);
    }

    GeminiChatMediaInspector(RestClient http, String model, int maxTokens, int maxDimension) {
        if (model == null || model.isBlank() || !model.strip().matches("[A-Za-z0-9._-]+"))
            throw new IllegalStateException("app.chat.media-scan.gemini.model không hợp lệ");
        if (maxTokens < 256) throw new IllegalStateException("app.chat.media-scan.gemini.max-tokens phải ≥ 256");
        if (maxDimension < 200) throw new IllegalStateException("app.chat.media-scan.gemini.max-dimension phải ≥ 200");
        this.http = http;
        this.model = model.strip();
        this.maxTokens = maxTokens;
        this.maxDimension = maxDimension;
    }

    private static RestClient buildClient(String apiKey, String baseUrl, Duration connectTimeout, Duration readTimeout) {
        if (apiKey == null || apiKey.isBlank()) {
            throw new IllegalStateException("CHAT_MEDIA_SCAN_PROVIDER=gemini nhưng chưa đặt GEMINI_API_KEY.");
        }
        // Khóa đi qua header, không đặt vào URL (tránh lọt vào log truy cập).
        return InspectionSupport.client(baseUrl, connectTimeout, readTimeout, "app.chat.media-scan.gemini.read-timeout")
            .defaultHeader("x-goog-api-key", apiKey.strip())
            .build();
    }

    @Override
    public Verdict inspect(byte[] image, String mime) {
        Prepared prepared = InspectionSupport.prepare(image, mime, maxDimension);
        JsonNode response;
        try {
            response = http.post().uri("/v1beta/models/{model}:generateContent", model)
                .contentType(MediaType.APPLICATION_JSON)
                .body(requestBody(prepared))
                .retrieve().body(JsonNode.class);
        } catch (RestClientResponseException e) {
            throw new MediaInspectionException("Gemini API trả HTTP " + e.getStatusCode().value());
        }
        return parse(response);
    }

    Map<String, Object> requestBody(Prepared prepared) {
        Map<String, Object> schema = new LinkedHashMap<>();
        schema.put("type", "OBJECT");
        schema.put("properties", Map.of(
            "decision", Map.of("type", "STRING", "enum", InspectionSupport.DECISIONS),
            "category", Map.of("type", "STRING", "enum", InspectionSupport.CATEGORIES),
            "confidence", Map.of("type", "NUMBER"),
            "reason", Map.of("type", "STRING")));
        schema.put("required", List.of("decision", "category", "confidence", "reason"));
        schema.put("propertyOrdering", List.of("decision", "category", "confidence", "reason"));

        Map<String, Object> generation = new LinkedHashMap<>();
        generation.put("temperature", 0);
        generation.put("maxOutputTokens", maxTokens);
        generation.put("responseMimeType", "application/json");
        generation.put("responseSchema", schema);

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("systemInstruction", Map.of("parts", List.of(Map.of("text", InspectionSupport.SYSTEM_PROMPT))));
        body.put("contents", List.of(Map.of("role", "user", "parts", List.of(
            Map.of("inlineData", Map.of("mimeType", prepared.mime(),
                "data", Base64.getEncoder().encodeToString(prepared.bytes()))),
            Map.of("text", InspectionSupport.USER_PROMPT)))));
        body.put("generationConfig", generation);
        return body;
    }

    Verdict parse(JsonNode response) {
        if (response == null) throw new MediaInspectionException("Gemini API không trả dữ liệu");
        if (!response.path("promptFeedback").path("blockReason").asText("").isEmpty()) return InspectionSupport.refused("Gemini");
        JsonNode candidate = response.path("candidates").path(0);
        if (candidate.isMissingNode()) throw new MediaInspectionException("Gemini không trả kết quả");
        String finish = candidate.path("finishReason").asText("");
        if (SAFETY_STOPS.contains(finish)) return InspectionSupport.refused("Gemini");
        if (!"STOP".equals(finish)) throw new MediaInspectionException("Gemini dừng bất thường: " + finish);
        List<String> texts = new ArrayList<>();
        for (JsonNode part : candidate.path("content").path("parts")) {
            if (part.path("thought").asBoolean(false)) continue; // bỏ phần suy nghĩ của mô hình
            if (part.has("text")) texts.add(part.path("text").asText(""));
        }
        return InspectionSupport.verdict(String.join("", texts), "Gemini");
    }
}
