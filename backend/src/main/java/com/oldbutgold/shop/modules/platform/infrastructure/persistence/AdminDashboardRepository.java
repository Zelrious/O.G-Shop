package com.oldbutgold.shop.modules.platform.infrastructure.persistence;

import com.oldbutgold.shop.modules.platform.api.AdminDashboardDtos.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.temporal.WeekFields;
import java.util.*;

@Repository
public class AdminDashboardRepository {

    private final JdbcTemplate jdbc;

    private static final String PAID_ORDER_STATUSES =
            "'PAID_HELD','SELLER_CONFIRMED','SELLER_ACCEPTED','SHIPPING','SHIPPED','DELIVERED','COMPLETED','RETURN_REQUESTED','DISPUTED','UNDER_REVIEW','PAID'";
    private static final String ESCROW_HELD_STATUSES =
            "'PAID_HELD','SELLER_CONFIRMED','SELLER_ACCEPTED','SHIPPING','SHIPPED','DELIVERED','RETURN_REQUESTED','DISPUTED','UNDER_REVIEW','PAID'";

    public AdminDashboardRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    private void requireJdbc() {
        if (jdbc == null) {
            throw new IllegalStateException("JdbcTemplate chưa được cấu hình để truy vấn báo cáo quản trị.");
        }
    }

    // =========================================================================
    // UC78 — Active Users Report (real accounts + account_status_events)
    // =========================================================================

    private record UserSnapshotRow(
            long userId,
            String currentStatus,
            Instant createdAt,
            Instant deletedAt,
            boolean hasBuyer,
            boolean hasSeller
    ) {}

    private record StatusEventRow(
            long userId,
            String newStatus,
            Instant occurredAt
    ) {}

    public UsersReportResponse queryUsersReport(
            Instant fromInstant,
            Instant toExclusiveInstant,
            Instant cutoffAt,
            String timezone,
            LocalDate fromDate,
            LocalDate toDate,
            String granularity
    ) {
        requireJdbc();
        ZoneId zoneId = ZoneId.of(timezone);
        Instant effectiveEnd = cutoffAt.isBefore(toExclusiveInstant) ? cutoffAt : toExclusiveInstant.minusNanos(1000);

        Instant historyAvailableFrom = jdbc.queryForObject(
                "SELECT MIN(occurred_at) FROM og_compat.account_status_events",
                (rs, rowNum) -> {
                    Timestamp ts = rs.getTimestamp(1);
                    return ts != null ? ts.toInstant() : null;
                }
        );

        List<UserSnapshotRow> users = jdbc.query(
                """
                SELECT u.user_id,
                       u.status,
                       u.created_at,
                       u.deleted_at,
                       COALESCE(BOOL_OR(r.role_name = 'BUYER'), false) AS has_buyer,
                       COALESCE(BOOL_OR(r.role_name = 'SELLER'), false) AS has_seller
                FROM og_compat.users u
                LEFT JOIN og_compat.user_roles ur ON ur.user_id = u.user_id
                LEFT JOIN og_compat.roles r ON r.role_id = ur.role_id
                WHERE u.created_at <= ?
                GROUP BY u.user_id, u.status, u.created_at, u.deleted_at
                ORDER BY u.user_id ASC
                """,
                (rs, rowNum) -> new UserSnapshotRow(
                        rs.getLong("user_id"),
                        rs.getString("status"),
                        rs.getTimestamp("created_at").toInstant(),
                        rs.getTimestamp("deleted_at") != null ? rs.getTimestamp("deleted_at").toInstant() : null,
                        rs.getBoolean("has_buyer"),
                        rs.getBoolean("has_seller")
                ),
                Timestamp.from(effectiveEnd)
        );

        List<StatusEventRow> events = jdbc.query(
                """
                SELECT user_id, new_status, occurred_at
                FROM og_compat.account_status_events
                WHERE occurred_at <= ?
                ORDER BY user_id ASC, occurred_at ASC, event_id ASC
                """,
                (rs, rowNum) -> new StatusEventRow(
                        rs.getLong("user_id"),
                        rs.getString("new_status"),
                        rs.getTimestamp("occurred_at").toInstant()
                ),
                Timestamp.from(effectiveEnd)
        );

        Map<Long, List<StatusEventRow>> eventsByUser = new HashMap<>();
        for (StatusEventRow ev : events) {
            eventsByUser.computeIfAbsent(ev.userId(), k -> new ArrayList<>()).add(ev);
        }

        long totalActive = 0;
        long newActiveInPeriod = 0;
        long buyerOnly = 0;
        long sellerOnly = 0;
        long bothBuyerSeller = 0;
        long staffOther = 0;
        long inactiveOrSuspended = 0;

        for (UserSnapshotRow u : users) {
            boolean activeAtEnd = isUserActiveAt(u, eventsByUser.get(u.userId()), effectiveEnd);
            if (!activeAtEnd) {
                inactiveOrSuspended++;
                continue;
            }
            totalActive++;
            if (!u.createdAt().isBefore(fromInstant) && u.createdAt().isBefore(toExclusiveInstant) && !u.createdAt().isAfter(cutoffAt)) {
                newActiveInPeriod++;
            }
            if (u.hasBuyer() && u.hasSeller()) {
                bothBuyerSeller++;
            } else if (u.hasBuyer()) {
                buyerOnly++;
            } else if (u.hasSeller()) {
                sellerOnly++;
            } else {
                staffOther++;
            }
        }

        List<TimeBucket> buckets = buildTimeBuckets(fromDate, toDate, granularity, zoneId);
        List<UserTimeSeriesPoint> series = new ArrayList<>(buckets.size());
        for (TimeBucket bucket : buckets) {
            Instant bEnd = bucket.exclusiveEnd().isAfter(effectiveEnd) ? effectiveEnd : bucket.exclusiveEnd().minusNanos(1000);
            long bucketNew = 0;
            long bucketActive = 0;
            for (UserSnapshotRow u : users) {
                if (u.createdAt().isAfter(bEnd)) {
                    continue;
                }
                boolean activeAtBucketEnd = isUserActiveAt(u, eventsByUser.get(u.userId()), bEnd);
                if (activeAtBucketEnd) {
                    bucketActive++;
                    if (!u.createdAt().isBefore(bucket.start()) && u.createdAt().isBefore(bucket.exclusiveEnd()) && !u.createdAt().isAfter(effectiveEnd)) {
                        bucketNew++;
                    }
                }
            }
            series.add(new UserTimeSeriesPoint(bucket.label(), bucketNew, bucketActive));
        }

        List<UserRoleSlice> roleBreakdown = List.of(
                new UserRoleSlice("BUYER_ONLY", "Chỉ Người mua (Buyer)", buyerOnly, pct(buyerOnly, totalActive)),
                new UserRoleSlice("SELLER_ONLY", "Chỉ Người bán (Seller)", sellerOnly, pct(sellerOnly, totalActive)),
                new UserRoleSlice("BOTH_BUYER_AND_SELLER", "Kiêm Buyer & Seller (đếm 1 lần)", bothBuyerSeller, pct(bothBuyerSeller, totalActive)),
                new UserRoleSlice("STAFF_OTHER", "Quản trị / KTV / Khác", staffOther, pct(staffOther, totalActive))
        );

        String historyNote = historyAvailableFrom != null
                ? "Lịch sử chuyển trạng thái tài khoản (account_status_events) có từ " + historyAvailableFrom
                + ". Tài khoản tạo trước mốc này chưa có sự kiện đổi trạng thái được suy diễn theo trạng thái hiện hành; không giả lập hoạt động quá khứ."
                : "Chưa có bản ghi lịch sử chuyển trạng thái trong account_status_events; số liệu quá khứ được tính theo trạng thái hiện hành và ngày tạo tài khoản, không giả lập dữ liệu cũ.";

        return new UsersReportResponse(
                cutoffAt,
                timezone,
                fromDate,
                toDate,
                granularity,
                totalActive,
                newActiveInPeriod,
                buyerOnly,
                sellerOnly,
                bothBuyerSeller,
                staffOther,
                inactiveOrSuspended,
                historyAvailableFrom,
                historyNote,
                roleBreakdown,
                series
        );
    }

