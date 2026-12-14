package com.oldbutgold.shop.modules.platform.application;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.oldbutgold.shop.modules.platform.api.AdminDashboardDtos.*;
import com.oldbutgold.shop.modules.platform.infrastructure.persistence.AdminDashboardRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.zone.ZoneRulesException;
import java.util.List;
import java.util.Locale;

@Service
public class AdminDashboardService {

    private final AdminDashboardRepository repository;
    private Clock clock = Clock.systemUTC();
    private static final byte[] UTF8_BOM = new byte[]{(byte) 0xEF, (byte) 0xBB, (byte) 0xBF};

    public AdminDashboardService(AdminDashboardRepository repository) {
        this.repository = repository;
    }

    @Autowired(required = false)
    public void setClock(Clock clock) {
        if (clock != null) {
            this.clock = clock;
        }
    }

    static final java.time.Duration CUTOFF_CLOCK_SKEW = java.time.Duration.ofMinutes(5);

    private record ReportWindow(
            String timezone,
            ZoneId zoneId,
            LocalDate fromDate,
            LocalDate toDate,
            Instant fromInstant,
            Instant toExclusiveInstant,
            Instant cutoffAt,
            String granularity
    ) {}

    private ReportWindow resolveWindow(
            LocalDate fromDate,
            LocalDate toDate,
            String timezone,
            String granularity,
            Instant requestedCutoffAt,
            int defaultLookbackDays
    ) {
        String effectiveTz = (timezone == null || timezone.isBlank()) ? "Asia/Ho_Chi_Minh" : timezone.trim();
        ZoneId zoneId;
        try {
            zoneId = ZoneId.of(effectiveTz);
        } catch (ZoneRulesException ex) {
            throw new IllegalArgumentException("Múi giờ báo cáo không hợp lệ: " + effectiveTz);
        }

        LocalDate today = LocalDate.now(clock.withZone(zoneId));
        LocalDate effectiveTo = toDate != null ? toDate : today;
        LocalDate effectiveFrom = fromDate != null ? fromDate : effectiveTo.minusDays(defaultLookbackDays);
        if (effectiveFrom.isAfter(effectiveTo)) {
            throw new IllegalArgumentException("Khoảng thời gian báo cáo không hợp lệ: fromDate không được lớn hơn toDate.");
        }

        String effectiveGranularity = (granularity == null || granularity.isBlank())
                ? "MONTH"
                : granularity.trim().toUpperCase(Locale.ROOT);
        if (!List.of("DAY", "WEEK", "MONTH", "YEAR").contains(effectiveGranularity)) {
            throw new IllegalArgumentException("Đơn vị tổng hợp thời gian không hợp lệ: " + effectiveGranularity);
        }

        Instant fromInstant = effectiveFrom.atStartOfDay(zoneId).toInstant();
        Instant toExclusiveInstant = effectiveTo.plusDays(1).atStartOfDay(zoneId).toInstant();
        Instant now = clock.instant();
        // Dung sai nhỏ cho lệch đồng hồ giữa máy chủ ứng dụng và CSDL; xa hơn thì báo cáo không còn tái lập được.
        if (requestedCutoffAt != null && requestedCutoffAt.isAfter(now.plus(CUTOFF_CLOCK_SKEW))) {
            throw new IllegalArgumentException("Thời điểm tổng hợp (cutoffAt) không được ở tương lai.");
        }
        Instant effectiveCutoff = requestedCutoffAt != null ? requestedCutoffAt : now;
        return new ReportWindow(
                effectiveTz, zoneId, effectiveFrom, effectiveTo,
                fromInstant, toExclusiveInstant, effectiveCutoff, effectiveGranularity
        );
    }

    // =========================================================================
    // UC78 — Active Users Report
    // =========================================================================

