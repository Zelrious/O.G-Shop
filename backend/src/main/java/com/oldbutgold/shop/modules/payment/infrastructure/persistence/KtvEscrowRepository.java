package com.oldbutgold.shop.modules.payment.infrastructure.persistence;

import com.oldbutgold.shop.modules.payment.api.KtvEscrowDtos.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.*;

@Repository
public class KtvEscrowRepository {

    private static final Duration RELEASE_WINDOW = Duration.ofHours(72);

    private final JdbcTemplate jdbc;

    public KtvEscrowRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    private static final String BASE_ORDER_SNAPSHOT_SQL = """
            WITH comp_agg AS (
                SELECT ofc.order_id,
                       COALESCE(SUM(ofc.confirmed_amount) FILTER (WHERE ofc.component_type = 'GOODS_CASH'), 0) AS goods_cash_confirmed,
                       COALESCE(SUM(ofc.confirmed_amount) FILTER (WHERE ofc.component_type = 'SHIPPING_CASH'), 0) AS shipping_cash_confirmed,
                       COALESCE(SUM(ofc.confirmed_amount) FILTER (WHERE ofc.component_type = 'PLATFORM_GOODS_SUBSIDY'), 0) AS platform_goods_subsidy_confirmed,
                       COALESCE(SUM(ofc.confirmed_amount) FILTER (WHERE ofc.component_type = 'PLATFORM_SHIPPING_SUBSIDY'), 0) AS platform_shipping_subsidy_confirmed,
                       COALESCE(SUM(ofc.confirmed_amount), 0) AS total_confirmed,
                       COALESCE(SUM(GREATEST(0, ofc.confirmed_amount - ofc.refunded_amount - ofc.released_amount)), 0) AS remaining_held,
                       COALESCE(SUM(GREATEST(0, ofc.confirmed_amount - ofc.refunded_amount - ofc.released_amount))
                           FILTER (WHERE ofc.component_type IN ('GOODS_CASH', 'PLATFORM_GOODS_SUBSIDY')), 0) AS goods_remaining_held,
                       COUNT(*) AS component_count
                FROM og_compat.order_fund_components ofc
                GROUP BY ofc.order_id
            ),
            op_agg AS (
                SELECT ofc.order_id,
                       COALESCE(SUM(so.amount) FILTER (WHERE so.operation_type = 'RELEASE_SELLER' AND so.state = 'CONFIRMED'), 0) AS released_seller_confirmed,
                       COALESCE(SUM(so.amount) FILTER (WHERE so.operation_type = 'REFUND_BUYER' AND so.state = 'CONFIRMED'), 0) AS refunded_buyer_confirmed,
                       COALESCE(SUM(so.amount) FILTER (WHERE so.state IN ('REQUESTED', 'PROCESSING')), 0) AS pending_ops_amount,
                       COUNT(*) FILTER (WHERE so.state IN ('REQUESTED', 'PROCESSING')) AS pending_ops_count,
                       COALESCE(SUM(so.amount) FILTER (WHERE so.state = 'FAILED'), 0) AS failed_ops_amount,
                       COUNT(*) FILTER (WHERE so.state = 'FAILED') AS failed_ops_count,
                       BOOL_OR(so.operation_type = 'RELEASE_SELLER') AS has_release_decision,
                       BOOL_OR(so.operation_type = 'RELEASE_SELLER' AND so.state = 'CONFIRMED') AS has_confirmed_release,
                       BOOL_OR(so.operation_type = 'REFUND_BUYER' AND so.state = 'CONFIRMED') AS has_confirmed_refund
                FROM og_compat.settlement_operations so
                JOIN og_compat.order_fund_components ofc ON ofc.component_id = so.component_id
                GROUP BY ofc.order_id
            ),
            hold_agg AS (
                SELECT ofc.order_id,
                       COUNT(*) AS active_hold_count
                FROM og_compat.money_holds mh
                JOIN og_compat.order_fund_components ofc ON ofc.component_id = mh.component_id
                WHERE mh.closed_at IS NULL
                GROUP BY ofc.order_id
            ),
            open_case_agg AS (
                SELECT DISTINCT ON (order_id)
                       order_id,
                       case_id,
                       case_type,
                       state,
                       source
                FROM (
                    SELECT c.order_id, c.case_id, c.case_type, c.state, 'CASE'::TEXT AS source, c.created_at
                    FROM og_compat.cases c
                    WHERE c.order_id IS NOT NULL
                      AND c.case_type IN ('RETURN', 'DISPUTE')
                      AND c.state NOT IN ('CLOSED', 'REJECTED')
                    UNION ALL
                    SELECT d.order_id, d.dispute_id AS case_id, 'DISPUTE' AS case_type, d.status AS state, 'LEGACY_DISPUTE'::TEXT AS source, d.created_at
                    FROM public.dispute_cases d
                    WHERE d.status NOT IN ('RESOLVED_REFUND', 'RESOLVED_RELEASE')
                ) all_open
                ORDER BY order_id, created_at DESC, case_id DESC
            ),
            item_agg AS (
                SELECT oi.order_id,
                       MIN(oi.product_title) AS primary_product_title,
                       COUNT(*)::INT AS item_count
                FROM og_compat.order_items oi
                GROUP BY oi.order_id
            ),
            group_agg AS (
                SELECT COALESCE(o.group_id, o.checkout_group_id) AS grp_id,
                       COUNT(*)::INT AS group_order_count
                FROM og_compat.orders o
                WHERE COALESCE(o.group_id, o.checkout_group_id) IS NOT NULL
                GROUP BY COALESCE(o.group_id, o.checkout_group_id)
            )
            SELECT o.order_id,
                   COALESCE(o.group_id, o.checkout_group_id) AS checkout_group_id,
                   COALESCE(ga.group_order_count, 1) AS group_order_count,
                   o.status AS order_status,
                   o.buyer_id,
                   COALESCE(bu.full_name, bu.email, 'Người mua #' || o.buyer_id) AS buyer_name,
                   o.seller_id,
                   COALESCE(su.full_name, su.email, 'Người bán #' || o.seller_id) AS seller_name,
                   COALESCE(ia.primary_product_title, 'Đơn hàng #' || o.order_id) AS primary_product_title,
                   COALESCE(ia.item_count, 0) AS item_count,
                   COALESCE(o.subtotal, 0) AS goods_subtotal,
                   COALESCE(o.shipping_fee, 0) AS shipping_fee,
                   COALESCE(o.total_amount, 0) AS total_amount,
                   COALESCE(o.voucher_discount_amount, 0) + COALESCE(o.shipping_discount_amount, 0) AS voucher_subsidy,
                   COALESCE(o.points_discount_amount, 0) + COALESCE(o.points_shipping_discount_amount, 0) AS points_subsidy,
                   COALESCE(o.voucher_discount_amount, 0) AS goods_voucher_discount,
                   COALESCE(o.points_discount_amount, 0) AS goods_points_discount,
                   COALESCE(o.shipping_discount_amount, 0) AS shipping_voucher_discount,
                   COALESCE(o.points_shipping_discount_amount, 0) AS shipping_points_discount,
                   COALESCE(ca.component_count, 0) AS component_count,
                   COALESCE(ca.goods_cash_confirmed, 0) AS goods_cash_confirmed,
                   COALESCE(ca.shipping_cash_confirmed, 0) AS shipping_cash_confirmed,
                   COALESCE(ca.platform_goods_subsidy_confirmed, 0) AS platform_goods_subsidy_confirmed,
                   COALESCE(ca.platform_shipping_subsidy_confirmed, 0) AS platform_shipping_subsidy_confirmed,
                   COALESCE(ca.remaining_held, 0) AS remaining_held,
                   COALESCE(ca.goods_remaining_held, 0) AS goods_remaining_held,
                   COALESCE(oa.released_seller_confirmed, 0) AS released_seller_confirmed,
                   COALESCE(oa.refunded_buyer_confirmed, 0) AS refunded_buyer_confirmed,
                   COALESCE(oa.pending_ops_amount, 0) AS pending_ops_amount,
                   COALESCE(oa.pending_ops_count, 0) AS pending_ops_count,
                   COALESCE(oa.failed_ops_amount, 0) AS failed_ops_amount,
                   COALESCE(oa.failed_ops_count, 0) AS failed_ops_count,
                   COALESCE(oa.has_release_decision, false) AS has_release_decision,
                   COALESCE(oa.has_confirmed_release, false) AS has_confirmed_release,
                   COALESCE(oa.has_confirmed_refund, false) AS has_confirmed_refund,
                   COALESCE(ha.active_hold_count, 0) AS active_hold_count,
                   oca.case_id AS open_case_id,
                   oca.case_type AS open_case_type,
                   oca.state AS open_case_state,
                   oca.source AS open_case_source,
                   o.paid_confirmed_at,
                   o.valid_delivered_at,
                   o.early_completed_at,
                   o.completed_at,
                   COALESCE(o.updated_at, o.created_at) AS updated_at
            FROM og_compat.orders o
            LEFT JOIN comp_agg ca ON ca.order_id = o.order_id
            LEFT JOIN op_agg oa ON oa.order_id = o.order_id
            LEFT JOIN hold_agg ha ON ha.order_id = o.order_id
            LEFT JOIN open_case_agg oca ON oca.order_id = o.order_id
            LEFT JOIN item_agg ia ON ia.order_id = o.order_id
            LEFT JOIN group_agg ga ON ga.grp_id = COALESCE(o.group_id, o.checkout_group_id)
            LEFT JOIN og_compat.users bu ON bu.user_id = o.buyer_id
            LEFT JOIN og_compat.users su ON su.user_id = o.seller_id
            WHERE (o.paid_confirmed_at IS NOT NULL OR COALESCE(ca.component_count, 0) > 0)
            """;

