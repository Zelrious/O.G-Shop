package com.oldbutgold.shop.modules.platform.api;

import com.oldbutgold.shop.modules.platform.application.AdminBroadcastService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/admin/broadcasts")
@PreAuthorize("hasRole('ADMIN')")
public class AdminBroadcastController {

    private final AdminBroadcastService service;

    public AdminBroadcastController(AdminBroadcastService service) {
        this.service = service;
    }

    @GetMapping
    public ResponseEntity<AdminBroadcastDtos.BroadcastPageResponse> list(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size
    ) {
        return ResponseEntity.ok(service.listDispatches(page, size));
    }

    @PostMapping("/preview")
    public ResponseEntity<AdminBroadcastDtos.BroadcastPreviewResponse> preview(
            @Valid @RequestBody AdminBroadcastDtos.BroadcastPreviewRequest request
    ) {
        return ResponseEntity.ok(service.previewRecipients(request.targetAudience()));
    }

    @PostMapping
    public ResponseEntity<AdminBroadcastDtos.SendBroadcastResponse> send(
            @AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody AdminBroadcastDtos.SendBroadcastRequest request
    ) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(service.sendBroadcast(extractUserId(jwt), request));
    }

    private static Long extractUserId(Jwt jwt) {
        if (jwt == null || jwt.getSubject() == null) {
            throw new AccessDeniedException("Yêu cầu đăng nhập Quản trị viên.");
        }
        return Long.parseLong(jwt.getSubject());
    }
}