    private static boolean isUserActiveAt(UserSnapshotRow u, List<StatusEventRow> userEvents, Instant at) {
        if (u.createdAt().isAfter(at)) {
            return false;
        }
        if (u.deletedAt() != null && !u.deletedAt().isAfter(at)) {
            return false;
        }
        String statusAt = u.currentStatus();
        if (userEvents != null && !userEvents.isEmpty()) {
            String latestBefore = null;
            for (StatusEventRow ev : userEvents) {
                if (!ev.occurredAt().isAfter(at)) {
                    latestBefore = ev.newStatus();
                } else {
                    break;
                }
            }
            if (latestBefore != null) {
                statusAt = latestBefore;
            }
        }
        return "ACTIVE".equalsIgnoreCase(statusAt);
    }

    // =========================================================================
    // UC79 — Listing Fee Revenue Report (initial + supplementary receipts only)
    // =========================================================================

    private record ReceiptRow(long amountVnd, boolean supplementary, Instant confirmedAt) {}
    private record PaidOrderRow(long totalAmountVnd, Instant paidAt) {}

    public RevenueReportResponse queryRevenueReport(
            Instant fromInstant,
            Instant toExclusiveInstant,
            Instant cutoffAt,
            String timezone,
            LocalDate fromDate,
            LocalDate toDate,
            String granularity
    ) {
        requireJdbc();
        ZoneId zoneId = ZoneId.of(timezone);
        Instant effectiveEnd = cutoffAt.isBefore(toExclusiveInstant) ? cutoffAt : toExclusiveInstant.minusNanos(1000);

        List<ReceiptRow> receipts = jdbc.query(
                """
                SELECT r.amount,
                       COALESCE(a.cumulative_before, 0) > 0 AS is_supplementary,
                       r.confirmed_at
                FROM og_compat.listing_fee_receipts r
                JOIN og_compat.listing_fee_charges c ON c.charge_id = r.charge_id
                JOIN og_compat.listing_fee_assessments a ON a.assessment_id = c.assessment_id
                WHERE r.confirmed_at >= ?
                  AND r.confirmed_at < ?
                  AND r.confirmed_at <= ?
                ORDER BY r.confirmed_at ASC
                """,
                (rs, rowNum) -> new ReceiptRow(
                        rs.getBigDecimal("amount") != null ? rs.getBigDecimal("amount").longValue() : 0L,
                        rs.getBoolean("is_supplementary"),
                        rs.getTimestamp("confirmed_at").toInstant()
                ),
                Timestamp.from(fromInstant),
                Timestamp.from(toExclusiveInstant),
                Timestamp.from(cutoffAt)
        );

        List<PaidOrderRow> paidOrders = jdbc.query(
                "SELECT COALESCE(o.total_amount, 0) AS total_amount, COALESCE(o.paid_confirmed_at, o.created_at) AS paid_at " +
                        "FROM og_compat.orders o " +
                        "WHERE o.status IN (" + PAID_ORDER_STATUSES + ") " +
                        "  AND COALESCE(o.paid_confirmed_at, o.created_at) >= ? " +
                        "  AND COALESCE(o.paid_confirmed_at, o.created_at) < ? " +
                        "  AND COALESCE(o.paid_confirmed_at, o.created_at) <= ?",
                (rs, rowNum) -> new PaidOrderRow(
                        rs.getBigDecimal("total_amount") != null ? rs.getBigDecimal("total_amount").longValue() : 0L,
                        rs.getTimestamp("paid_at").toInstant()
                ),
                Timestamp.from(fromInstant),
                Timestamp.from(toExclusiveInstant),
                Timestamp.from(cutoffAt)
        );

        BigDecimal escrowRaw = jdbc.queryForObject(
                "SELECT COALESCE(SUM(o.total_amount), 0) " +
                        "FROM og_compat.orders o " +
                        "WHERE o.status IN (" + ESCROW_HELD_STATUSES + ") " +
                        "  AND o.created_at <= ?",
                BigDecimal.class,
                Timestamp.from(effectiveEnd)
        );
        long escrowBalanceVnd = escrowRaw != null ? escrowRaw.longValue() : 0L;

        List<TimeBucket> buckets = buildTimeBuckets(fromDate, toDate, granularity, zoneId);
        long[] initFees = new long[buckets.size()];
        long[] suppFees = new long[buckets.size()];
        long[] receiptCounts = new long[buckets.size()];
        long[] gmvs = new long[buckets.size()];
        long[] orderCounts = new long[buckets.size()];

        long totalInitial = 0;
        long totalSupp = 0;
        for (ReceiptRow r : receipts) {
            if (r.supplementary()) {
                totalSupp += r.amountVnd();
            } else {
                totalInitial += r.amountVnd();
            }
            int idx = findBucketIndex(buckets, r.confirmedAt());
            if (idx >= 0) {
                if (r.supplementary()) {
                    suppFees[idx] += r.amountVnd();
                } else {
                    initFees[idx] += r.amountVnd();
                }
                receiptCounts[idx]++;
            }
        }

        long totalGmv = 0;
        for (PaidOrderRow o : paidOrders) {
            totalGmv += o.totalAmountVnd();
            int idx = findBucketIndex(buckets, o.paidAt());
            if (idx >= 0) {
                gmvs[idx] += o.totalAmountVnd();
                orderCounts[idx]++;
            }
        }

        List<RevenueSeriesPoint> series = new ArrayList<>(buckets.size());
        for (int i = 0; i < buckets.size(); i++) {
            series.add(new RevenueSeriesPoint(
                    buckets.get(i).label(),
                    initFees[i],
                    suppFees[i],
                    initFees[i] + suppFees[i],
                    receiptCounts[i],
                    gmvs[i],
                    orderCounts[i]
            ));
        }

        double changePercent = 0.0;
        String trendLabel = "0,0%";
        if (series.size() >= 2) {
            long latest = series.get(series.size() - 1).totalFeeVnd();
            long prev = series.get(series.size() - 2).totalFeeVnd();
            if (prev > 0) {
                changePercent = Math.round(((double) (latest - prev) / prev) * 1000.0) / 10.0;
                String formatted = String.format(Locale.GERMANY, "%.1f%%", Math.abs(changePercent));
                trendLabel = (changePercent < 0 ? "Giảm " : "Tăng ") + formatted;
            } else if (latest > 0) {
                changePercent = 100.0;
                trendLabel = "Tăng mới";
            }
        }

        return new RevenueReportResponse(
                cutoffAt,
                timezone,
                fromDate,
                toDate,
                granularity,
                totalInitial + totalSupp,
                totalInitial,
                totalSupp,
                receipts.size(),
                totalGmv,
                escrowBalanceVnd,
                paidOrders.size(),
                changePercent,
                trendLabel,
                "Doanh thu sàn chỉ gồm phí đăng ban đầu và phí bổ sung đã có biên lai xác nhận thu (listing_fee_receipts.confirmed_at) trong kỳ. Không tính phí đang chờ/lỗi, tổng giá trị đơn (GMV) hay tiền đang giữ (Escrow).",
                series
        );
    }

