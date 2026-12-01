package com.oldbutgold.shop.modules.payment.api;

import com.oldbutgold.shop.modules.payment.api.KtvEscrowDtos.EscrowListResponse;
import com.oldbutgold.shop.modules.payment.api.KtvEscrowDtos.EscrowOrderDetailResponse;
import com.oldbutgold.shop.modules.payment.application.KtvEscrowService;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/ktv/escrow")
@PreAuthorize("hasRole('KTV')")
public class KtvEscrowController {

    private final KtvEscrowService ktvEscrowService;

    public KtvEscrowController(KtvEscrowService ktvEscrowService) {
        this.ktvEscrowService = ktvEscrowService;
    }

    @GetMapping
    public ResponseEntity<EscrowListResponse> listEscrowOrders(
            @RequestParam(required = false) String query,
            @RequestParam(required = false, defaultValue = "ALL") String status,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size
    ) {
        return ResponseEntity.ok(ktvEscrowService.listEscrowOrders(query, status, page, size));
    }

    @GetMapping("/{orderId}")
    public ResponseEntity<EscrowOrderDetailResponse> getEscrowOrderDetail(@PathVariable long orderId) {
        return ResponseEntity.ok(ktvEscrowService.getEscrowOrderDetail(orderId));
    }
}

