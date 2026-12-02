package com.oldbutgold.shop.modules.identity.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.oldbutgold.shop.modules.identity.api.TwoFactorSettingsDtos;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.AuthFlowRepository;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.EkycRepository;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.UserEntity;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.UserRepository;
import com.oldbutgold.shop.shared.config.RegistrationProperties;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.BiFunction;

/**
 * UC09 — Thiết lập xác thực hai lớp bằng OTP qua email.
 * Dành riêng cho Buyer/Seller, yêu cầu đồng thời kết quả xác thực khuôn mặt UC08 còn hiệu lực
 * và OTP gửi đến email hiện tại gắn chặt theo tài khoản, mục đích UC09 và thao tác bật/tắt.
 */
@Service
public class TwoFactorSettingsService {
    public static final String PURPOSE_SECURITY_SETTING = "SECURITY_SETTING";
    public static final String ACTION_ENABLE = "UC09_2FA_ENABLE";
    public static final String ACTION_DISABLE = "UC09_2FA_DISABLE";
    public static final String AUDIT_ACTION_ENABLE = "ENABLE_EMAIL_2FA";
    public static final String AUDIT_ACTION_DISABLE = "DISABLE_EMAIL_2FA";

    private final UserRepository users;
    private final AuthFlowRepository flows;
    private final EkycRepository ekycRepository;
    private final RegistrationOtp otp;
    private final RegistrationEmailPort mail;
    private final RegistrationProperties properties;
    private final Clock clock;
    private final TransactionTemplate tx;
    private final ObjectMapper objectMapper;

    public TwoFactorSettingsService(
            UserRepository users,
            AuthFlowRepository flows,
            EkycRepository ekycRepository,
            RegistrationOtp otp,
            RegistrationEmailPort mail,
            RegistrationProperties properties,
            Clock clock,
            PlatformTransactionManager txManager,
            ObjectMapper objectMapper
    ) {
        this.users = users;
        this.flows = flows;
        this.ekycRepository = ekycRepository;
        this.otp = otp;
        this.mail = mail;
        this.properties = properties;
        this.clock = clock;
        this.tx = new TransactionTemplate(txManager);
        this.objectMapper = objectMapper;
    }

    private record ConfirmAttempt(TwoFactorSettingsDtos.TwoFactorStatusResponse status, RegistrationException error) {
    }

    private static final class EmailChangedRetryException extends RuntimeException {
        final String updatedEmail;

        EmailChangedRetryException(String updatedEmail) {
            this.updatedEmail = updatedEmail;
        }
    }

    /**
     * Canonical lock order matching {@link AuthFlowService#login(String, String, String)}:
     * 1. requester:&lt;digest&gt; (only when issuing/resending OTP)
     * 2. email:&lt;normalizedEmail&gt;
     * 3. public.users row (FOR UPDATE)
     * 4. Re-read & verify current email still matches the locked email key before touching auth_challenges.
     */
    private <T> T executeWithUnifiedLock(
            long userId,
            String requesterDigestOrNull,
            BiFunction<UserEntity, String, T> action
    ) {
        String preEmail = normalizeEmail(flows.findUserEmail(userId)
                .orElseThrow(() -> new AccessDeniedException("Không tìm thấy tài khoản.")));
        if (preEmail.isBlank()) {
            throw new RegistrationException("EMAIL_REQUIRED", "Tài khoản chưa có email hợp lệ để nhận mã OTP.", 400);
        }

        for (int attempt = 0; attempt < 2; attempt++) {
            final String lockedEmail = preEmail;
            try {
                return tx.execute(status -> {
                    if (requesterDigestOrNull != null) {
                        flows.lock("requester:" + requesterDigestOrNull);
                    }
                    flows.lock("email:" + lockedEmail);
                    flows.lockUser(userId);

                    UserEntity user = loadEligibleCustomer(userId);
                    String currentEmail = normalizeEmail(user.getEmail());
                    if (!currentEmail.equals(lockedEmail)) {
                        status.setRollbackOnly();
                        throw new EmailChangedRetryException(currentEmail);
                    }
                    return action.apply(user, currentEmail);
                });
            } catch (EmailChangedRetryException retry) {
                preEmail = retry.updatedEmail;
            }
        }
        throw new RegistrationException(
                "EMAIL_CHANGED_CONCURRENTLY",
                "Email của tài khoản vừa thay đổi. Vui lòng thử lại.",
                409
        );
    }

    public TwoFactorSettingsDtos.TwoFactorStatusResponse getStatus(long userId) {
        UserEntity user = loadEligibleCustomer(userId);
        return buildStatus(user);
    }

