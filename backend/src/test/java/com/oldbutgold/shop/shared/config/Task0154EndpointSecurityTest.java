package com.oldbutgold.shop.shared.config;

import com.oldbutgold.shop.modules.commerce.application.OrderManagementService;
import com.oldbutgold.shop.modules.platform.application.AdminDashboardService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** TASK-0154: API màn người bán chặn KTV/Admin; CSV báo cáo dùng Content-Disposition attachment. */
@ActiveProfiles("test")
@SpringBootTest
@AutoConfigureMockMvc
class Task0154EndpointSecurityTest {
    @Autowired private MockMvc mockMvc;
    @MockitoBean private OrderManagementService orderManagementService;
    @MockitoBean private AdminDashboardService adminDashboardService;

    @Test void staffCannotCallSellerOrderEndpoints() throws Exception {
        for (String role : List.of("ROLE_KTV", "ROLE_ADMIN")) {
            for (String path : List.of("/api/v1/commerce/seller/orders", "/api/v1/commerce/seller/dashboard-summary")) {
                mockMvc.perform(get(path).with(jwt().jwt(j -> j.subject("300"))
                                .authorities(new SimpleGrantedAuthority(role))))
                        .andExpect(status().isForbidden());
            }
        }
        verify(orderManagementService, never()).getSellerDashboardSummary(anyLong());
    }

    @Test void customersReachSellerDashboard() throws Exception {
        for (String role : List.of("ROLE_SELLER", "ROLE_BUYER")) {
            mockMvc.perform(get("/api/v1/commerce/seller/dashboard-summary").with(jwt().jwt(j -> j.subject("301"))
                            .authorities(new SimpleGrantedAuthority(role))))
                    .andExpect(status().isOk());
        }
    }

    @Test void csvExportUsesAttachmentDisposition() throws Exception {
        when(adminDashboardService.exportUsersReportCsv(any(), any(), any(), any(), any(), any()))
                .thenReturn("a,b\n".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        mockMvc.perform(get("/api/v1/admin/dashboard/export/users").with(jwt().jwt(j -> j.subject("1"))
                        .authorities(new SimpleGrantedAuthority("ROLE_ADMIN"))))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Disposition", org.hamcrest.Matchers.startsWith("attachment;")))
                .andExpect(header().string("Content-Disposition", org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("form-data"))));
    }
}
