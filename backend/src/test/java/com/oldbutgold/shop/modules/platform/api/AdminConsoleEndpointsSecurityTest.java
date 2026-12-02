package com.oldbutgold.shop.modules.platform.api;

import com.oldbutgold.shop.modules.commerce.api.AdminSystemFeeDtos;
import com.oldbutgold.shop.modules.commerce.application.AdminSystemFeeService;
import com.oldbutgold.shop.modules.identity.api.AdminKtvDtos;
import com.oldbutgold.shop.modules.identity.application.AdminKtvAccountService;
import com.oldbutgold.shop.modules.platform.application.AdminAlertService;
import com.oldbutgold.shop.modules.platform.application.AdminAuditLogService;
import com.oldbutgold.shop.modules.platform.application.AdminBroadcastService;
import org.junit.jupiter.api.DisplayName;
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
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@ActiveProfiles("test")
@SpringBootTest
@AutoConfigureMockMvc
@DisplayName("AdminConsoleEndpointsSecurityTest - TASK-0130 Admin-Only RBAC for 5 Admin Domains")
class AdminConsoleEndpointsSecurityTest {

    private static final List<String> ADMIN_GET_PATHS = List.of(
            "/api/v1/admin/ktv-accounts",
            "/api/v1/admin/audit-logs",
            "/api/v1/admin/system-fees",
            "/api/v1/admin/broadcasts",
            "/api/v1/admin/alerts"
    );

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private AdminKtvAccountService ktvAccountService;

    @MockitoBean
    private AdminAuditLogService auditLogService;

    @MockitoBean
    private AdminSystemFeeService systemFeeService;

    @MockitoBean
    private AdminBroadcastService broadcastService;

    @MockitoBean
    private AdminAlertService alertService;

    @Test
    @DisplayName("Unauthenticated requests to all 5 Admin domains return 401")
    void allAdminEndpoints_unauthenticated_return401() throws Exception {
        for (String path : ADMIN_GET_PATHS) {
            mockMvc.perform(get(path)).andExpect(status().isUnauthorized());
        }
        verify(ktvAccountService, never()).listKtvAccounts(any(), any(), anyInt(), anyInt());
        verify(auditLogService, never()).listLogs(any(), any(), any(), any(), any(), anyInt(), anyInt());
        verify(systemFeeService, never()).getOverview();
        verify(broadcastService, never()).listDispatches(anyInt(), anyInt());
        verify(alertService, never()).getOverview(any(), any());
    }

    @Test
    @DisplayName("BUYER, SELLER, and KTV are strictly rejected with 403 on all 5 Admin-only endpoints")
    void allAdminEndpoints_nonAdminRoles_return403() throws Exception {
        for (String role : List.of("ROLE_BUYER", "ROLE_SELLER", "ROLE_KTV")) {
            for (String path : ADMIN_GET_PATHS) {
                mockMvc.perform(get(path)
                                .with(jwt().jwt(j -> j.subject("200"))
                                        .authorities(new SimpleGrantedAuthority(role))))
                        .andExpect(status().isForbidden());
            }
        }
        verify(ktvAccountService, never()).listKtvAccounts(any(), any(), anyInt(), anyInt());
        verify(systemFeeService, never()).getOverview();
    }

    @Test
    @DisplayName("ADMIN succeeds with 200 on all 5 Admin console endpoints")
    void allAdminEndpoints_admin_return200() throws Exception {
        when(ktvAccountService.listKtvAccounts("ALL", null, 0, 20))
                .thenReturn(new AdminKtvDtos.KtvAccountPageResponse(List.of(), 0, 20, 0, 0, 0, 0));
        when(auditLogService.listLogs("ALL", "ALL", null, null, null, 0, 25))
                .thenReturn(new AdminAuditDtos.AuditLogPageResponse(List.of(), 0, 25, 0, 0));
        when(systemFeeService.getOverview())
                .thenReturn(new AdminSystemFeeDtos.SystemFeesOverviewResponse(null, List.of(), null, List.of()));
        when(broadcastService.listDispatches(0, 20))
                .thenReturn(new AdminBroadcastDtos.BroadcastPageResponse(List.of(), 0, 20, 0, 0));
        when(alertService.getOverview(eq(1L), eq("ALL")))
                .thenReturn(new AdminAlertDtos.AdminAlertsOverviewResponse(0, 0, List.of(), List.of()));

        for (String path : ADMIN_GET_PATHS) {
            mockMvc.perform(get(path)
                            .with(jwt().jwt(j -> j.subject("1"))
                                    .authorities(new SimpleGrantedAuthority("ROLE_ADMIN"))))
                    .andExpect(status().isOk());
        }
    }
}