    // =========================================================================
    // UC80 — Item Demand Report (Search, Interaction, Purchase separated)
    // =========================================================================

    public ItemDemandReportResponse queryItemDemandReport(
            Instant fromInstant,
            Instant toExclusiveInstant,
            Instant cutoffAt,
            String timezone,
            LocalDate fromDate,
            LocalDate toDate,
            List<String> selectedCategories,
            int limit
    ) {
        requireJdbc();
        int effectiveLimit = Math.max(1, Math.min(limit, 50));
        List<String> normalizedCats = selectedCategories == null
                ? List.of()
                : selectedCategories.stream().filter(s -> s != null && !s.isBlank()).map(String::trim).distinct().toList();

        Instant dataTrackingSince = jdbc.queryForObject(
                "SELECT MIN(occurred_at) FROM og_compat.interaction_events",
                (rs, rowNum) -> {
                    Timestamp ts = rs.getTimestamp(1);
                    return ts != null ? ts.toInstant() : null;
                }
        );

        StringBuilder sql = new StringBuilder("""
                WITH purchase_counts AS (
                    SELECT oi.product_id, COALESCE(SUM(oi.quantity), 0)::BIGINT AS cnt
                    FROM og_compat.order_items oi
                    JOIN og_compat.orders o ON o.order_id = oi.order_id
                    WHERE o.status IN (""" + PAID_ORDER_STATUSES + """
                    )
                      AND COALESCE(o.paid_confirmed_at, o.created_at) >= ?
                      AND COALESCE(o.paid_confirmed_at, o.created_at) < ?
                      AND COALESCE(o.paid_confirmed_at, o.created_at) <= ?
                    GROUP BY oi.product_id
                ),
                scoped_products AS (
                    SELECT DISTINCT p.product_id, p.title, p.status
                    FROM og_compat.products p
                    LEFT JOIN purchase_counts puc ON puc.product_id = p.product_id
                    WHERE p.deleted_at IS NULL
                      AND p.created_at <= ?
                      AND (
                          p.status = 'ACTIVE'
                          OR (p.status = 'SOLD' AND COALESCE(puc.cnt, 0) > 0)
                      )
                """);
        List<Object> params = new ArrayList<>();
        // purchase params
        params.add(Timestamp.from(fromInstant));
        params.add(Timestamp.from(toExclusiveInstant));
        params.add(Timestamp.from(cutoffAt));
        // scoped_products cutoff
        params.add(Timestamp.from(cutoffAt));

        if (!normalizedCats.isEmpty()) {
            String placeholders = String.join(",", Collections.nCopies(normalizedCats.size(), "?"));
            sql.append("""
                      AND (
                          EXISTS (
                              SELECT 1
                              FROM og_compat.product_categories pc
                              JOIN og_compat.categories c ON c.category_id = pc.category_id
                              WHERE pc.product_id = p.product_id
                                AND c.category_name IN (""").append(placeholders).append("""
                              )
                          )
                          OR EXISTS (
                              SELECT 1
                              FROM og_compat.categories c2
                              WHERE c2.category_id = p.category_id
                                AND c2.category_name IN (""").append(placeholders).append("""
                              )
                          )
                      )
                    """);
            params.addAll(normalizedCats);
            params.addAll(normalizedCats);
        }

        sql.append("""
                ),
                product_cats AS (
                    SELECT sp.product_id,
                           COALESCE(STRING_AGG(DISTINCT cat_name, ', ' ORDER BY cat_name), 'Chưa phân loại') AS categories
                    FROM scoped_products sp
                    LEFT JOIN (
                        SELECT pc.product_id, c.category_name AS cat_name
                        FROM og_compat.product_categories pc
                        JOIN og_compat.categories c ON c.category_id = pc.category_id
                        UNION
                        SELECT p.product_id, c2.category_name AS cat_name
                        FROM og_compat.products p
                        JOIN og_compat.categories c2 ON c2.category_id = p.category_id
                    ) all_cats ON all_cats.product_id = sp.product_id
                    GROUP BY sp.product_id
                ),
                search_counts AS (
                    SELECT ie.product_id, COUNT(ie.event_id)::BIGINT AS cnt
                    FROM og_compat.interaction_events ie
                    WHERE ie.event_type = 'SEARCH'
                      AND ie.product_id IS NOT NULL
                      AND ie.occurred_at >= ?
                      AND ie.occurred_at < ?
                      AND ie.occurred_at <= ?
                    GROUP BY ie.product_id
                ),
                interaction_counts AS (
                    SELECT ie.product_id, COUNT(ie.event_id)::BIGINT AS cnt
                    FROM og_compat.interaction_events ie
                    WHERE ie.event_type = 'VIEW'
                      AND ie.product_id IS NOT NULL
                      AND ie.occurred_at >= ?
                      AND ie.occurred_at < ?
                      AND ie.occurred_at <= ?
                    GROUP BY ie.product_id
                )
                SELECT sp.product_id,
                       sp.title,
                       sp.status,
                       pc.categories,
                       COALESCE(sc.cnt, 0) AS search_count,
                       COALESCE(ic.cnt, 0) AS interaction_count,
                       COALESCE(puc.cnt, 0) AS purchase_count
                FROM scoped_products sp
                JOIN product_cats pc ON pc.product_id = sp.product_id
                LEFT JOIN search_counts sc ON sc.product_id = sp.product_id
                LEFT JOIN interaction_counts ic ON ic.product_id = sp.product_id
                LEFT JOIN purchase_counts puc ON puc.product_id = sp.product_id
                ORDER BY sp.product_id ASC
                """);

        // search params
        params.add(Timestamp.from(fromInstant));
        params.add(Timestamp.from(toExclusiveInstant));
        params.add(Timestamp.from(cutoffAt));
        // interaction params
        params.add(Timestamp.from(fromInstant));
        params.add(Timestamp.from(toExclusiveInstant));
        params.add(Timestamp.from(cutoffAt));

        record ScopedItemDemandRow(ItemDemandRow row, String status) {}
        List<ScopedItemDemandRow> scopedRows = jdbc.query(
                sql.toString(),
                (rs, rowNum) -> new ScopedItemDemandRow(
                        new ItemDemandRow(
                                rs.getLong("product_id"),
                                rs.getString("title"),
                                rs.getString("categories"),
                                rs.getLong("search_count"),
                                rs.getLong("interaction_count"),
                                rs.getLong("purchase_count")
                        ),
                        rs.getString("status")
                ),
                params.toArray()
        );

        List<ItemDemandRow> activeRows = scopedRows.stream()
                .filter(r -> "ACTIVE".equals(r.status()))
                .map(ScopedItemDemandRow::row)
                .toList();
        List<ItemDemandRow> purchaseRows = scopedRows.stream()
                .map(ScopedItemDemandRow::row)
                .toList();

        List<ItemDemandRow> mostSearched = activeRows.stream()
                .filter(r -> r.searchCount() > 0)
                .sorted(Comparator.comparingLong(ItemDemandRow::searchCount).reversed().thenComparingLong(ItemDemandRow::productId))
                .limit(effectiveLimit)
                .toList();
        List<ItemDemandRow> leastSearched = activeRows.stream()
                .sorted(Comparator.comparingLong(ItemDemandRow::searchCount).thenComparingLong(ItemDemandRow::productId))
                .limit(effectiveLimit)
                .toList();

        List<ItemDemandRow> mostInteracted = activeRows.stream()
                .filter(r -> r.interactionCount() > 0)
                .sorted(Comparator.comparingLong(ItemDemandRow::interactionCount).reversed().thenComparingLong(ItemDemandRow::productId))
                .limit(effectiveLimit)
                .toList();
        List<ItemDemandRow> leastInteracted = activeRows.stream()
                .sorted(Comparator.comparingLong(ItemDemandRow::interactionCount).thenComparingLong(ItemDemandRow::productId))
                .limit(effectiveLimit)
                .toList();

        List<ItemDemandRow> mostPurchased = purchaseRows.stream()
                .filter(r -> r.purchaseCount() > 0)
                .sorted(Comparator.comparingLong(ItemDemandRow::purchaseCount).reversed().thenComparingLong(ItemDemandRow::productId))
                .limit(effectiveLimit)
                .toList();
        List<ItemDemandRow> leastPurchased = purchaseRows.stream()
                .sorted(Comparator.comparingLong(ItemDemandRow::purchaseCount).thenComparingLong(ItemDemandRow::productId))
                .limit(effectiveLimit)
                .toList();

        return new ItemDemandReportResponse(
                cutoffAt,
                timezone,
                fromDate,
                toDate,
                normalizedCats,
                effectiveLimit,
                dataTrackingSince,
                "Nhóm 'Ít nhất' bao gồm các sản phẩm đang hoạt động (ACTIVE) tạo trước thời điểm chốt có 0 lượt trong kỳ, sắp xếp tăng dần theo chỉ số đang xét rồi theo product_id. Sản phẩm SOLD chỉ xuất hiện ở xếp hạng lượt mua khi có giao dịch mua hợp lệ trong kỳ. Mỗi sản phẩm thuộc nhiều danh mục chỉ tính 1 lần trong cùng chỉ số.",
                "Lượt tìm kiếm: số sự kiện SEARCH trong interaction_events gắn với product_id trong kỳ (ghi nhận từ tìm kiếm trên sàn).",
                "Lượt tương tác: số sự kiện VIEW (xem chi tiết sản phẩm) trong interaction_events gắn với product_id trong kỳ.",
                "Lượt mua: tổng số lượng sản phẩm (SUM(quantity)) trên các đơn hàng đã thanh toán thành công trong kỳ (bao gồm sản phẩm đã chuyển sang SOLD có giao dịch hợp lệ trong kỳ; không tính đơn chờ/hủy và không tính phí đăng tin).",
                mostSearched,
                leastSearched,
                mostInteracted,
                leastInteracted,
                mostPurchased,
                leastPurchased
        );
    }

