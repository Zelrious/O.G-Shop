package com.oldbutgold.shop.modules.identity.infrastructure.persistence;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;

/**
 * TASK-0158: hiệu lực eKYC của Người bán. eKYC còn hiệu lực = có hồ sơ VERIFIED mà tham chiếu
 * ({@code reference_expires_at}, tối đa 3 tháng sau khi duyệt theo V15) chưa hết hạn. Quy tắc chung cho mọi tin
 * (cũ 1 món và mới nhiều món): Người bán phải có eKYC còn hiệu lực mới được đăng và bán.
 */
@Repository
public class SellerEkycValidityRepository {

    private static final String VALID = """
            EXISTS (SELECT 1 FROM og_compat.ekyc_profiles e
                    WHERE e.user_id = %s AND e.state = 'VERIFIED' AND e.reference_expires_at > clock_timestamp())
            """;

    private final JdbcTemplate jdbc;

    public SellerEkycValidityRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public boolean hasValidEkyc(long userId) {
        Boolean valid = jdbc.queryForObject("SELECT " + VALID.formatted("?"), Boolean.class, userId);
        return Boolean.TRUE.equals(valid);
    }

    /** Hạn tham chiếu muộn nhất trong các hồ sơ VERIFIED (có thể đã qua). */
    public Optional<Instant> latestReferenceExpiry(long userId) {
        Timestamp ts = jdbc.queryForObject(
                "SELECT max(reference_expires_at) FROM og_compat.ekyc_profiles WHERE user_id = ? AND state = 'VERIFIED'",
                Timestamp.class, userId);
        return Optional.ofNullable(ts).map(Timestamp::toInstant);
    }

    /** Người bán (có vai trò SELLER) chưa có hoặc đã hết hạn eKYC: tin của họ tạm ngưng bán. */
    public Set<Long> sellersWithoutValidEkyc() {
        return new HashSet<>(jdbc.queryForList("""
                SELECT ur.user_id FROM og_compat.user_roles ur
                JOIN og_compat.roles r ON r.role_id = ur.role_id AND r.role_name = 'SELLER'
                WHERE NOT %s
                """.formatted(VALID.formatted("ur.user_id")), Long.class));
    }

    /** Mã băm CCCD của hồ sơ VERIFIED gần nhất (dùng khi làm lại eKYC sau khi hết hạn). */
    public Optional<String> latestVerifiedDocumentDigest(long userId) {
        return jdbc.queryForList("""
                SELECT document_digest FROM og_compat.ekyc_profiles
                WHERE user_id = ? AND state = 'VERIFIED' AND document_digest IS NOT NULL
                ORDER BY verified_at DESC NULLS LAST, revision_no DESC LIMIT 1
                """, String.class, userId).stream().findFirst();
    }

    public record ExpiringReference(long userId, long profileId, Instant expiresAt) {}

    /**
     * Người bán có hồ sơ VERIFIED mới nhất hết hạn trước {@code until} (kể cả đã hết hạn) và chưa có hồ sơ VERIFIED
     * nào hạn muộn hơn, chỉ xét hạn từ {@code since} trở đi để không quét lại dữ liệu quá cũ.
     */
    public List<ExpiringReference> sellerReferencesExpiringBetween(Instant since, Instant until) {
        return jdbc.query("""
                SELECT e.user_id, e.profile_id, e.reference_expires_at
                FROM og_compat.ekyc_profiles e
                JOIN og_compat.user_roles ur ON ur.user_id = e.user_id
                JOIN og_compat.roles r ON r.role_id = ur.role_id AND r.role_name = 'SELLER'
                WHERE e.state = 'VERIFIED' AND e.reference_expires_at >= ? AND e.reference_expires_at < ?
                  AND NOT EXISTS (SELECT 1 FROM og_compat.ekyc_profiles n
                                  WHERE n.user_id = e.user_id AND n.state = 'VERIFIED'
                                    AND n.reference_expires_at > e.reference_expires_at)
                ORDER BY e.reference_expires_at, e.profile_id
                LIMIT 500
                """, (rs, i) -> new ExpiringReference(rs.getLong(1), rs.getLong(2), rs.getTimestamp(3).toInstant()),
                Timestamp.from(since), Timestamp.from(until));
    }
}