    public UsersReportResponse getUsersReport(
            LocalDate fromDate,
            LocalDate toDate,
            String timezone,
            String granularity,
            Instant requestedCutoffAt
    ) {
        ReportWindow w = resolveWindow(fromDate, toDate, timezone, granularity, requestedCutoffAt, 180);
        return repository.queryUsersReport(
                w.fromInstant(), w.toExclusiveInstant(), w.cutoffAt(),
                w.timezone(), w.fromDate(), w.toDate(), w.granularity()
        );
    }

    public byte[] exportUsersReportCsv(
            Long adminId,
            LocalDate fromDate,
            LocalDate toDate,
            String timezone,
            String granularity,
            Instant cutoffAt
    ) {
        UsersReportResponse report = getUsersReport(fromDate, toDate, timezone, granularity, cutoffAt);
        var filters = JsonNodeFactory.instance.objectNode();
        filters.put("fromDate", report.fromDate().toString());
        filters.put("toDate", report.toDate().toString());
        filters.put("granularity", report.granularity());
        repository.recordExportRun(adminId, "USERS", filters.toString(), report.timezone(), report.cutoffAt());

        StringBuilder sb = new StringBuilder();
        sb.append("Thời điểm tổng hợp (cutoffAt),Múi giờ,Từ ngày,Đến ngày,Kỳ tổng hợp,Tổng tài khoản hoạt động (không trùng vai trò),Tài khoản hoạt động mới trong kỳ,Chỉ Buyer,Chỉ Seller,Kiêm Buyer & Seller,Quản trị / KTV / Khác,Không hoạt động / Đã khóa,Mốc lịch sử trạng thái\n");
        sb.append(String.format("%s,%s,%s,%s,%s,%d,%d,%d,%d,%d,%d,%d,%s\n",
                report.cutoffAt(),
                escapeCsv(report.timezone()),
                report.fromDate(),
                report.toDate(),
                escapeCsv(report.granularity()),
                report.totalActiveUsers(),
                report.newActiveUsersInPeriod(),
                report.buyerOnlyCount(),
                report.sellerOnlyCount(),
                report.bothBuyerAndSellerCount(),
                report.staffOrOtherCount(),
                report.inactiveOrSuspendedCount(),
                report.historyAvailableFrom() != null ? report.historyAvailableFrom().toString() : "N/A"
        ));
        sb.append("Ghi chú lịch sử,").append(escapeCsv(report.historyLimitationNote())).append("\n\n");

        sb.append("Nhóm vai trò,Số lượng tài khoản hoạt động,Tỷ trọng (%)\n");
        for (UserRoleSlice slice : report.roleBreakdown()) {
            sb.append(String.format(Locale.US, "%s,%d,%.1f%%\n",
                    escapeCsv(slice.label()), slice.count(), slice.percentage()));
        }
        sb.append("\nKỳ,Tài khoản hoạt động mới,Tổng tài khoản hoạt động cuối kỳ\n");
        for (UserTimeSeriesPoint pt : report.series()) {
            sb.append(String.format("%s,%d,%d\n",
                    escapeCsv(pt.periodLabel()), pt.newUsers(), pt.activeUsersAtPeriodEnd()));
        }
        return prependBom(sb.toString());
    }

    // =========================================================================
    // UC79 — Listing Fee Revenue Report
    // =========================================================================

    public RevenueReportResponse getRevenueReport(
            LocalDate fromDate,
            LocalDate toDate,
            String timezone,
            String granularity,
            Instant requestedCutoffAt
    ) {
        ReportWindow w = resolveWindow(fromDate, toDate, timezone, granularity, requestedCutoffAt, 180);
        return repository.queryRevenueReport(
                w.fromInstant(), w.toExclusiveInstant(), w.cutoffAt(),
                w.timezone(), w.fromDate(), w.toDate(), w.granularity()
        );
    }

