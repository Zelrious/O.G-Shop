package com.oldbutgold.shop.modules.communication.application;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.communication.api.ChatModerationDtos.*;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatModerationRepository;
import com.oldbutgold.shop.modules.communication.infrastructure.persistence.ChatRepository;
import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade;
import com.oldbutgold.shop.modules.trustsafety.application.AccountTrustFacade;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

@Service
public class KtvChatModerationService {

    private final ChatModerationRepository repository;
    private final ChatRepository chatRepository;
    private final PlatformNotificationFacade notices;
    private final Clock clock;
    private final ChatMediaService chatMediaService;
    private final AccountTrustFacade accountTrustFacade;
    private final ObjectMapper json = new ObjectMapper();

    public KtvChatModerationService(ChatModerationRepository repository,
                                    ChatRepository chatRepository,
                                    PlatformNotificationFacade notices,
                                    Clock clock) {
        this(repository, chatRepository, notices, clock, null, null);
    }

    public KtvChatModerationService(ChatModerationRepository repository,
                                    ChatRepository chatRepository,
                                    PlatformNotificationFacade notices,
                                    Clock clock,
                                    ChatMediaService chatMediaService) {
        this(repository, chatRepository, notices, clock, chatMediaService, null);
    }

    @org.springframework.beans.factory.annotation.Autowired
    public KtvChatModerationService(ChatModerationRepository repository,
                                    ChatRepository chatRepository,
                                    PlatformNotificationFacade notices,
                                    Clock clock,
                                    @org.springframework.beans.factory.annotation.Autowired(required = false) ChatMediaService chatMediaService,
                                    @org.springframework.beans.factory.annotation.Autowired(required = false) AccountTrustFacade accountTrustFacade) {
        this.repository = repository;
        this.chatRepository = chatRepository;
        this.notices = notices;
        this.clock = clock;
        this.chatMediaService = chatMediaService;
        this.accountTrustFacade = accountTrustFacade;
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

    /**
     * Raised when an incident already has a canonical decision and stale legacy PENDING rows
     * were synced to reflect that decision without issuing a new sanction.
     * Marked in {@code @Transactional(noRollbackFor = ...)} so the legacy sync persists while
     * the caller still receives HTTP 409 REPORT_ALREADY_DECIDED.
     */
    private static final class AlreadyDecidedSyncException extends CommunicationException {
        AlreadyDecidedSyncException(String message) {
            super(409, "REPORT_ALREADY_DECIDED", message);
        }
    }

    @Transactional(readOnly = true)
    public ReportDetailDto getDetail(long reportId) {
        ReportDetailDto detail = repository.findReportById(reportId)
            .orElseThrow(() -> new CommunicationException(404, "REPORT_NOT_FOUND", "Không tìm thấy hồ sơ kiểm duyệt tin nhắn."));
        if ("PENDING".equals(detail.status()) && detail.flaggedMessageId() != null) {
            List<ChatModerationRepository.LockedReportSummary> incident =
                repository.findReportsByIncident(detail.conversationId(), detail.offenderId(), detail.flaggedMessageId());
            if (incident != null && !incident.isEmpty()) {
                List<ChatModerationRepository.LockedReportSummary> decided = incident.stream()
                    .filter(r -> !"PENDING".equals(r.status()))
                    .toList();
                if (!decided.isEmpty() && detectAnomalyType(decided) == null) {
                    ChatModerationRepository.LockedReportSummary canonical = pickCanonicalDecision(decided);
                    String resolverName = repository.findResolverName(canonical.resolvedBy());
                    return new ReportDetailDto(
                        detail.reportId(),
                        detail.conversationId(),
                        detail.flaggedMessageId(),
                        detail.offenderId(),
                        detail.offenderName(),
                        detail.offenderEmail(),
                        detail.offenderViolationScore(),
                        detail.offenderReputation(),
                        detail.offenderChatRestrictedUntil(),
                        detail.reporterId(),
                        detail.violationType(),
                        detail.severityLevel(),
                        canonical.status(),
                        detail.flaggedContent(),
                        detail.contextSnippet(),
                        canonical.decisionAction(),
                        canonical.reputationPenalty(),
                        buildSyncNote(canonical.reportId(), canonical.decisionNote()),
                        canonical.resolvedBy(),
                        resolverName,
                        canonical.resolvedAt(),
                        detail.createdAt()
                    );
                }
            }
        }
        return detail;
    }

    @Transactional(readOnly = true)
    public List<ChatModerationRepository.LegacyIncidentAnomaly> findLegacyIncidentAnomalies() {
        return repository.findLegacyIncidentAnomalies();
    }

    private String detectAnomalyType(List<ChatModerationRepository.LockedReportSummary> decided) {
        if (decided.size() <= 1) {
            return null;
        }
        Set<String> distinctDecisions = new LinkedHashSet<>();
        int penalizedCount = 0;
        for (var r : decided) {
            distinctDecisions.add(Objects.toString(r.status(), "") + "|" + Objects.toString(r.decisionAction(), ""));
            if ("RESOLVED".equals(r.status()) && r.reputationPenalty() > 0) {
                penalizedCount++;
            }
        }
        if (distinctDecisions.size() > 1) {
            return "CONFLICTING_DECISIONS";
        }
        if (penalizedCount > 1) {
            return "MULTIPLE_SANCTIONS";
        }
        return null;
    }

    private ChatModerationRepository.LockedReportSummary pickCanonicalDecision(List<ChatModerationRepository.LockedReportSummary> decided) {
        return decided.stream()
            .filter(r -> "RESOLVED".equals(r.status()) && r.reputationPenalty() > 0)
            .findFirst()
            .orElse(decided.getFirst());
    }

    private String buildSyncNote(long sourceReportId, String sourceNote) {
        String prefix = "[Đồng bộ từ hồ sơ #" + sourceReportId + "]";
        if (sourceNote == null || sourceNote.isBlank()) {
            return prefix;
        }
        if (sourceNote.startsWith(prefix)) {
            return sourceNote;
        }
        return prefix + " " + sourceNote;
    }

    private void checkAndSyncExistingIncidentDecision(List<ChatModerationRepository.LockedReportSummary> incidentReports,
                                                      long flaggedMessageId, Instant now) {
        if (incidentReports == null || incidentReports.isEmpty()) {
            return;
        }
        List<ChatModerationRepository.LockedReportSummary> decided = incidentReports.stream()
            .filter(r -> !"PENDING".equals(r.status()))
            .toList();
        if (decided.isEmpty()) {
            return;
        }
        String anomalyType = detectAnomalyType(decided);
        if (anomalyType != null) {
            String ids = decided.stream().map(r -> "#" + r.reportId()).collect(Collectors.joining(", "));
            throw new CommunicationException(
                409,
                "LEGACY_MODERATION_CONFLICT",
                "Phát hiện dữ liệu cũ " + ("CONFLICTING_DECISIONS".equals(anomalyType) ? "có quyết định mâu thuẫn" : "đã xử phạt nhiều lần")
                    + " cho tin nhắn #" + flaggedMessageId + " (" + ids + "). Đã chặn xử phạt mới và chuyển đối soát."
            );
        }
        ChatModerationRepository.LockedReportSummary canonical = pickCanonicalDecision(decided);
        List<Long> stalePendingIds = incidentReports.stream()
            .filter(r -> "PENDING".equals(r.status()))
            .map(ChatModerationRepository.LockedReportSummary::reportId)
            .toList();
        if (!stalePendingIds.isEmpty()) {
            repository.syncPendingReportsFromDecision(
                stalePendingIds,
                canonical.status(),
                canonical.decisionAction(),
                buildSyncNote(canonical.reportId(), canonical.decisionNote()),
                canonical.resolvedBy(),
                canonical.resolvedAt() != null ? canonical.resolvedAt() : now
            );
        }
        throw new AlreadyDecidedSyncException(
            "Tin nhắn #" + flaggedMessageId + " đã có quyết định trước đó tại hồ sơ #"
                + canonical.reportId() + " (" + canonical.status() + "/" + canonical.decisionAction() + ")."
        );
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
        // Lock order (shared with KtvDisputeService/OrderReviewService): Reputation(offenderId) advisory lock
        // BEFORE any public.users row lock. incrementConfirmedViolationScore() and the og_guard_penalty_entry
        // trigger both lock the users row; taking the advisory lock afterwards would invert the order used by
        // dispute penalties and allow a deadlock when both penalize the same user concurrently.
        Integer scoreBefore = null;
        if (decision.penalty() > 0 && accountTrustFacade != null) {
            accountTrustFacade.lockReputation(offenderId);
            scoreBefore = accountTrustFacade.reputation(offenderId).score();
        }
        repository.incrementConfirmedViolationScore(offenderId);
        if (decision.penalty() > 0) {
            repository.applyPenalty(offenderId, decision.penalty(), decision.note(), ktvUserId);
            if (accountTrustFacade != null && scoreBefore != null) {
                int scoreAfter = accountTrustFacade.reputation(offenderId).score();
                accountTrustFacade.evaluateAndAlertThresholdCrossings(
                    offenderId, scoreBefore, scoreAfter, eventKey, decision.note()
                );
            }
        }
        switch (decision.action()) {
            case "RESTRICT_CHAT" -> repository.restrictChat(offenderId, now.plus(Duration.ofDays(decision.days())));
            case "LOCK_ACCOUNT" -> repository.lockAccount(offenderId, now.plus(Duration.ofDays(90)));
            default -> {}
        }
        sendSanctionNotification(eventKey, offenderId, decision.action(), decision.penalty(), decision.days(), decision.note());
    }

    @Transactional(noRollbackFor = AlreadyDecidedSyncException.class)
    public ReportDetailDto decide(long reportId, long ktvUserId, ReportDecisionRequest request) {
        requireActiveKtv(ktvUserId);
        NormalizedDecision decision = normalizeDecision(
            request.action(), "DISMISS", request.reputationPenalty(), request.restrictionDays(),
            request.decisionNote(), "Đã xử lý theo quy định UC74"
        );

        repository.findReportConversationId(reportId).ifPresent(repository::lockConversation);
        ReportDetailDto report = repository.findReportForUpdate(reportId)
            .orElseThrow(() -> new CommunicationException(404, "REPORT_NOT_FOUND", "Không tìm thấy hồ sơ kiểm duyệt tin nhắn."));

        Instant now = clock.instant();
        List<Long> siblingPendingIds = List.of();
        if (report.flaggedMessageId() != null) {
            List<ChatModerationRepository.LockedReportSummary> incidentReports =
                repository.findReportsByIncidentForUpdate(report.conversationId(), report.offenderId(), report.flaggedMessageId());
            checkAndSyncExistingIncidentDecision(incidentReports, report.flaggedMessageId(), now);
            siblingPendingIds = incidentReports.stream()
                .filter(r -> r.reportId() != reportId && "PENDING".equals(r.status()))
                .map(ChatModerationRepository.LockedReportSummary::reportId)
                .toList();
        } else if (!"PENDING".equals(report.status())) {
            throw new CommunicationException(409, "REPORT_ALREADY_DECIDED",
                "Hồ sơ kiểm duyệt #" + reportId + " đã được xử lý trước đó.");
        }

        int updated = repository.applyDecision(reportId, decision.action(), decision.penalty(), decision.note(), ktvUserId, now);
        if (updated == 0) {
            throw new CommunicationException(409, "REPORT_ALREADY_DECIDED",
                "Hồ sơ kiểm duyệt #" + reportId + " đã được xử lý trước đó.");
        }

        if (report.flaggedMessageId() != null) {
            repository.syncImageScanAfterDecision(report.flaggedMessageId(), decision.dismissed(), ktvUserId, now);
        }

        if (!siblingPendingIds.isEmpty()) {
            String targetStatus = decision.dismissed() ? "DISMISSED" : "RESOLVED";
            repository.syncPendingReportsFromDecision(
                siblingPendingIds,
                targetStatus,
                decision.action(),
                buildSyncNote(reportId, decision.note()),
                ktvUserId,
                now
            );
        }

        String eventKey = report.flaggedMessageId() != null
            ? "chat-moderation-sanction:msg:" + report.conversationId() + ":" + report.offenderId() + ":" + report.flaggedMessageId()
            : "chat-moderation-sanction:report:" + reportId;
        applyConfirmedSanction(eventKey, report.offenderId(), ktvUserId, decision, now);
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
    @Transactional(noRollbackFor = AlreadyDecidedSyncException.class)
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

        Instant now = clock.instant();
        List<ChatModerationRepository.LockedReportSummary> existingReports =
            repository.findReportsByIncidentForUpdate(actualConvId, offenderId, messageId);
        checkAndSyncExistingIncidentDecision(existingReports, messageId, now);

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

        long primaryReportId;
        if (existingReports != null && !existingReports.isEmpty()) {
            primaryReportId = existingReports.getFirst().reportId();
            int updated = repository.applyDecision(primaryReportId, decision.action(), decision.penalty(), decision.note(), ktvUserId, now);
            if (updated == 0) {
                throw new CommunicationException(409, "REPORT_ALREADY_DECIDED",
                    "Hồ sơ kiểm duyệt #" + primaryReportId + " đã được xử lý trước đó.");
            }
            if (existingReports.size() > 1) {
                List<Long> siblingIds = existingReports.subList(1, existingReports.size()).stream()
                    .map(ChatModerationRepository.LockedReportSummary::reportId)
                    .toList();
                String targetStatus = decision.dismissed() ? "DISMISSED" : "RESOLVED";
                repository.syncPendingReportsFromDecision(
                    siblingIds,
                    targetStatus,
                    decision.action(),
                    buildSyncNote(primaryReportId, decision.note()),
                    ktvUserId,
                    now
                );
            }
        } else {
            String contextJson = chatRepository.getRecentContextJson(actualConvId, offenderId, rawContent);
            primaryReportId = repository.createManualReport(
                actualConvId, messageId, offenderId, ktvUserId, violationType,
                decision.action(), decision.penalty(), decision.note(), rawContent, contextJson
            );
        }

        applyConfirmedSanction(
            "chat-moderation-sanction:msg:" + actualConvId + ":" + offenderId + ":" + messageId,
            offenderId, ktvUserId, decision, now
        );
        repository.syncImageScanAfterDecision(messageId, decision.dismissed(), ktvUserId, now);
        return getDetail(primaryReportId);
    }

    // =========================================================================
    // Batch Moderation Decision & Pending Violations (UC56 / UC74)
    // =========================================================================
    @Transactional(noRollbackFor = AlreadyDecidedSyncException.class)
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

        Instant now = clock.instant();
        Long resolvedOffenderId = null;
        Set<Long> targetMessageIds = new LinkedHashSet<>(messageIds);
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
                if (r.flaggedMessageId() != null) {
                    targetMessageIds.add(r.flaggedMessageId());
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
        }

        List<Long> effectiveReportIds = reportIds;
        if (reportIds.isEmpty() && messageIds.isEmpty()) {
            List<ChatModerationRepository.LockedReportSummary> pending = repository.findPendingReportsByConversationForUpdate(conversationId);
            if (pending.isEmpty()) {
                throw new CommunicationException(409, "REPORT_ALREADY_DECIDED",
                    "Không còn hồ sơ chờ xử lý nào trong hội thoại #" + conversationId + ".");
            }
            List<Long> undecidedPendingIds = new ArrayList<>();
            AlreadyDecidedSyncException lastSyncConflict = null;
            for (var r : pending) {
                if (resolvedOffenderId == null) {
                    resolvedOffenderId = r.offenderId();
                } else if (resolvedOffenderId != r.offenderId()) {
                    throw new CommunicationException(400, "BATCH_OFFENDER_MISMATCH",
                        "Hội thoại #" + conversationId + " có nhiều đối tượng đang chờ xử lý; vui lòng chọn từng hồ sơ.");
                }
                if (r.flaggedMessageId() != null) {
                    List<ChatModerationRepository.LockedReportSummary> incidentReports =
                        repository.findReportsByIncidentForUpdate(conversationId, r.offenderId(), r.flaggedMessageId());
                    try {
                        checkAndSyncExistingIncidentDecision(incidentReports, r.flaggedMessageId(), now);
                        undecidedPendingIds.add(r.reportId());
                        targetMessageIds.add(r.flaggedMessageId());
                    } catch (AlreadyDecidedSyncException syncedEx) {
                        lastSyncConflict = syncedEx;
                    }
                } else {
                    undecidedPendingIds.add(r.reportId());
                }
            }
            if (undecidedPendingIds.isEmpty()) {
                if (lastSyncConflict != null) {
                    throw lastSyncConflict;
                }
                throw new CommunicationException(409, "REPORT_ALREADY_DECIDED",
                    "Không còn hồ sơ chờ xử lý nào trong hội thoại #" + conversationId + ".");
            }
            effectiveReportIds = undecidedPendingIds;
        } else {
            long checkOffenderId = resolvedOffenderId != null ? resolvedOffenderId : 0L;
            for (Long mId : targetMessageIds) {
                List<ChatModerationRepository.LockedReportSummary> incidentReports =
                    repository.findReportsByIncidentForUpdate(conversationId, checkOffenderId, mId);
                checkAndSyncExistingIncidentDecision(incidentReports, mId, now);
            }
        }

        long offenderId = resolvedOffenderId != null ? resolvedOffenderId : 0L;
        if (offenderId <= 0) {
            throw new CommunicationException(400, "OFFENDER_NOT_FOUND", "Không xác định được đối tượng vi phạm trong cuộc trò chuyện.");
        }

        int resolvedCount = repository.resolveBatchReports(
            conversationId, offenderId, messageIds, effectiveReportIds,
            decision.action(), decision.penalty(), decision.note(), ktvUserId, now
        );
        if (resolvedCount == 0) {
            throw new CommunicationException(409, "REPORT_ALREADY_DECIDED",
                "Các hồ sơ hoặc tin nhắn đã chọn đều đã được xử lý trước đó.");
        }
        for (Long mId : targetMessageIds) {
            repository.syncImageScanAfterDecision(mId, decision.dismissed(), ktvUserId, now);
        }

        String batchAnchor = !effectiveReportIds.isEmpty() ? "r" + effectiveReportIds.getFirst()
            : (!messageIds.isEmpty() ? "m" + messageIds.getFirst() : "all");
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
