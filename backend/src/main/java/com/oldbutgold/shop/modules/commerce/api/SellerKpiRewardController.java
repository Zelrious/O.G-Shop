package com.oldbutgold.shop.modules.commerce.api;

import com.oldbutgold.shop.modules.commerce.application.SellerKpiRewardDtos;
import com.oldbutgold.shop.modules.commerce.application.SellerKpiRewardService;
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

import java.time.YearMonth;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/commerce/seller-kpi-rewards")
public class SellerKpiRewardController {

    private final SellerKpiRewardService sellerKpiRewardService;

    public SellerKpiRewardController(SellerKpiRewardService sellerKpiRewardService) {
        this.sellerKpiRewardService = sellerKpiRewardService;
    }

    @GetMapping("/evaluations")
    @PreAuthorize("hasAnyRole('KTV', 'ADMIN')")
    public ResponseEntity<List<SellerKpiRewardDtos.EvaluationQueueItem>> listEvaluations(
            @RequestParam(required = false) String cycleMonth,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) Long sellerId
    ) {
        return ResponseEntity.ok(sellerKpiRewardService.listEvaluations(cycleMonth, status, sellerId));
    }

    @GetMapping("/evaluations/{evaluationId}")
    @PreAuthorize("hasAnyRole('KTV', 'ADMIN')")
    public ResponseEntity<SellerKpiRewardDtos.EvaluationQueueItem> getEvaluationDetail(
            @PathVariable UUID evaluationId
    ) {
        return ResponseEntity.ok(sellerKpiRewardService.getEvaluationDetail(evaluationId));
    }

    @PostMapping("/evaluate")
    @PreAuthorize("hasAnyRole('KTV', 'ADMIN')")
    public ResponseEntity<SellerKpiRewardDtos.EvaluationResult> evaluate(
            @RequestBody SellerKpiRewardDtos.EvaluateRequest request
    ) {
        YearMonth cycle = (request.cycleMonth() != null && !request.cycleMonth().isBlank())
                ? YearMonth.parse(request.cycleMonth().trim())
                : null;
        boolean dryRun = !Boolean.FALSE.equals(request.dryRun());
        if (dryRun) {
            return ResponseEntity.ok(sellerKpiRewardService.evaluateDryRun(request.sellerId(), cycle, request.cutoffAt()));
        }
        return ResponseEntity.ok(sellerKpiRewardService.evaluateAndPersist(request.sellerId(), cycle, request.cutoffAt()));
    }

    @PostMapping("/evaluations/{evaluationId}/approve")
    @PreAuthorize("hasAnyRole('KTV', 'ADMIN')")
    public ResponseEntity<SellerKpiRewardDtos.GrantResult> approveAndGrant(
            @AuthenticationPrincipal Jwt jwt,
            @PathVariable UUID evaluationId,
            @RequestBody(required = false) SellerKpiRewardDtos.ApproveGrantRequest request
    ) {
        long actorId = extractUserId(jwt);
        String note = request != null ? request.approvalNote() : null;
        return ResponseEntity.ok(sellerKpiRewardService.approveAndGrant(evaluationId, actorId, note));
    }

    @PostMapping("/grants/{grantId}/clawback")
    @PreAuthorize("hasAnyRole('KTV', 'ADMIN')")
    public ResponseEntity<SellerKpiRewardDtos.ClawbackResult> clawback(
            @AuthenticationPrincipal Jwt jwt,
            @PathVariable UUID grantId,
            @RequestBody SellerKpiRewardDtos.ClawbackRequest request
    ) {
        long actorId = extractUserId(jwt);
        return ResponseEntity.ok(sellerKpiRewardService.clawbackGrant(
                grantId,
                actorId,
                request != null ? request.amount() : null,
                request != null ? request.reason() : null,
                request != null ? request.commandKey() : null
        ));
    }

    @GetMapping("/sellers/{sellerId}/grants")
    @PreAuthorize("hasAnyRole('KTV', 'ADMIN')")
    public ResponseEntity<List<SellerKpiRewardDtos.GrantResult>> getSellerGrants(
            @PathVariable Long sellerId
    ) {
        return ResponseEntity.ok(sellerKpiRewardService.getGrantHistory(sellerId));
    }

    private static long extractUserId(Jwt jwt) {
        if (jwt == null || jwt.getSubject() == null) {
            throw new AccessDeniedException("Yêu cầu đăng nhập.");
        }
        return Long.parseLong(jwt.getSubject());
    }
}
