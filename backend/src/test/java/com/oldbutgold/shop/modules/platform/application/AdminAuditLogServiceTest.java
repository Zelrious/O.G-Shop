package com.oldbutgold.shop.modules.platform.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.platform.infrastructure.persistence.AdminAuditLogRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

@DisplayName("AdminAuditLogServiceTest - UC77 Sanitization & CSV Injection Protection")
class AdminAuditLogServiceTest {

    private AdminAuditLogRepository repository;
    private AdminAuditLogService service;

    @BeforeEach
    void setUp() {
        repository = mock(AdminAuditLogRepository.class);
        service = new AdminAuditLogService(repository, new ObjectMapper());
    }

    @Test
    @DisplayName("BR-UC77-03: redacts sensitive keys recursively in old_values and new_values")
    @SuppressWarnings("unchecked")
    void parseAndSanitizeJson_redactsSensitiveKeys() {
        String json = """
                {
                  "fullName": "Nguyễn A",
                  "passwordHash": "$2a$10$secret",
                  "nested": {
                    "cccdNumber": "079098123456",
                    "otpCode": "123456",
                    "safeNote": "ok"
                  }
                }
                """;
        Map<String, Object> sanitized = service.parseAndSanitizeJson(json);

        assertThat(sanitized.get("fullName")).isEqualTo("Nguyễn A");
        assertThat(sanitized.get("passwordHash")).isEqualTo("[REDACTED]");
        Map<String, Object> nested = (Map<String, Object>) sanitized.get("nested");
        assertThat(nested.get("cccdNumber")).isEqualTo("[REDACTED]");
        assertThat(nested.get("otpCode")).isEqualTo("[REDACTED]");
        assertThat(nested.get("safeNote")).isEqualTo("ok");
    }

    @Test
    @DisplayName("exportCsv prepends UTF-8 BOM and neutralizes Excel formula injection")
    void exportCsv_neutralizesFormulas() {
        Instant t = Instant.parse("2026-12-02T03:00:00Z");
        when(repository.findFilteredPage("ALL", "ALL", null, null, null, 500, 0)).thenReturn(List.of(
                new AdminAuditLogRepository.AuditLogRow(
                        10L, 1L, "=HYPERLINK(\"http://evil\")", "ADMIN",
                        "UPDATE_POLICY", "SYSTEM_FEE_POLICY", 5L,
                        "{}", "{\"note\":\"  +cmd|'/C calc'!A0\"}", "REQ-1", t
                )
        ));

        String csv = service.exportCsv("ALL", "ALL", null, null, null);
        assertThat(csv).startsWith("\uFEFFLog ID,");
        assertThat(csv).contains("'=HYPERLINK(");
        assertThat(AdminAuditLogService.escapeCsv("  +1+2")).isEqualTo("'  +1+2");
        assertThat(AdminAuditLogService.escapeCsv("@SUM(A1)")).isEqualTo("'@SUM(A1)");
    }

    @Test
    @DisplayName("listLogs validates role filter and chronological window")
    void listLogs_validatesArguments() {
        Instant now = Instant.parse("2026-12-02T03:00:00Z");
        assertThatThrownBy(() -> service.listLogs("ALL", "ALL", null, now, now.minusSeconds(10), 0, 25))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Thời gian bắt đầu");

        assertThatThrownBy(() -> service.listLogs("HACKER", "ALL", null, null, null, 0, 25))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Vai trò chủ thể không hợp lệ");
    }
}