    public TwoFactorSettingsDtos.TwoFactorOtpResponse requestOtp(
            long userId,
            boolean targetEnabled,
            UUID quickAuthResultId,
            String requester
    ) {
        String requesterDigest = otp.requesterDigest(requester != null ? requester : "uc09:" + userId);
        return executeWithUnifiedLock(userId, requesterDigest, (user, normalizedEmail) -> {
            boolean currentEnabled = flows.twoFactor(userId);
            if (currentEnabled == targetEnabled) {
                throw new RegistrationException(
                        "TWO_FACTOR_ALREADY_IN_TARGET_STATE",
                        targetEnabled
                                ? "Xác thực hai lớp qua email đang được bật sẵn."
                                : "Xác thực hai lớp qua email đang tắt sẵn.",
                        409
                );
            }

            requireValidFaceAuth(userId, quickAuthResultId);

            Instant now = clock.instant();
            String subjectKey = uc09SubjectKey(normalizedEmail);
            Optional<AuthFlowRepository.Challenge> previous = flows.open(subjectKey, PURPOSE_SECURITY_SETTING);
            if (previous.isPresent() && previous.get().resendAt().isAfter(now)) {
                long retryAfter = Math.max(1, Duration.between(now, previous.get().resendAt()).getSeconds() + 1);
                throw new RegistrationException(
                        "OTP_RESEND_TOO_SOON",
                        "Vui lòng chờ trước khi gửi lại mã OTP.",
                        429,
                        retryAfter
                );
            }

            long rate = flows.rate(subjectKey, requesterDigest, now, properties.emailHourlyLimit(), properties.ipHourlyLimit());
            if (rate > 0) {
                throw new RegistrationException(
                        "OTP_RATE_LIMIT",
                        "Đã đạt giới hạn gửi mã OTP. Vui lòng thử lại sau.",
                        429,
                        rate
                );
            }

            previous.ifPresent(c -> flows.invalidate(c.id(), now));

            UUID challengeId = UUID.randomUUID();
            String code = otp.generate();
            Instant expiresAt = now.plus(properties.otpTtl());
            Instant resendAt = now.plus(properties.resendCooldown());
            String action = actionFor(targetEnabled);

            AuthFlowRepository.Data challengeData = new AuthFlowRepository.Data(
                    user.getId(),
                    user.getCredentialVersion(),
                    null,
                    normalizedEmail,
                    null,
                    false,
                    action
            );
            flows.insert(
                    challengeId,
                    PURPOSE_SECURITY_SETTING,
                    subjectKey,
                    otp.digest(challengeId, code),
                    now,
                    expiresAt,
                    resendAt,
                    properties.maxAttempts(),
                    requesterDigest,
                    challengeData
            );
            mail.sendAuthCode(normalizedEmail, code, properties.otpTtl(), action);

            return new TwoFactorSettingsDtos.TwoFactorOtpResponse(
                    challengeId,
                    targetEnabled,
                    maskEmail(user.getEmail()),
                    expiresAt,
                    resendAt,
                    properties.maxAttempts()
            );
        });
    }

