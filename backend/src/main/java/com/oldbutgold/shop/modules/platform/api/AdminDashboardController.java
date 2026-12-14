package com.oldbutgold.shop.modules.platform.api;

import com.oldbutgold.shop.modules.platform.api.AdminDashboardDtos.*;
import com.oldbutgold.shop.modules.platform.application.AdminDashboardService;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

@RestController
@RequestMapping("/api/v1/admin/dashboard")
public class AdminDashboardController {

    private final AdminDashboardService dashboardService;

    public AdminDashboardController(AdminDashboardService dashboardService) {
        this.dashboardService = dashboardService;
    }

    @GetMapping("/stats")
    public ResponseEntity<DashboardStatsResponse> getStats() {
        return ResponseEntity.ok(dashboardService.getDashboardStats());
    }

    // ===== UC78 — Active Users Report =====
    @GetMapping("/users-report")
    public ResponseEntity<UsersReportResponse> getUsersReport(
            @RequestParam(name = "fromDate", required = false) LocalDate fromDate,
            @RequestParam(name = "toDate", required = false) LocalDate toDate,
            @RequestParam(name = "timezone", required = false, defaultValue = "Asia/Ho_Chi_Minh") String timezone,
            @RequestParam(name = "granularity", required = false, defaultValue = "MONTH") String granularity,
            @RequestParam(name = "cutoffAt", required = false) Instant cutoffAt
    ) {
        return ResponseEntity.ok(dashboardService.getUsersReport(fromDate, toDate, timezone, granularity, cutoffAt));
    }

    // ===== UC79 — Listing Fee Revenue Report =====
    @GetMapping("/revenue-report")
    public ResponseEntity<RevenueReportResponse> getRevenueReport(
            @RequestParam(name = "fromDate", required = false) LocalDate fromDate,
            @RequestParam(name = "toDate", required = false) LocalDate toDate,
            @RequestParam(name = "timezone", required = false, defaultValue = "Asia/Ho_Chi_Minh") String timezone,
            @RequestParam(name = "granularity", required = false, defaultValue = "MONTH") String granularity,
            @RequestParam(name = "cutoffAt", required = false) Instant cutoffAt
    ) {
        return ResponseEntity.ok(dashboardService.getRevenueReport(fromDate, toDate, timezone, granularity, cutoffAt));
    }

    // ===== UC80 — Item Demand Report =====
    @GetMapping("/item-demand-report")
    public ResponseEntity<ItemDemandReportResponse> getItemDemandReport(
            @RequestParam(name = "fromDate", required = false) LocalDate fromDate,
            @RequestParam(name = "toDate", required = false) LocalDate toDate,
            @RequestParam(name = "timezone", required = false, defaultValue = "Asia/Ho_Chi_Minh") String timezone,
            @RequestParam(name = "categories", required = false) List<String> categories,
            @RequestParam(name = "limit", required = false, defaultValue = "5") int limit,
            @RequestParam(name = "cutoffAt", required = false) Instant cutoffAt
    ) {
        return ResponseEntity.ok(dashboardService.getItemDemandReport(fromDate, toDate, timezone, categories, limit, cutoffAt));
    }

    // ===== UC81 — Returns & Complaints Report =====
    @GetMapping("/returns-report")
    public ResponseEntity<ReturnsReportResponse> getReturnsReport(
            @RequestParam(name = "fromDate", required = false) LocalDate fromDate,
            @RequestParam(name = "toDate", required = false) LocalDate toDate,
            @RequestParam(name = "timezone", required = false, defaultValue = "Asia/Ho_Chi_Minh") String timezone,
            @RequestParam(name = "caseType", required = false, defaultValue = "ALL") String caseType,
            @RequestParam(name = "categories", required = false) List<String> categories,
            @RequestParam(name = "cutoffAt", required = false) Instant cutoffAt
    ) {
        return ResponseEntity.ok(dashboardService.getReturnsReport(
                fromDate, toDate, timezone, caseType, categories, cutoffAt
        ));
    }

