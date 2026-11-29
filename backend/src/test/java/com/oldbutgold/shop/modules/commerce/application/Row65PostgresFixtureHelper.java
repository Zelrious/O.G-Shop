package com.oldbutgold.shop.modules.commerce.application;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;

final class Row65PostgresFixtureHelper {

    record SellerProductFixture(Long sellerId, Long productId, Long revisionId) {}

    record Uc83OrderFixture(Long orderId, UUID groupId, UUID cashComponentId, UUID subsidyComponentId) {}

    private Row65PostgresFixtureHelper() {}

    static Long createTestUser(JdbcTemplate jdbcTemplate, String prefix) {
        return jdbcTemplate.queryForObject(
                "INSERT INTO og_compat.users(email, password_hash, full_name, status) VALUES (?, 'fixture_pass', ?, 'ACTIVE') RETURNING user_id",
                Long.class,
                prefix + "_" + UUID.randomUUID() + "@example.test",
                "User " + prefix
        );
    }

    static void grantRole(JdbcTemplate jdbcTemplate, Long userId, String roleName) {
        jdbcTemplate.update("""
                INSERT INTO og_compat.user_roles(user_id, role_id)
                SELECT ?, role_id FROM og_compat.roles WHERE role_name = ?
                ON CONFLICT DO NOTHING
                """, userId, roleName);
    }

    static SellerProductFixture provisionSellerAndProduct(
            JdbcTemplate jdbcTemplate,
            TransactionTemplate transactionTemplate,
            Long sellerId,
            Long ktvId,
            boolean returnAllowed
    ) {
        return transactionTemplate.execute(status -> {
            grantRole(jdbcTemplate, sellerId, "BUYER");
            grantRole(jdbcTemplate, sellerId, "SELLER");
            jdbcTemplate.update("UPDATE og_compat.users SET identity_workflow = 'UC83' WHERE user_id = ?", sellerId);

            Long categoryId = jdbcTemplate.queryForObject("SELECT min(category_id) FROM og_compat.categories", Long.class);

            Long ekycId = jdbcTemplate.queryForObject(
                    "INSERT INTO og_compat.ekyc_profiles(user_id, revision_no) VALUES (?, 1) RETURNING profile_id",
                    Long.class, sellerId
            );
            String hDigest = UUID.randomUUID().toString().replace("-", "") + UUID.randomUUID().toString().replace("-", "");
            jdbcTemplate.update(
                    "INSERT INTO og_compat.identity_document_registry(document_digest, digest_key_version, user_id, first_profile_id) VALUES (?, 'TEST-HMAC', ?, ?)",
                    hDigest, sellerId, ekycId
            );
            for (String type : new String[]{"CARD_FRONT", "CARD_BACK", "LIVE_FRAME", "REFERENCE"}) {
                jdbcTemplate.update(
                        "INSERT INTO og_compat.ekyc_private_assets(profile_id, asset_type, object_key, content_digest, expires_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP + INTERVAL '2 months')",
                        ekycId, type, "p/" + type, hDigest
                );
            }
            jdbcTemplate.update("UPDATE og_compat.ekyc_profiles SET document_digest = ?, state = 'PENDING', submitted_at = CURRENT_TIMESTAMP WHERE profile_id = ?", hDigest, ekycId);
            jdbcTemplate.update("INSERT INTO og_compat.ekyc_decisions(profile_id, reviewed_by, outcome, command_key) VALUES (?, ?, 'VERIFIED', ?)", ekycId, ktvId, "R65_EKYC_" + UUID.randomUUID());

            Long addrId = jdbcTemplate.queryForObject(
                    "INSERT INTO og_compat.addresses(user_id, recipient_name, phone_number, province, district, ward, detail_address) VALUES (?, 'Seller', '0900000000', 'P', 'D', 'W', 'A') RETURNING address_id",
                    Long.class, sellerId
            );
            Long spId = jdbcTemplate.queryForObject(
                    "INSERT INTO og_compat.seller_profiles(user_id, state, ekyc_profile_id, pickup_address_id, bank_snapshot) VALUES (?, 'PENDING_REVIEW', ?, ?, '{\"bank_name\":\"Mock\",\"account_number\":\"FAKE\",\"account_holder\":\"Seller\"}'::jsonb) RETURNING seller_profile_id",
                    Long.class, sellerId, ekycId, addrId
            );
            jdbcTemplate.update("INSERT INTO og_compat.seller_profile_decisions(seller_profile_id, revision_no, reviewed_by, outcome, profile_snapshot, command_key) VALUES (?, 1, ?, 'APPROVED', '{}'::jsonb, ?)", spId, ktvId, "R65_SPD_" + UUID.randomUUID());

            return createActiveProductInTx(jdbcTemplate, sellerId, ktvId, categoryId, returnAllowed);
        });
    }

