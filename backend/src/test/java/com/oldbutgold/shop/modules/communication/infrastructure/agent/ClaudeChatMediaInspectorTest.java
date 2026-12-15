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
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class ClaudeChatMediaInspectorTest {
    private static final String URL = "https://api.test/v1/messages";
    private final ObjectMapper json = new ObjectMapper();

    private record Setup(ClaudeChatMediaInspector inspector, MockRestServiceServer server) {}

    private static Setup setup(String model, String fallbacks) {
        RestClient.Builder builder = RestClient.builder().baseUrl("https://api.test");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        return new Setup(new ClaudeChatMediaInspector(builder.build(), model, "low", fallbacks, 4096, 400), server);
    }

    private static String reply(String stop, String text) {
        return """
            {"id":"msg_1","type":"message","role":"assistant","model":"claude-opus-5-5","stop_reason":"%s",
             "content":[{"type":"thinking","thinking":"","signature":"x"},{"type":"text","text":%s}]}
            """.formatted(stop, new ObjectMapper().valueToTree(text).toString());
    }

    private static byte[] png(int w, int h) throws Exception {
        BufferedImage image = new BufferedImage(w, h, BufferedImage.TYPE_INT_ARGB);
        image.setRGB(0, 0, 0x80FF0000);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(image, "png", out);
        return out.toByteArray();
    }

    @Test
    void sendsDownscaledJpegWithSchemaAndHeadersAndParsesVerdict() throws Exception {
        Setup s = setup("claude-opus-5-5", "default");
        AtomicReference<JsonNode> sent = new AtomicReference<>();
        s.server().expect(requestTo(URL))
            .andExpect(method(HttpMethod.POST))
            .andExpect(header("anthropic-beta", ClaudeChatMediaInspector.FALLBACK_BETA))
            .andExpect(request -> sent.set(json.readTree(((MockClientHttpRequest) request).getBodyAsString(StandardCharsets.UTF_8))))
            .andRespond(withSuccess(reply("end_turn",
                "{\"decision\":\"BLOCK\",\"category\":\"QR_CODE\",\"confidence\":0.93,\"reason\":\"Ảnh chứa mã QR thanh toán.\"}"),
                MediaType.APPLICATION_JSON));

        Verdict verdict = s.inspector().inspect(png(1600, 800), "image/png");

        assertThat(verdict).isEqualTo(new Verdict(Decision.BLOCK, "QR_CODE", 0.93, "Ảnh chứa mã QR thanh toán."));
        JsonNode body = sent.get();
        assertThat(body.path("model").asText()).isEqualTo("claude-opus-5-5");
        assertThat(body.path("fallbacks").asText()).isEqualTo("default");
        assertThat(body.path("output_config").path("effort").asText()).isEqualTo("low");
        assertThat(body.path("output_config").path("format").path("type").asText()).isEqualTo("json_schema");
        assertThat(body.path("output_config").path("format").path("schema").path("additionalProperties").asBoolean(true)).isFalse();
        assertThat(body.has("thinking")).isFalse();
        JsonNode image = body.path("messages").get(0).path("content").get(0);
        assertThat(image.path("source").path("media_type").asText()).isEqualTo("image/jpeg");
        BufferedImage decoded = ImageIO.read(new ByteArrayInputStream(Base64.getDecoder().decode(image.path("source").path("data").asText())));
        assertThat(decoded.getWidth()).isEqualTo(400);
        assertThat(decoded.getHeight()).isEqualTo(200);
        // Chỉ ảnh và câu hỏi cố định được gửi đi.
        assertThat(body.toString()).doesNotContain("conversation").doesNotContain("userId");
        s.server().verify();
    }

    @Test
    void haikuModelOmitsServerSideFallbacks() throws Exception {
        Setup s = setup("claude-haiku-5-5", "default");
        AtomicReference<JsonNode> sent = new AtomicReference<>();
        s.server().expect(requestTo(URL))
            .andExpect(request -> {
                assertThat(request.getHeaders().containsKey("anthropic-beta")).isFalse();
                sent.set(json.readTree(((MockClientHttpRequest) request).getBodyAsString(StandardCharsets.UTF_8)));
            })
            .andRespond(withSuccess(reply("end_turn",
                "{\"decision\":\"ALLOW\",\"category\":\"NONE\",\"confidence\":0.99,\"reason\":\"\"}"), MediaType.APPLICATION_JSON));

        assertThat(s.inspector().inspect(png(10, 10), "image/png").decision()).isEqualTo(Decision.ALLOW);
        assertThat(sent.get().has("fallbacks")).isFalse();
    }

    @Test
    void webpIsSentAsIsBecauseJdkCannotDecodeIt() {
        byte[] webp = "RIFF\0\0\0\0WEBPVP8 fake".getBytes(StandardCharsets.ISO_8859_1);
        var prepared = InspectionSupport.prepare(webp, "image/webp", 400);
        assertThat(prepared.mime()).isEqualTo("image/webp");
        assertThat(prepared.bytes()).isEqualTo(webp);
    }

    @Test
    void refusalBecomesReviewSoAModeratorLooks() throws Exception {
        Setup s = setup("claude-opus-5-5", "default");
        s.server().expect(requestTo(URL)).andRespond(withSuccess("""
            {"stop_reason":"refusal","stop_details":{"type":"refusal","category":null},"content":[]}
            """, MediaType.APPLICATION_JSON));

        Verdict verdict = s.inspector().inspect(png(10, 10), "image/png");
        assertThat(verdict.decision()).isEqualTo(Decision.REVIEW);
        assertThat(verdict.category()).isEqualTo("OTHER");
    }

    @Test
    void httpErrorThrowsWithoutLeakingResponseBody() throws Exception {
        Setup s = setup("claude-opus-5-5", "default");
        s.server().expect(requestTo(URL)).andRespond(withStatus(HttpStatus.TOO_MANY_REQUESTS)
            .contentType(MediaType.APPLICATION_JSON).body("{\"error\":{\"message\":\"secret-detail\"}}"));

        assertThatThrownBy(() -> s.inspector().inspect(png(10, 10), "image/png"))
            .isInstanceOf(MediaInspectionException.class)
            .hasMessageContaining("429")
            .hasMessageNotContaining("secret-detail");
    }

    @Test
    void truncatedOrMalformedOutputThrows() throws Exception {
        Setup s = setup("claude-opus-5-5", "");
        s.server().expect(requestTo(URL)).andRespond(withSuccess(reply("max_tokens", "{\"decision\":"), MediaType.APPLICATION_JSON));
        s.server().expect(requestTo(URL)).andRespond(withSuccess(reply("end_turn", "not json"), MediaType.APPLICATION_JSON));
        s.server().expect(requestTo(URL)).andRespond(withSuccess(reply("end_turn",
            "{\"decision\":\"MAYBE\",\"category\":\"NONE\",\"confidence\":0.5,\"reason\":\"\"}"), MediaType.APPLICATION_JSON));

        for (int i = 0; i < 3; i++) {
            assertThatThrownBy(() -> s.inspector().inspect(png(10, 10), "image/png")).isInstanceOf(MediaInspectionException.class);
        }
        s.server().verify();
    }

    @Test
    void rejectsUnsupportedMimeAndMissingKey() {
        assertThatThrownBy(() -> InspectionSupport.prepare(new byte[]{1}, "video/mp4", 400))
            .isInstanceOf(MediaInspectionException.class);
        assertThatThrownBy(() -> new ClaudeChatMediaInspector(" ", "https://api.test", "claude-opus-5-5", "low", "default",
            4096, 1568, Duration.ofSeconds(5), Duration.ofSeconds(40)))
            .isInstanceOf(IllegalStateException.class).hasMessageContaining("ANTHROPIC_API_KEY");
        assertThatThrownBy(() -> new ClaudeChatMediaInspector("k", "https://api.test", "claude-opus-5-5", "low", "default",
            4096, 1568, Duration.ofSeconds(5), Duration.ofSeconds(70)))
            .isInstanceOf(IllegalStateException.class).hasMessageContaining("read-timeout");
    }
}
