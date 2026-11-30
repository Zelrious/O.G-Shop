package com.oldbutgold.shop.modules.commerce.application;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.YearMonth;

/**
 * Monthly Seller KPI evaluation scheduler (Row 63).
 * ONLY evaluates eligible/ineligible sellers and writes PENDING_APPROVAL / INELIGIBLE
 * records into the approval queue. NEVER auto-grants coins (KTV/Admin approval required).
 * Disabled by default in production (app.scheduling.seller-kpi-monthly.enabled=false).
 */
@Component
public class SellerKpiMonthlyScheduler {

    private static final Logger log = LoggerFactory.getLogger(SellerKpiMonthlyScheduler.class);

    private final SellerKpiRewardService sellerKpiRewardService;
    private final Clock clock;
    private final boolean enabled;
    private final String configuredCycleMonth;

    @Autowired
    public SellerKpiMonthlyScheduler(
            SellerKpiRewardService sellerKpiRewardService,
            Clock clock,
            @Value("${app.scheduling.seller-kpi-monthly.enabled:false}") boolean enabled,
            @Value("${app.scheduling.seller-kpi-monthly.target-cycle-month:}") String configuredCycleMonth
    ) {
        this.sellerKpiRewardService = sellerKpiRewardService;
        this.clock = clock;
        this.enabled = enabled;
        this.configuredCycleMonth = configuredCycleMonth;
    }

    @Scheduled(
            fixedDelayString = "${app.scheduling.seller-kpi-monthly.fixed-delay-ms:3600000}",
            initialDelayString = "${app.scheduling.seller-kpi-monthly.initial-delay-ms:60000}"
    )
    public void evaluateMonthlySellerKpi() {
        if (!enabled) {
            log.debug("Seller KPI monthly evaluation scheduler is disabled by feature toggle.");
            return;
        }
        try {
            YearMonth targetCycle = (configuredCycleMonth != null && !configuredCycleMonth.isBlank())
                    ? YearMonth.parse(configuredCycleMonth.trim())
                    : YearMonth.now(clock.withZone(SellerKpiRewardService.VN_ZONE)).minusMonths(1);

            if (!sellerKpiRewardService.isCycleClosed(targetCycle)) {
                log.warn("SellerKpiMonthlyScheduler skipped cycle {} because it is not closed yet in {}.",
                        targetCycle, SellerKpiRewardService.TIMEZONE_ID);
                return;
            }

            var result = sellerKpiRewardService.runMonthlyEvaluationBatch(targetCycle, null);
            log.info("SellerKpiMonthlyScheduler executed for cycle {}: scanned={}, pendingApproval={}, ineligible={}, skipped={}, failed={}",
                    result.cycleMonth(),
                    result.totalScanned(),
                    result.eligiblePendingCount(),
                    result.ineligibleCount(),
                    result.alreadyEvaluatedCount(),
                    result.failedCount());
        } catch (Exception ex) {
            log.error("SellerKpiMonthlyScheduler encountered unhandled error: {}", ex.getMessage(), ex);
        }
    }
}
