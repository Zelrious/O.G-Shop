package com.oldbutgold.shop.modules.platform.api;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class AdminBroadcastDtos {
    private AdminBroadcastDtos() {}

    public record BroadcastItemResponse(
            UUID dispatchId,
            Long senderId,
            String senderName,
            String title,
            String content,
            String targetAudience,
            String priority,
            String destination,
            long recipientCount,
            long readCount,
            Instant createdAt,
            String commandKey
    ) {}

    public record BroadcastPageResponse(
            List<BroadcastItemResponse> items,
            int page,
            int size,
            long totalElements,
            int totalPages
    ) {}

    public record BroadcastPreviewRequest(
            @NotBlank(message = "Đối tượng nhận thông báo không được để trống.")
            String targetAudience
    ) {}

    public record BroadcastPreviewResponse(
            String targetAudience,
            long recipientCount
    ) {}

    public record SendBroadcastRequest(
            @NotBlank(message = "Tiêu đề thông báo không được để trống.")
            @Size(max = 200, message = "Tiêu đề thông báo tối đa 200 ký tự.")
            String title,
            @NotBlank(message = "Nội dung thông báo không được để trống.")
            @Size(max = 4000, message = "Nội dung thông báo tối đa 4000 ký tự.")
            String content,
            @NotBlank(message = "Đối tượng nhận thông báo không được để trống.")
            String targetAudience,
            @NotBlank(message = "Mức độ ưu tiên không được để trống.")
            String priority,
            String destination,
            @Size(max = 150, message = "commandKey tối đa 150 ký tự.")
            String commandKey
    ) {}

    public record SendBroadcastResponse(
            UUID dispatchId,
            String title,
            String targetAudience,
            String priority,
            long recipientCount,
            Instant createdAt,
            boolean idempotentReplay,
            String message
    ) {}
}