    public List<EscrowOrderItemSummary> findAllEscrowOrders(String searchQuery, Instant now) {
        StringBuilder sql = new StringBuilder(BASE_ORDER_SNAPSHOT_SQL);
        List<Object> params = new ArrayList<>();

        if (searchQuery != null && !searchQuery.isBlank()) {
            String trimmed = searchQuery.trim();
            String like = "%" + com.oldbutgold.shop.shared.persistence.SqlLikePatterns.escape(trimmed.toLowerCase(Locale.ROOT)) + "%";
            Long parsedOrderId = tryParseOrderId(trimmed);
            if (parsedOrderId != null) {
                sql.append("""
                          AND (
                              o.order_id = ?
                              OR LOWER(COALESCE(bu.full_name, '')) LIKE ?
                              OR LOWER(COALESCE(su.full_name, '')) LIKE ?
                              OR LOWER(COALESCE(ia.primary_product_title, '')) LIKE ?
                              OR LOWER(COALESCE(CAST(COALESCE(o.group_id, o.checkout_group_id) AS TEXT), '')) LIKE ?
                          )
                        """);
                params.add(parsedOrderId);
                params.add(like);
                params.add(like);
                params.add(like);
                params.add(like);
            } else {
                sql.append("""
                          AND (
                              CAST(o.order_id AS TEXT) LIKE ?
                              OR LOWER('ord-' || CAST(o.order_id AS TEXT)) LIKE ?
                              OR LOWER(COALESCE(bu.full_name, '')) LIKE ?
                              OR LOWER(COALESCE(su.full_name, '')) LIKE ?
                              OR LOWER(COALESCE(ia.primary_product_title, '')) LIKE ?
                              OR LOWER(COALESCE(CAST(COALESCE(o.group_id, o.checkout_group_id) AS TEXT), '')) LIKE ?
                          )
                        """);
                params.add(like);
                params.add(like);
                params.add(like);
                params.add(like);
                params.add(like);
                params.add(like);
            }
        }

        sql.append(" ORDER BY COALESCE(o.updated_at, o.created_at) DESC, o.order_id DESC");

        return jdbc.query(sql.toString(), (rs, rowNum) -> mapRow(rs, now), params.toArray());
    }

