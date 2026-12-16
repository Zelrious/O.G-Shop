package com.oldbutgold.shop.modules.identity.application;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** TASK-0158: chạy định kỳ {@link EkycExpiryReminderService}. */
@Component
@ConditionalOnProperty(name = "app.scheduling.ekyc-expiry-reminder.enabled", havingValue = "true", matchIfMissing = true)
public class EkycExpiryReminderScheduler {
    private static final Logger log = LoggerFactory.getLogger(EkycExpiryReminderScheduler.class);
    private final EkycExpiryReminderService service;

    public EkycExpiryReminderScheduler(EkycExpiryReminderService service) {
        this.service = service;
    }

    @Scheduled(fixedDelayString = "${app.scheduling.ekyc-expiry-reminder.fixed-delay-ms:3600000}",
            initialDelayString = "${app.scheduling.ekyc-expiry-reminder.initial-delay-ms:120000}")
    public void run() {
        try {
            service.scan();
        } catch (RuntimeException e) {
            log.warn("Nhắc hạn eKYC tạm hoãn ({})", e.getClass().getSimpleName());
        }
    }
}