    public byte[] exportRevenueReportCsv(
            Long adminId,
            LocalDate fromDate,
            LocalDate toDate,
            String timezone,
            String granularity,
            Instant cutoffAt
    ) {
        RevenueReportResponse report = getRevenueReport(fromDate, toDate, timezone, granularity, cutoffAt);
        var filters = JsonNodeFactory.instance.objectNode();
        filters.put("fromDate", report.fromDate().toString());
        filters.put("toDate", report.toDate().toString());
        filters.put("granularity", report.granularity());
        repository.recordExportRun(adminId, "LISTING_REVENUE", filters.toString(), report.timezone(), report.cutoffAt());

        StringBuilder sb = new StringBuilder();
        sb.append("Thời điểm tổng hợp (cutoffAt),Múi giờ,Từ ngày,Đến ngày,Kỳ tổng hợp,Tổng doanh thu phí sàn (VNĐ),Phí đăng ban đầu (VNĐ),Phí bổ sung (VNĐ),Số biên lai đã thu,Tổng giá trị đơn GMV - không phải doanh thu sàn (VNĐ),Tiền đang giữ Escrow - không phải doanh thu sàn (VNĐ),Số đơn đã thanh toán\n");
        sb.append(String.format("%s,%s,%s,%s,%s,%d,%d,%d,%d,%d,%d,%d\n",
                report.cutoffAt(),
                escapeCsv(report.timezone()),
                report.fromDate(),
                report.toDate(),
                escapeCsv(report.granularity()),
                report.totalFeeRevenueVnd(),
                report.initialFeeRevenueVnd(),
                report.supplementaryFeeRevenueVnd(),
                report.receiptCount(),
                report.totalGmvVnd(),
                report.escrowBalanceVnd(),
                report.paidOrderCount()
        ));
        sb.append("Định nghĩa doanh thu,").append(escapeCsv(report.revenueDefinitionNote())).append("\n\n");

        sb.append("Kỳ,Phí đăng ban đầu (VNĐ),Phí bổ sung (VNĐ),Tổng doanh thu phí sàn (VNĐ),Số biên lai đã thu,Tổng giá trị đơn GMV (VNĐ),Số đơn đã thanh toán\n");
        for (RevenueSeriesPoint pt : report.series()) {
            sb.append(String.format("%s,%d,%d,%d,%d,%d,%d\n",
                    escapeCsv(pt.periodLabel()),
                    pt.initialFeeVnd(),
                    pt.supplementaryFeeVnd(),
                    pt.totalFeeVnd(),
                    pt.receiptCount(),
                    pt.gmvVnd(),
                    pt.orderCount()));
        }
        return prependBom(sb.toString());
    }

    // =========================================================================
    // UC80 — Item Demand Report (Search, Interaction, Purchase separated)
    // =========================================================================

    public ItemDemandReportResponse getItemDemandReport(
            LocalDate fromDate,
            LocalDate toDate,
            String timezone,
            List<String> categories,
            int limit,
            Instant requestedCutoffAt
    ) {
        ReportWindow w = resolveWindow(fromDate, toDate, timezone, "MONTH", requestedCutoffAt, 30);
        return repository.queryItemDemandReport(
                w.fromInstant(), w.toExclusiveInstant(), w.cutoffAt(),
                w.timezone(), w.fromDate(), w.toDate(), categories, limit
        );
    }

