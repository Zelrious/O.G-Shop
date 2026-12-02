package com.oldbutgold.shop.modules.commerce.api;

import com.oldbutgold.shop.modules.commerce.application.AdminSystemFeeService;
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
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/admin/system-fees")
@PreAuthorize("hasRole('ADMIN')")
public class AdminSystemFeeController {

    private final AdminSystemFeeService service;

    public AdminSystemFeeController(AdminSystemFeeService service) {
        this.service = service;
    }

    @GetMapping
    public ResponseEntity<AdminSystemFeeDtos.SystemFeesOverviewResponse> getOverview() {
        return ResponseEntity.ok(service.getOverview());
    }

    @PostMapping("/listing-policies")
    public ResponseEntity<AdminSystemFeeDtos.ListingFeePolicyResponse> createListingFeePolicy(
            @AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody AdminSystemFeeDtos.CreateListingFeePolicyRequest request
    ) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(service.createListingFeePolicy(extractUserId(jwt), request));
    }

    @PostMapping("/transaction-policies")
    public ResponseEntity<AdminSystemFeeDtos.TransactionFeePolicyResponse> createTransactionFeePolicy(
            @AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody AdminSystemFeeDtos.CreateTransactionFeePolicyRequest request
    ) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(service.createTransactionFeePolicy(extractUserId(jwt), request));
    }

    private static Long extractUserId(Jwt jwt) {
        if (jwt == null || jwt.getSubject() == null) {
            throw new AccessDeniedException("Yêu cầu đăng nhập Quản trị viên.");
        }
        return Long.parseLong(jwt.getSubject());
    }
}