    public TwoFactorSettingsDtos.TwoFactorStatusResponse confirmChange(
            long userId,
            boolean targetEnabled,
            UUID quickAuthResultId,
            UUID challengeId,
            String rawCode
    ) {
        String code = rawCode != null ? rawCode.trim() : "";
        ConfirmAttempt attempt = executeWithUnifiedLock(userId, null, (user, normalizedEmail) -> {
            boolean currentEnabled = flows.twoFactor(userId);
            if (currentEnabled == targetEnabled) {
                return new ConfirmAttempt(null, new RegistrationException(
                        "TWO_FACTOR_ALREADY_IN_TARGET_STATE",
                        targetEnabled
                                ? "Xác thực hai lớp qua email đang được bật sẵn."
                                : "Xác thực hai lớp qua email đang tắt sẵn.",
                        409
                ));
            }

            try {
                requireValidFaceAuth(userId, quickAuthResultId);
            } catch (RegistrationException ex) {
                return new ConfirmAttempt(null, ex);
            }

            Optional<AuthFlowRepository.Challenge> challengeOpt = flows.find(challengeId, true);
            if (challengeOpt.isEmpty()) {
                return new ConfirmAttempt(null, unavailableOtp());
            }
            AuthFlowRepository.Challenge challenge = challengeOpt.get();
            AuthFlowRepository.Data data = challenge.data();

            if (!PURPOSE_SECURITY_SETTING.equals(challenge.purpose())
                    || !"OPEN".equals(challenge.state())
                    || data == null
                    || data.userId() == null
                    || data.userId() != userId
                    || data.version() != user.getCredentialVersion()) {
                return new ConfirmAttempt(null, unavailableOtp());
            }

            String expectedAction = actionFor(targetEnabled);
            if (!expectedAction.equals(data.securityAction())
                    || challenge.email() == null
                    || !challenge.email().startsWith(AuthFlowRepository.UC09_TWO_FACTOR_SUBJECT_PREFIX)) {
                return new ConfirmAttempt(null, new RegistrationException(
                        "OTP_ACTION_MISMATCH",
                        "Mã OTP không hợp lệ cho thao tác này. Vui lòng yêu cầu mã OTP mới.",
                        400
                ));
            }

            String expectedSubjectKey = uc09SubjectKey(normalizedEmail);
            if (!expectedSubjectKey.equals(challenge.email())
                    || data.email() == null
                    || !normalizedEmail.equals(normalizeEmail(data.email()))) {
                return new ConfirmAttempt(null, new RegistrationException(
                        "OTP_EMAIL_MISMATCH",
                        "Mã OTP không còn khớp với email hiện tại của tài khoản. Vui lòng gửi mã mới.",
                        400
                ));
            }

            Instant now = clock.instant();
            if (!challenge.expiresAt().isAfter(now)) {
                return new ConfirmAttempt(null, new RegistrationException(
                        "OTP_EXPIRED",
                        "Mã OTP đã hết hạn. Vui lòng gửi mã mới.",
                        400
                ));
            }

            if (challenge.attempts() >= challenge.maxAttempts()) {
                return new ConfirmAttempt(null, new RegistrationException(
                        "OTP_ATTEMPTS_EXHAUSTED",
                        "Đã hết lượt nhập mã OTP. Vui lòng gửi mã mới.",
                        429
                ));
            }

            boolean matches = MessageDigest.isEqual(
                    otp.digest(challengeId, code).getBytes(StandardCharsets.UTF_8),
                    challenge.digest().getBytes(StandardCharsets.UTF_8)
            );
            if (!matches) {
                // Commit attempt_count increment by returning error outside transaction!
                flows.attempt(challengeId);
                return new ConfirmAttempt(null, new RegistrationException(
                        "OTP_INVALID",
                        "Mã xác thực OTP không đúng.",
                        400
                ));
            }

            // Same transaction: consume OTP + persist email_2fa_enabled + write audit log
            flows.consume(challengeId, now);
            flows.upsertTwoFactorSetting(userId, targetEnabled, now);

            Map<String, Object> oldValues = new LinkedHashMap<>();
            oldValues.put("email_2fa_enabled", currentEnabled);
            Map<String, Object> newValues = new LinkedHashMap<>();
            newValues.put("email_2fa_enabled", targetEnabled);
            newValues.put("challenge_id", challengeId.toString());
            newValues.put("quick_auth_result_id", quickAuthResultId.toString());

            flows.insertTwoFactorAudit(
                    userId,
                    targetEnabled ? AUDIT_ACTION_ENABLE : AUDIT_ACTION_DISABLE,
                    toJson(oldValues),
                    toJson(newValues),
                    now
            );

            return new ConfirmAttempt(buildStatus(user), null);
        });

        if (attempt == null) {
            throw unavailableOtp();
        }
        if (attempt.error() != null) {
            throw attempt.error();
        }
        return attempt.status();
    }

    public void cancelOtp(long userId, UUID challengeId) {
        executeWithUnifiedLock(userId, null, (user, normalizedEmail) -> {
            Optional<AuthFlowRepository.Challenge> challengeOpt = flows.find(challengeId, true);
            if (challengeOpt.isEmpty()) {
                return null;
            }
            AuthFlowRepository.Challenge c = challengeOpt.get();
            if (!PURPOSE_SECURITY_SETTING.equals(c.purpose())
                    || !uc09SubjectKey(normalizedEmail).equals(c.email())
                    || c.data() == null
                    || c.data().userId() == null
                    || c.data().userId() != userId
                    || !Set.of(ACTION_ENABLE, ACTION_DISABLE).contains(c.data().securityAction())) {
                throw new AccessDeniedException("Không có quyền hủy phiên xác thực OTP này.");
            }
            flows.invalidate(challengeId, clock.instant());
            return null;
        });
    }