    public Optional<EscrowOrderItemSummary> findEscrowOrderById(long orderId, Instant now) {
        String sql = BASE_ORDER_SNAPSHOT_SQL + " AND o.order_id = ?";
        List<EscrowOrderItemSummary> rows = jdbc.query(sql, (rs, rowNum) -> mapRow(rs, now), orderId);
        return rows.stream().findFirst();
    }

    public List<Long> findSiblingOrderIds(UUID checkoutGroupId, long excludeOrderId) {
        if (checkoutGroupId == null) {
            return List.of();
        }
        return jdbc.queryForList("""
                SELECT o.order_id
                FROM og_compat.orders o
                WHERE COALESCE(o.group_id, o.checkout_group_id) = ?
                  AND o.order_id <> ?
                ORDER BY o.order_id ASC
                """, Long.class, checkoutGroupId, excludeOrderId);
    }

    public List<OrderLineSummaryDto> findOrderLines(long orderId) {
        return jdbc.query("""
                SELECT oi.product_id,
                       oi.product_title,
                       oi.quantity,
                       COALESCE(oi.agreed_price, 0) AS agreed_price,
                       COALESCE(oi.voucher_allocation, 0) AS voucher_allocation,
                       COALESCE(oi.points_allocation, 0) AS points_allocation,
                       COALESCE(oi.buyer_line_total, 0) AS buyer_line_total,
                       COALESCE(oi.seller_line_proceeds, 0) AS seller_line_proceeds
                FROM og_compat.order_items oi
                WHERE oi.order_id = ?
                ORDER BY oi.order_item_id ASC
                """,
                (rs, rowNum) -> new OrderLineSummaryDto(
                        rs.getLong("product_id"),
                        rs.getString("product_title"),
                        rs.getInt("quantity"),
                        toVnd(rs.getBigDecimal("agreed_price")),
                        toVnd(rs.getBigDecimal("voucher_allocation")),
                        toVnd(rs.getBigDecimal("points_allocation")),
                        toVnd(rs.getBigDecimal("buyer_line_total")),
                        toVnd(rs.getBigDecimal("seller_line_proceeds"))
                ),
                orderId
        );
    }

