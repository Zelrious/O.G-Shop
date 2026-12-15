package com.oldbutgold.shop.modules.communication.application;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Quét các ảnh chat đang chờ agent (TASK-0150). Chỉ chạy khi {@code app.chat.media-scan.enabled=true}. */
@Component
@ConditionalOnProperty(name = "app.chat.media-scan.enabled", havingValue = "true")
public class ChatMediaScanScheduler {
    private static final Logger log = LoggerFactory.getLogger(ChatMediaScanScheduler.class);
    private final ChatMediaScanService scans;

    public ChatMediaScanScheduler(ChatMediaScanService scans) { this.scans = scans; }

    @Scheduled(fixedDelayString = "${app.chat.media-scan.poll-ms:2000}")
    public void run() {
        for (long id : scans.pending(20)) {
            try {
                scans.scan(id);
            } catch (RuntimeException e) {
                log.warn("Không quét được ảnh chat {}: {}", id, e.getClass().getSimpleName());
            }
        }
    }
}