    private UserEntity loadEligibleCustomer(long userId) {
        UserEntity user = users.findById(userId)
                .orElseThrow(() -> new AccessDeniedException("Không tìm thấy tài khoản."));
        if (!"ACTIVE".equals(user.getStatus()) || flows.loginRestriction(userId).isPresent()) {
            throw new AccessDeniedException("Tài khoản hiện không đủ điều kiện thay đổi thiết lập bảo mật.");
        }
        boolean hasCustomerRole = user.getRoles().stream()
                .anyMatch(r -> Set.of("BUYER", "SELLER").contains(r.getRoleName()));
        boolean hasStaffRole = user.getRoles().stream()
                .anyMatch(r -> Set.of("ADMIN", "KTV").contains(r.getRoleName()));
        if (!hasCustomerRole || hasStaffRole) {
            throw new AccessDeniedException("Thiết lập xác thực hai lớp qua email chỉ dành cho Người mua và Người bán.");
        }
        if (user.getEmail() == null || user.getEmail().isBlank()) {
            throw new RegistrationException("EMAIL_REQUIRED", "Tài khoản chưa có email hợp lệ để nhận mã OTP.", 400);
        }
        return user;
    }

    private void requireValidFaceAuth(long userId, UUID quickAuthResultId) {
        boolean hasValidEkyc = ekycRepository.findApprovedReferenceAsset(userId).isPresent();
        if (!hasValidEkyc) {
            throw new RegistrationException(
                    "EKYC_REQUIRED",
                    "Tài khoản chưa có hồ sơ eKYC hợp lệ. Vui lòng hoàn tất xác minh danh tính (UC06) trước khi đổi thiết lập 2FA.",
                    400
            );
        }
        if (quickAuthResultId == null) {
            throw new RegistrationException(
                    "FACE_AUTH_REQUIRED",
                    "Vui lòng hoàn tất xác thực khuôn mặt (UC08) trước khi tiếp tục.",
                    400
            );
        }
        Optional<EkycRepository.QuickAuthResultRecord> validResult = ekycRepository.findValidQuickAuthResult(userId);
        if (validResult.isEmpty()
                || !validResult.get().resultId().equals(quickAuthResultId)
                || !validResult.get().expiresAt().isAfter(clock.instant())) {
            throw new RegistrationException(
                    "FACE_AUTH_EXPIRED_OR_INVALID",
                    "Kết quả xác thực khuôn mặt không hợp lệ hoặc đã hết hạn. Vui lòng quét lại khuôn mặt theo UC08.",
                    400
            );
        }
    }

    private TwoFactorSettingsDtos.TwoFactorStatusResponse buildStatus(UserEntity user) {
        long userId = user.getId();
        Optional<AuthFlowRepository.TwoFactorSetting> setting = flows.findTwoFactorSetting(userId);
        boolean enabled = setting.map(AuthFlowRepository.TwoFactorSetting::enabled).orElse(false);
        Instant verifiedAt = setting.map(AuthFlowRepository.TwoFactorSetting::verifiedAt).orElse(null);
        Instant updatedAt = setting.map(AuthFlowRepository.TwoFactorSetting::updatedAt).orElse(null);

        boolean hasValidEkyc = ekycRepository.findApprovedReferenceAsset(userId).isPresent();
        Optional<EkycRepository.QuickAuthResultRecord> validFace = hasValidEkyc
                ? ekycRepository.findValidQuickAuthResult(userId)
                .filter(r -> r.expiresAt().isAfter(clock.instant()))
                : Optional.empty();

        return new TwoFactorSettingsDtos.TwoFactorStatusResponse(
                enabled,
                maskEmail(user.getEmail()),
                verifiedAt,
                updatedAt,
                hasValidEkyc,
                validFace.isPresent(),
                validFace.map(EkycRepository.QuickAuthResultRecord::resultId).orElse(null),
                validFace.map(EkycRepository.QuickAuthResultRecord::expiresAt).orElse(null)
        );
    }

    private static String actionFor(boolean targetEnabled) {
        return targetEnabled ? ACTION_ENABLE : ACTION_DISABLE;
    }

    private static String uc09SubjectKey(String normalizedEmail) {
        return AuthFlowRepository.UC09_TWO_FACTOR_SUBJECT_PREFIX + normalizedEmail;
    }

    private static String normalizeEmail(String email) {
        return email == null ? "" : email.strip().toLowerCase(Locale.ROOT);
    }

    private static String maskEmail(String email) {
        if (email == null || !email.contains("@")) return "***";
        int atIndex = email.indexOf('@');
        String name = email.substring(0, atIndex);
        String domain = email.substring(atIndex);
        if (name.length() <= 2) {
            return name.charAt(0) + "***" + domain;
        }
        return name.substring(0, 2) + "***" + domain;
    }

    private static RegistrationException unavailableOtp() {
        return new RegistrationException(
                "OTP_UNAVAILABLE",
                "Yêu cầu xác thực OTP không hợp lệ hoặc không còn hiệu lực. Vui lòng gửi mã mới.",
                400
        );
    }

    private String toJson(Map<String, Object> value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception e) {
            return "{}";
        }
    }
}