    public List<FundComponentLedgerDto> findFundComponents(long orderId) {
        return jdbc.query("""
                SELECT ofc.component_id,
                       ofc.component_type,
                       ofc.confirmed_amount,
                       ofc.reserved_amount,
                       ofc.refunded_amount,
                       ofc.released_amount,
                       GREATEST(0, ofc.confirmed_amount - ofc.refunded_amount - ofc.released_amount) AS remaining_held,
                       ofc.funding_reference,
                       ofc.confirmed_at
                FROM og_compat.order_fund_components ofc
                WHERE ofc.order_id = ?
                ORDER BY ofc.confirmed_at ASC, ofc.component_type ASC
                """,
                (rs, rowNum) -> new FundComponentLedgerDto(
                        rs.getObject("component_id", UUID.class),
                        rs.getString("component_type"),
                        toVnd(rs.getBigDecimal("confirmed_amount")),
                        toVnd(rs.getBigDecimal("reserved_amount")),
                        toVnd(rs.getBigDecimal("refunded_amount")),
                        toVnd(rs.getBigDecimal("released_amount")),
                        toVnd(rs.getBigDecimal("remaining_held")),
                        rs.getString("funding_reference"),
                        toInstant(rs.getTimestamp("confirmed_at"))
                ),
                orderId
        );
    }

    public List<SettlementOperationLedgerDto> findSettlementOperations(long orderId) {
        return jdbc.query("""
                SELECT so.operation_id,
                       so.component_id,
                       ofc.component_type,
                       so.operation_type,
                       so.cause_type,
                       so.state,
                       so.amount,
                       so.recipient_user_id,
                       so.provider,
                       so.provider_operation_id,
                       so.failure_reason,
                       so.case_decision_id,
                       so.requested_at,
                       so.confirmed_at,
                       so.command_key
                FROM og_compat.settlement_operations so
                JOIN og_compat.order_fund_components ofc ON ofc.component_id = so.component_id
                WHERE ofc.order_id = ?
                ORDER BY so.requested_at DESC, so.operation_id ASC
                """,
                (rs, rowNum) -> new SettlementOperationLedgerDto(
                        rs.getObject("operation_id", UUID.class),
                        rs.getObject("component_id", UUID.class),
                        rs.getString("component_type"),
                        rs.getString("operation_type"),
                        rs.getString("cause_type"),
                        rs.getString("state"),
                        toVnd(rs.getBigDecimal("amount")),
                        getNullableLong(rs, "recipient_user_id"),
                        rs.getString("provider"),
                        rs.getString("provider_operation_id"),
                        rs.getString("failure_reason"),
                        getNullableLong(rs, "case_decision_id"),
                        toInstant(rs.getTimestamp("requested_at")),
                        toInstant(rs.getTimestamp("confirmed_at")),
                        rs.getString("command_key")
                ),
                orderId
        );
    }

