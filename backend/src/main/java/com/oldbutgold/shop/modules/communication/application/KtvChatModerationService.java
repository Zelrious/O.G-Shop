package com.oldbutgold.shop.modules.communication.application;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.communication.api.ChatModerationDtos.*;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatModerationRepository;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatRepository;
import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

@Service
public class KtvChatModerationService {

    private final ChatModerationRepository repository;
    private final ChatRepository chatRepository;
    private final PlatformNotificationFacade notices;
    private final Clock clock;
    private final ChatMediaService chatMediaService;
    private final ObjectMapper json = new ObjectMapper();

    public KtvChatModerationService(ChatModerationRepository repository,
                                    ChatRepository chatRepository,
                                    PlatformNotificationFacade notices,
                                    Clock clock) {
        this(repository, chatRepository, notices, clock, null);
    }

    @org.springframework.beans.factory.annotation.Autowired
    public KtvChatModerationService(ChatModerationRepository repository,
                                    ChatRepository chatRepository,
                                    PlatformNotificationFacade notices,
                                    Clock clock,
                                    @org.springframework.beans.factory.annotation.Autowired(required = false) ChatMediaService chatMediaService) {
        this.repository = repository;
        this.chatRepository = chatRepository;
        this.notices = notices;
        this.clock = clock;
        this.chatMediaService = chatMediaService;
    }

    public ChatMediaService.MediaFile readMessageMedia(long messageId) {
        if (chatMediaService == null) {
            throw new CommunicationException(503, "CHAT_MEDIA_SERVICE_UNAVAILABLE", "Dịch vụ tải media chưa sẵn sàng.");
        }
        if (!repository.isMessageReportedOrFlagged(messageId)) {
            throw new CommunicationException(403, "MEDIA_ACCESS_DENIED",
                "KTV chỉ được xem media của tin nhắn bị hệ thống phát hiện hoặc bị người dùng báo cáo.");
        }
        return chatMediaService.readForModeration(messageId);
    }

    @Transactional(readOnly = true)
    public ReportPageResponse getQueue(String status, String severity, String type, int page, int size) {
        return getQueue(null, status, severity, type, null, null, page, size);
    }

    @Transactional(readOnly = true)
    public ReportPageResponse getQueue(String query, String status, String severity, String type,
                                       Boolean hasPenalty, Integer minViolationScore, int page, int size) {
        int safePage = Math.max(0, page);
        int safeSize = Math.max(1, Math.min(50, size));
        List<ReportSummaryDto> items = repository.searchReports(query, status, severity, type, hasPenalty, minViolationScore, safePage, safeSize);
        long total = repository.countReports(query, status, severity, type, hasPenalty, minViolationScore);
        int pending = repository.countPendingReports();
        return new ReportPageResponse(items, safePage, safeSize, total, pending);
    }

    @Transactional(readOnly = true)
    public ReportDetailDto getDetail(long reportId) {
        return repository.findReportById(reportId)
            .orElseThrow(() -> new CommunicationException(404, "REPORT_NOT_FOUND", "Không tìm thấy hồ sơ kiểm duyệt tin nhắn."));
    }

    public void requireActiveKtv(long ktvUserId) {
        if (!repository.isActiveKtv(ktvUserId)) {
            throw new org.springframework.security.access.AccessDeniedException(
                "Tài khoản KTV không còn hoạt động hoặc không đủ quyền kiểm duyệt tin nhắn."
            );
        }
    }

    private record NormalizedDecision(String action, boolean dismissed, int penalty, int days, String note) {}

    private NormalizedDecision normalizeDecision(String rawAction, String defaultAction,
                                                 int rawPenalty, Integer rawDays,
                                                 String rawNote, String defaultNote) {
        String candidate = (rawAction != null && !rawAction.isBlank()) ? rawAction : defaultAction;
        String action = candidate.toUpperCase(Locale.ROOT).trim();
        if (!Set.of("DISMISS", "WARN", "RESTRICT_CHAT", "LOCK_ACCOUNT").contains(action)) {
            throw new CommunicationException(400, "INVALID_DECISION_ACTION", "Hành động xử lý không hợp lệ.");
        }
        boolean dismissed = "DISMISS".equals(action);
        int penalty = dismissed ? 0 : Math.max(0, rawPenalty);
        int days = (rawDays != null && rawDays > 0) ? rawDays : 14;
        String note = (rawNote != null && !rawNote.isBlank()) ? rawNote.trim() : defaultNote;
        return new NormalizedDecision(action, dismissed, penalty, days, note);
    }

