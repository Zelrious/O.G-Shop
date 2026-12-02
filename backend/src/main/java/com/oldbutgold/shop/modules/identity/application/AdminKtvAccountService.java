package com.oldbutgold.shop.modules.identity.application;

import com.oldbutgold.shop.modules.identity.api.AdminKtvDtos;
import com.oldbutgold.shop.modules.identity.domain.PasswordPolicy;
import com.oldbutgold.shop.modules.identity.infrastructure.persistence.AdminKtvRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Set;

@Service
public class AdminKtvAccountService {

    private static final Set<String> ALLOWED_FILTER_STATUSES = Set.of("ALL", "ACTIVE", "INACTIVE", "DEACTIVATED");
    private static final int DEFAULT_PAGE_SIZE = 20;
    private static final int MAX_PAGE_SIZE = 50;

    private final AdminKtvRepository repository;
    private final PasswordEncoder passwordEncoder;
    private final Clock clock;

    @Autowired
    public AdminKtvAccountService(AdminKtvRepository repository, PasswordEncoder passwordEncoder) {
        this(repository, passwordEncoder, Clock.systemUTC());
    }

    public AdminKtvAccountService(AdminKtvRepository repository, PasswordEncoder passwordEncoder, Clock clock) {
        this.repository = repository;
        this.passwordEncoder = passwordEncoder;
        this.clock = clock != null ? clock : Clock.systemUTC();
    }

    @Transactional(readOnly = true)
    public AdminKtvDtos.KtvAccountPageResponse listKtvAccounts(String status, String query, int page, int size) {
        int safePage = Math.max(0, page);
        int safeSize = size <= 0 ? DEFAULT_PAGE_SIZE : Math.min(size, MAX_PAGE_SIZE);
        String normalizedStatus = normalizeFilterStatus(status);
        String likePattern = toSafeLikePattern(query);

        AdminKtvRepository.StatusCounts counts = repository.fetchStatusCounts();
        long activeCount = counts != null ? counts.activeCount() : 0L;
        long inactiveCount = counts != null ? counts.inactiveCount() : 0L;

        long totalElements = repository.countFiltered(normalizedStatus, likePattern);
        int totalPages = totalElements == 0 ? 0 : (int) Math.ceil((double) totalElements / safeSize);

        List<AdminKtvDtos.KtvAccountResponse> items = totalElements == 0
                ? List.of()
                : repository.findFilteredPage(normalizedStatus, likePattern, safeSize, safePage * safeSize)
                        .stream()
                        .map(this::toResponse)
                        .toList();

        return new AdminKtvDtos.KtvAccountPageResponse(
                items, safePage, safeSize, totalElements, totalPages, activeCount, inactiveCount
        );
    }

    @Transactional
    public AdminKtvDtos.KtvAccountResponse createKtvAccount(Long actorId, AdminKtvDtos.CreateKtvAccountRequest request) {
        String fullName = normalizeRequiredText(request.fullName(), "Họ và tên KTV không được để trống.");
        String email = normalizeEmail(request.email());
        String phone = normalizeOptionalPhone(request.phoneNumber());
        validatePassword(request.password());

        if (repository.existsByEmail(email)) {
            throw new IllegalStateException("Địa chỉ email đã tồn tại trên hệ thống: " + email);
        }
        if (phone != null && repository.existsByPhoneNumberExcluding(phone, null)) {
            throw new IllegalStateException("Số điện thoại đã được sử dụng bởi tài khoản khác.");
        }

        Short ktvRoleId = repository.findKtvRoleId();
        if (ktvRoleId == null) {
            throw new IllegalStateException("Không tìm thấy vai trò KTV trong hệ thống.");
        }

        Instant now = clock.instant();
        String passwordHash = passwordEncoder.encode(request.password());
        Long createdUserId = repository.createKtvUser(email, passwordHash, fullName, phone, ktvRoleId, actorId, now);

        Map<String, Object> newValues = new LinkedHashMap<>();
        newValues.put("fullName", fullName);
        newValues.put("email", email);
        newValues.put("phoneNumber", phone);
        newValues.put("status", "ACTIVE");
        newValues.put("role", "KTV");
        repository.recordAudit(actorId, "CREATE_KTV_ACCOUNT", createdUserId, Map.of(), newValues, now);

        return repository.findKtvById(createdUserId)
                .map(this::toResponse)
                .orElse(new AdminKtvDtos.KtvAccountResponse(
                        createdUserId, fullName, email, phone, "ACTIVE", 0L, now, now
                ));
    }

    @Transactional
    public AdminKtvDtos.KtvAccountResponse updateKtvAccount(
            Long actorId,
            Long userId,
            AdminKtvDtos.UpdateKtvAccountRequest request
    ) {
        AdminKtvRepository.KtvAccountRow existing = repository.findKtvById(userId)
                .orElseThrow(() -> new NoSuchElementException("Không tìm thấy tài khoản KTV #" + userId));

        String fullName = normalizeRequiredText(request.fullName(), "Họ và tên KTV không được để trống.");
        String phone = normalizeOptionalPhone(request.phoneNumber());

        if (phone != null && repository.existsByPhoneNumberExcluding(phone, userId)) {
            throw new IllegalStateException("Số điện thoại đã được sử dụng bởi tài khoản khác.");
        }

        Instant now = clock.instant();
        repository.updateKtvProfile(userId, fullName, phone, now);

        Map<String, Object> oldValues = new LinkedHashMap<>();
        oldValues.put("fullName", existing.fullName());
        oldValues.put("phoneNumber", existing.phoneNumber());

        Map<String, Object> newValues = new LinkedHashMap<>();
        newValues.put("fullName", fullName);
        newValues.put("phoneNumber", phone);

        repository.recordAudit(actorId, "UPDATE_KTV_ACCOUNT", userId, oldValues, newValues, now);

        return repository.findKtvById(userId)
                .map(this::toResponse)
                .orElse(new AdminKtvDtos.KtvAccountResponse(
                        userId, fullName, existing.email(), phone, existing.status(),
                        existing.casesResolvedCount(), existing.createdAt(), now
                ));
    }