    public List<MoneyHoldDto> findMoneyHolds(long orderId) {
        return jdbc.query("""
                SELECT mh.hold_id,
                       mh.component_id,
                       ofc.component_type,
                       mh.source_key,
                       mh.reason,
                       mh.opened_at,
                       mh.closed_at
                FROM og_compat.money_holds mh
                JOIN og_compat.order_fund_components ofc ON ofc.component_id = mh.component_id
                WHERE ofc.order_id = ?
                ORDER BY mh.closed_at NULLS FIRST, mh.opened_at DESC
                """,
                (rs, rowNum) -> new MoneyHoldDto(
                        rs.getObject("hold_id", UUID.class),
                        rs.getObject("component_id", UUID.class),
                        rs.getString("component_type"),
                        rs.getString("source_key"),
                        rs.getString("reason"),
                        toInstant(rs.getTimestamp("opened_at")),
                        toInstant(rs.getTimestamp("closed_at"))
                ),
                orderId
        );
    }

    public List<RelatedCaseDto> findRelatedCases(long orderId) {
        return jdbc.query("""
                SELECT c.case_id,
                       'CASE' AS source,
                       c.case_type,
                       c.state,
                       c.created_at,
                       c.closed_at,
                       decision.outcome AS latest_outcome,
                       c.description AS summary
                FROM og_compat.cases c
                LEFT JOIN LATERAL (
                    SELECT d.outcome
                    FROM og_compat.case_rounds r
                    JOIN og_compat.case_decisions d ON d.round_id = r.round_id
                    WHERE r.case_id = c.case_id
                    ORDER BY r.round_no DESC, d.decided_at DESC, d.decision_id DESC
                    LIMIT 1
                ) decision ON true
                WHERE c.order_id = ?
                UNION ALL
                SELECT d.dispute_id AS case_id,
                       'LEGACY_DISPUTE' AS source,
                       'DISPUTE' AS case_type,
                       d.status AS state,
                       d.created_at,
                       d.resolved_at AS closed_at,
                       d.status AS latest_outcome,
                       d.reason AS summary
                FROM public.dispute_cases d
                WHERE d.order_id = ?
                  AND NOT EXISTS (
                      SELECT 1 FROM og_compat.cases c WHERE c.order_id = d.order_id AND c.case_type = 'RETURN'
                  )
                ORDER BY created_at DESC, case_id DESC
                """,
                (rs, rowNum) -> new RelatedCaseDto(
                        rs.getLong("case_id"),
                        rs.getString("source"),
                        rs.getString("case_type"),
                        rs.getString("state"),
                        toInstant(rs.getTimestamp("created_at")),
                        toInstant(rs.getTimestamp("closed_at")),
                        rs.getString("latest_outcome"),
                        rs.getString("summary")
                ),
                orderId, orderId
        );
    }