    private void applyConfirmedSanction(String eventKey, long offenderId, long ktvUserId, NormalizedDecision decision, Instant now) {
        if (decision.dismissed()) {
            return;
        }
        repository.incrementConfirmedViolationScore(offenderId);
        if (decision.penalty() > 0) {
            repository.applyPenalty(offenderId, decision.penalty(), decision.note(), ktvUserId);
        }
        switch (decision.action()) {
            case "RESTRICT_CHAT" -> repository.restrictChat(offenderId, now.plus(Duration.ofDays(decision.days())));
            case "LOCK_ACCOUNT" -> repository.lockAccount(offenderId, now.plus(Duration.ofDays(90)));
            default -> {}
        }
        sendSanctionNotification(eventKey, offenderId, decision.action(), decision.penalty(), decision.days(), decision.note());
    }

    @Transactional
    public ReportDetailDto decide(long reportId, long ktvUserId, ReportDecisionRequest request) {
        requireActiveKtv(ktvUserId);
        NormalizedDecision decision = normalizeDecision(
            request.action(), "DISMISS", request.reputationPenalty(), request.restrictionDays(),
            request.decisionNote(), "Đã xử lý theo quy định UC74"
        );

        repository.findReportConversationId(reportId).ifPresent(repository::lockConversation);
        ReportDetailDto report = repository.findReportForUpdate(reportId)
            .orElseThrow(() -> new CommunicationException(404, "REPORT_NOT_FOUND", "Không tìm thấy hồ sơ kiểm duyệt tin nhắn."));

        if (!"PENDING".equals(report.status())) {
            throw new CommunicationException(409, "REPORT_ALREADY_DECIDED",
                "Hồ sơ kiểm duyệt #" + reportId + " đã được xử lý trước đó.");
        }

        Instant now = clock.instant();
        int updated = repository.applyDecision(reportId, decision.action(), decision.penalty(), decision.note(), ktvUserId, now);
        if (updated == 0) {
            throw new CommunicationException(409, "REPORT_ALREADY_DECIDED",
                "Hồ sơ kiểm duyệt #" + reportId + " đã được xử lý trước đó.");
        }

        applyConfirmedSanction("chat-moderation-sanction:report:" + reportId, report.offenderId(), ktvUserId, decision, now);
        return getDetail(reportId);
    }

    // =========================================================================
    // Chunked Conversation Stream for KTV
    // =========================================================================
    @Transactional(readOnly = true)
    public ConversationChunkResponse getConversationChunk(long conversationId, Long aroundMessageId,
                                                          Long before, Long after, int size) {
        return repository.getConversationChunkForKtv(conversationId, aroundMessageId, before, after, size);
    }

    // =========================================================================
    // User Violation History
    // =========================================================================
    @Transactional(readOnly = true)
    public UserViolationHistoryResponse getUserViolationHistory(long userId) {
        return repository.getUserViolationHistory(userId)
            .orElseThrow(() -> new CommunicationException(404, "USER_NOT_FOUND", "Không tìm thấy người dùng."));
    }

    // =========================================================================
    // Manual Flagging & Direct Sanction
    // =========================================================================
    @Transactional
    public ReportDetailDto manualFlagAndDecide(long conversationId, long messageId, long ktvUserId, ManualFlagRequest request) {
        requireActiveKtv(ktvUserId);
        NormalizedDecision decision = normalizeDecision(
            request.action(), "WARN", request.reputationPenalty(), request.restrictionDays(),
            request.decisionNote(), "KTV gắn cờ vi phạm thủ công (UC56/UC74)"
        );

        Map<String, Object> msgInfo = repository.findMessageInfo(messageId)
            .orElseThrow(() -> new CommunicationException(404, "MESSAGE_NOT_FOUND", "Không tìm thấy tin nhắn cần xử lý."));

        long offenderId = ((Number) msgInfo.get("senderId")).longValue();
        long actualConvId = ((Number) msgInfo.get("conversationId")).longValue();
        if (conversationId > 0 && actualConvId != conversationId) {
            throw new CommunicationException(400, "MESSAGE_CONVERSATION_MISMATCH",
                "Tin nhắn #" + messageId + " không thuộc hội thoại #" + conversationId + ".");
        }

        repository.lockConversation(actualConvId);

        List<ChatModerationRepository.LockedReportSummary> existingReports =
            repository.findReportsByMessageIdsForUpdate(List.of(messageId));
        for (var existing : existingReports) {
            if (!"PENDING".equals(existing.status())) {
                throw new CommunicationException(409, "REPORT_ALREADY_DECIDED",
                    "Tin nhắn #" + messageId + " đã được xử lý trước đó (hồ sơ #" + existing.reportId() + ").");
            }
        }

        String rawContent = Objects.toString(msgInfo.get("content"), "");
        String metaStr = (String) msgInfo.get("mediaMetadata");
        if (metaStr != null && !metaStr.isBlank()) {
            try {
                Map<String, Object> meta = json.readValue(metaStr, new TypeReference<>() {});
                if (meta.containsKey("rawContent")) {
                    rawContent = Objects.toString(meta.get("rawContent"), rawContent);
                }
            } catch (Exception ignored) {}
        }

        String violationType = (request.violationType() != null && !request.violationType().isBlank())
            ? request.violationType().trim() : "HARASSMENT_THREAT";
        Instant now = clock.instant();

        long primaryReportId;
        if (!existingReports.isEmpty()) {
            primaryReportId = existingReports.getFirst().reportId();
            for (int i = 0; i < existingReports.size(); i++) {
                long rId = existingReports.get(i).reportId();
                int repPenalty = (i == 0) ? decision.penalty() : 0;
                int updated = repository.applyDecision(rId, decision.action(), repPenalty, decision.note(), ktvUserId, now);
                if (updated == 0) {
                    throw new CommunicationException(409, "REPORT_ALREADY_DECIDED",
                        "Hồ sơ kiểm duyệt #" + rId + " đã được xử lý trước đó.");
                }
            }
        } else {
            String contextJson = chatRepository.getRecentContextJson(actualConvId, offenderId, rawContent);
            primaryReportId = repository.createManualReport(
                actualConvId, messageId, offenderId, ktvUserId, violationType,
                decision.action(), decision.penalty(), decision.note(), rawContent, contextJson
            );
        }

        applyConfirmedSanction("chat-moderation-sanction:report:" + primaryReportId, offenderId, ktvUserId, decision, now);
        return getDetail(primaryReportId);
    }

