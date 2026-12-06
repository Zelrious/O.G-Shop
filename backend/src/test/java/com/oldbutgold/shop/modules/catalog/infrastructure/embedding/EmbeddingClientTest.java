package com.oldbutgold.shop.modules.catalog.infrastructure.embedding;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class EmbeddingClientTest {

    @Test
    void rejectsVectorsFromAnotherModelWithTheSameDimension() {
        RestClient.Builder builder = RestClient.builder().baseUrl("http://localhost:8002");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        EmbeddingClient client = new EmbeddingClient(builder.build(), 2, "configured-model");
        server.expect(requestTo("http://localhost:8002/api/v1/embeddings"))
                .andRespond(withSuccess("""
                        {"model":"other-model","dim":2,"vectors":[[1.0,0.0]]}
                        """, MediaType.APPLICATION_JSON));

        assertThatThrownBy(() -> client.embed(List.of("test")))
                .isInstanceOf(EmbeddingClient.EmbeddingUnavailableException.class)
                .hasMessageContaining("Model");
        server.verify();
    }

    @Test
    void acceptsVectorsFromTheConfiguredModel() {
        RestClient.Builder builder = RestClient.builder().baseUrl("http://localhost:8002");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        EmbeddingClient client = new EmbeddingClient(builder.build(), 2, "configured-model");
        server.expect(requestTo("http://localhost:8002/api/v1/embeddings"))
                .andRespond(withSuccess("""
                        {"model":"configured-model","dim":2,"vectors":[[1.0,0.0]]}
                        """, MediaType.APPLICATION_JSON));

        assertThat(client.embed(List.of("test"))).singleElement()
                .satisfies(vector -> assertThat(vector).containsExactly(1, 0));
        server.verify();
    }
}