    static SellerProductFixture createAdditionalProduct(
            JdbcTemplate jdbcTemplate,
            TransactionTemplate transactionTemplate,
            Long sellerId,
            Long ktvId,
            boolean returnAllowed
    ) {
        return transactionTemplate.execute(status -> {
            Long categoryId = jdbcTemplate.queryForObject("SELECT min(category_id) FROM og_compat.categories", Long.class);
            return createActiveProductInTx(jdbcTemplate, sellerId, ktvId, categoryId, returnAllowed);
        });
    }

    static final BigDecimal PRODUCT_UNIT_PRICE = new BigDecimal("250000.00");

    private static SellerProductFixture createActiveProductInTx(
            JdbcTemplate jdbcTemplate,
            Long sellerId,
            Long ktvId,
            Long categoryId,
            boolean returnAllowed
    ) {
        BigDecimal price = PRODUCT_UNIT_PRICE;
        Long pid = jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.products(seller_id, category_id, title, description, listed_price, condition, workflow_model, quantity_total, return_allowed, delivery_options)
                VALUES (?, ?, 'Row65 Item', 'Desc', ?, 'GOOD', 'UC83', 500, ?, '["SELF_PICKUP","CARRIER"]'::jsonb) RETURNING product_id
                """, Long.class, sellerId, categoryId, price, returnAllowed);
        jdbcTemplate.update("INSERT INTO og_compat.product_categories(product_id, category_id) VALUES (?, ?)", pid, categoryId);

        Long rid = jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.product_revisions(product_id, revision_no, provenance, listed_unit_price, quantity, return_allowed, delivery_options, content_snapshot)
                VALUES (?, 1, 'UC83', ?, 500, ?, '["SELF_PICKUP","CARRIER"]'::jsonb, '{}'::jsonb) RETURNING revision_id
                """, Long.class, pid, price, returnAllowed);