    public byte[] exportItemDemandReportCsv(
            Long adminId,
            LocalDate fromDate,
            LocalDate toDate,
            String timezone,
            List<String> categories,
            int limit,
            Instant cutoffAt
    ) {
        ItemDemandReportResponse report = getItemDemandReport(fromDate, toDate, timezone, categories, limit, cutoffAt);
        var filters = JsonNodeFactory.instance.objectNode();
        filters.put("fromDate", report.fromDate().toString());
        filters.put("toDate", report.toDate().toString());
        filters.put("limit", report.limit());
        var catArray = filters.putArray("categories");
        report.selectedCategories().forEach(catArray::add);
        repository.recordExportRun(adminId, "SEARCH", filters.toString(), report.timezone(), report.cutoffAt());

        StringBuilder sb = new StringBuilder();
        sb.append("Thời điểm tổng hợp (cutoffAt),Múi giờ,Từ ngày,Đến ngày,Mốc bắt đầu ghi nhận sự kiện,Quy tắc nhóm ít nhất\n");
        sb.append(String.format("%s,%s,%s,%s,%s,%s\n\n",
                report.cutoffAt(),
                escapeCsv(report.timezone()),
                report.fromDate(),
                report.toDate(),
                report.dataTrackingSince() != null ? report.dataTrackingSince().toString() : "N/A",
                escapeCsv(report.zeroCountRule())
        ));
        sb.append("Nhóm xếp hạng,Chỉ số,Mã sản phẩm,Tên mặt hàng,Danh mục,Lượt tìm kiếm,Lượt tương tác (xem),Lượt mua (đơn đã thanh toán)\n");
        appendItemDemandRows(sb, "NHIỀU NHẤT", "TIM_KIEM", report.mostSearched());
        appendItemDemandRows(sb, "ÍT NHẤT", "TIM_KIEM", report.leastSearched());
        appendItemDemandRows(sb, "NHIỀU NHẤT", "TUONG_TAC", report.mostInteracted());
        appendItemDemandRows(sb, "ÍT NHẤT", "TUONG_TAC", report.leastInteracted());
        appendItemDemandRows(sb, "NHIỀU NHẤT", "MUA", report.mostPurchased());
        appendItemDemandRows(sb, "ÍT NHẤT", "MUA", report.leastPurchased());
        return prependBom(sb.toString());
    }

    private static void appendItemDemandRows(StringBuilder sb, String rankGroup, String metric, List<ItemDemandRow> rows) {
        for (ItemDemandRow row : rows) {
            sb.append(String.format("%s,%s,%d,%s,%s,%d,%d,%d\n",
                    escapeCsv(rankGroup),
                    escapeCsv(metric),
                    row.productId(),
                    escapeCsv(row.productTitle()),
                    escapeCsv(row.categories()),
                    row.searchCount(),
                    row.interactionCount(),
                    row.purchaseCount()));
        }
    }

    // =========================================================================
    // UC81 — Returns & Complaints Report
    // =========================================================================

    public ReturnsReportResponse getReturnsReport(
            LocalDate fromDate,
            LocalDate toDate,
            String timezone,
            String caseType,
            List<String> categories,
            Instant requestedCutoffAt
    ) {
        ReportWindow w = resolveWindow(fromDate, toDate, timezone, "MONTH", requestedCutoffAt, 30);

        String effectiveType = (caseType == null || caseType.isBlank()) ? "ALL" : caseType.trim().toUpperCase(Locale.ROOT);
        if (!"ALL".equals(effectiveType) && !"RETURN".equals(effectiveType) && !"SYSTEM_ISSUE".equals(effectiveType)) {
            throw new IllegalArgumentException("Loại hồ sơ lọc không hợp lệ: " + effectiveType);
        }

        return repository.queryResolvedCasesReport(
                w.fromInstant(),
                w.toExclusiveInstant(),
                w.cutoffAt(),
                w.timezone(),
                w.fromDate(),
                w.toDate(),
                effectiveType,
                categories
        );
    }