    @Transactional
    public AdminKtvDtos.AdminKtvActionResponse changeKtvStatus(
            Long actorId,
            Long userId,
            AdminKtvDtos.ChangeKtvStatusRequest request
    ) {
        if (actorId != null && actorId.equals(userId)) {
            throw new IllegalArgumentException("Không thể tự thay đổi trạng thái hoạt động của chính mình.");
        }

        AdminKtvRepository.KtvAccountRow existing = repository.findKtvById(userId)
                .orElseThrow(() -> new NoSuchElementException("Không tìm thấy tài khoản KTV #" + userId));

        String targetStatus = request.status() == null ? "" : request.status().trim().toUpperCase(Locale.ROOT);
        if (!"ACTIVE".equals(targetStatus) && !"DEACTIVATED".equals(targetStatus)) {
            throw new IllegalArgumentException("Trạng thái KTV chỉ chấp nhận ACTIVE hoặc DEACTIVATED.");
        }

        String reason = request.reason() != null ? request.reason().trim() : "";
        if ("DEACTIVATED".equals(targetStatus) && reason.isEmpty()) {
            throw new IllegalArgumentException("Vui lòng nhập lý do khi vô hiệu hóa tài khoản KTV (BR-UC66-02).");
        }

        Instant now = clock.instant();
        boolean invalidateSessions = !"ACTIVE".equals(targetStatus);
        repository.updateKtvStatus(userId, targetStatus, invalidateSessions, now);

        Map<String, Object> oldValues = new LinkedHashMap<>();
        oldValues.put("status", existing.status());

        Map<String, Object> newValues = new LinkedHashMap<>();
        newValues.put("status", targetStatus);
        if (!reason.isEmpty()) {
            newValues.put("reason", reason);
        }

        repository.recordAudit(
                actorId,
                "ACTIVE".equals(targetStatus) ? "ACTIVATE_KTV_ACCOUNT" : "DEACTIVATE_KTV_ACCOUNT",
                userId,
                oldValues,
                newValues,
                now
        );

        String message = "ACTIVE".equals(targetStatus)
                ? "Đã kích hoạt lại tài khoản KTV " + existing.fullName() + "."
                : "Đã vô hiệu hóa tài khoản KTV " + existing.fullName() + " và thu hồi phiên đăng nhập đang hoạt động.";
        return new AdminKtvDtos.AdminKtvActionResponse(userId, targetStatus, message);
    }

    @Transactional
    public AdminKtvDtos.AdminKtvActionResponse resetKtvPassword(
            Long actorId,
            Long userId,
            AdminKtvDtos.ResetKtvPasswordRequest request
    ) {
        AdminKtvRepository.KtvAccountRow existing = repository.findKtvById(userId)
                .orElseThrow(() -> new NoSuchElementException("Không tìm thấy tài khoản KTV #" + userId));

        validatePassword(request.newPassword());

        Instant now = clock.instant();
        String encoded = passwordEncoder.encode(request.newPassword());
        repository.resetKtvPassword(userId, encoded, now);

        // BR-UC77-03: Never log password or hash into audit_logs
        Map<String, Object> newValues = new LinkedHashMap<>();
        newValues.put("passwordReset", true);
        newValues.put("sessionsRevoked", true);
        repository.recordAudit(actorId, "RESET_KTV_PASSWORD", userId, Map.of(), newValues, now);

        return new AdminKtvDtos.AdminKtvActionResponse(
                userId,
                existing.status(),
                "Đã đặt lại mật khẩu cho KTV " + existing.fullName() + " và thu hồi các phiên đăng nhập cũ."
        );
    }

    private AdminKtvDtos.KtvAccountResponse toResponse(AdminKtvRepository.KtvAccountRow row) {
        return new AdminKtvDtos.KtvAccountResponse(
                row.userId(),
                row.fullName(),
                row.email(),
                row.phoneNumber(),
                row.status(),
                row.casesResolvedCount(),
                row.createdAt(),
                row.updatedAt()
        );
    }

    private String normalizeFilterStatus(String status) {
        if (status == null || status.isBlank()) {
            return "ALL";
        }
        String upper = status.trim().toUpperCase(Locale.ROOT);
        if (!ALLOWED_FILTER_STATUSES.contains(upper)) {
            throw new IllegalArgumentException("Bộ lọc trạng thái KTV không hợp lệ: " + status);
        }
        return upper;
    }

    private String normalizeRequiredText(String raw, String message) {
        if (raw == null || raw.trim().isEmpty()) {
            throw new IllegalArgumentException(message);
        }
        return raw.trim();
    }

    private String normalizeEmail(String raw) {
        String trimmed = normalizeRequiredText(raw, "Email không được để trống.");
        return trimmed.toLowerCase(Locale.ROOT);
    }

    private String normalizeOptionalPhone(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return null;
        }
        return raw.trim();
    }

    private void validatePassword(String password) {
        if (!PasswordPolicy.acceptsNewPassword(password)) {
            throw new IllegalArgumentException("Mật khẩu phải có ít nhất 8 ký tự và không vượt quá 72 byte UTF-8.");
        }
    }

    private String toSafeLikePattern(String query) {
        if (query == null || query.trim().isEmpty()) {
            return null;
        }
        String escaped = query.trim().toLowerCase(Locale.ROOT)
                .replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_");
        return "%" + escaped + "%";
    }
}
