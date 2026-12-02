package com.oldbutgold.shop.modules.identity.api;

import com.oldbutgold.shop.modules.identity.application.TwoFactorSettingsService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/profile/security/2fa")
public class TwoFactorSettingsController {
    private final TwoFactorSettingsService twoFactorSettingsService;

    public TwoFactorSettingsController(TwoFactorSettingsService twoFactorSettingsService) {
        this.twoFactorSettingsService = twoFactorSettingsService;
    }

    @GetMapping
    public ResponseEntity<TwoFactorSettingsDtos.TwoFactorStatusResponse> getStatus(
            @AuthenticationPrincipal Jwt jwt
    ) {
        long userId = extractUserId(jwt);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(twoFactorSettingsService.getStatus(userId));
    }

    @PostMapping("/otp")
    public ResponseEntity<TwoFactorSettingsDtos.TwoFactorOtpResponse> requestOtp(
            @AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody TwoFactorSettingsDtos.TwoFactorOtpRequest request,
            HttpServletRequest httpRequest
    ) {
        long userId = extractUserId(jwt);
        return ResponseEntity.accepted()
                .cacheControl(CacheControl.noStore())
                .body(twoFactorSettingsService.requestOtp(
                        userId,
                        request.targetEnabled(),
                        request.quickAuthResultId(),
                        httpRequest.getRemoteAddr()
                ));
    }

    @PostMapping("/confirm")
    public ResponseEntity<TwoFactorSettingsDtos.TwoFactorStatusResponse> confirmChange(
            @AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody TwoFactorSettingsDtos.TwoFactorConfirmRequest request
    ) {
        long userId = extractUserId(jwt);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(twoFactorSettingsService.confirmChange(
                        userId,
                        request.targetEnabled(),
                        request.quickAuthResultId(),
                        request.challengeId(),
                        request.code()
                ));
    }

    @PostMapping("/cancel")
    public ResponseEntity<Void> cancelOtp(
            @AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody TwoFactorSettingsDtos.TwoFactorCancelRequest request
    ) {
        long userId = extractUserId(jwt);
        twoFactorSettingsService.cancelOtp(userId, request.challengeId());
        return ResponseEntity.noContent()
                .cacheControl(CacheControl.noStore())
                .build();
    }

    private static long extractUserId(Jwt jwt) {
        if (jwt == null || jwt.getSubject() == null) {
            throw new AccessDeniedException("Chưa xác thực người dùng.");
        }
        try {
            return Long.parseLong(jwt.getSubject());
        } catch (NumberFormatException ex) {
            throw new AccessDeniedException("Phiên đăng nhập không hợp lệ.");
        }
    }
}

