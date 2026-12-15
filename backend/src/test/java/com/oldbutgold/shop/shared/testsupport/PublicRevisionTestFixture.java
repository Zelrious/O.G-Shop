package com.oldbutgold.shop.shared.testsupport;

import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.util.Map;
import java.util.UUID;

/**
 * Gắn phiên bản công khai hợp lệ cho một tin đã có trong DB test (TASK-0152).
 *
 * <p>Tin chỉ được công khai và bán khi có {@code public_revision_id} (xem
 * {@code ProductEntity.isPubliclyListed()}). Helper đi đúng chuỗi mà DB bắt buộc:
 * phiên bản UC83 nháp + ảnh/video → nộp duyệt (tin PENDING) → KTV duyệt → đánh giá phí
 * (+ khoản thu và biên nhận nếu có phí) → trả tin về trạng thái ban đầu kèm phiên bản công khai.
 * Thời điểm {@code created_at}/{@code updated_at} của tin được giữ nguyên để không làm lệch
 * các test sắp xếp theo thời gian.
 *
 * <p>Gọi trong cùng giao dịch hoặc ngoài giao dịch đều được; mỗi lệnh tự commit nếu không có giao dịch.
 */
public final class PublicRevisionTestFixture {

    private PublicRevisionTestFixture() {}

    /** Gắn phiên bản công khai cho tin và trả về {@code revision_id}. */
    public static long publish(JdbcTemplate jdbc, long productId) {
        Map<String, Object> p = jdbc.queryForMap(
                "SELECT status, listed_price, quantity_total, created_at, updated_at FROM og_compat.products WHERE product_id = ?",
                productId);
        String originalStatus = (String) p.get("status");
        BigDecimal price = (BigDecimal) p.get("listed_price");
        int quantity = p.get("quantity_total") == null ? 1 : ((Number) p.get("quantity_total")).intValue();
        Timestamp createdAt = (Timestamp) p.get("created_at");
        Timestamp updatedAt = (Timestamp) p.get("updated_at");

        long ktvId = createKtv(jdbc);
        // TASK-0158: tin chỉ bán được khi Người bán có eKYC còn hiệu lực; cấp eKYC giả lập nếu chưa có.
        long sellerId = jdbc.queryForObject("SELECT seller_id FROM og_compat.products WHERE product_id = ?", Long.class, productId);
        SellerIdentityTestFixture.ensureValidEkyc(jdbc, sellerId, ktvId);
        long revisionNo = jdbc.queryForObject(
                "SELECT COALESCE(max(revision_no), 0) + 1 FROM og_compat.product_revisions WHERE product_id = ?",
                Long.class, productId);

        long rid = jdbc.queryForObject("""
                INSERT INTO og_compat.product_revisions(product_id, revision_no, provenance, listed_unit_price, quantity,
                                                        return_allowed, delivery_options, content_snapshot)
                VALUES (?, ?, 'UC83', ?, ?, false, '["CARRIER"]'::jsonb, '{}'::jsonb) RETURNING revision_id
                """, Long.class, productId, revisionNo, price, Math.max(quantity, 1));
        jdbc.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'IMAGE', 't/img', repeat('a', 64), 100, 10, 0)", rid);
        jdbc.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'VIDEO', 't/vid', repeat('a', 64), 100, 10, 1)", rid);
        jdbc.update("UPDATE og_compat.product_revisions SET state = 'SUBMITTED', submitted_at = CURRENT_TIMESTAMP WHERE revision_id = ?", rid);
        jdbc.update("UPDATE og_compat.products SET status = 'PENDING', current_revision_id = ? WHERE product_id = ?", rid, productId);

        long version = jdbc.queryForObject("SELECT version FROM og_compat.products WHERE product_id = ?", Long.class, productId);
        long decisionId = jdbc.queryForObject(
                "INSERT INTO og_compat.product_moderation_decisions(product_id, revision_id, reviewer_id, decision, product_version, command_key) VALUES (?, ?, ?, 'APPROVED', ?, ?) RETURNING decision_id",
                Long.class, productId, rid, ktvId, version, "PRF_MD_" + UUID.randomUUID());

        long assessmentId = jdbc.queryForObject("""
                INSERT INTO og_compat.listing_fee_assessments(product_id, revision_id, decision_id, policy_id, listed_total, computed_fee, cumulative_before, amount_due, command_key)
                SELECT ?, ?, ?, policy_id, 1, 0, 0, 0, ? FROM og_compat.listing_fee_policies WHERE effective_until IS NULL RETURNING assessment_id
                """, Long.class, productId, rid, decisionId, "PRF_LFA_" + UUID.randomUUID());
        BigDecimal due = jdbc.queryForObject(
                "SELECT amount_due FROM og_compat.listing_fee_assessments WHERE assessment_id = ?", BigDecimal.class, assessmentId);
        if (due != null && due.compareTo(BigDecimal.ZERO) > 0) {
            UUID chargeId = UUID.randomUUID();
            jdbc.update("INSERT INTO og_compat.listing_fee_charges(charge_id, assessment_id, amount, command_key) VALUES (?, ?, ?, ?)",
                    chargeId, assessmentId, due, "PRF_CHG_" + UUID.randomUUID());
            jdbc.update("INSERT INTO og_compat.listing_fee_receipts(receipt_id, charge_id, provider, provider_transaction_id, amount) VALUES (?, ?, 'BANK_TRANSFER_MOCK', ?, ?)",
                    UUID.randomUUID(), chargeId, "PRF_LFR_" + UUID.randomUUID(), due);
        }

        jdbc.update("UPDATE og_compat.products SET status = ?, public_revision_id = ?, created_at = ?, updated_at = ? WHERE product_id = ?",
                originalStatus, rid, createdAt, updatedAt, productId);
        return rid;
    }

    private static long createKtv(JdbcTemplate jdbc) {
        long id = jdbc.queryForObject(
                "INSERT INTO og_compat.users(email, password_hash, full_name, status) VALUES (?, 'fixture_pass', 'KTV fixture', 'ACTIVE') RETURNING user_id",
                Long.class, "prf_ktv_" + UUID.randomUUID() + "@example.test");
        jdbc.update("INSERT INTO og_compat.user_roles(user_id, role_id) SELECT ?, role_id FROM og_compat.roles WHERE role_name = 'KTV' ON CONFLICT DO NOTHING", id);
        return id;
    }
}
