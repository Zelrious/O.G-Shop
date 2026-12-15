package com.oldbutgold.shop.modules.platform.application;

import com.oldbutgold.shop.modules.platform.api.AdminDashboardDtos.*;
import com.oldbutgold.shop.modules.platform.infrastructure.persistence.AdminDashboardRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class AdminDashboardServiceTest {

    private AdminDashboardRepository repository;
    private AdminDashboardService service;
    private final Instant fixedNow = Instant.parse("2026-11-15T10:00:00Z");

    @BeforeEach
    void setUp() {
        repository = Mockito.mock(AdminDashboardRepository.class);
        service = new AdminDashboardService(repository);
        service.setClock(Clock.fixed(fixedNow, ZoneOffset.UTC));
    }

    @Test
    void testUsersReportAndCsvExportIncludeMetadataAndNoFakeBaseline() {
        UsersReportResponse mockReport = new UsersReportResponse(
                fixedNow, "Asia/Ho_Chi_Minh", LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 15), "MONTH",
                3, 2, 1, 1, 1, 0, 1,
                Instant.parse("2026-10-01T00:00:00Z"),
                "History starts at V20.",
                List.of(
                        new UserRoleSlice("BUYER_ONLY", "Chỉ Người mua (Buyer)", 1, 33.3),
                        new UserRoleSlice("SELLER_ONLY", "Chỉ Người bán (Seller)", 1, 33.3),
                        new UserRoleSlice("BOTH_BUYER_AND_SELLER", "Kiêm Buyer & Seller (đếm 1 lần)", 1, 33.3)
                ),
                List.of(new UserTimeSeriesPoint("2026-11", 2, 3))
        );
        when(repository.queryUsersReport(any(), any(), eq(fixedNow), eq("Asia/Ho_Chi_Minh"),
                eq(LocalDate.of(2026, 11, 1)), eq(LocalDate.of(2026, 11, 15)), eq("MONTH")))
                .thenReturn(mockReport);

        byte[] csv = service.exportUsersReportCsv(99L, LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 15), "Asia/Ho_Chi_Minh", "MONTH", fixedNow);
        assertEquals((byte) 0xEF, csv[0]);
        assertEquals((byte) 0xBB, csv[1]);
        assertEquals((byte) 0xBF, csv[2]);
        String body = new String(csv, 3, csv.length - 3, StandardCharsets.UTF_8);
        assertTrue(body.contains("2026-11-15T10:00:00Z,Asia/Ho_Chi_Minh,2026-11-01,2026-11-15,MONTH,3,2,1,1,1,0,1"));
        assertTrue(body.contains("2026-11,2,3"));
        verify(repository).recordExportRun(eq(99L), eq("USERS"), anyString(), eq("Asia/Ho_Chi_Minh"), eq(fixedNow));
    }

    @Test
    void testRevenueReportAndCsvExportSeparateFeeRevenueFromGmvAndEscrow() {
        RevenueReportResponse mockRev = new RevenueReportResponse(
                fixedNow, "Asia/Ho_Chi_Minh", LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 15), "DAY",
                35000, 20000, 15000, 2, 500000, 300000, 2,
                0.0, "0,0%", "Only confirmed receipts.",
                List.of(new RevenueSeriesPoint("2026-11-10", 20000, 15000, 35000, 2, 500000, 2))
        );
        when(repository.queryRevenueReport(any(), any(), eq(fixedNow), eq("Asia/Ho_Chi_Minh"),
                eq(LocalDate.of(2026, 11, 1)), eq(LocalDate.of(2026, 11, 15)), eq("DAY")))
                .thenReturn(mockRev);

        byte[] csv = service.exportRevenueReportCsv(99L, LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 15), "Asia/Ho_Chi_Minh", "DAY", fixedNow);
        String body = new String(csv, 3, csv.length - 3, StandardCharsets.UTF_8);
        assertTrue(body.contains("35000,20000,15000,2,500000,300000,2"));
        assertTrue(body.contains("2026-11-10,20000,15000,35000,2,500000,2"));
        verify(repository).recordExportRun(eq(99L), eq("LISTING_REVENUE"), anyString(), eq("Asia/Ho_Chi_Minh"), eq(fixedNow));
    }

    @Test
    void testItemDemandReportAndCsvExportKeepThreeMetricsSeparate() {
        ItemDemandRow p1 = new ItemDemandRow(101L, "Máy ảnh Film", "Máy ảnh, Vintage", 5, 2, 1);
        ItemDemandRow p2 = new ItemDemandRow(102L, "Đồng hồ cơ", "Đồng hồ", 0, 0, 0);
        ItemDemandReportResponse mockDemand = new ItemDemandReportResponse(
                fixedNow, "Asia/Ho_Chi_Minh", LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 15),
                List.of(), 5, fixedNow, "Zero rule", "Search def", "View def", "Purchase def",
                List.of(p1), List.of(p2), List.of(p1), List.of(p2), List.of(p1), List.of(p2)
        );
        when(repository.queryItemDemandReport(any(), any(), eq(fixedNow), eq("Asia/Ho_Chi_Minh"),
                eq(LocalDate.of(2026, 11, 1)), eq(LocalDate.of(2026, 11, 15)), isNull(), eq(5)))
                .thenReturn(mockDemand);

        byte[] csv = service.exportItemDemandReportCsv(99L, LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 15), "Asia/Ho_Chi_Minh", null, 5, fixedNow);
        String body = new String(csv, 3, csv.length - 3, StandardCharsets.UTF_8);
        assertTrue(body.contains("NHIỀU NHẤT,TIM_KIEM,101,Máy ảnh Film,\"Máy ảnh, Vintage\",5,2,1"));
        assertTrue(body.contains("ÍT NHẤT,MUA,102,Đồng hồ cơ,Đồng hồ,0,0,0"));
    }

    @Test
    void testValidationRejectsInvalidDateRangeAndTimezone() {
        assertThrows(IllegalArgumentException.class, () ->
                service.getUsersReport(LocalDate.of(2026, 11, 20), LocalDate.of(2026, 11, 10), "Asia/Ho_Chi_Minh", "MONTH", fixedNow));
        assertThrows(IllegalArgumentException.class, () ->
                service.getRevenueReport(LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 10), "Invalid/Zone", "MONTH", fixedNow));
        assertThrows(IllegalArgumentException.class, () ->
                service.getUsersReport(LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 10), "Asia/Ho_Chi_Minh", "INVALID", fixedNow));
    }

    @Test
    void testFutureCutoffBeyondClockSkewIsRejectedButSmallSkewIsAccepted() {
        java.time.Instant now = fixedNow;
        assertThrows(IllegalArgumentException.class, () ->
                service.getUsersReport(LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 10), "Asia/Ho_Chi_Minh", "MONTH",
                        now.plus(java.time.Duration.ofHours(1))));
        assertThrows(IllegalArgumentException.class, () ->
                service.getRevenueReport(LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 10), "Asia/Ho_Chi_Minh", "MONTH",
                        now.plus(java.time.Duration.ofDays(30))));
        org.junit.jupiter.api.Assertions.assertDoesNotThrow(() ->
                service.getUsersReport(LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 10), "Asia/Ho_Chi_Minh", "MONTH",
                        now.plusSeconds(60)));
    }

    @Test
    void testEscapeCsvNeutralizesFormulaInjectionAndQuotesSpecialChars() {
        assertEquals("", AdminDashboardService.escapeCsv(null));
        assertEquals("'=SUM(A1:A2)", AdminDashboardService.escapeCsv("=SUM(A1:A2)"));
        assertEquals("'+1+1", AdminDashboardService.escapeCsv("+1+1"));
        assertEquals("'-cmd|' /C calc'!A0", AdminDashboardService.escapeCsv("-cmd|' /C calc'!A0"));
        assertEquals("'@SUM(1+1)*cmd", AdminDashboardService.escapeCsv("@SUM(1+1)*cmd"));
        assertEquals("'  =1+1", AdminDashboardService.escapeCsv("  =1+1"));
        assertEquals("'\t=cmd()", AdminDashboardService.escapeCsv("\t=cmd()"));
        assertEquals("\"'\r=cmd()\"", AdminDashboardService.escapeCsv("\r=cmd()"));
        assertEquals("\"a,b\"\"c\nd\"", AdminDashboardService.escapeCsv("a,b\"c\nd"));
        assertEquals("\"line1\rline2\"", AdminDashboardService.escapeCsv("line1\rline2"));
    }
}