    // =========================================================================
    // UC81 — Returns & Complaints Report (multi-category matching & dedup)
    // =========================================================================

    private record RawCaseRow(
            Long caseId,
            String caseType,
            String outcomeBucket,
            String finalState,
            Long orderId,
            List<String> categories,
            Instant closedAt,
            String source
    ) {}

    public ReturnsReportResponse queryResolvedCasesReport(
            Instant fromInstant,
            Instant toExclusiveInstant,
            Instant cutoffAt,
            String timezone,
            LocalDate fromDate,
            LocalDate toDate,
            String caseTypeFilter,
            List<String> selectedCategories
    ) {
        requireJdbc();

        StringBuilder sql = new StringBuilder("""
                WITH cases_for_report AS (
                    SELECT c.case_id,c.order_id,c.case_type,c.state,c.created_at,c.closed_at,'CASE' AS source,
                        CASE
                          WHEN c.case_type='SYSTEM_ISSUE' AND c.state='CLOSED' THEN 'SYSTEM_ISSUE_CONFIRMED'
                          WHEN c.case_type='SYSTEM_ISSUE' AND c.state='REJECTED' THEN 'SYSTEM_ISSUE_REJECTED'
                          WHEN EXISTS (SELECT 1 FROM og_compat.case_events e WHERE e.case_id=c.case_id
                              AND (e.event_type='BUYER_WITHDRAWN' OR (e.event_type='CLEANUP' AND e.metadata->>'action' IN ('BUYER_WITHDRAW','WITHDRAW'))))
                              THEN 'RETURN_WITHDRAWN'
                          WHEN decision.outcome='FULL_GOODS_REFUND' THEN 'RETURN_REFUNDED'
                          WHEN decision.outcome='EXEMPT_GOODS_REFUND' THEN 'RETURN_EXEMPT_NO_REFUND'
                          WHEN decision.outcome='REJECT_RETURN' OR c.state='REJECTED' THEN 'RETURN_REJECTED'
                          ELSE 'OTHER' END AS outcome_bucket
                    FROM og_compat.cases c
                    LEFT JOIN LATERAL (SELECT d.outcome FROM og_compat.case_rounds r
                        JOIN og_compat.case_decisions d USING(round_id) WHERE r.case_id=c.case_id AND d.is_final
                        ORDER BY r.round_no DESC,d.decided_at DESC,d.decision_id DESC LIMIT 1) decision ON true
                    WHERE c.case_type IN ('RETURN','SYSTEM_ISSUE')
                    UNION ALL
                    SELECT d.dispute_id,d.order_id,'RETURN',d.status,d.created_at,
                        CASE WHEN d.status IN ('RESOLVED_REFUND','RESOLVED_RELEASE') THEN coalesce(d.resolved_at,d.updated_at) END,
                        'LEGACY_DISPUTE',CASE d.status WHEN 'RESOLVED_REFUND' THEN 'RETURN_REFUNDED'
                            WHEN 'RESOLVED_RELEASE' THEN 'RETURN_REJECTED' ELSE 'OTHER' END
                    FROM public.dispute_cases d WHERE NOT EXISTS (
                        SELECT 1 FROM og_compat.cases c WHERE c.case_type='RETURN' AND c.order_id=d.order_id)
                    UNION ALL
                    SELECT l.complaint_id,l.order_id,'RETURN',l.status,l.created_at,l.resolved_at,'LEGACY_COMPLAINT',
                        CASE WHEN l.resolution='REFUND_BUYER' THEN 'RETURN_REFUNDED'
                             WHEN l.resolution IN ('RELEASE_TO_SELLER','REJECT_COMPLAINT') THEN 'RETURN_REJECTED'
                             ELSE 'OTHER' END
                    FROM og_compat.complaints l WHERE NOT EXISTS (
                        SELECT 1 FROM og_compat.cases c WHERE c.case_type='RETURN' AND c.order_id=l.order_id)
                        AND NOT EXISTS(SELECT 1 FROM public.dispute_cases d WHERE d.order_id=l.order_id)
                )
                SELECT c.case_id,c.case_type,c.state AS final_state,c.order_id,c.closed_at,c.source,c.outcome_bucket,
                    COALESCE((
                        SELECT STRING_AGG(DISTINCT cat_name, '||' ORDER BY cat_name)
                        FROM (
                            SELECT cat.category_name AS cat_name
                            FROM og_compat.order_items oi
                            JOIN og_compat.products p ON oi.product_id = p.product_id
                            JOIN og_compat.categories cat ON p.category_id = cat.category_id
                            WHERE oi.order_id = c.order_id
                            UNION
                            SELECT cat2.category_name AS cat_name
                            FROM og_compat.order_items oi
                            JOIN og_compat.product_categories pc ON pc.product_id = oi.product_id
                            JOIN og_compat.categories cat2 ON cat2.category_id = pc.category_id
                            WHERE oi.order_id = c.order_id
                        ) all_order_cats
                    ), 'Hệ thống / Chung') AS category_names
                FROM cases_for_report c
                WHERE ((c.closed_at >= ? AND c.closed_at < ? AND c.closed_at <= ?)
                    OR (c.created_at < ? AND c.created_at <= ? AND (c.closed_at IS NULL OR c.closed_at > ?)))
                """);

        List<Object> params = new ArrayList<>();
        params.add(Timestamp.from(fromInstant));
        params.add(Timestamp.from(toExclusiveInstant));
        params.add(Timestamp.from(cutoffAt));

        params.add(Timestamp.from(toExclusiveInstant));
        params.add(Timestamp.from(cutoffAt));
        Instant pendingAt = cutoffAt.isBefore(toExclusiveInstant) ? cutoffAt : toExclusiveInstant.minusNanos(1000);
        params.add(Timestamp.from(pendingAt));

        if (!"ALL".equals(caseTypeFilter)) {
            sql.append(" AND c.case_type = ? ");
            params.add(caseTypeFilter);
        }
        sql.append(" ORDER BY c.closed_at DESC NULLS LAST, c.case_id DESC ");

        List<RawCaseRow> allRows = jdbc.query(
                sql.toString(),
                (rs, rowNum) -> {
                    String rawCats = rs.getString("category_names");
                    List<String> cats = (rawCats == null || rawCats.isBlank())
                            ? List.of("Hệ thống / Chung")
                            : Arrays.stream(rawCats.split("\\|\\|"))
                            .map(String::trim)
                            .filter(s -> !s.isEmpty())
                            .distinct()
                            .toList();
                    return new RawCaseRow(
                            rs.getLong("case_id"),
                            rs.getString("case_type"),
                            rs.getString("outcome_bucket"),
                            rs.getString("final_state"),
                            rs.getObject("order_id", Long.class),
                            cats,
                            rs.getTimestamp("closed_at") == null ? null : rs.getTimestamp("closed_at").toInstant(),
                            rs.getString("source")
                    );
                },
                params.toArray()
        );

        Set<String> selectedSet = (selectedCategories == null || selectedCategories.isEmpty())
                ? Set.of()
                : new LinkedHashSet<>(selectedCategories);

        // Match if ANY item in the order belongs to ANY selected category; deduplicate strictly by (source, caseId)
        Map<String, RawCaseRow> dedupMatched = new LinkedHashMap<>();
        for (RawCaseRow row : allRows) {
            boolean matches = selectedSet.isEmpty() || row.categories().stream().anyMatch(selectedSet::contains);
            if (matches) {
                dedupMatched.putIfAbsent(row.source() + ":" + row.caseId(), row);
            }
        }

        long pending = 0;
        long returnRefunded = 0;
        long returnExempt = 0;
        long returnRejected = 0;
        long returnWithdrawn = 0;
        long sysConfirmed = 0;
        long sysRejected = 0;

        List<ReturnReportRow> resolvedRows = new ArrayList<>();
        Map<String, long[]> byCategory = new LinkedHashMap<>();

        for (RawCaseRow row : dedupMatched.values()) {
            if (row.closedAt() == null || row.closedAt().isAfter(pendingAt)) {
                pending++;
                continue;
            }
            // Counted ONCE per unique caseId in all summary totals
            switch (row.outcomeBucket()) {
                case "RETURN_REFUNDED" -> returnRefunded++;
                case "RETURN_EXEMPT_NO_REFUND" -> returnExempt++;
                case "RETURN_REJECTED" -> returnRejected++;
                case "RETURN_WITHDRAWN" -> returnWithdrawn++;
                case "SYSTEM_ISSUE_CONFIRMED" -> sysConfirmed++;
                case "SYSTEM_ISSUE_REJECTED" -> sysRejected++;
                default -> { }
            }
            resolvedRows.add(new ReturnReportRow(
                    row.caseId(),
                    row.caseType(),
                    row.outcomeBucket(),
                    row.finalState(),
                    row.orderId(),
                    String.join(", ", row.categories()),
                    row.closedAt(),
                    row.source()
            ));

            // Multi-category order: increment each matching category row in breakdown
            for (String cat : row.categories()) {
                if (!selectedSet.isEmpty() && !selectedSet.contains(cat)) {
                    continue;
                }
                long[] counters = byCategory.computeIfAbsent(cat, k -> new long[2]);
                if ("RETURN".equals(row.caseType())) {
                    counters[0]++;
                } else {
                    counters[1]++;
                }
            }
        }

        List<CategoryReturnStat> breakdown = new ArrayList<>();
        for (Map.Entry<String, long[]> entry : byCategory.entrySet()) {
            long returns = entry.getValue()[0];
            long sysIssues = entry.getValue()[1];
            long totalCasesInCat = returns + sysIssues;
            String rate = totalCasesInCat > 0 ? String.format(Locale.US, "%.1f%%", (returns * 100.0) / totalCasesInCat) : "0.0%";
            breakdown.add(new CategoryReturnStat(
                    entry.getKey(),
                    (int) totalCasesInCat,
                    (int) returns,
                    (int) sysIssues,
                    rate,
                    "Tổng hợp hồ sơ đã đóng tới " + cutoffAt
            ));
        }

        return new ReturnsReportResponse(
                cutoffAt,
                timezone,
                fromDate,
                toDate,
                caseTypeFilter,
                resolvedRows.size(),
                returnRefunded,
                returnExempt,
                returnRejected,
                returnWithdrawn,
                sysConfirmed,
                sysRejected,
                pending,
                breakdown,
                resolvedRows
        );
    }