    // ===== Authoritative CSV Exports (same filters, timezone, and cutoffAt) =====

    @GetMapping("/export/users")
    public ResponseEntity<byte[]> exportUsers(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(name = "fromDate", required = false) LocalDate fromDate,
            @RequestParam(name = "toDate", required = false) LocalDate toDate,
            @RequestParam(name = "timezone", required = false, defaultValue = "Asia/Ho_Chi_Minh") String timezone,
            @RequestParam(name = "granularity", required = false, defaultValue = "MONTH") String granularity,
            @RequestParam(name = "cutoffAt", required = false) Instant cutoffAt
    ) {
        byte[] csv = dashboardService.exportUsersReportCsv(extractUserId(jwt), fromDate, toDate, timezone, granularity, cutoffAt);
        return createCsvResponse("bao-cao-so-luong-nguoi-dung.csv", csv);
    }

    @GetMapping("/export/revenue")
    public ResponseEntity<byte[]> exportRevenue(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(name = "fromDate", required = false) LocalDate fromDate,
            @RequestParam(name = "toDate", required = false) LocalDate toDate,
            @RequestParam(name = "timezone", required = false, defaultValue = "Asia/Ho_Chi_Minh") String timezone,
            @RequestParam(name = "granularity", required = false, defaultValue = "MONTH") String granularity,
            @RequestParam(name = "cutoffAt", required = false) Instant cutoffAt
    ) {
        byte[] csv = dashboardService.exportRevenueReportCsv(extractUserId(jwt), fromDate, toDate, timezone, granularity, cutoffAt);
        return createCsvResponse("bao-cao-doanh-thu-phi-san.csv", csv);
    }

    @GetMapping("/export/searches")
    public ResponseEntity<byte[]> exportSearches(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(name = "fromDate", required = false) LocalDate fromDate,
            @RequestParam(name = "toDate", required = false) LocalDate toDate,
            @RequestParam(name = "timezone", required = false, defaultValue = "Asia/Ho_Chi_Minh") String timezone,
            @RequestParam(name = "categories", required = false) List<String> categories,
            @RequestParam(name = "limit", required = false, defaultValue = "5") int limit,
            @RequestParam(name = "cutoffAt", required = false) Instant cutoffAt
    ) {
        byte[] csv = dashboardService.exportItemDemandReportCsv(extractUserId(jwt), fromDate, toDate, timezone, categories, limit, cutoffAt);
        return createCsvResponse("thong-ke-mat-hang-tim-mua-nhieu-it.csv", csv);
    }

    @GetMapping("/export/returns")
    public ResponseEntity<byte[]> exportReturns(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(name = "fromDate", required = false) LocalDate fromDate,
            @RequestParam(name = "toDate", required = false) LocalDate toDate,
            @RequestParam(name = "timezone", required = false, defaultValue = "Asia/Ho_Chi_Minh") String timezone,
            @RequestParam(name = "caseType", required = false, defaultValue = "ALL") String caseType,
            @RequestParam(name = "categories", required = false) List<String> categories,
            @RequestParam(name = "cutoffAt", required = false) Instant cutoffAt
    ) {
        byte[] csv = dashboardService.exportReturnsReportCsv(
                extractUserId(jwt), fromDate, toDate, timezone, caseType, categories, cutoffAt
        );
        return createCsvResponse("thong-ke-hang-bi-tra-va-khieu-nai.csv", csv);
    }

    private static Long extractUserId(Jwt jwt) {
        return jwt != null && jwt.getSubject() != null ? Long.parseLong(jwt.getSubject()) : null;
    }

    private ResponseEntity<byte[]> createCsvResponse(String filename, byte[] content) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.parseMediaType("text/csv; charset=UTF-8"));
        headers.setContentDisposition(org.springframework.http.ContentDisposition.attachment()
                .filename(filename, java.nio.charset.StandardCharsets.UTF_8)
                .build());
        return ResponseEntity.ok()
                .headers(headers)
                .body(content);
    }
}