    // =========================================================================
    // Batch Moderation Decision & Pending Violations (UC56 / UC74)
    // =========================================================================
    @Transactional
    public BatchDecisionResponse applyBatchDecision(BatchDecisionRequest request, long ktvUserId) {
        requireActiveKtv(ktvUserId);
        NormalizedDecision decision = normalizeDecision(
            request.action(), "WARN", request.reputationPenalty(), request.restrictionDays(),
            request.decisionNote(), "Xử lý hàng loạt vi phạm tin nhắn (UC56/UC74)"
        );

        long conversationId = request.conversationId();
        List<Long> messageIds = request.messageIds() == null ? List.of() :
            new LinkedHashSet<>(request.messageIds().stream().filter(Objects::nonNull).toList()).stream().toList();
        List<Long> reportIds = request.reportIds() == null ? List.of() :
            new LinkedHashSet<>(request.reportIds().stream().filter(Objects::nonNull).toList()).stream().toList();

        repository.lockConversation(conversationId);

        Long resolvedOffenderId = null;
        if (!reportIds.isEmpty()) {
            List<ChatModerationRepository.LockedReportSummary> lockedReports = repository.findReportsByIdsForUpdate(reportIds);
            if (lockedReports.size() != reportIds.size()) {
                throw new CommunicationException(404, "REPORT_NOT_FOUND", "Không tìm thấy một hoặc nhiều hồ sơ kiểm duyệt.");
            }
            for (var r : lockedReports) {
                if (r.conversationId() != conversationId) {
                    throw new CommunicationException(400, "BATCH_SCOPE_MISMATCH",
                        "Hồ sơ #" + r.reportId() + " không thuộc hội thoại #" + conversationId + ".");
                }
                if (!"PENDING".equals(r.status())) {
                    throw new CommunicationException(409, "REPORT_ALREADY_DECIDED",
                        "Hồ sơ kiểm duyệt #" + r.reportId() + " đã được xử lý trước đó.");
                }
                if (resolvedOffenderId == null) {
                    resolvedOffenderId = r.offenderId();
                } else if (resolvedOffenderId != r.offenderId()) {
                    throw new CommunicationException(400, "BATCH_OFFENDER_MISMATCH",
                        "Các hồ sơ trong lượt xử lý hàng loạt không thuộc cùng một đối tượng.");
                }
            }
        }

        if (!messageIds.isEmpty()) {
            List<ChatModerationRepository.MessageOwnerInfo> msgInfos = repository.findMessagesByIds(messageIds);
            if (msgInfos.size() != messageIds.size()) {
                throw new CommunicationException(404, "MESSAGE_NOT_FOUND", "Không tìm thấy một hoặc nhiều tin nhắn cần xử lý.");
            }
            for (var m : msgInfos) {
                if (m.conversationId() != conversationId) {
                    throw new CommunicationException(400, "BATCH_SCOPE_MISMATCH",
                        "Tin nhắn #" + m.messageId() + " không thuộc hội thoại #" + conversationId + ".");
                }
                if (resolvedOffenderId == null) {
                    resolvedOffenderId = m.senderId();
                } else if (resolvedOffenderId != m.senderId()) {
                    throw new CommunicationException(400, "BATCH_OFFENDER_MISMATCH",
                        "Các tin nhắn trong lượt xử lý hàng loạt không thuộc cùng một đối tượng.");
                }
            }
            List<ChatModerationRepository.LockedReportSummary> msgReports = repository.findReportsByMessageIdsForUpdate(messageIds);
            for (var r : msgReports) {
                if (!"PENDING".equals(r.status())) {
                    throw new CommunicationException(409, "REPORT_ALREADY_DECIDED",
                        "Tin nhắn #" + r.flaggedMessageId() + " đã được xử lý trước đó (hồ sơ #" + r.reportId() + ").");
                }
            }
        }

        if (reportIds.isEmpty() && messageIds.isEmpty()) {
            List<ChatModerationRepository.LockedReportSummary> pending = repository.findPendingReportsByConversationForUpdate(conversationId);
            if (pending.isEmpty()) {
                throw new CommunicationException(409, "REPORT_ALREADY_DECIDED",
                    "Không còn hồ sơ chờ xử lý nào trong hội thoại #" + conversationId + ".");
            }
            for (var r : pending) {
                if (resolvedOffenderId == null) {
                    resolvedOffenderId = r.offenderId();
                } else if (resolvedOffenderId != r.offenderId()) {
                    throw new CommunicationException(400, "BATCH_OFFENDER_MISMATCH",
                        "Hội thoại #" + conversationId + " có nhiều đối tượng đang chờ xử lý; vui lòng chọn từng hồ sơ.");
                }
            }
        }

        long offenderId = resolvedOffenderId != null ? resolvedOffenderId : 0L;
        if (offenderId <= 0) {
            throw new CommunicationException(400, "OFFENDER_NOT_FOUND", "Không xác định được đối tượng vi phạm trong cuộc trò chuyện.");
        }

        Instant now = clock.instant();
        int resolvedCount = repository.resolveBatchReports(
            conversationId, offenderId, messageIds, reportIds,
            decision.action(), decision.penalty(), decision.note(), ktvUserId, now
        );
        if (resolvedCount == 0) {
            throw new CommunicationException(409, "REPORT_ALREADY_DECIDED",
                "Các hồ sơ hoặc tin nhắn đã chọn đều đã được xử lý trước đó.");
        }

        String batchAnchor = !reportIds.isEmpty() ? "r" + reportIds.getFirst() : (!messageIds.isEmpty() ? "m" + messageIds.getFirst() : "all");
        applyConfirmedSanction(
            "chat-moderation-sanction:batch:" + conversationId + ":" + offenderId + ":" + batchAnchor,
            offenderId, ktvUserId, decision, now
        );

        String message = decision.dismissed()
            ? String.format("Đã bác nghi vấn cho %d hồ sơ trong hội thoại #%d (không trừ điểm, giữ nguyên quyền).", resolvedCount, conversationId)
            : String.format("Đã xử lý thành công %d vi phạm của hội thoại #%d.", resolvedCount, conversationId);
        return new BatchDecisionResponse(resolvedCount, offenderId, decision.action(), decision.penalty(), message);
    }

