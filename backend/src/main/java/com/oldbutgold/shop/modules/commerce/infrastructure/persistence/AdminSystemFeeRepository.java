package com.oldbutgold.shop.modules.commerce.infrastructure.persistence;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;

@Repository
public class AdminSystemFeeRepository {

    public record ListingFeePolicyRow(
            Long policyId,
            String policyCode,
            BigDecimal thresholdAmount,
            BigDecimal fixedBelow,
            BigDecimal rateAtOrAbove,
            Instant effectiveFrom,
            Instant effectiveUntil,
            Long createdBy,
            String createdByName
    ) {}

    public record TransactionFeePolicyRow(
            Long feePolicyId,
            String policyCode,
            String policyName,
            BigDecimal buyerFeeRate,
            BigDecimal buyerFixedFee,
            BigDecimal sellerFeeRate,
            BigDecimal sellerFixedFee,
            BigDecimal minimumBuyerFee,
            BigDecimal maximumBuyerFee,
            BigDecimal minimumSellerFee,
            BigDecimal maximumSellerFee,
            String currency,
            String status,
            int version,
            Instant effectiveFrom,
            Instant effectiveTo,
            Instant createdAt,
            Long createdBy,
            String createdByName
    ) {}

    private final JdbcTemplate jdbcTemplate;
    private final ObjectMapper objectMapper;

    public AdminSystemFeeRepository(JdbcTemplate jdbcTemplate, ObjectMapper objectMapper) {
        this.jdbcTemplate = jdbcTemplate;
        this.objectMapper = objectMapper;
    }

    public List<ListingFeePolicyRow> findAllListingFeePolicies() {
        String sql = """
                SELECT
                    p.policy_id,
                    p.policy_code,
                    p.threshold_amount,
                    p.fixed_below,
                    p.rate_at_or_above,
                    p.effective_from,
                    p.effective_until,
                    p.created_by,
                    u.full_name AS created_by_name
                FROM og_compat.listing_fee_policies p
                LEFT JOIN og_compat.users u ON u.user_id = p.created_by
                ORDER BY p.effective_from DESC, p.policy_id DESC
                """;
        return jdbcTemplate.query(sql, (rs, rowNum) -> new ListingFeePolicyRow(
                rs.getLong("policy_id"),
                rs.getString("policy_code"),
                rs.getBigDecimal("threshold_amount"),
                rs.getBigDecimal("fixed_below"),
                rs.getBigDecimal("rate_at_or_above"),
                toInstant(rs.getTimestamp("effective_from")),
                toInstant(rs.getTimestamp("effective_until")),
                rs.getObject("created_by", Long.class),
                rs.getString("created_by_name")
        ));
    }

