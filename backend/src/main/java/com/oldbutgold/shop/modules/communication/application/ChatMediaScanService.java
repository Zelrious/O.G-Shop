package com.oldbutgold.shop.modules.communication.application;

import com.oldbutgold.shop.modules.communication.infrastructure.media.ChatMediaStorage;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatRepository;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatRepository.StoredMessage;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * Kiểm duyệt ảnh chat bằng agent (TASK-0150).
 *
 * <p>Luồng: {@link ChatMediaService#send} lưu ảnh với {@code scan.status=PENDING}; người nhận chưa thấy.
 * {@link ChatMediaScanScheduler} gọi {@link #scan(long)}: nhận việc trong một transaction, đọc ảnh và gọi
 * agent ngoài transaction, rồi áp kết luận trong transaction thứ hai (chỉ khi ảnh vẫn đang chờ và đúng lượt
 * nhận của mình).
 * <ul>
 *   <li>ALLOW → {@code CLEAN}; ALLOW nhưng category khác {@code NONE} (tự mâu thuẫn) → xử lý như REVIEW.</li>
 *   <li>BLOCK với độ tin cậy ≥ ngưỡng → {@code BLOCKED} + hồ sơ KTV mức HIGH; người nhận không thấy.</li>
 *   <li>REVIEW hoặc BLOCK dưới ngưỡng → {@code REVIEW}: vẫn giao + hồ sơ KTV mức MEDIUM.</li>
 *   <li>Agent lỗi: thử lại; hết lượt → {@code UNSCANNED}: vẫn giao + hồ sơ KTV mức LOW.</li>
 * </ul>
 * Hồ sơ gắn {@code flagged_message_id} nên media được giữ làm bằng chứng (hasModerationHold) và KTV xem được ảnh.
 */
@Service
public class ChatMediaScanService {
    private static final Logger log = LoggerFactory.getLogger(ChatMediaScanService.class);
    static final Duration CLAIM_TIMEOUT = Duration.ofSeconds(60);

    private final ChatRepository repository;
    private final ChatMediaStorage storage;
    private final ChatService chat;
    private final ChatMediaInspector inspector;
    private final Clock clock;
    private final TransactionTemplate tx;
    private final boolean enabled;
    private final double blockThreshold;
    private final int maxAttempts;

    public ChatMediaScanService(ChatRepository repository, ChatMediaStorage storage, ChatService chat,
                                ObjectProvider<ChatMediaInspector> inspectors, Clock clock, PlatformTransactionManager manager,
                                @Value("${app.chat.media-scan.enabled:false}") boolean enabled,
                                @Value("${app.chat.media-scan.block-threshold:0.8}") double blockThreshold,
                                @Value("${app.chat.media-scan.max-attempts:2}") int maxAttempts) {
        this.repository = repository;
        this.storage = storage;
        this.chat = chat;
        this.inspector = inspectors.getIfAvailable();
        this.clock = clock;
        this.tx = new TransactionTemplate(manager);
        if (enabled && inspector == null) {
            throw new IllegalStateException("CHAT_MEDIA_SCAN_ENABLED=true nhưng chưa cấu hình agent kiểm duyệt ảnh (CHAT_MEDIA_SCAN_PROVIDER).");
        }
        if (!(blockThreshold > 0 && blockThreshold <= 1)) throw new IllegalStateException("app.chat.media-scan.block-threshold phải trong (0,1]");
        if (maxAttempts < 1) throw new IllegalStateException("app.chat.media-scan.max-attempts phải ≥ 1");
        this.enabled = enabled;
        this.blockThreshold = blockThreshold;
        this.maxAttempts = maxAttempts;
    }

    public boolean enabled() { return enabled; }

    public Map<String, Object> initialState() {
        Map<String, Object> scan = new LinkedHashMap<>();
        scan.put("status", ChatMediaScan.PENDING);
        scan.put("attempts", 0);
        return scan;
    }

    public List<Long> pending(int limit) {
        return repository.pendingScans(clock.millis() - CLAIM_TIMEOUT.toMillis(), limit);
    }

    private record Claim(StoredMessage message, long claimedAtMs, int attempts) {}

    public void scan(long id) {
        Claim claim = tx.execute(status -> claim(id));
        if (claim == null) return;
        ChatMediaInspector.Verdict verdict = null;
        RuntimeException failure = null;
        try {
            var asset = ChatMediaService.assetOf(claim.message());
            verdict = Objects.requireNonNull(inspector.inspect(storage.read(asset), asset.mime()), "Agent không trả kết luận");
        } catch (RuntimeException e) {
            failure = e;
        }
        final ChatMediaInspector.Verdict result = verdict;
        final RuntimeException error = failure;
        tx.execute(status -> {
            apply(id, claim, result, error);
            return null;
        });
    }

    private Claim claim(long id) {
        var row = repository.lockMessage(id);
        if (row.isEmpty()) return null;
        StoredMessage message = row.get();
        var scan = ChatMediaScan.of(message);
        if (!"IMAGE".equals(message.type()) || scan == null || !ChatMediaScan.PENDING.equals(scan.get("status"))) return null;
        long now = clock.millis();
        if (scan.get("claimedAtMs") instanceof Number claimed && now - claimed.longValue() < CLAIM_TIMEOUT.toMillis()) return null;
        int attempts = attempts(scan) + 1;
        Map<String, Object> next = new LinkedHashMap<>(scan);
        next.put("attempts", attempts);
        next.put("claimedAtMs", now);
        repository.updateScan(id, next);
        return new Claim(message, now, attempts);
    }

    private void apply(long id, Claim claim, ChatMediaInspector.Verdict verdict, RuntimeException failure) {
        // Cùng thứ tự khóa với các lối quyết định của KTV: hội thoại rồi mới tới tin (tránh deadlock, và quyết định
        // KTV đang chạy xong trước thì worker thấy ngay trạng thái mới).
        repository.lockConversationRow(claim.message().conversation());
        var row = repository.lockMessage(id);
        if (row.isEmpty()) return;
        StoredMessage message = row.get();
        var scan = ChatMediaScan.of(message);
        // KTV đã quyết định (ảnh không còn PENDING), lượt nhận khác đã thay thế lượt này (quá CLAIM_TIMEOUT)
        // hoặc ảnh đã có kết luận: bỏ kết quả agent, không ghi đè, không tạo hồ sơ.
        if (scan == null || !ChatMediaScan.PENDING.equals(scan.get("status"))
            || !(scan.get("claimedAtMs") instanceof Number claimed) || claimed.longValue() != claim.claimedAtMs()) return;

        Map<String, Object> next = new LinkedHashMap<>(scan);
        // Dữ liệu cũ: KTV đã chốt sự việc của ảnh khi ảnh còn PENDING (trước bản sửa) mà trạng thái chưa đồng bộ.
        // Quyết định KTV là cuối cùng: áp theo quyết định đó, không dùng kết luận agent và không mở hồ sơ mới.
        var decided = repository.latestKtvDecision(id);
        if (decided.isPresent()) {
            next.remove("claimedAtMs");
            next.put("previousStatus", ChatMediaScan.PENDING);
            next.put("status", "DISMISSED".equals(decided.get().status()) ? ChatMediaScan.RELEASED : ChatMediaScan.BLOCKED);
            next.put("decidedBy", decided.get().decidedBy());
            next.put("decidedAt", (decided.get().decidedAt() == null ? clock.instant() : decided.get().decidedAt()).toString());
            repository.updateScan(id, next);
            log.info("Bỏ kết quả agent cho tin {}: KTV đã quyết định sự việc ({})", id, decided.get().status());
            return;
        }
        next.remove("claimedAtMs");
        next.put("scannedAt", clock.instant().toString());
        if (failure != null) {
            next.put("lastError", failure.getClass().getSimpleName());
            if (claim.attempts() < maxAttempts) {
                next.remove("scannedAt");
                repository.updateScan(id, next);
                log.warn("Agent kiểm duyệt ảnh lỗi ở tin {} (lần {}/{}), sẽ thử lại: {}", id, claim.attempts(), maxAttempts, failure.getClass().getSimpleName());
                return;
            }
            next.put("status", ChatMediaScan.UNSCANNED);
            long report = report(message, "IMAGE_SCAN_UNAVAILABLE", "LOW",
                "Agent kiểm duyệt ảnh không phản hồi sau " + maxAttempts + " lần; ảnh đã giao cho người nhận, cần KTV xem lại.", null);
            next.put("reportId", report);
            repository.updateScan(id, next);
            log.warn("Agent kiểm duyệt ảnh lỗi ở tin {} sau {} lần; đã giao và chuyển KTV (hồ sơ #{})", id, maxAttempts, report);
            return;
        }

        next.put("decision", verdict.decision().name());
        next.put("category", verdict.category());
        next.put("confidence", verdict.confidence());
        if (!verdict.reason().isEmpty()) next.put("reason", verdict.reason());
        // Kết luận tự mâu thuẫn (cho qua nhưng nêu nhóm vi phạm, gặp ở mô hình nhỏ): không tin "cho qua",
        // coi là nghi vấn để KTV xem. Ảnh vẫn giao vì agent không đủ chắc để chặn.
        boolean contradictory = verdict.decision() == ChatMediaInspector.Decision.ALLOW && !"NONE".equals(verdict.category());
        if (contradictory) next.put("adjusted", "ALLOW_WITH_VIOLATION_CATEGORY");
        if (verdict.decision() == ChatMediaInspector.Decision.ALLOW && !contradictory) {
            next.put("status", ChatMediaScan.CLEAN);
        } else {
            boolean block = verdict.decision() == ChatMediaInspector.Decision.BLOCK && verdict.confidence() >= blockThreshold;
            next.put("status", block ? ChatMediaScan.BLOCKED : ChatMediaScan.REVIEW);
            String reason = verdict.reason().isEmpty() ? "Agent kiểm duyệt ảnh nghi vi phạm chính sách." : verdict.reason();
            next.put("reportId", report(message, "IMAGE_" + verdict.category().replace("NONE", "OTHER"),
                block ? "HIGH" : "MEDIUM", reason, verdict));
        }
        repository.updateScan(id, next);
    }

    private long report(StoredMessage message, String violationType, String severity, String reason, ChatMediaInspector.Verdict verdict) {
        Map<String, Object> evidence = new LinkedHashMap<>();
        evidence.put("source", "AUTO_IMAGE_SCAN");
        evidence.put("channel", "IMAGE_CONTENT");
        evidence.put("conversationId", message.conversation());
        evidence.put("messageId", message.id());
        evidence.put("reason", reason);
        if (verdict != null) {
            evidence.put("decision", verdict.decision().name());
            evidence.put("category", verdict.category());
            evidence.put("confidence", verdict.confidence());
        }
        long reportId = repository.createModerationReport(message.conversation(), message.sender(), null, message.id(),
            violationType, severity, "PENDING", "[Ảnh #" + message.id() + "] " + reason, repository.encode(evidence));
        chat.enqueueKtvModerationNotification(reportId, violationType, severity, reason, false);
        return reportId;
    }

    private static int attempts(Map<String, Object> scan) {
        return scan.get("attempts") instanceof Number n ? n.intValue() : 0;
    }
}
