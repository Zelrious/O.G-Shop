package com.oldbutgold.shop.modules.platform.api;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

public class AdminDashboardDtos {

    // ===== Legacy / Overview DTOs (now 100% real DB-backed) =====

    public record MonthlyRevenuePoint(
            String month,
            double gmv,
            double revenue,
            int orderCount
    ) {}

    public record MonthlyUserGrowthPoint(
            String month,
            int newUsers,
            int totalUsers
    ) {}

    public record SearchTrendItem(
            String name,
            int searches,
            int orders,
            String rate,
            String note
    ) {}

    public record CategoryReturnStat(
            String category,
            int totalOrders,
            int returnCount,
            int complaintCount,
            String returnRate,
            String primaryIssue
    ) {}

    // ===== UC78 — Active Users Report =====

    public record UserRoleSlice(
            String groupCode,
            String label,
            long count,
            double percentage
    ) {}

    public record UserTimeSeriesPoint(
            String periodLabel,
            long newUsers,
            long activeUsersAtPeriodEnd
    ) {}

    public record UsersReportResponse(
            Instant cutoffAt,
            String timezone,
            LocalDate fromDate,
            LocalDate toDate,
            String granularity,
            long totalActiveUsers,
            long newActiveUsersInPeriod,
            long buyerOnlyCount,
            long sellerOnlyCount,
            long bothBuyerAndSellerCount,
            long staffOrOtherCount,
            long inactiveOrSuspendedCount,
            Instant historyAvailableFrom,
            String historyLimitationNote,
            List<UserRoleSlice> roleBreakdown,
            List<UserTimeSeriesPoint> series
    ) {
        public UsersReportResponse {
            roleBreakdown = roleBreakdown != null ? List.copyOf(roleBreakdown) : List.of();
            series = series != null ? List.copyOf(series) : List.of();
        }
    }

    // ===== UC79 — Listing Fee Revenue Report =====

    public record RevenueSeriesPoint(
            String periodLabel,
            long initialFeeVnd,
            long supplementaryFeeVnd,
            long totalFeeVnd,
            long receiptCount,
            long gmvVnd,
            long orderCount
    ) {}

    public record RevenueReportResponse(
            Instant cutoffAt,
            String timezone,
            LocalDate fromDate,
            LocalDate toDate,
            String granularity,
            long totalFeeRevenueVnd,
            long initialFeeRevenueVnd,
            long supplementaryFeeRevenueVnd,
            long receiptCount,
            long totalGmvVnd,
            long escrowBalanceVnd,
            long paidOrderCount,
            double revenueChangePercent,
            String trendLabel,
            String revenueDefinitionNote,
            List<RevenueSeriesPoint> series
    ) {
        public RevenueReportResponse {
            series = series != null ? List.copyOf(series) : List.of();
        }
    }

    // ===== UC80 — Item Demand (Search / Interaction / Purchase) Report =====

    public record ItemDemandRow(
            long productId,
            String productTitle,
            String categories,
            long searchCount,
            long interactionCount,
            long purchaseCount
    ) {}

    public record ItemDemandReportResponse(
            Instant cutoffAt,
            String timezone,
            LocalDate fromDate,
            LocalDate toDate,
            List<String> selectedCategories,
            int limit,
            Instant dataTrackingSince,
            String zeroCountRule,
            String searchMetricDefinition,
            String interactionMetricDefinition,
            String purchaseMetricDefinition,
            List<ItemDemandRow> mostSearched,
            List<ItemDemandRow> leastSearched,
            List<ItemDemandRow> mostInteracted,
            List<ItemDemandRow> leastInteracted,
            List<ItemDemandRow> mostPurchased,
            List<ItemDemandRow> leastPurchased
    ) {
        public ItemDemandReportResponse {
            selectedCategories = selectedCategories != null ? List.copyOf(selectedCategories) : List.of();
            mostSearched = mostSearched != null ? List.copyOf(mostSearched) : List.of();
            leastSearched = leastSearched != null ? List.copyOf(leastSearched) : List.of();
            mostInteracted = mostInteracted != null ? List.copyOf(mostInteracted) : List.of();
            leastInteracted = leastInteracted != null ? List.copyOf(leastInteracted) : List.of();
            mostPurchased = mostPurchased != null ? List.copyOf(mostPurchased) : List.of();
            leastPurchased = leastPurchased != null ? List.copyOf(leastPurchased) : List.of();
        }
    }

    // ===== UC81 — Returns & Complaints Report =====

    public record ReturnReportRow(
            Long caseId,
            String caseType,
            String outcomeBucket,
            String finalState,
            Long orderId,
            String category,
            Instant closedAt,
            String source
    ) {}

    public record ReturnsReportResponse(
            Instant cutoffAt,
            String timezone,
            LocalDate fromDate,
            LocalDate toDate,
            String caseTypeFilter,
            long totalResolvedCases,
            long returnRefundedCount,
            long returnExemptNoRefundCount,
            long returnRejectedCount,
            long returnWithdrawnCount,
            long systemIssueConfirmedCount,
            long systemIssueRejectedCount,
            long openPendingCount,
            List<CategoryReturnStat> categoryBreakdown,
            List<ReturnReportRow> resolvedCases,
            String multiCategoryBreakdownNote
    ) {
        public ReturnsReportResponse {
            categoryBreakdown = categoryBreakdown != null ? List.copyOf(categoryBreakdown) : List.of();
            resolvedCases = resolvedCases != null ? List.copyOf(resolvedCases) : List.of();
        }

        public ReturnsReportResponse(
                Instant cutoffAt,
                String timezone,
                LocalDate fromDate,
                LocalDate toDate,
                String caseTypeFilter,
                long totalResolvedCases,
                long returnRefundedCount,
                long returnExemptNoRefundCount,
                long returnRejectedCount,
                long returnWithdrawnCount,
                long systemIssueConfirmedCount,
                long systemIssueRejectedCount,
                long openPendingCount,
                List<CategoryReturnStat> categoryBreakdown,
                List<ReturnReportRow> resolvedCases
        ) {
            this(cutoffAt, timezone, fromDate, toDate, caseTypeFilter,
                    totalResolvedCases, returnRefundedCount, returnExemptNoRefundCount,
                    returnRejectedCount, returnWithdrawnCount, systemIssueConfirmedCount,
                    systemIssueRejectedCount, openPendingCount, categoryBreakdown, resolvedCases,
                    "Một hồ sơ của đơn hàng gồm nhiều danh mục có thể xuất hiện ở từng dòng danh mục tương ứng, nhưng chỉ được cộng một lần duy nhất trong tổng số hồ sơ theo mã hồ sơ.");
        }
    }

    public record DashboardStatsResponse(
            long totalRevenueVnd,
            long totalGmvVnd,
            long escrowBalanceVnd,
            int totalUsers,
            int newUsersThisMonth,
            double disputeRate,
            int disputeCount,
            double revenueChangePercent,
            String trendLabel,
            List<MonthlyRevenuePoint> monthlyRevenue,
            List<MonthlyUserGrowthPoint> userGrowth,
            List<SearchTrendItem> topSearchedItems,
            List<SearchTrendItem> leastSearchedItems,
            List<CategoryReturnStat> categoryReturns
    ) {}
}