    public boolean existsListingPolicyCode(String policyCode) {
        Boolean exists = jdbcTemplate.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM og_compat.listing_fee_policies WHERE LOWER(policy_code) = LOWER(?))",
                Boolean.class,
                policyCode
        );
        return Boolean.TRUE.equals(exists);
    }

    public int closeOpenListingFeePoliciesAt(Instant effectiveUntil) {
        return jdbcTemplate.update("""
                UPDATE og_compat.listing_fee_policies
                SET effective_until = ?
                WHERE effective_until IS NULL
                  AND effective_from < ?
                """, Timestamp.from(effectiveUntil), Timestamp.from(effectiveUntil));
    }

    public Long insertListingFeePolicy(
            String policyCode,
            BigDecimal thresholdAmount,
            BigDecimal fixedBelow,
            BigDecimal rateAtOrAbove,
            Instant effectiveFrom,
            Long createdBy
    ) {
        return jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.listing_fee_policies(
                    policy_code, threshold_amount, fixed_below, rate_at_or_above,
                    effective_from, effective_until, created_by
                )
                VALUES (?, ?, ?, ?, ?, NULL, ?)
                RETURNING policy_id
                """, Long.class,
                policyCode, thresholdAmount, fixedBelow, rateAtOrAbove,
                Timestamp.from(effectiveFrom), createdBy
        );
    }

    public List<TransactionFeePolicyRow> findAllTransactionFeePolicies() {
        String sql = """
                SELECT
                    p.fee_policy_id,
                    p.policy_code,
                    p.policy_name,
                    p.buyer_fee_rate,
                    p.buyer_fixed_fee,
                    p.seller_fee_rate,
                    p.seller_fixed_fee,
                    p.minimum_buyer_fee,
                    p.maximum_buyer_fee,
                    p.minimum_seller_fee,
                    p.maximum_seller_fee,
                    p.currency,
                    p.status,
                    p.version,
                    p.effective_from,
                    p.effective_to,
                    p.created_at,
                    p.created_by,
                    u.full_name AS created_by_name
                FROM og_compat.system_fee_policies p
                LEFT JOIN og_compat.users u ON u.user_id = p.created_by
                ORDER BY p.version DESC, p.effective_from DESC, p.fee_policy_id DESC
                """;
        return jdbcTemplate.query(sql, (rs, rowNum) -> new TransactionFeePolicyRow(
                rs.getLong("fee_policy_id"),
                rs.getString("policy_code"),
                rs.getString("policy_name"),
                rs.getBigDecimal("buyer_fee_rate"),
                rs.getBigDecimal("buyer_fixed_fee"),
                rs.getBigDecimal("seller_fee_rate"),
                rs.getBigDecimal("seller_fixed_fee"),
                rs.getBigDecimal("minimum_buyer_fee"),
                rs.getBigDecimal("maximum_buyer_fee"),
                rs.getBigDecimal("minimum_seller_fee"),
                rs.getBigDecimal("maximum_seller_fee"),
                rs.getString("currency") != null ? rs.getString("currency").trim() : "VND",
                rs.getString("status"),
                rs.getInt("version"),
                toInstant(rs.getTimestamp("effective_from")),
                toInstant(rs.getTimestamp("effective_to")),
                toInstant(rs.getTimestamp("created_at")),
                rs.getObject("created_by", Long.class),
                rs.getString("created_by_name")
        ));
    }

    public boolean existsTransactionPolicyCode(String policyCode) {
        Boolean exists = jdbcTemplate.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM og_compat.system_fee_policies WHERE LOWER(policy_code) = LOWER(?))",
                Boolean.class,
                policyCode
        );
        return Boolean.TRUE.equals(exists);
    }

    public int nextTransactionPolicyVersion() {
        Integer maxVer = jdbcTemplate.queryForObject(
                "SELECT COALESCE(MAX(version), 0) FROM og_compat.system_fee_policies",
                Integer.class
        );
        return (maxVer != null ? maxVer : 0) + 1;
    }

    public void retireActiveTransactionPolicies(Instant effectiveTo) {
        jdbcTemplate.update("""
                UPDATE og_compat.system_fee_policies
                SET status = 'RETIRED',
                    effective_to = CASE
                        WHEN effective_from < ? THEN ?
                        ELSE effective_from + INTERVAL '1 second'
                    END
                WHERE status = 'ACTIVE'
                """, Timestamp.from(effectiveTo), Timestamp.from(effectiveTo));
    }

    public Long insertTransactionFeePolicy(
            String policyCode,
            String policyName,
            BigDecimal buyerFeeRate,
            BigDecimal buyerFixedFee,
            BigDecimal sellerFeeRate,
            BigDecimal sellerFixedFee,
            BigDecimal minimumBuyerFee,
            BigDecimal maximumBuyerFee,
            BigDecimal minimumSellerFee,
            BigDecimal maximumSellerFee,
            int version,
            Instant effectiveFrom,
            Long createdBy
    ) {
        Timestamp ts = Timestamp.from(effectiveFrom);
        return jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.system_fee_policies(
                    policy_code, policy_name,
                    buyer_fee_rate, buyer_fixed_fee,
                    seller_fee_rate, seller_fixed_fee,
                    minimum_buyer_fee, maximum_buyer_fee,
                    minimum_seller_fee, maximum_seller_fee,
                    rounding_scale, rounding_mode, currency,
                    status, version, effective_from, effective_to, created_at, created_by
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'HALF_UP', 'VND', 'ACTIVE', ?, ?, NULL, ?, ?)
                RETURNING fee_policy_id
                """, Long.class,
                policyCode, policyName,
                buyerFeeRate, buyerFixedFee,
                sellerFeeRate, sellerFixedFee,
                minimumBuyerFee, maximumBuyerFee,
                minimumSellerFee, maximumSellerFee,
                version, ts, ts, createdBy
        );
    }

    public void recordAudit(
            Long actorId,
            String action,
            String entityType,
            Long entityId,
            Map<String, Object> oldValues,
            Map<String, Object> newValues,
            Instant now
    ) {
        jdbcTemplate.update("""
                INSERT INTO og_compat.audit_logs(user_id, action, entity_type, entity_id, old_values, new_values, created_at)
                VALUES (?, ?, ?, ?, ?::jsonb, ?::jsonb, ?)
                """, actorId, action, entityType, entityId, toJson(oldValues), toJson(newValues), Timestamp.from(now));
    }

    /**
     * UC50: Lưu thông báo xác nhận cho Admin khi hoàn tất cập nhật biểu phí nền tảng.
     */
    public void sendFeeUpdatedAdminNotification(Long adminId, Long policyId, String title, String content, Instant now) {
        jdbcTemplate.update("""
                INSERT INTO public.notifications(
                    user_id, type, title, content, reference_type, reference_id,
                    sender_id, target_data, is_read, created_at, record_type
                )
                VALUES (?, 'UC50_FEE_POLICY_UPDATED', ?, ?, 'FEE_POLICY', ?, ?, ?::jsonb, FALSE, ?, 'notifications')
                """,
                adminId,
                title,
                content,
                policyId,
                adminId,
                toJson(Map.of("destination", "ADMIN_SYSTEM_FEES", "policyId", policyId)),
                Timestamp.from(now)
        );
    }

    private String toJson(Map<String, Object> map) {
        if (map == null) {
            return "{}";
        }
        try {
            return objectMapper.writeValueAsString(map);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Không thể tuần tự hóa dữ liệu chính sách phí.", e);
        }
    }

    private static Instant toInstant(Timestamp ts) {
        return ts != null ? ts.toInstant() : null;
    }
}