    @Transactional(readOnly = true)
    public List<PendingViolationDto> getPendingViolations(long conversationId) {
        return repository.findPendingViolations(conversationId);
    }

    private void sendSanctionNotification(long offenderId, String action, int penalty, int days, String note) {
        sendSanctionNotification("chat-moderation-sanction:" + System.currentTimeMillis() + ":" + offenderId, offenderId, action, penalty, days, note);
    }

    private void sendSanctionNotification(String eventKey, long offenderId, String action, int penalty, int days, String note) {
        String actionText = switch (action) {
            case "RESTRICT_CHAT" -> "Tạm ngưng quyền gửi tin nhắn (" + days + " ngày)";
            case "LOCK_ACCOUNT" -> "Khóa tài khoản vĩnh viễn";
            case "WARN" -> "Cảnh cáo nhắc nhở";
            default -> "Xử lý chế tài";
        };

        String notifBody = "Kỹ thuật viên đã xử phạt tài khoản của bạn do vi phạm quy chuẩn tin nhắn (Biện pháp: "
            + actionText + ", Trừ " + penalty + " điểm uy tín). Lý do: " + note;

        try {
            notices.enqueue(
                eventKey,
                offenderId,
                List.of(new PlatformNotificationFacade.Notice(
                    offenderId,
                    "CHAT_SANCTION",
                    "Cảnh báo vi phạm tin nhắn",
                    notifBody,
                    PlatformNotificationFacade.Destination.ACCOUNT_SELF,
                    offenderId,
                    0
                ))
            );
        } catch (Exception ignored) {
            // Notification enqueue must not break the transaction
        }
    }

    @Transactional(readOnly = true)
    public int getPendingCount() {
        return repository.countPendingReports();
    }
}
