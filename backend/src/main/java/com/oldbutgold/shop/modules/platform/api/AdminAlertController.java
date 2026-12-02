package com.oldbutgold.shop.modules.platform.api;

import com.oldbutgold.shop.modules.platform.application.AdminAlertService;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/admin/alerts")
@PreAuthorize("hasRole('ADMIN')")
public class AdminAlertController {

    private final AdminAlertService service;

    public AdminAlertController(AdminAlertService service) {
        this.service = service;
    }

    @GetMapping
    public ResponseEntity<AdminAlertDtos.AdminAlertsOverviewResponse> getOverview(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(defaultValue = "ALL") String status
    ) {
        return ResponseEntity.ok(service.getOverview(extractUserId(jwt), status));
    }

    @PostMapping("/payment-cases/{caseId}/resolve")
    public ResponseEntity<AdminAlertDtos.ResolvePaymentCaseResponse> resolvePaymentCase(
            @AuthenticationPrincipal Jwt jwt,
            @PathVariable Long caseId,
            @Valid @RequestBody AdminAlertDtos.ResolvePaymentCaseRequest request
    ) {
        Long adminId = extractUserId(jwt);
        String identifier = jwt.getClaimAsString("email") != null ? jwt.getClaimAsString("email") : "ADMIN#" + adminId;
        return ResponseEntity.ok(service.resolvePaymentCase(adminId, identifier, caseId, request));
    }

    private static Long extractUserId(Jwt jwt) {
        if (jwt == null || jwt.getSubject() == null) {
            throw new AccessDeniedException("Yêu cầu đăng nhập Quản trị viên.");
        }
        return Long.parseLong(jwt.getSubject());
    }
}