    private EscrowOrderItemSummary mapRow(ResultSet rs, Instant now) throws SQLException {
        long orderId = rs.getLong("order_id");
        UUID checkoutGroupId = rs.getObject("checkout_group_id", UUID.class);
        int groupOrderCount = rs.getInt("group_order_count");
        String orderStatus = rs.getString("order_status");

        long goodsSubtotal = toVnd(rs.getBigDecimal("goods_subtotal"));
        long shippingFee = toVnd(rs.getBigDecimal("shipping_fee"));
        long totalAmount = toVnd(rs.getBigDecimal("total_amount"));
        long voucherSubsidy = toVnd(rs.getBigDecimal("voucher_subsidy"));
        long pointsSubsidy = toVnd(rs.getBigDecimal("points_subsidy"));
        long goodsVoucherDiscount = toVnd(rs.getBigDecimal("goods_voucher_discount"));
        long goodsPointsDiscount = toVnd(rs.getBigDecimal("goods_points_discount"));
        long shippingVoucherDiscount = toVnd(rs.getBigDecimal("shipping_voucher_discount"));
        long shippingPointsDiscount = toVnd(rs.getBigDecimal("shipping_points_discount"));

        long componentCount = rs.getLong("component_count");
        long goodsCashConfirmed = toVnd(rs.getBigDecimal("goods_cash_confirmed"));
        long shippingCashConfirmed = toVnd(rs.getBigDecimal("shipping_cash_confirmed"));
        long platformGoodsSubsidy = toVnd(rs.getBigDecimal("platform_goods_subsidy_confirmed"));
        long platformShippingSubsidy = toVnd(rs.getBigDecimal("platform_shipping_subsidy_confirmed"));

        long buyerPaidGoods = componentCount > 0
                ? goodsCashConfirmed
                : Math.max(0L, goodsSubtotal - goodsVoucherDiscount - goodsPointsDiscount);
        long buyerPaidShipping = componentCount > 0
                ? shippingCashConfirmed
                : Math.max(0L, shippingFee - shippingVoucherDiscount - shippingPointsDiscount);

        long remainingHeld = componentCount > 0
                ? toVnd(rs.getBigDecimal("remaining_held"))
                : (("COMPLETED".equals(orderStatus) || "CANCELLED".equals(orderStatus) || "REFUNDED".equals(orderStatus)) ? 0L : totalAmount);
        long goodsRemainingHeld = componentCount > 0
                ? toVnd(rs.getBigDecimal("goods_remaining_held"))
                : remainingHeld;

        long releasedSellerConfirmed = toVnd(rs.getBigDecimal("released_seller_confirmed"));
        long refundedBuyerConfirmed = toVnd(rs.getBigDecimal("refunded_buyer_confirmed"));
        long pendingOpsAmount = toVnd(rs.getBigDecimal("pending_ops_amount"));
        long pendingOpsCount = rs.getLong("pending_ops_count");
        long failedOpsAmount = toVnd(rs.getBigDecimal("failed_ops_amount"));
        long failedOpsCount = rs.getLong("failed_ops_count");
        boolean hasReleaseDecision = rs.getBoolean("has_release_decision");
        boolean hasConfirmedRelease = rs.getBoolean("has_confirmed_release");
        boolean hasConfirmedRefund = rs.getBoolean("has_confirmed_refund");
        long activeHoldCount = rs.getLong("active_hold_count");

        Long openCaseId = getNullableLong(rs, "open_case_id");
        String openCaseType = rs.getString("open_case_type");
        String openCaseState = rs.getString("open_case_state");
        boolean hasOpenBlockingCase = openCaseId != null;

        Instant paidConfirmedAt = toInstant(rs.getTimestamp("paid_confirmed_at"));
        Instant validDeliveredAt = toInstant(rs.getTimestamp("valid_delivered_at"));
        Instant releaseDeadlineAt = validDeliveredAt != null ? validDeliveredAt.plus(RELEASE_WINDOW) : null;
        Instant earlyCompletedAt = toInstant(rs.getTimestamp("early_completed_at"));
        Instant completedAt = toInstant(rs.getTimestamp("completed_at"));
        Instant updatedAt = toInstant(rs.getTimestamp("updated_at"));

        // Determine canonical monitoring status & hold reason
        EscrowMonitorStatus escrowStatus;
        String holdReasonCode;
        String holdReasonLabel;

        boolean terminalSettled = "COMPLETED".equals(orderStatus) || "REFUNDED".equals(orderStatus);
        if ((hasOpenBlockingCase || activeHoldCount > 0) && (remainingHeld > 0 || !terminalSettled)) {
            escrowStatus = EscrowMonitorStatus.BLOCKED_BY_CASE;
            if (hasOpenBlockingCase) {
                holdReasonCode = "OPEN_RETURN_OR_DISPUTE_CASE";
                holdReasonLabel = "Đang giữ tiền do có hồ sơ " + openCaseType + " #" + openCaseId + " (" + openCaseState + ") đang mở";
            } else {
                holdReasonCode = "ACTIVE_MONEY_HOLD";
                holdReasonLabel = "Đang giữ tiền do có lệnh tạm giữ (money hold) chưa đóng";
            }
        } else if (failedOpsCount > 0 && goodsRemainingHeld > 0) {
            escrowStatus = EscrowMonitorStatus.SETTLEMENT_FAILED;
            holdReasonCode = "SETTLEMENT_FAILED";
            holdReasonLabel = "Lệnh giải ngân/hoàn tiền gặp lỗi; khoản chưa xác nhận vẫn đang được giữ";
        } else if (pendingOpsCount > 0) {
            escrowStatus = EscrowMonitorStatus.PENDING_CONFIRMATION;
            holdReasonCode = "AWAITING_SETTLEMENT_CONFIRMATION";
            holdReasonLabel = "Đã có quyết định/lệnh xử lý, đang chờ xác nhận kết quả (chưa tính đã giải ngân)";
        } else if ((hasConfirmedRefund && goodsRemainingHeld == 0) || "REFUNDED".equals(orderStatus)) {
            escrowStatus = EscrowMonitorStatus.REFUNDED;
            holdReasonCode = "CONFIRMED_REFUND";
            holdReasonLabel = "Đã xác nhận hoàn tiền thành công cho Người mua";
        } else if (hasConfirmedRelease && goodsRemainingHeld == 0) {
            escrowStatus = EscrowMonitorStatus.RELEASED;
            holdReasonCode = "CONFIRMED_SIMULATED_DISBURSEMENT";
            holdReasonLabel = "Đã xác nhận giải ngân mô phỏng thành công cho Người bán";
        } else {
            escrowStatus = EscrowMonitorStatus.HELD;
            if (validDeliveredAt != null) {
                if (earlyCompletedAt != null) {
                    holdReasonCode = "ELIGIBLE_AWAITING_JOB";
                    holdReasonLabel = "Người mua đã xác nhận hoàn tất sớm; chờ xác nhận giải ngân mô phỏng";
                } else if (releaseDeadlineAt != null && now.isBefore(releaseDeadlineAt)) {
                    holdReasonCode = "WITHIN_72H_WINDOW";
                    holdReasonLabel = "Còn trong hạn giữ tiền 72 giờ kể từ giao hàng hợp lệ";
                } else {
                    holdReasonCode = "ELIGIBLE_AWAITING_JOB";
                    holdReasonLabel = "Đã đến hạn 72 giờ kể từ giao hàng hợp lệ, không có hồ sơ mở; chờ job giải ngân mô phỏng";
                }
            } else {
                holdReasonCode = "AWAITING_DELIVERY";
                holdReasonLabel = "Đang giữ tiền trung gian trong khi đơn hàng chưa hoàn tất giao nhận hợp lệ";
            }
        }

        return new EscrowOrderItemSummary(
                orderId,
                "ORD-" + orderId,
                checkoutGroupId,
                groupOrderCount,
                orderStatus,
                escrowStatus,
                rs.getLong("buyer_id"),
                rs.getString("buyer_name"),
                rs.getLong("seller_id"),
                rs.getString("seller_name"),
                rs.getString("primary_product_title"),
                rs.getInt("item_count"),
                goodsSubtotal,
                buyerPaidGoods,
                shippingFee,
                buyerPaidShipping,
                voucherSubsidy,
                pointsSubsidy,
                platformGoodsSubsidy,
                platformShippingSubsidy,
                remainingHeld,
                pendingOpsAmount,
                failedOpsAmount,
                releasedSellerConfirmed,
                refundedBuyerConfirmed,
                paidConfirmedAt,
                validDeliveredAt,
                releaseDeadlineAt,
                earlyCompletedAt,
                completedAt,
                holdReasonCode,
                holdReasonLabel,
                hasOpenBlockingCase,
                openCaseId,
                openCaseType,
                openCaseState,
                rs.getString("open_case_source"),
                hasReleaseDecision,
                hasConfirmedRelease && goodsRemainingHeld == 0 && pendingOpsCount == 0 && failedOpsCount == 0,
                updatedAt
        );
    }

    private static Long tryParseOrderId(String raw) {
        String cleaned = raw.trim().toUpperCase(Locale.ROOT);
        if (cleaned.startsWith("ORD-")) {
            cleaned = cleaned.substring(4);
        } else if (cleaned.startsWith("#")) {
            cleaned = cleaned.substring(1);
        }
        if (cleaned.matches("\\d+")) {
            try {
                return Long.parseLong(cleaned);
            } catch (NumberFormatException ignored) {
                return null;
            }
        }
        return null;
    }

    private static long toVnd(BigDecimal value) {
        return value == null ? 0L : value.longValue();
    }

    private static Instant toInstant(Timestamp ts) {
        return ts == null ? null : ts.toInstant();
    }

    private static Long getNullableLong(ResultSet rs, String col) throws SQLException {
        long val = rs.getLong(col);
        return rs.wasNull() ? null : val;
    }
}

