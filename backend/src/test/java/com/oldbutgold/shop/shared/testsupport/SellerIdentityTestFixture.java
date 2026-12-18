package com.oldbutgold.shop.shared.testsupport;

import org.springframework.jdbc.core.JdbcTemplate;

import java.util.UUID;

/**
 * TASK-0156: dựng Người bán giống người bán thật đã qua eKYC theo luồng cũ: có eKYC VERIFIED do KTV duyệt, địa chỉ
 * lấy hàng chuẩn GHN và tài khoản ngân hàng, nhưng CHƯA có hồ sơ Người bán kiểu mới ({@code seller_profiles}).
 * Hồ sơ đó do code ứng dụng lập (lúc gửi tin, lưu cài đặt gian hàng hoặc KTV duyệt eKYC).
 *
 * <p>Mỗi lệnh tự commit nếu gọi ngoài giao dịch; gọi trong một giao dịch nếu cần nguyên tử.</p>
 */
public final class SellerIdentityTestFixture {

    private SellerIdentityTestFixture() {}

    /** eKYC VERIFIED do {@code ktvId} duyệt; trả {@code profile_id}. */
    public static long verifiedEkyc(JdbcTemplate jdbc, long userId, long ktvId) {
        return verifiedEkyc(jdbc, userId, ktvId,
                UUID.randomUUID().toString().replace("-", "") + UUID.randomUUID().toString().replace("-", ""));
    }

    /** eKYC VERIFIED với mã băm CCCD cho trước (vd. {@code EkycWorkflowService.computeCccdDigest}). */
    public static long verifiedEkyc(JdbcTemplate jdbc, long userId, long ktvId, String digest) {
        long profileId = jdbc.queryForObject(
                "INSERT INTO og_compat.ekyc_profiles(user_id, revision_no) "
                        + "SELECT ?, COALESCE(max(revision_no), 0) + 1 FROM og_compat.ekyc_profiles WHERE user_id = ? RETURNING profile_id",
                Long.class, userId, userId);
        // Bảng gốc (view og_compat không nhận ON CONFLICT); làm lại eKYC với cùng CCCD giữ dòng đăng ký cũ.
        jdbc.update("INSERT INTO public.identity_document_registry(document_digest, digest_key_version, user_id, first_profile_id, registered_at, record_type) "
                + "VALUES (?, 'TEST-HMAC', ?, ?, CURRENT_TIMESTAMP, 'identity_document_registry') ON CONFLICT (document_digest) DO NOTHING",
                digest, userId, profileId);
        for (String type : new String[]{"CARD_FRONT", "CARD_BACK", "LIVE_FRAME", "REFERENCE"}) {
            jdbc.update("INSERT INTO og_compat.ekyc_private_assets(profile_id, asset_type, object_key, content_digest, expires_at) "
                    + "VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP + INTERVAL '2 months')",
                    profileId, type, "private/test/" + UUID.randomUUID(), digest);
        }
        jdbc.update("UPDATE og_compat.ekyc_profiles SET document_digest = ?, state = 'PENDING', submitted_at = CURRENT_TIMESTAMP "
                + "WHERE profile_id = ?", digest, profileId);
        jdbc.update("INSERT INTO og_compat.ekyc_decisions(profile_id, reviewed_by, outcome, command_key) VALUES (?, ?, 'VERIFIED', ?)",
                profileId, ktvId, "TEST-EKYC-" + UUID.randomUUID());
        return profileId;
    }

    /** TASK-0158: cấp eKYC VERIFIED còn hạn nếu Người bán chưa có. */
    public static void ensureValidEkyc(JdbcTemplate jdbc, long userId, long ktvId) {
        Boolean valid = jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM og_compat.ekyc_profiles WHERE user_id = ? "
                + "AND state = 'VERIFIED' AND reference_expires_at > clock_timestamp())", Boolean.class, userId);
        if (!Boolean.TRUE.equals(valid)) verifiedEkyc(jdbc, userId, ktvId);
    }

    /**
     * TASK-0158: đẩy mọi hồ sơ eKYC VERIFIED của người dùng về quá khứ để tham chiếu hết hạn ({@code expiresIn} âm) hoặc
     * sắp hết hạn ({@code expiresIn} dương). Chỉ cho test: tạm tắt trigger bằng {@code session_replication_role}.
     */
    public static void shiftEkycExpiry(JdbcTemplate jdbc, long userId, java.time.Duration expiresIn) {
        jdbc.execute((org.springframework.jdbc.core.ConnectionCallback<Void>) con -> {
            boolean auto = con.getAutoCommit();
            con.setAutoCommit(false);
            try (var st = con.createStatement();
                 var ps = con.prepareStatement("UPDATE public.ekyc_profiles SET verified_at = clock_timestamp() + (? * INTERVAL '1 second') - INTERVAL '80 days', "
                         + "reference_expires_at = clock_timestamp() + (? * INTERVAL '1 second') "
                         + "WHERE user_id = ? AND state = 'VERIFIED' AND record_type = 'ekyc_profiles'")) {
                st.execute("SET LOCAL session_replication_role = replica");
                ps.setLong(1, expiresIn.toSeconds());
                ps.setLong(2, expiresIn.toSeconds());
                ps.setLong(3, userId);
                ps.executeUpdate();
                con.commit();
            } catch (java.sql.SQLException e) {
                con.rollback();
                throw e;
            } finally {
                con.setAutoCommit(auto);
            }
            return null;
        });
    }

    /** Địa chỉ mặc định chuẩn GHN (dùng làm địa chỉ lấy hàng của Người bán hoặc nhận hàng của Người mua). */
    public static long ghnAddress(JdbcTemplate jdbc, long userId) {
        return jdbc.queryForObject("INSERT INTO og_compat.addresses(user_id, recipient_name, phone_number, province, district, ward, "
                        + "detail_address, is_default, ghn_province_id, ghn_district_id, ghn_ward_code) "
                        + "VALUES (?, 'Test User', '0900000003', 'TP Ho Chi Minh', 'Quan 1', 'Phuong Ben Nghe', '3 Nguyen Hue', true, 201, 1442, '20101') "
                        + "RETURNING address_id",
                Long.class, userId);
    }

    public static void bankAccount(JdbcTemplate jdbc, long userId) {
        jdbc.update("UPDATE public.users SET bank_name = 'MockBank', bank_account_number = '0123456789', "
                + "bank_account_holder = 'Nguyen Van Ban' WHERE user_id = ? AND record_type = 'users'", userId);
    }

    /** Người bán cũ đủ điều kiện: eKYC đã duyệt + địa chỉ lấy hàng GHN + tài khoản ngân hàng, chưa có hồ sơ mới. */
    public static void readyLegacySeller(JdbcTemplate jdbc, long sellerId, long ktvId) {
        verifiedEkyc(jdbc, sellerId, ktvId);
        ghnAddress(jdbc, sellerId);
        bankAccount(jdbc, sellerId);
    }
}
