package com.oldbutgold.shop.modules.commerce.api;

import com.oldbutgold.shop.modules.commerce.application.OrderManagementDtos;
import com.oldbutgold.shop.modules.commerce.application.OrderManagementService;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** UC82 BR-UC82-02 (TASK-0157): KTV hủy đơn đã thanh toán khi hàng chưa được ĐVVC lấy, bắt buộc lý do. */
@RestController
@RequestMapping("/api/v1/ktv/orders")
@PreAuthorize("hasRole('KTV')")
public class KtvOrderController {
    private final OrderManagementService orderManagementService;

    public KtvOrderController(OrderManagementService orderManagementService) {
        this.orderManagementService = orderManagementService;
    }

    @PostMapping("/{orderId}/cancel")
    public ResponseEntity<OrderManagementDtos.OrderActionResponse> cancelOrder(
            @AuthenticationPrincipal Jwt jwt,
            @PathVariable Long orderId,
            @RequestBody(required = false) OrderManagementDtos.CancelOrderRequest request
    ) {
        if (jwt == null || jwt.getSubject() == null) {
            throw new AccessDeniedException("Yêu cầu đăng nhập.");
        }
        long ktvId = Long.parseLong(jwt.getSubject());
        String reason = request != null ? request.reason() : null;
        return ResponseEntity.ok(orderManagementService.cancelOrderByKtv(ktvId, orderId, reason));
    }
}