        jdbcTemplate.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'IMAGE', 't/img', repeat('a', 64), 100, 10, 0)", rid);
        jdbcTemplate.update("INSERT INTO og_compat.revision_media(revision_id, media_type, object_key, content_digest, file_size_bytes, duration_seconds, display_order) VALUES (?, 'VIDEO', 't/vid', repeat('a', 64), 100, 10, 1)", rid);

        jdbcTemplate.update("UPDATE og_compat.product_revisions SET state = 'SUBMITTED', submitted_at = CURRENT_TIMESTAMP WHERE revision_id = ?", rid);
        jdbcTemplate.update("UPDATE og_compat.products SET status = 'PENDING', current_revision_id = ? WHERE product_id = ?", rid, pid);

        Long decId = jdbcTemplate.queryForObject(
                "INSERT INTO og_compat.product_moderation_decisions(product_id, revision_id, reviewer_id, decision, product_version, command_key) VALUES (?, ?, ?, 'APPROVED', 0, ?) RETURNING decision_id",
                Long.class, pid, rid, ktvId, "R65_MD_" + UUID.randomUUID()
        );

        Long assessId = jdbcTemplate.queryForObject("""
                INSERT INTO og_compat.listing_fee_assessments(product_id, revision_id, decision_id, policy_id, listed_total, computed_fee, cumulative_before, amount_due, command_key)
                SELECT ?, ?, ?, policy_id, 1, 0, 0, 0, ? FROM og_compat.listing_fee_policies WHERE effective_until IS NULL RETURNING assessment_id
                """, Long.class, pid, rid, decId, "R65_LFA_" + UUID.randomUUID());

        BigDecimal due = jdbcTemplate.queryForObject("SELECT amount_due FROM og_compat.listing_fee_assessments WHERE assessment_id = ?", BigDecimal.class, assessId);
        if (due != null && due.compareTo(BigDecimal.ZERO) > 0) {
            UUID chargeId = UUID.randomUUID();
            jdbcTemplate.update("INSERT INTO og_compat.listing_fee_charges(charge_id, assessment_id, amount, command_key) VALUES (?, ?, ?, ?)", chargeId, assessId, due, "R65_CHG_" + UUID.randomUUID());
            jdbcTemplate.update("INSERT INTO og_compat.listing_fee_receipts(receipt_id, charge_id, provider, provider_transaction_id, amount) VALUES (?, ?, 'BANK_TRANSFER_MOCK', ?, ?)", UUID.randomUUID(), chargeId, "R65_LFR_" + UUID.randomUUID(), due);
        }

        jdbcTemplate.update("UPDATE og_compat.products SET status = 'ACTIVE', public_revision_id = ?, listed_price = ?, quantity_total = 500, return_allowed = ?, delivery_options = '[\"SELF_PICKUP\",\"CARRIER\"]'::jsonb WHERE product_id = ?", rid, price, returnAllowed, pid);
        return new SellerProductFixture(sellerId, pid, rid);
    }

    static Uc83OrderFixture createCommittedDeliveredUc83Order(
            JdbcTemplate jdbcTemplate,
            TransactionTemplate transactionTemplate,
            Long buyerId,
            SellerProductFixture product,
            Instant validDeliveredAt,
            boolean returnAllowed,
            BigDecimal goodsCash,
            BigDecimal subsidy
    ) {
        return transactionTemplate.execute(status -> {
            BigDecimal unitPrice = PRODUCT_UNIT_PRICE;
            UUID gid = UUID.randomUUID();
            jdbcTemplate.update("""
                    INSERT INTO og_compat.checkout_groups(group_id, buyer_id, command_key, request_digest, address_snapshot, delivery_method, payment_method, expected_total, payment_due_at)
                    VALUES (?, ?, ?, repeat('a', 64), '{"recipient_name":"Buyer","phone_number":"0900000000","province":"P","district":"D","ward":"W","detail_address":"A"}'::jsonb, 'SELF_PICKUP', 'BANK_TRANSFER_MOCK', ?, CURRENT_TIMESTAMP + INTERVAL '1 hour')
                    """, gid, buyerId, "R65_CG_" + UUID.randomUUID(), unitPrice);

            Long oid = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.orders(
                        checkout_group_id, group_id, buyer_id, seller_id, shipping_recipient_name, shipping_phone_number,
                        shipping_province, shipping_district, shipping_ward, shipping_detail_address,
                        subtotal, total_amount, buyer_system_fee, seller_system_fee, seller_proceeds,
                        payment_due_at, workflow_model, return_allowed, delivery_method, handover_day, voucher_discount_amount
                    ) VALUES (
                        ?, ?, ?, ?, 'Buyer', '0900000000', 'P', 'D', 'W', 'A',
                        ?, ?, 0, 0, ?,
                        CURRENT_TIMESTAMP + INTERVAL '1 hour', 'UC83', ?, 'SELF_PICKUP', CURRENT_DATE, 0
                    ) RETURNING order_id
                    """, Long.class, gid, gid, buyerId, product.sellerId(), unitPrice, unitPrice, unitPrice, returnAllowed);

            Long iid = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.order_items(
                        order_id, product_id, product_title, quantity, listed_price, agreed_price,
                        buyer_system_fee, seller_system_fee, buyer_line_total, seller_line_proceeds,
                        workflow_model, product_revision_id, return_allowed, voucher_allocation
                    ) VALUES (
                        ?, ?, 'Row65 Item', 1, ?, ?,
                        0, 0, ?, ?,
                        'UC83', ?, ?, 0
                    ) RETURNING order_item_id
                    """, Long.class, oid, product.productId(), unitPrice, unitPrice, unitPrice, unitPrice, product.revisionId(), returnAllowed);

            UUID resId = UUID.randomUUID();
            jdbcTemplate.update("""
                    INSERT INTO og_compat.inventory_reservations(reservation_id, order_item_id, product_id, quantity, expires_at, command_key)
                    VALUES (?, ?, ?, 1, CURRENT_TIMESTAMP + INTERVAL '1 hour', ?)
                    """, resId, iid, product.productId(), "R65_RES_" + UUID.randomUUID());

            UUID intentId = UUID.randomUUID();
            jdbcTemplate.update("""
                    INSERT INTO og_compat.payment_intents(intent_id, purpose, group_id, expected_amount, payment_method, deadline, command_key)
                    VALUES (?, 'CHECKOUT_GROUP', ?, ?, 'BANK_TRANSFER_MOCK', CURRENT_TIMESTAMP + INTERVAL '1 hour', ?)
                    """, intentId, gid, unitPrice, "R65_PI_" + UUID.randomUUID());

            Long attId = jdbcTemplate.queryForObject("""
                    INSERT INTO og_compat.payment_attempts(intent_id, txn_ref, amount, provider)
                    VALUES (?, ?, ?, 'BANK_TRANSFER_MOCK') RETURNING attempt_id
                    """, Long.class, intentId, "R65_TXN_" + UUID.randomUUID(), unitPrice);

            UUID confId = UUID.randomUUID();
            jdbcTemplate.update("""
                    INSERT INTO og_compat.payment_confirmations(confirmation_id, intent_id, attempt_id, provider, provider_transaction_id, amount)
                    VALUES (?, ?, ?, 'BANK_TRANSFER_MOCK', ?, ?)
                    """, confId, intentId, attId, "R65_PROV_" + UUID.randomUUID(), unitPrice);

            UUID allocId = UUID.randomUUID();
            jdbcTemplate.update("""
                    INSERT INTO og_compat.payment_allocations(allocation_id, intent_id, confirmation_id, order_id, amount)
                    VALUES (?, ?, ?, ?, ?)
                    """, allocId, intentId, confId, oid, unitPrice);

            jdbcTemplate.update("""
                    UPDATE og_compat.orders SET status = 'PAID_HELD',
                        paid_confirmed_at = (SELECT confirmed_at FROM og_compat.payment_confirmations WHERE confirmation_id = ?),
                        seller_accept_due_at = (SELECT confirmed_at + INTERVAL '2 days' FROM og_compat.payment_confirmations WHERE confirmation_id = ?)
                    WHERE order_id = ?
                    """, confId, confId, oid);
            jdbcTemplate.update("UPDATE og_compat.inventory_reservations SET state = 'FUNDED' WHERE reservation_id = ?", resId);
            jdbcTemplate.update("UPDATE og_compat.checkout_groups SET state = 'PAID' WHERE group_id = ?", gid);

            UUID cashComponentId = UUID.randomUUID();
            jdbcTemplate.update("""
                    INSERT INTO og_compat.order_fund_components(component_id, order_id, allocation_id, component_type, confirmed_amount)
                    VALUES (?, ?, ?, 'GOODS_CASH', ?)
                    """, cashComponentId, oid, allocId, unitPrice);

            jdbcTemplate.update("UPDATE og_compat.orders SET status = 'SELLER_CONFIRMED' WHERE order_id = ?", oid);
            jdbcTemplate.update("UPDATE og_compat.inventory_reservations SET state = 'CONSUMED' WHERE reservation_id = ?", resId);

            if (validDeliveredAt != null) {
                Instant initiatedAt = Instant.now().minus(java.time.Duration.ofHours(96));
                Long shipId = jdbcTemplate.queryForObject("""
                        INSERT INTO og_compat.shipments(order_id, carrier, status, workflow_model, delivery_method, fee_snapshot, fee_payer, initiated_at)
                        VALUES (?, 'SELF_PICKUP', 'PENDING', 'UC83', 'SELF_PICKUP', 0, 'BUYER', ?) RETURNING shipment_id
                        """, Long.class, oid, Timestamp.from(initiatedAt));

                jdbcTemplate.update("""
                        INSERT INTO og_compat.handover_confirmations(confirmation_id, shipment_id, party, user_id, outcome, confirmed_at, command_key)
                        VALUES (?, ?, 'BUYER', ?, 'SUCCESS', ?, ?),
                               (?, ?, 'SELLER', ?, 'SUCCESS', ?, ?)
                        """, UUID.randomUUID(), shipId, buyerId, Timestamp.from(validDeliveredAt), "R65_HCB_" + UUID.randomUUID(),
                             UUID.randomUUID(), shipId, product.sellerId(), Timestamp.from(validDeliveredAt), "R65_HCS_" + UUID.randomUUID());

                jdbcTemplate.queryForObject("SELECT og_confirm_direct_handover(?)", Boolean.class, shipId);
                jdbcTemplate.update("""
                        UPDATE public.shipments
                        SET valid_delivery_at = ?,
                            status = 'DELIVERED',
                            delivered_at = ?,
                            shipped_at = COALESCE(shipped_at, initiated_at)
                        WHERE shipment_id = ?
                        """, Timestamp.from(validDeliveredAt), Timestamp.from(validDeliveredAt), shipId);
            } else {
                jdbcTemplate.update("UPDATE og_compat.orders SET status = 'DELIVERED', valid_delivered_at = NULL WHERE order_id = ?", oid);
            }

            return new Uc83OrderFixture(oid, gid, cashComponentId, null);
        });
    }
}