    public byte[] exportReturnsReportCsv(
            Long adminId,
            LocalDate fromDate,
            LocalDate toDate,
            String timezone,
            String caseType,
            List<String> categories,
            Instant cutoffAt
    ) {
        ReturnsReportResponse report = getReturnsReport(fromDate, toDate, timezone, caseType, categories, cutoffAt);
        var filters = JsonNodeFactory.instance.objectNode();
        filters.put("fromDate", report.fromDate().toString());
        filters.put("toDate", report.toDate().toString());
        filters.put("caseType", report.caseTypeFilter());
        var categoryFilter = filters.putArray("categories");
        if (categories != null) categories.forEach(categoryFilter::add);
        repository.recordExportRun(adminId, "RETURN_CASES", filters.toString(), report.timezone(), report.cutoffAt());

        StringBuilder sb = new StringBuilder();
        sb.append("Thời điểm tổng hợp (cutoffAt),Múi giờ,Từ ngày,Đến ngày,Loại hồ sơ,Tổng hồ sơ đã xử lý,Trả hàng hoàn tiền,Trả hàng miễn hoàn,Trả hàng bị bác,Buyer rút yêu cầu,Lỗi hệ thống xác nhận,Lỗi hệ thống bị bác,Hồ sơ đang chờ cuối kỳ\n");
        sb.append(String.format("%s,%s,%s,%s,%s,%d,%d,%d,%d,%d,%d,%d,%d\n",
                report.cutoffAt(),
                escapeCsv(report.timezone()),
                report.fromDate(),
                report.toDate(),
                report.caseTypeFilter(),
                report.totalResolvedCases(),
                report.returnRefundedCount(),
                report.returnExemptNoRefundCount(),
                report.returnRejectedCount(),
                report.returnWithdrawnCount(),
                report.systemIssueConfirmedCount(),
                report.systemIssueRejectedCount(),
                report.openPendingCount()
        ));
        sb.append("Ghi chú phân nhóm danh mục,").append(escapeCsv(report.multiCategoryBreakdownNote())).append("\n\n");
        sb.append("Danh mục,Tổng hồ sơ đã đóng,Số hồ sơ trả hàng,Số hồ sơ lỗi hệ thống,Tỷ trọng hồ sơ trả hàng (%)\n");
        for (CategoryReturnStat item : report.categoryBreakdown()) {
            sb.append(String.format("%s,%d,%d,%d,%s\n",
                    escapeCsv(item.category()), item.totalOrders(), item.returnCount(), item.complaintCount(), item.returnRate()));
        }
        sb.append("\nCase ID,Loại hồ sơ,Phân loại kết quả,Trạng thái cuối,Đơn hàng ID,Danh mục,Thời điểm đóng,Nguồn\n");
        for (ReturnReportRow row : report.resolvedCases()) {
            sb.append(String.format("%d,%s,%s,%s,%s,%s,%s,%s\n",
                    row.caseId(),
                    escapeCsv(row.caseType()),
                    escapeCsv(row.outcomeBucket()),
                    escapeCsv(row.finalState()),
                    row.orderId() != null ? row.orderId().toString() : "",
                    escapeCsv(row.category()),
                    row.closedAt(),
                    escapeCsv(row.source())));
        }
        return prependBom(sb.toString());
    }

    // =========================================================================
    // Overview /stats endpoint (100% real data, zero fake fallbacks)
    // =========================================================================

