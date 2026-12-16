package com.oldbutgold.shop.modules.identity.infrastructure.persistence;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * TASK-0156: hồ sơ Người bán kiểu mới ({@code seller_profiles} + {@code seller_profile_decisions}) được lập từ
 * quyết định duyệt eKYC thật của KTV. Mọi ghi đều đi qua view {@code og_compat} để trigger DB kiểm điều kiện
 * (eKYC VERIFIED còn hạn, địa chỉ lấy hàng, tài khoản ngân hàng, người duyệt có quyền KTV). Thiếu điều kiện thì
 * không ghi gì và trả danh sách còn thiếu, để không làm hỏng giao dịch của caller bằng lỗi trigger.
 */
@Repository
public class SellerProfileApprovalRepository {

    public static final String MISSING_EKYC = "EKYC";
    public static final String MISSING_PICKUP_ADDRESS = "PICKUP_ADDRESS";
    public static final String MISSING_BANK_ACCOUNT = "BANK_ACCOUNT";
    public static final String MISSING_REVIEWER = "EKYC_REVIEWER";

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public SellerProfileApprovalRepository(JdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    /** Kết quả: {@code approved} và danh sách điều kiện còn thiếu (rỗng khi đã duyệt). */
    public record Result(boolean approved, boolean createdNow, List<String> missing) {}

    public Result ensureApproved(long userId) {
        // Khóa hàng hồ sơ (nếu có) để hai lần gọi đồng thời không cùng tạo quyết định.
        jdbc.queryForList("SELECT user_id FROM og_compat.users WHERE user_id = ? FOR UPDATE", userId);
        List<Map<String, Object>> rows = jdbc.queryForList("""
                SELECT seller_profile_id, revision_no, state, ekyc_profile_id, pickup_address_id
                FROM og_compat.seller_profiles WHERE user_id = ? FOR UPDATE
                """, userId);
        Map<String, Object> profile = rows.isEmpty() ? null : rows.getFirst();

        if (profile != null && isApprovedAndCurrent(profile)) {
            return new Result(true, false, List.of());
        }

        List<String> missing = new ArrayList<>();
        List<Map<String, Object>> ekyc = jdbc.queryForList("""
                SELECT e.profile_id, d.reviewed_by
                FROM og_compat.ekyc_profiles e
                JOIN og_compat.ekyc_decisions d ON d.profile_id = e.profile_id AND d.outcome = 'VERIFIED'
                WHERE e.user_id = ? AND e.state = 'VERIFIED' AND e.reference_expires_at > clock_timestamp()
                ORDER BY e.verified_at DESC, e.profile_id DESC
                LIMIT 1
                """, userId);
        Long ekycProfileId = null;
        Long reviewerId = null;
        if (ekyc.isEmpty()) {
            missing.add(MISSING_EKYC);
        } else {
            ekycProfileId = ((Number) ekyc.getFirst().get("profile_id")).longValue();
            reviewerId = ((Number) ekyc.getFirst().get("reviewed_by")).longValue();
            Boolean stillKtv = jdbc.queryForObject("SELECT og_has_role(?, 'KTV')", Boolean.class, reviewerId);
            if (!Boolean.TRUE.equals(stillKtv)) missing.add(MISSING_REVIEWER);
        }

        Long pickupAddressId = resolvePickupAddress(userId, profile);
        if (pickupAddressId == null) missing.add(MISSING_PICKUP_ADDRESS);

        Map<String, Object> bank = jdbc.queryForList(
                "SELECT bank_name, bank_account_number, bank_account_holder FROM og_compat.users WHERE user_id = ?",
                userId).stream().findFirst().orElse(Map.of());
        String bankName = trimmed(bank.get("bank_name"));
        String accountNumber = trimmed(bank.get("bank_account_number"));
        String accountHolder = trimmed(bank.get("bank_account_holder"));
        if (bankName == null || accountNumber == null || accountHolder == null) missing.add(MISSING_BANK_ACCOUNT);

        if (!missing.isEmpty()) return new Result(false, false, List.copyOf(missing));

        Map<String, String> bankSnapshot = new LinkedHashMap<>();
        bankSnapshot.put("bank_name", bankName);
        bankSnapshot.put("account_number", accountNumber);
        bankSnapshot.put("account_holder", accountHolder.toUpperCase());
        String bankJson;
        try {
            bankJson = json.writeValueAsString(bankSnapshot);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Không thể ghi thông tin tài khoản ngân hàng của hồ sơ Người bán.", e);
        }

        long sellerProfileId;
        int revisionNo;
        if (profile == null) {
            sellerProfileId = jdbc.queryForObject("""
                    INSERT INTO og_compat.seller_profiles(user_id, revision_no, state, ekyc_profile_id, pickup_address_id,
                        bank_snapshot, updated_at)
                    VALUES (?, 1, 'PENDING_REVIEW', ?, ?, ?::jsonb, CURRENT_TIMESTAMP)
                    RETURNING seller_profile_id
                    """, Long.class, userId, ekycProfileId, pickupAddressId, bankJson);
            revisionNo = 1;
        } else {
            sellerProfileId = ((Number) profile.get("seller_profile_id")).longValue();
            int currentRevision = ((Number) profile.get("revision_no")).intValue();
            Boolean decided = jdbc.queryForObject(
                    "SELECT EXISTS(SELECT 1 FROM og_compat.seller_profile_decisions WHERE seller_profile_id = ? AND revision_no = ?)",
                    Boolean.class, sellerProfileId, currentRevision);
            // Bản đã có quyết định là bằng chứng bất biến: thay đổi phải sang revision mới.
            revisionNo = Boolean.TRUE.equals(decided) ? currentRevision + 1 : currentRevision;
            jdbc.update("""
                    UPDATE og_compat.seller_profiles
                    SET revision_no = ?, state = 'PENDING_REVIEW', ekyc_profile_id = ?, pickup_address_id = ?,
                        bank_snapshot = ?::jsonb, updated_at = CURRENT_TIMESTAMP
                    WHERE seller_profile_id = ?
                    """, revisionNo, ekycProfileId, pickupAddressId, bankJson, sellerProfileId);
        }

        jdbc.update("""
                INSERT INTO og_compat.seller_profile_decisions(seller_profile_id, revision_no, reviewed_by, outcome,
                    profile_snapshot, reason, decided_at, command_key)
                VALUES (?, ?, ?, 'APPROVED', '{}'::jsonb, ?, CURRENT_TIMESTAMP, ?)
                """, sellerProfileId, revisionNo, reviewerId,
                "Theo quyết định duyệt eKYC #" + ekycProfileId + " của KTV",
                "SELLER-PROFILE-FROM-EKYC:" + sellerProfileId + ":" + revisionNo);
        return new Result(true, true, List.of());
    }

    private boolean isApprovedAndCurrent(Map<String, Object> profile) {
        if (!"APPROVED".equals(profile.get("state")) || profile.get("pickup_address_id") == null
                || !(profile.get("ekyc_profile_id") instanceof Number ekycId)) {
            return false;
        }
        Boolean current = jdbc.queryForObject("""
                SELECT EXISTS(
                    SELECT 1 FROM og_compat.seller_profile_decisions d
                    WHERE d.seller_profile_id = ? AND d.revision_no = ? AND d.outcome = 'APPROVED')
                AND EXISTS(
                    SELECT 1 FROM og_compat.ekyc_profiles e
                    JOIN og_compat.ekyc_decisions d ON d.profile_id = e.profile_id AND d.outcome = 'VERIFIED'
                    WHERE e.profile_id = ? AND e.state = 'VERIFIED' AND e.reference_expires_at > clock_timestamp())
                """, Boolean.class, ((Number) profile.get("seller_profile_id")).longValue(),
                ((Number) profile.get("revision_no")).intValue(), ekycId.longValue());
        return Boolean.TRUE.equals(current);
    }

    private Long resolvePickupAddress(long userId, Map<String, Object> profile) {
        if (profile != null && profile.get("pickup_address_id") instanceof Number current) {
            Boolean live = jdbc.queryForObject(
                    "SELECT EXISTS(SELECT 1 FROM og_compat.addresses WHERE address_id = ? AND user_id = ? AND deleted_at IS NULL)",
                    Boolean.class, current.longValue(), userId);
            if (Boolean.TRUE.equals(live)) return current.longValue();
        }
        return jdbc.query("""
                SELECT address_id FROM og_compat.addresses
                WHERE user_id = ? AND deleted_at IS NULL
                ORDER BY is_default DESC, address_id ASC LIMIT 1
                """, (rs, i) -> rs.getLong("address_id"), userId).stream().findFirst().orElse(null);
    }

    private static String trimmed(Object value) {
        if (!(value instanceof String s)) return null;
        String t = s.trim();
        return t.isEmpty() ? null : t;
    }
}
