package com.oldbutgold.shop.modules.trustsafety.application;

import com.oldbutgold.shop.modules.platform.application.PlatformNotificationFacade;
import com.oldbutgold.shop.modules.trustsafety.infrastructure.persistence.AccountTrustRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;
import java.util.*;

@Service
public class DefaultAccountTrustFacade implements AccountTrustFacade {
    private static final Logger log = LoggerFactory.getLogger(DefaultAccountTrustFacade.class);
    private static final int THRESHOLD_REVIEW = 90;
    private static final int THRESHOLD_LOCK_REVIEW = 80;

    private final AccountTrustRepository repository;
    private final PlatformNotificationFacade notices;

    public DefaultAccountTrustFacade(AccountTrustRepository repository) {
        this(repository, null);
    }

    @Autowired
    public DefaultAccountTrustFacade(
            AccountTrustRepository repository,
            @Autowired(required = false) PlatformNotificationFacade notices
    ) {
        this.repository = repository;
        this.notices = notices;
    }
    @Transactional(readOnly=true) public Reputation reputation(long userId) { return repository.reputation(userId); }
    @Transactional(readOnly=true) public List<CaseSummary> cases(long userId) { return repository.cases(userId); }
    @Transactional(readOnly=true) public List<Outage> outages(long userId) { return repository.outages(userId); }
    @Transactional(readOnly=true) public List<Response> responses(long userId,long caseId) {
        repository.ownedCase(userId,caseId,false).orElseThrow(()->new ResponseStatusException(HttpStatus.NOT_FOUND,"Không tìm thấy hồ sơ trong phạm vi của bạn."));
        return repository.responses(caseId);
    }
    @Transactional public UUID respond(long userId,long caseId,String text,String commandKey) {
        repository.lockCommand(commandKey);
        var prior=repository.command(commandKey);
        if(prior.isPresent()) {
            var p=prior.get();
            if(((Number)p.get("case_id")).longValue()!=caseId || ((Number)p.get("actor_id")).longValue()!=userId || !text.equals(p.get("reason")))
                throw new ResponseStatusException(HttpStatus.CONFLICT,"Mã phản hồi đã dùng với nội dung khác.");
            return (UUID)p.get("event_id");
        }
        String state=repository.ownedCase(userId,caseId,true).orElseThrow(()->new ResponseStatusException(HttpStatus.NOT_FOUND,"Không tìm thấy hồ sơ trong phạm vi của bạn."));
        if(Set.of("CLOSED","REJECTED").contains(state)) throw new ResponseStatusException(HttpStatus.CONFLICT,"Hồ sơ đã kết thúc, không nhận phản hồi mới.");
        return repository.respond(userId,caseId,text,commandKey);
    }
    @Transactional(readOnly=true) public boolean confirmedSystemIssue(long userId,long caseId) { return repository.confirmedSystemIssue(userId,caseId); }
    @Transactional(readOnly=true) public boolean confirmedOutage(long caseId,java.time.Instant from,java.time.Instant until) { return repository.confirmedOutage(caseId,from,until); }
    @Transactional public void compensateDeadline(long actor,long userId,long caseId,long systemCaseId,java.time.Instant from,java.time.Instant until,String reason,String key) {
        String state=repository.ownedCase(userId,caseId,true).orElseThrow(()->new ResponseStatusException(HttpStatus.NOT_FOUND,"Không có hồ sơ cũ của tài khoản này."));
        if(Set.of("CLOSED","REJECTED").contains(state)) throw new ResponseStatusException(HttpStatus.CONFLICT,"Hồ sơ đã kết thúc.");
        repository.compensateDeadline(actor,userId,caseId,systemCaseId,from,until,reason,key);
    }

    @Override
    @Transactional
    public void lockReputation(long userId) {
        repository.lockReputation(userId);
    }

