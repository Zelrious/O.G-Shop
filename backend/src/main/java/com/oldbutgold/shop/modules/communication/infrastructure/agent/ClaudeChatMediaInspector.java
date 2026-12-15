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

/**
 * Agent kiểm duyệt ảnh chat dùng Claude (Messages API, gọi HTTP trực tiếp bằng {@link RestClient}; TASK-0150).
 *
 * <p>Chỉ bật khi {@code app.chat.media-scan.provider=claude}. Gửi đi đúng hai thứ: ảnh đã tiền xử lý
 * ({@link InspectionSupport#prepare}) và prompt chính sách cố định. Không gửi mã người dùng, hội thoại hay nội dung chat.
 *
 * <p>Kết quả lấy theo structured output ({@code output_config.format} JSON schema). Mô hình từ chối
 * ({@code stop_reason=refusal}) → {@code REVIEW}. Lỗi HTTP, hết thời gian chờ, {@code max_tokens} hoặc JSON sai
 * → {@link MediaInspectionException}; tầng application thử lại rồi chuyển KTV.
 */
@Component
@ConditionalOnProperty(name = "app.chat.media-scan.provider", havingValue = "claude")
public class ClaudeChatMediaInspector implements ChatMediaInspector {
    static final String MESSAGES_PATH = "/v1/messages";
    static final String API_VERSION = "2026-10-21";
    static final String FALLBACK_BETA = "server-side-fallback-2026-07-01";

    private final RestClient http;
    private final String model;
    private final String effort;
    private final String fallbacks;
    private final int maxTokens;
    private final int maxDimension;

    @Autowired
    public ClaudeChatMediaInspector(
        @Value("${app.chat.media-scan.claude.api-key:}") String apiKey,
        @Value("${app.chat.media-scan.claude.base-url:https://api.anthropic.com}") String baseUrl,
        @Value("${app.chat.media-scan.claude.model:claude-opus-5-5}") String model,
        @Value("${app.chat.media-scan.claude.effort:low}") String effort,
        @Value("${app.chat.media-scan.claude.fallbacks:default}") String fallbacks,
        @Value("${app.chat.media-scan.claude.max-tokens:4096}") int maxTokens,
        @Value("${app.chat.media-scan.claude.max-dimension:1568}") int maxDimension,
        @Value("${app.chat.media-scan.claude.connect-timeout:5s}") Duration connectTimeout,
        @Value("${app.chat.media-scan.claude.read-timeout:40s}") Duration readTimeout) {
        this(buildClient(apiKey, baseUrl, connectTimeout, readTimeout), model, effort, fallbacks, maxTokens, maxDimension);
    }

    ClaudeChatMediaInspector(RestClient http, String model, String effort, String fallbacks, int maxTokens, int maxDimension) {
        if (model == null || model.isBlank()) throw new IllegalStateException("app.chat.media-scan.claude.model không được rỗng");
        if (maxTokens < 256) throw new IllegalStateException("app.chat.media-scan.claude.max-tokens phải ≥ 256");
        if (maxDimension < 200) throw new IllegalStateException("app.chat.media-scan.claude.max-dimension phải ≥ 200");
        this.http = http;
        this.model = model.strip();
        this.effort = effort == null ? "" : effort.strip();
        // Haiku không có fallback phía máy chủ: gửi tham số này sẽ bị từ chối.
        this.fallbacks = fallbacks == null || this.model.startsWith("claude-haiku") ? "" : fallbacks.strip();
        this.maxTokens = maxTokens;
        this.maxDimension = maxDimension;
    }

    private static RestClient buildClient(String apiKey, String baseUrl, Duration connectTimeout, Duration readTimeout) {
        if (apiKey == null || apiKey.isBlank()) {
            throw new IllegalStateException("CHAT_MEDIA_SCAN_PROVIDER=claude nhưng chưa đặt ANTHROPIC_API_KEY.");
        }
        return InspectionSupport.client(baseUrl, connectTimeout, readTimeout, "app.chat.media-scan.claude.read-timeout")
            .defaultHeader("x-api-key", apiKey.strip())
            .defaultHeader("anthropic-version", API_VERSION)
            .build();
    }

    @Override
    public Verdict inspect(byte[] image, String mime) {
        Prepared prepared = InspectionSupport.prepare(image, mime, maxDimension);
        JsonNode response;
        try {
            var request = http.post().uri(MESSAGES_PATH).contentType(MediaType.APPLICATION_JSON);
            if (!fallbacks.isEmpty()) request = request.header("anthropic-beta", FALLBACK_BETA);
            response = request.body(requestBody(prepared)).retrieve().body(JsonNode.class);
        } catch (RestClientResponseException e) {
            // Không đưa thân phản hồi vào exception: có thể chứa đoạn đầu vào.
            throw new MediaInspectionException("Claude API trả HTTP " + e.getStatusCode().value());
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
        schema.put("additionalProperties", false);

        Map<String, Object> outputConfig = new LinkedHashMap<>();
        if (!effort.isEmpty()) outputConfig.put("effort", effort);
        outputConfig.put("format", Map.of("type", "json_schema", "schema", schema));

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", model);
        body.put("max_tokens", maxTokens);
        body.put("system", InspectionSupport.SYSTEM_PROMPT);
        body.put("output_config", outputConfig);
        if (!fallbacks.isEmpty()) body.put("fallbacks", fallbacks);
        body.put("messages", List.of(Map.of("role", "user", "content", List.of(
            Map.of("type", "image", "source", Map.of(
                "type", "base64", "media_type", prepared.mime(),
                "data", Base64.getEncoder().encodeToString(prepared.bytes()))),
            Map.of("type", "text", "text", InspectionSupport.USER_PROMPT)))));
        return body;
    }

    Verdict parse(JsonNode response) {
        if (response == null) throw new MediaInspectionException("Claude API không trả dữ liệu");
        String stop = response.path("stop_reason").asText("");
        if ("refusal".equals(stop)) return InspectionSupport.refused("Claude");
        if (!"end_turn".equals(stop)) throw new MediaInspectionException("Claude dừng bất thường: " + stop);
        List<String> texts = new ArrayList<>();
        for (JsonNode block : response.path("content")) {
            if ("text".equals(block.path("type").asText())) texts.add(block.path("text").asText(""));
        }
        return InspectionSupport.verdict(String.join("", texts), "Claude");
    }
}
