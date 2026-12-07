package com.oldbutgold.shop.modules.communication.infrastructure.agent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.communication.application.ChatMediaInspector.Decision;
import com.oldbutgold.shop.modules.communication.application.ChatMediaInspector.Verdict;
import com.oldbutgold.shop.modules.communication.infrastructure.agent.InspectionSupport.MediaInspectionException;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mock.http.client.MockClientHttpRequest;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class GeminiAndOllamaInspectorTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    private static byte[] png() throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(1200, 600, BufferedImage.TYPE_INT_RGB), "png", out);
        return out.toByteArray();
    }

    private static String quoted(String text) { return JSON.valueToTree(text).toString(); }

    // ---------- Gemini ----------

    private static String geminiReply(String finish, String text) {
        return """
            {"candidates":[{"content":{"role":"model","parts":[{"text":"nghĩ...","thought":true},{"text":%s}]},"finishReason":"%s"}]}
            """.formatted(quoted(text), finish);
    }

    @Test
    void geminiSendsImageWithSchemaAndParsesVerdict() throws Exception {
        RestClient.Builder builder = RestClient.builder().baseUrl("https://gemini.test");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        var inspector = new GeminiChatMediaInspector(builder.build(), "gemini-3.5-flash", 4096, 400);
        AtomicReference<JsonNode> sent = new AtomicReference<>();
        server.expect(requestTo("https://gemini.test/v1beta/models/gemini-3.5-flash:generateContent"))
            .andExpect(method(HttpMethod.POST))
            .andExpect(r -> sent.set(JSON.readTree(((MockClientHttpRequest) r).getBodyAsString(StandardCharsets.UTF_8))))
            .andRespond(withSuccess(geminiReply("STOP",
                "{\"decision\":\"BLOCK\",\"category\":\"CONTACT_INFO\",\"confidence\":0.9,\"reason\":\"Ảnh có số điện thoại.\"}"),
                MediaType.APPLICATION_JSON));

        Verdict verdict = inspector.inspect(png(), "image/png");

        assertThat(verdict).isEqualTo(new Verdict(Decision.BLOCK, "CONTACT_INFO", 0.9, "Ảnh có số điện thoại."));
        JsonNode body = sent.get();
        assertThat(body.path("generationConfig").path("responseMimeType").asText()).isEqualTo("application/json");
        assertThat(body.path("generationConfig").path("responseSchema").path("required")).hasSize(4);
        assertThat(body.path("contents").get(0).path("parts").get(0).path("inlineData").path("mimeType").asText()).isEqualTo("image/jpeg");
        assertThat(body.path("systemInstruction").path("parts").get(0).path("text").asText()).contains("O.G Shop");
        server.verify();
    }

    @Test
    void geminiSafetyBlockBecomesReviewAndOtherStopsThrow() throws Exception {
        RestClient.Builder builder = RestClient.builder().baseUrl("https://gemini.test");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        var inspector = new GeminiChatMediaInspector(builder.build(), "gemini-3.5-flash", 4096, 400);
        server.expect(requestTo("https://gemini.test/v1beta/models/gemini-3.5-flash:generateContent"))
            .andRespond(withSuccess("{\"promptFeedback\":{\"blockReason\":\"SAFETY\"}}", MediaType.APPLICATION_JSON));
        server.expect(requestTo("https://gemini.test/v1beta/models/gemini-3.5-flash:generateContent"))
            .andRespond(withSuccess(geminiReply("IMAGE_SAFETY", ""), MediaType.APPLICATION_JSON));
        server.expect(requestTo("https://gemini.test/v1beta/models/gemini-3.5-flash:generateContent"))
            .andRespond(withSuccess(geminiReply("MAX_TOKENS", "{\"decision\""), MediaType.APPLICATION_JSON));
        server.expect(requestTo("https://gemini.test/v1beta/models/gemini-3.5-flash:generateContent"))
            .andRespond(withStatus(HttpStatus.TOO_MANY_REQUESTS).body("{\"error\":{\"message\":\"quota detail\"}}"));

        assertThat(inspector.inspect(png(), "image/png").decision()).isEqualTo(Decision.REVIEW);
        assertThat(inspector.inspect(png(), "image/png").decision()).isEqualTo(Decision.REVIEW);
        assertThatThrownBy(() -> inspector.inspect(png(), "image/png")).isInstanceOf(MediaInspectionException.class);
        assertThatThrownBy(() -> inspector.inspect(png(), "image/png"))
            .isInstanceOf(MediaInspectionException.class).hasMessageContaining("429").hasMessageNotContaining("quota detail");
        server.verify();
    }

    @Test
    void geminiRequiresKeyAndSaneModel() {
        assertThatThrownBy(() -> new GeminiChatMediaInspector("", "https://gemini.test", "gemini-3.5-flash", 4096, 1568,
            Duration.ofSeconds(5), Duration.ofSeconds(40))).isInstanceOf(IllegalStateException.class).hasMessageContaining("GEMINI_API_KEY");
        assertThatThrownBy(() -> new GeminiChatMediaInspector(RestClient.create(), "../x?key=1", 4096, 400))
            .isInstanceOf(IllegalStateException.class);
    }

    // ---------- Ollama ----------

    @Test
    void ollamaSendsImageWithFormatSchemaAndParsesFencedJson() throws Exception {
        RestClient.Builder builder = RestClient.builder().baseUrl("http://ollama.test");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        var inspector = new OllamaChatMediaInspector(builder.build(), "gemma3:4b", 512, 400, "30m");
        AtomicReference<JsonNode> sent = new AtomicReference<>();
        server.expect(requestTo("http://ollama.test/api/chat"))
            .andExpect(r -> sent.set(JSON.readTree(((MockClientHttpRequest) r).getBodyAsString(StandardCharsets.UTF_8))))
            .andRespond(withSuccess("""
                {"model":"gemma3:4b","message":{"role":"assistant","content":%s},"done":true,"done_reason":"stop"}
                """.formatted(quoted("```json\n{\"decision\":\"ALLOW\",\"category\":\"NONE\",\"confidence\":0.97,\"reason\":\"Ảnh sản phẩm.\"}\n```")),
                MediaType.APPLICATION_JSON));

        Verdict verdict = inspector.inspect(png(), "image/png");

        assertThat(verdict.decision()).isEqualTo(Decision.ALLOW);
        assertThat(verdict.category()).isEqualTo("NONE");
        JsonNode body = sent.get();
        assertThat(body.path("stream").asBoolean(true)).isFalse();
        assertThat(body.path("format").path("type").asText()).isEqualTo("object");
        assertThat(body.path("messages").get(1).path("images")).hasSize(1);
        assertThat(body.path("options").path("temperature").asInt(-1)).isZero();
        server.verify();
    }

    @Test
    void ollamaTruncatedOrBadOutputThrows() throws Exception {
        RestClient.Builder builder = RestClient.builder().baseUrl("http://ollama.test");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        var inspector = new OllamaChatMediaInspector(builder.build(), "gemma3:4b", 512, 400, "30m");
        server.expect(requestTo("http://ollama.test/api/chat")).andRespond(withSuccess(
            "{\"message\":{\"content\":\"{\\\"decision\\\":\"},\"done\":true,\"done_reason\":\"length\"}", MediaType.APPLICATION_JSON));
        server.expect(requestTo("http://ollama.test/api/chat")).andRespond(withSuccess(
            "{\"message\":{\"content\":\"Tôi nghĩ ảnh này ổn\"},\"done\":true,\"done_reason\":\"stop\"}", MediaType.APPLICATION_JSON));
        server.expect(requestTo("http://ollama.test/api/chat")).andRespond(withStatus(HttpStatus.NOT_FOUND)
            .body("{\"error\":\"model 'gemma3:4b' not found\"}"));

        for (int i = 0; i < 3; i++) {
            assertThatThrownBy(() -> inspector.inspect(png(), "image/png")).isInstanceOf(MediaInspectionException.class);
        }
        server.verify();
    }
}