    /**
     * BR-UC52-04 & RS-02:
     * - Crossing from >= 90 to < 90 alerts active KTVs to inspect and handle.
     * - Crossing from >= 80 to < 80 alerts active KTVs to review account lock (never auto-locks).
     * - Crossing both thresholds in one change enqueues two separate threshold alerts.
     * - Deduplicated durably via outbox eventKey = (businessEventKey + userId + threshold) and per-recipient constraint.
     * - Exception 2a: if no eligible active KTV exists, preserves the valid business change without error.
     */
    @Override
    @Transactional
    public void evaluateAndAlertThresholdCrossings(long userId, int scoreBefore, int scoreAfter,
                                                   String businessEventKey, String confirmedReason) {
        if (notices == null || scoreAfter >= scoreBefore) {
            return;
        }
        boolean crossed90 = scoreBefore >= THRESHOLD_REVIEW && scoreAfter < THRESHOLD_REVIEW;
        boolean crossed80 = scoreBefore >= THRESHOLD_LOCK_REVIEW && scoreAfter < THRESHOLD_LOCK_REVIEW;
        if (!crossed90 && !crossed80) {
            return;
        }

        List<Long> ktvIds = repository.activeKtvIds();
        if (ktvIds == null || ktvIds.isEmpty()) {
            log.info("UC52 Exception 2a: no active eligible KTV for reputation threshold alert userId={} ({}->{})",
                    userId, scoreBefore, scoreAfter);
            return;
        }

        String accountName = repository.userDisplayName(userId);
        String safeReason = (confirmedReason != null && !confirmedReason.isBlank())
                ? confirmedReason.strip()
                : "Thay đổi điểm uy tín đã được hệ thống xác nhận";
        String keyBase = (businessEventKey != null && !businessEventKey.isBlank())
                ? businessEventKey.strip()
                : ("user:" + userId + ":" + scoreBefore + "to" + scoreAfter);

        if (crossed90) {
            enqueueThresholdAlert(
                    ktvIds,
                    "uc52-reputation-threshold:" + keyBase + ":u" + userId + ":t90",
                    userId,
                    "REPUTATION_BELOW_90",
                    "Cảnh báo uy tín dưới 90 · Tài khoản #" + userId,
                    String.format(
                            "Tài khoản %s (#%d) có điểm uy tín giảm từ %d xuống %d (vượt ngưỡng dưới 90). "
                                    + "Đề nghị KTV kiểm tra và xử lý theo quy định. Lý do đã xác nhận: %s",
                            accountName, userId, scoreBefore, scoreAfter, safeReason
                    ),
                    90L
            );
        }
        if (crossed80) {
            enqueueThresholdAlert(
                    ktvIds,
                    "uc52-reputation-threshold:" + keyBase + ":u" + userId + ":t80",
                    userId,
                    "REPUTATION_BELOW_80",
                    "Cảnh báo uy tín dưới 80 · Xem xét khóa tài khoản #" + userId,
                    String.format(
                            "Tài khoản %s (#%d) có điểm uy tín giảm từ %d xuống %d (vượt ngưỡng dưới 80). "
                                    + "Đề nghị KTV xem xét khóa tài khoản theo RS-02. Lý do đã xác nhận: %s",
                            accountName, userId, scoreBefore, scoreAfter, safeReason
                    ),
                    80L
            );
        }
    }

    private void enqueueThresholdAlert(List<Long> ktvIds, String eventKey, long targetUserId,
                                       String type, String title, String content, long thresholdRevision) {
        List<PlatformNotificationFacade.Notice> batch = ktvIds.stream()
                .map(ktvId -> new PlatformNotificationFacade.Notice(
                        ktvId,
                        type,
                        title,
                        content,
                        PlatformNotificationFacade.Destination.KTV_ACCOUNT,
                        targetUserId,
                        thresholdRevision
                ))
                .toList();
        notices.enqueue(eventKey, targetUserId, batch);
    }
}
