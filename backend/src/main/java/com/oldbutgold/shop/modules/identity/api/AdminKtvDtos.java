package com.oldbutgold.shop.modules.identity.api;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.util.List;

public final class AdminKtvDtos {
    private AdminKtvDtos() {}

    public record KtvAccountResponse(
            Long userId,
            String fullName,
            String email,
            String phoneNumber,
            String status,
            long casesResolvedCount,
            Instant createdAt,
            Instant updatedAt
    ) {}

    public record KtvAccountPageResponse(
            List<KtvAccountResponse> items,
            int page,
            int size,
            long totalElements,
            int totalPages,
            long activeCount,
            long inactiveCount
    ) {}

    public record CreateKtvAccountRequest(
            @NotBlank(message = "Họ và tên KTV không được để trống.")
            @Size(max = 120, message = "Họ và tên tối đa 120 ký tự.")
            String fullName,
            @NotBlank(message = "Email không được để trống.")
            @Email(message = "Email không đúng định dạng.")
            @Size(max = 320, message = "Email tối đa 320 ký tự.")
            String email,
            @Size(max = 20, message = "Số điện thoại tối đa 20 ký tự.")
            String phoneNumber,
            @NotBlank(message = "Mật khẩu khởi tạo không được để trống.")
            @NewPassword
            String password
    ) {}

    public record UpdateKtvAccountRequest(
            @NotBlank(message = "Họ và tên KTV không được để trống.")
            @Size(max = 120, message = "Họ và tên tối đa 120 ký tự.")
            String fullName,
            @Size(max = 20, message = "Số điện thoại tối đa 20 ký tự.")
            String phoneNumber
    ) {}

    public record ChangeKtvStatusRequest(
            @NotBlank(message = "Trạng thái không được để trống.")
            String status,
            @Size(max = 500, message = "Lý do tối đa 500 ký tự.")
            String reason
    ) {}

    public record ResetKtvPasswordRequest(
            @NotBlank(message = "Mật khẩu mới không được để trống.")
            @NewPassword
            String newPassword
    ) {}

    public record AdminKtvActionResponse(
            Long userId,
            String status,
            String message
    ) {}
}
