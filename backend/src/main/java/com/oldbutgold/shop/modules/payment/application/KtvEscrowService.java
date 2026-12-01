package com.oldbutgold.shop.modules.payment.application;

import com.oldbutgold.shop.modules.payment.api.KtvEscrowDtos.*;
import com.oldbutgold.shop.modules.payment.infrastructure.persistence.KtvEscrowRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.NoSuchElementException;

@Service
@Transactional(readOnly = true)
public class KtvEscrowService {

    private static final int DEFAULT_PAGE_SIZE = 20;
    private static final int MAX_PAGE_SIZE = 100;

    private final KtvEscrowRepository repository;
    private final Clock clock;

    public KtvEscrowService(KtvEscrowRepository repository, Clock clock) {
        this.repository = repository;
        this.clock = clock != null ? clock : Clock.systemUTC();
    }

    public EscrowListResponse listEscrowOrders(String query, String statusFilter, int page, int size) {
        int safePage = Math.max(0, page);
        int safeSize = size <= 0 ? DEFAULT_PAGE_SIZE : Math.min(size, MAX_PAGE_SIZE);
        EscrowMonitorStatus parsedStatus = parseStatusFilter(statusFilter);

        Instant now = clock.instant();
        List<EscrowOrderItemSummary> allMatched = repository.findAllEscrowOrders(query, now);

        // Compute aggregate summary across all search-matched orders (each order counted ONCE)
        long totalHeld = 0L;
        long totalBlocked = 0L;
        long totalPending = 0L;
        long totalFailed = 0L;
        long totalReleased = 0L;
        long totalRefunded = 0L;

        for (EscrowOrderItemSummary item : allMatched) {
            totalHeld += item.heldAmountVnd();
            if (item.escrowStatus() == EscrowMonitorStatus.BLOCKED_BY_CASE) {
                totalBlocked += item.heldAmountVnd();
            }
            totalPending += item.pendingConfirmationAmountVnd();
            totalFailed += item.failedOperationAmountVnd();
            totalReleased += item.releasedSimulatedAmountVnd();
            totalRefunded += item.refundedAmountVnd();
        }

        List<EscrowOrderItemSummary> filtered = parsedStatus == null
                ? allMatched
                : allMatched.stream().filter(i -> i.escrowStatus() == parsedStatus).toList();

        long totalElements = filtered.size();
        int totalPages = totalElements == 0 ? 0 : (int) Math.ceil((double) totalElements / safeSize);
        int fromIdx = Math.min(safePage * safeSize, filtered.size());
        int toIdx = Math.min(fromIdx + safeSize, filtered.size());
        List<EscrowOrderItemSummary> pageItems = filtered.subList(fromIdx, toIdx);
        boolean hasNext = toIdx < filtered.size();

        EscrowSummaryStats summary = new EscrowSummaryStats(
                allMatched.size(),
                totalHeld,
                totalBlocked,
                totalPending,
                totalFailed,
                totalReleased,
                totalRefunded
        );

        return new EscrowListResponse(
                summary,
                pageItems,
                safePage,
                safeSize,
                totalElements,
                totalPages,
                hasNext
        );
    }

    public EscrowOrderDetailResponse getEscrowOrderDetail(long orderId) {
        Instant now = clock.instant();
        EscrowOrderItemSummary order = repository.findEscrowOrderById(orderId, now)
                .orElseThrow(() -> new NoSuchElementException("Không tìm thấy dữ liệu ký quỹ cho đơn hàng #" + orderId));

        List<Long> siblingOrderIds = repository.findSiblingOrderIds(order.checkoutGroupId(), orderId);
        List<OrderLineSummaryDto> orderLines = repository.findOrderLines(orderId);
        List<FundComponentLedgerDto> components = repository.findFundComponents(orderId);
        List<SettlementOperationLedgerDto> operations = repository.findSettlementOperations(orderId);
        List<MoneyHoldDto> holds = repository.findMoneyHolds(orderId);
        List<RelatedCaseDto> cases = repository.findRelatedCases(orderId);

        String note = "Màn hình chỉ phục vụ giám sát và tra cứu (UC71). Giải ngân thực hiện theo cơ chế mô phỏng; "
                + "chỉ các bút toán RELEASE_SELLER ở trạng thái CONFIRMED mới được tính là đã giải ngân mô phỏng. "
                + "Các khoản đang REQUESTED/PROCESSING hoặc FAILED vẫn nằm trong số tiền đang giữ và không bị cộng trùng.";

        return new EscrowOrderDetailResponse(
                order,
                siblingOrderIds,
                orderLines,
                components,
                operations,
                holds,
                cases,
                note
        );
    }

    private static EscrowMonitorStatus parseStatusFilter(String statusFilter) {
        if (statusFilter == null || statusFilter.isBlank() || "ALL".equalsIgnoreCase(statusFilter.trim())) {
            return null;
        }
        String normalized = statusFilter.trim().toUpperCase(Locale.ROOT);
        if ("FROZEN".equals(normalized)) {
            return EscrowMonitorStatus.BLOCKED_BY_CASE;
        }
        try {
            return EscrowMonitorStatus.valueOf(normalized);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("Trạng thái lọc ký quỹ không hợp lệ: " + statusFilter);
        }
    }
}