    public DashboardStatsResponse getDashboardStats() {
        Instant now = clock.instant();
        ZoneId vn = ZoneId.of("Asia/Ho_Chi_Minh");
        LocalDate today = LocalDate.now(clock.withZone(vn));
        LocalDate startOfYear = today.withDayOfYear(1);

        RevenueReportResponse rev = getRevenueReport(startOfYear, today, "Asia/Ho_Chi_Minh", "MONTH", now);
        UsersReportResponse users = getUsersReport(startOfYear, today, "Asia/Ho_Chi_Minh", "MONTH", now);
        ItemDemandReportResponse demand = getItemDemandReport(today.minusDays(30), today, "Asia/Ho_Chi_Minh", null, 5, now);
        ReturnsReportResponse returns = getReturnsReport(today.minusDays(30), today, "Asia/Ho_Chi_Minh", "ALL", null, now);

        List<MonthlyRevenuePoint> monthlyRevenue = rev.series().stream()
                .map(pt -> new MonthlyRevenuePoint(
                        pt.periodLabel(),
                        Math.round((pt.gmvVnd() / 1_000_000.0) * 100.0) / 100.0,
                        Math.round((pt.totalFeeVnd() / 1_000_000.0) * 100.0) / 100.0,
                        (int) pt.orderCount()
                ))
                .toList();

        List<MonthlyUserGrowthPoint> userGrowth = users.series().stream()
                .map(pt -> new MonthlyUserGrowthPoint(
                        pt.periodLabel(),
                        (int) pt.newUsers(),
                        (int) pt.activeUsersAtPeriodEnd()
                ))
                .toList();

        List<SearchTrendItem> topSearched = demand.mostSearched().stream()
                .map(r -> new SearchTrendItem(
                        r.productTitle(),
                        (int) r.searchCount(),
                        (int) r.purchaseCount(),
                        r.searchCount() > 0 ? String.format(Locale.US, "%.1f%%", (r.purchaseCount() * 100.0) / r.searchCount()) : "0.0%",
                        "Tương tác: " + r.interactionCount() + " | Danh mục: " + r.categories()
                ))
                .toList();

        List<SearchTrendItem> leastSearched = demand.leastSearched().stream()
                .map(r -> new SearchTrendItem(
                        r.productTitle(),
                        (int) r.searchCount(),
                        (int) r.purchaseCount(),
                        r.searchCount() > 0 ? String.format(Locale.US, "%.1f%%", (r.purchaseCount() * 100.0) / r.searchCount()) : "0.0%",
                        "Tương tác: " + r.interactionCount() + " | Danh mục: " + r.categories()
                ))
                .toList();

        long resolvedAndOpen = returns.totalResolvedCases() + returns.openPendingCount();
        double disputeRate = rev.paidOrderCount() > 0
                ? Math.round(((double) resolvedAndOpen / rev.paidOrderCount()) * 1000.0) / 10.0
                : 0.0;

        int newUsersThisMonth = userGrowth.isEmpty() ? 0 : userGrowth.get(userGrowth.size() - 1).newUsers();

        return new DashboardStatsResponse(
                rev.totalFeeRevenueVnd(),
                rev.totalGmvVnd(),
                rev.escrowBalanceVnd(),
                (int) users.totalActiveUsers(),
                newUsersThisMonth,
                disputeRate,
                (int) resolvedAndOpen,
                rev.revenueChangePercent(),
                rev.trendLabel(),
                monthlyRevenue,
                userGrowth,
                topSearched,
                leastSearched,
                returns.categoryBreakdown()
        );
    }

    private static byte[] prependBom(String content) {
        byte[] contentBytes = content.getBytes(StandardCharsets.UTF_8);
        byte[] result = new byte[UTF8_BOM.length + contentBytes.length];
        System.arraycopy(UTF8_BOM, 0, result, 0, UTF8_BOM.length);
        System.arraycopy(contentBytes, 0, result, UTF8_BOM.length, contentBytes.length);
        return result;
    }

    static String escapeCsv(String str) {
        if (str == null) return "";
        String sanitized = str;
        String trimmedStart = str.stripLeading();
        if (!trimmedStart.isEmpty()) {
            char firstChar = str.charAt(0);
            char firstNonWhitespace = trimmedStart.charAt(0);
            if (firstChar == '=' || firstChar == '+' || firstChar == '-' || firstChar == '@'
                    || firstChar == '\t' || firstChar == '\r'
                    || firstNonWhitespace == '=' || firstNonWhitespace == '+'
                    || firstNonWhitespace == '-' || firstNonWhitespace == '@') {
                sanitized = "'" + str;
            }
        } else if (!str.isEmpty() && (str.charAt(0) == '\t' || str.charAt(0) == '\r')) {
            sanitized = "'" + str;
        }
        if (sanitized.contains(",") || sanitized.contains("\"") || sanitized.contains("\n") || sanitized.contains("\r")) {
            return "\"" + sanitized.replace("\"", "\"\"") + "\"";
        }
        return sanitized;
    }
}
