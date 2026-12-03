package com.oldbutgold.shop.modules.identity.api;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;

import java.time.Instant;
import java.util.UUID;

public final class TwoFactorSettingsDtos {
    private TwoFactorSettingsDtos() {
    }

    public record TwoFactorStatusResponse(
            boolean enabled,
            String maskedEmail,
            Instant verifiedAt,
            Instant updatedAt,
            boolean hasValidEkyc,
            boolean hasValidFaceAuth,
            UUID validQuickAuthResultId,
            Instant faceAuthExpiresAt
    ) {
    }

    public record TwoFactorOtpRequest(
            @NotNull(message = "Vui lòng chọn thao tác bật hoặc tắt 2FA.")
            Boolean targetEnabled,
            @NotNull(message = "Vui lòng hoàn tất xác thực khuôn mặt (UC08) trước khi gửi mã OTP.")
            UUID quickAuthResultId
    ) {
    }

    public record TwoFactorOtpResponse(
            UUID challengeId,
            boolean targetEnabled,
            String maskedEmail,
            Instant expiresAt,
            Instant resendAt,
            int attemptsRemaining
    ) {
    }

    public record TwoFactorConfirmRequest(
            @NotNull(message = "Vui lòng chọn thao tác bật hoặc tắt 2FA.")
            Boolean targetEnabled,
            @NotNull(message = "Vui lòng cung cấp kết quả xác thực khuôn mặt (UC08).")
            UUID quickAuthResultId,
            @NotNull(message = "Vui lòng cung cấp mã phiên OTP.")
            UUID challengeId,
            @NotBlank(message = "Vui lòng nhập mã OTP.")
            String code
    ) {
    }

    public record TwoFactorCancelRequest(
            @NotNull(message = "Vui lòng cung cấp mã phiên OTP cần hủy.")
            UUID challengeId
    ) {
    }
}