    public void recordExportRun(Long requestedBy, String metric, String filtersJson, String timezone, Instant cutoffAt) {
        if (jdbc == null || requestedBy == null) {
            return;
        }
        jdbc.update("""
                INSERT INTO og_compat.report_export_runs(export_id, requested_by, metric, filters, timezone, cutoff_at, created_at)
                VALUES (?, ?, ?, ?::jsonb, ?, ?, ?)
                """,
                UUID.randomUUID(),
                requestedBy,
                metric,
                filtersJson != null ? filtersJson : "{}",
                timezone != null ? timezone : "Asia/Ho_Chi_Minh",
                Timestamp.from(cutoffAt),
                Timestamp.from(Instant.now())
        );
    }

    // =========================================================================
    // Time-bucketing helpers (strict timezone boundaries)
    // =========================================================================

    private record TimeBucket(String label, Instant start, Instant exclusiveEnd) {}

    private static List<TimeBucket> buildTimeBuckets(LocalDate fromDate, LocalDate toDate, String granularity, ZoneId zoneId) {
        List<TimeBucket> buckets = new ArrayList<>();
        LocalDate cursor = fromDate;
        DateTimeFormatter dayFmt = DateTimeFormatter.ofPattern("yyyy-MM-dd");
        DateTimeFormatter monthFmt = DateTimeFormatter.ofPattern("yyyy-MM");

        switch (granularity) {
            case "DAY" -> {
                while (!cursor.isAfter(toDate)) {
                    Instant start = cursor.atStartOfDay(zoneId).toInstant();
                    Instant end = cursor.plusDays(1).atStartOfDay(zoneId).toInstant();
                    buckets.add(new TimeBucket(cursor.format(dayFmt), start, end));
                    cursor = cursor.plusDays(1);
                }
            }
            case "WEEK" -> {
                WeekFields wf = WeekFields.ISO;
                while (!cursor.isAfter(toDate)) {
                    LocalDate weekEnd = cursor.plusDays(6);
                    if (weekEnd.isAfter(toDate)) {
                        weekEnd = toDate;
                    }
                    int weekNo = cursor.get(wf.weekOfWeekBasedYear());
                    int weekYear = cursor.get(wf.weekBasedYear());
                    String label = String.format("%d-W%02d (%s)", weekYear, weekNo, cursor.format(dayFmt));
                    Instant start = cursor.atStartOfDay(zoneId).toInstant();
                    Instant end = weekEnd.plusDays(1).atStartOfDay(zoneId).toInstant();
                    buckets.add(new TimeBucket(label, start, end));
                    cursor = weekEnd.plusDays(1);
                }
            }
            case "YEAR" -> {
                LocalDate yCursor = LocalDate.of(fromDate.getYear(), 1, 1);
                while (yCursor.getYear() <= toDate.getYear()) {
                    LocalDate segStart = yCursor.isBefore(fromDate) ? fromDate : yCursor;
                    LocalDate segEnd = LocalDate.of(yCursor.getYear(), 12, 31);
                    if (segEnd.isAfter(toDate)) {
                        segEnd = toDate;
                    }
                    buckets.add(new TimeBucket(
                            String.valueOf(yCursor.getYear()),
                            segStart.atStartOfDay(zoneId).toInstant(),
                            segEnd.plusDays(1).atStartOfDay(zoneId).toInstant()
                    ));
                    yCursor = yCursor.plusYears(1);
                }
            }
            default -> { // MONTH
                LocalDate mCursor = fromDate.withDayOfMonth(1);
                while (!mCursor.isAfter(toDate)) {
                    LocalDate segStart = mCursor.isBefore(fromDate) ? fromDate : mCursor;
                    LocalDate segEnd = mCursor.withDayOfMonth(mCursor.lengthOfMonth());
                    if (segEnd.isAfter(toDate)) {
                        segEnd = toDate;
                    }
                    buckets.add(new TimeBucket(
                            mCursor.format(monthFmt),
                            segStart.atStartOfDay(zoneId).toInstant(),
                            segEnd.plusDays(1).atStartOfDay(zoneId).toInstant()
                    ));
                    mCursor = mCursor.plusMonths(1);
                }
            }
        }
        return buckets;
    }

    private static int findBucketIndex(List<TimeBucket> buckets, Instant ts) {
        for (int i = 0; i < buckets.size(); i++) {
            TimeBucket b = buckets.get(i);
            if (!ts.isBefore(b.start()) && ts.isBefore(b.exclusiveEnd())) {
                return i;
            }
        }
        return -1;
    }

    private static double pct(long part, long total) {
        if (total <= 0) return 0.0;
        return Math.round(((double) part / total) * 1000.0) / 10.0;
    }
}
