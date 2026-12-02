package com.oldbutgold.shop.modules.identity.api;

import com.oldbutgold.shop.modules.identity.application.AdminKtvAccountService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/admin/ktv-accounts")
@PreAuthorize("hasRole('ADMIN')")
public class AdminKtvAccountController {

    private final AdminKtvAccountService service;

    public AdminKtvAccountController(AdminKtvAccountService service) {
        this.service = service;
    }

    @GetMapping
    public ResponseEntity<AdminKtvDtos.KtvAccountPageResponse> list(
            @RequestParam(defaultValue = "ALL") String status,
            @RequestParam(required = false) String query,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size
    ) {
        return ResponseEntity.ok(service.listKtvAccounts(status, query, page, size));
    }

    @PostMapping
    public ResponseEntity<AdminKtvDtos.KtvAccountResponse> create(
            @AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody AdminKtvDtos.CreateKtvAccountRequest request
    ) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(service.createKtvAccount(extractUserId(jwt), request));
    }

    @PutMapping("/{userId}")
    public ResponseEntity<AdminKtvDtos.KtvAccountResponse> update(
            @AuthenticationPrincipal Jwt jwt,
            @PathVariable Long userId,
            @Valid @RequestBody AdminKtvDtos.UpdateKtvAccountRequest request
    ) {
        return ResponseEntity.ok(service.updateKtvAccount(extractUserId(jwt), userId, request));
    }

    @PostMapping("/{userId}/status")
    public ResponseEntity<AdminKtvDtos.AdminKtvActionResponse> changeStatus(
            @AuthenticationPrincipal Jwt jwt,
            @PathVariable Long userId,
            @Valid @RequestBody AdminKtvDtos.ChangeKtvStatusRequest request
    ) {
        return ResponseEntity.ok(service.changeKtvStatus(extractUserId(jwt), userId, request));
    }

    @PostMapping("/{userId}/reset-password")
    public ResponseEntity<AdminKtvDtos.AdminKtvActionResponse> resetPassword(
            @AuthenticationPrincipal Jwt jwt,
            @PathVariable Long userId,
            @Valid @RequestBody AdminKtvDtos.ResetKtvPasswordRequest request
    ) {
        return ResponseEntity.ok(service.resetKtvPassword(extractUserId(jwt), userId, request));
    }

    private static Long extractUserId(Jwt jwt) {
        if (jwt == null || jwt.getSubject() == null) {
            throw new AccessDeniedException("Yêu cầu đăng nhập Quản trị viên.");
        }
        return Long.parseLong(jwt.getSubject());
    }
}
