-- ============================================================================
-- V71__bidirectional_user_blocks.sql
-- Module: Communication / Catalog / Commerce / Platform (TASK-0128 / Row 78)
-- Purpose:
--   Extend public.seller_buyer_blocks (added in V20/V22, scoped in V59) to
--   support bidirectional User <-> User blocking across BUYER and SELLER
--   accounts while preserving 100% compatibility with og_compat.seller_buyer_blocks
--   and V22 og70_* validators.
--
-- Column semantics (preserved for backward compatibility):
--   - seller_id: blocker_user_id (customer who created the block; BUYER or SELLER)
--   - buyer_id : blocked_user_id (customer being blocked; BUYER or SELLER)
--   - Pair (A, B) and pair (B, A) are independent PK rows so both users can
--     manage their own block scope/unblock independently.
--   - Enforcement triggers and guards evaluate BOTH directions (u1, u2) and (u2, u1).
-- ============================================================================

SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '120s';
SELECT pg_advisory_xact_lock(700071);

CREATE INDEX IF NOT EXISTS idx_seller_buyer_blocks_buyer_active
    ON public.seller_buyer_blocks (buyer_id, seller_id)
    WHERE unblocked_at IS NULL;

-- 1. Allow any customer (BUYER or SELLER, excluding KTV/ADMIN) to block another customer.
CREATE OR REPLACE FUNCTION public.og31_guard_block() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, og_compat AS $$
BEGIN
    IF NEW.seller_id IS NULL OR NEW.buyer_id IS NULL OR NEW.seller_id = NEW.buyer_id THEN
        RAISE EXCEPTION 'Invalid user block target' USING ERRCODE = '23514';
    END IF;
    PERFORM 1 FROM public.users WHERE record_type = 'users' AND user_id IN (NEW.buyer_id, NEW.seller_id) ORDER BY user_id FOR UPDATE;
    IF NOT (public.og_has_role(NEW.seller_id, 'BUYER') OR public.og_has_role(NEW.seller_id, 'SELLER'))
        OR NOT (public.og_has_role(NEW.buyer_id, 'BUYER') OR public.og_has_role(NEW.buyer_id, 'SELLER'))
        OR public.og_has_role(NEW.buyer_id, 'KTV') OR public.og_has_role(NEW.buyer_id, 'ADMIN')
        OR public.og_has_role(NEW.seller_id, 'KTV') OR public.og_has_role(NEW.seller_id, 'ADMIN') THEN
        RAISE EXCEPTION 'Invalid user block target' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END; $$;

-- 2. Bidirectional chat permission check (CHAT or ALL), preserving open-order/open-case obligations.
CREATE OR REPLACE FUNCTION public.og31_chat_permission(buyer bigint, seller bigint, sender bigint, product bigint) RETURNS boolean
LANGUAGE plpgsql VOLATILE SET search_path = public, og_compat AS $$
BEGIN
    PERFORM 1 FROM public.users WHERE record_type = 'users' AND user_id IN (buyer, seller) ORDER BY user_id FOR UPDATE;
    IF sender NOT IN (buyer, seller) OR public.og28_restricted(sender, 'CHAT')
        OR public.og_has_role(sender, 'KTV') OR public.og_has_role(sender, 'ADMIN')
        OR NOT (public.og_has_role(sender, 'BUYER') OR public.og_has_role(sender, 'SELLER')) THEN
        RETURN false;
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.seller_buyer_blocks b
        WHERE ((b.seller_id = seller AND b.buyer_id = buyer)
            OR (b.seller_id = buyer AND b.buyer_id = seller))
          AND b.unblocked_at IS NULL
          AND COALESCE(b.block_scope, 'ALL') IN ('CHAT', 'ALL')
    )
    AND NOT EXISTS (
        SELECT 1 FROM og_compat.orders o JOIN og_compat.order_items i USING (order_id)
        WHERE o.buyer_id = buyer AND o.seller_id = seller AND i.product_id = product
          AND (o.status NOT IN ('COMPLETED', 'CANCELLED', 'REFUNDED') OR EXISTS (
              SELECT 1 FROM og_compat.cases c WHERE c.order_id = o.order_id AND c.state NOT IN ('CLOSED', 'REJECTED')))
    ) THEN
        RETURN false;
    END IF;
    RETURN true;
END; $$;

-- 3. Bidirectional order placement guard (PURCHASE or ALL).
CREATE OR REPLACE FUNCTION public.og31_guard_blocked_order() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, og_compat AS $$
BEGIN
    IF NEW.record_type = 'orders' THEN
        PERFORM 1 FROM public.users WHERE record_type = 'users' AND user_id IN (NEW.buyer_id, NEW.seller_id) ORDER BY user_id FOR UPDATE;
        IF EXISTS (
            SELECT 1 FROM public.seller_buyer_blocks b
            WHERE ((b.seller_id = NEW.seller_id AND b.buyer_id = NEW.buyer_id)
                OR (b.seller_id = NEW.buyer_id AND b.buyer_id = NEW.seller_id))
              AND b.unblocked_at IS NULL
              AND COALESCE(b.block_scope, 'ALL') IN ('PURCHASE', 'ALL')
        ) THEN
            RAISE EXCEPTION 'Parties blocked from new transactions' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END; $$;

-- 4. Bidirectional offer creation / acceptance guard (PURCHASE or ALL).
CREATE OR REPLACE FUNCTION public.og31_guard_offer_command() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, og_compat AS $$
DECLARE c public.conversations; p public.products;
BEGIN
    IF NEW.creation_command IS NULL THEN RETURN NEW; END IF;
    IF NEW.creation_request IS NULL OR jsonb_typeof(NEW.creation_request) <> 'object' OR NEW.product_version IS NULL OR NEW.product_version < 0 THEN
        RAISE EXCEPTION 'Managed offer requires command and listing snapshot' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'INSERT' AND NEW.status <> 'PENDING' THEN
        RAISE EXCEPTION 'New offer must be pending' USING ERRCODE = '23514';
    END IF;
    SELECT * INTO STRICT c FROM public.conversations WHERE conversation_id = NEW.conversation_id;
    IF TG_OP = 'INSERT' OR (NEW.status = 'ACCEPTED' AND OLD.status = 'PENDING') THEN
        PERFORM 1 FROM public.users WHERE record_type = 'users' AND user_id IN (c.buyer_id, c.seller_id) ORDER BY user_id FOR UPDATE;
        SELECT * INTO STRICT p FROM public.products WHERE product_id = c.product_id;
        IF p.status <> 'ACTIVE' OR p.deleted_at IS NOT NULL OR p.quantity_available < 1
            OR NEW.product_version <> p.version OR NEW.product_revision_id IS DISTINCT FROM p.public_revision_id
            OR public.og28_restricted(c.buyer_id, 'BUY_ALL') OR public.og28_restricted(c.seller_id, 'NEW_TRANSACTIONS')
            OR public.og28_restricted(c.buyer_id, 'CHAT') OR public.og28_restricted(c.seller_id, 'CHAT')
            OR (p.requires_buyer_ekyc AND public.og28_restricted(c.buyer_id, 'BUY_EKYC'))
            OR (NEW.responded_by IS NOT NULL AND public.og28_restricted(NEW.responded_by, 'CHAT'))
            OR EXISTS (
                SELECT 1 FROM public.seller_buyer_blocks b
                WHERE ((b.seller_id = c.seller_id AND b.buyer_id = c.buyer_id)
                    OR (b.seller_id = c.buyer_id AND b.buyer_id = c.seller_id))
                  AND b.unblocked_at IS NULL
                  AND COALESCE(b.block_scope, 'ALL') IN ('PURCHASE', 'ALL')
            ) THEN
            RAISE EXCEPTION 'Offer parties or listing no longer eligible' USING ERRCODE = '23514';
        END IF;
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF NEW.offered_item_price IS DISTINCT FROM OLD.offered_item_price OR NEW.proposer_id <> OLD.proposer_id
            OR NEW.product_version <> OLD.product_version OR NEW.product_revision_id IS DISTINCT FROM OLD.product_revision_id
            OR NEW.creation_command <> OLD.creation_command OR NEW.creation_request IS DISTINCT FROM OLD.creation_request
            OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
            OR NEW.fee_policy_id <> OLD.fee_policy_id OR NEW.buyer_system_fee <> OLD.buyer_system_fee OR NEW.seller_system_fee <> OLD.seller_system_fee
            OR NEW.buyer_subtotal <> OLD.buyer_subtotal OR NEW.seller_proceeds <> OLD.seller_proceeds
            OR NEW.conversation_id <> OLD.conversation_id OR NEW.parent_offer_id IS DISTINCT FROM OLD.parent_offer_id
            OR (OLD.checkout_request IS NOT NULL AND NEW.checkout_request IS DISTINCT FROM OLD.checkout_request) THEN
            RAISE EXCEPTION 'Offer snapshot immutable' USING ERRCODE = '23514';
        END IF;
        IF NEW.status <> OLD.status AND (OLD.status <> 'PENDING' OR NEW.version <> OLD.version + 1) THEN
            RAISE EXCEPTION 'Illegal offer transition or version' USING ERRCODE = '23514';
        END IF;
        IF NEW.status = 'ACCEPTED' AND OLD.status = 'PENDING' AND OLD.expires_at IS NOT NULL AND OLD.expires_at <= CURRENT_TIMESTAMP THEN
            RAISE EXCEPTION 'Offer expired before acceptance' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END; $$;

-- 5. Bidirectional & scope-aware UC83 inventory_reservations guard (V22 parity fix).
CREATE OR REPLACE FUNCTION public.og_guard_new_transaction() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, og_compat AS $$
DECLARE o og_compat.orders;
BEGIN
    SELECT o1.* INTO STRICT o FROM og_compat.order_items i JOIN og_compat.orders o1 USING (order_id) WHERE i.order_item_id = NEW.order_item_id;
    PERFORM 1 FROM og_compat.users WHERE user_id IN (o.buyer_id, o.seller_id) ORDER BY user_id FOR UPDATE;
    IF NOT og_has_role(o.buyer_id, 'BUYER') OR NOT og_has_role(o.seller_id, 'SELLER')
        OR EXISTS (SELECT 1 FROM og_compat.account_restrictions WHERE user_id IN (o.buyer_id, o.seller_id) AND closed_at IS NULL)
        OR EXISTS (
            SELECT 1 FROM public.seller_buyer_blocks b
            WHERE ((b.seller_id = o.seller_id AND b.buyer_id = o.buyer_id)
                OR (b.seller_id = o.buyer_id AND b.buyer_id = o.seller_id))
              AND b.unblocked_at IS NULL
              AND COALESCE(b.block_scope, 'ALL') IN ('PURCHASE', 'ALL')
        )
        OR NOT EXISTS (
            SELECT 1 FROM og_compat.seller_profiles s JOIN og_compat.ekyc_profiles e ON e.profile_id = s.ekyc_profile_id
            JOIN og_compat.ekyc_decisions d ON d.profile_id = e.profile_id
            WHERE s.user_id = o.seller_id AND s.state = 'APPROVED'
              AND e.state = 'VERIFIED' AND d.outcome = 'VERIFIED' AND e.reference_expires_at > clock_timestamp()
        )
        OR EXISTS (SELECT 1 FROM og_compat.ekyc_profiles WHERE user_id = o.seller_id AND state IN ('DRAFT', 'IN_PROGRESS', 'PENDING')) THEN
        RAISE EXCEPTION 'New transaction blocked by identity/restriction/party block' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.og70_row_inventory_reservations_og_guard_new_transaction(
    p_new jsonb, p_old jsonb, p_op text, p_phase text, p_depth integer, p_args text[]
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public, og_compat AS $row$
DECLARE
    NEW og_compat.inventory_reservations; OLD og_compat.inventory_reservations;
    TG_OP text := p_op; TG_WHEN text := p_phase; TG_TABLE_NAME text := 'inventory_reservations';
    TG_TABLE_SCHEMA text := 'og_compat'; TG_ARGV text[] := p_args; TG_NARGS integer := cardinality(p_args);
    o og_compat.orders;
BEGIN
    NEW := jsonb_populate_record(NULL::og_compat.inventory_reservations, coalesce(p_new, '{}'::jsonb));
    OLD := jsonb_populate_record(NULL::og_compat.inventory_reservations, coalesce(p_old, '{}'::jsonb));
    SELECT o1.* INTO STRICT o FROM og_compat.order_items i JOIN og_compat.orders o1 USING (order_id) WHERE i.order_item_id = NEW.order_item_id;
    PERFORM 1 FROM og_compat.users WHERE user_id IN (o.buyer_id, o.seller_id) ORDER BY user_id FOR UPDATE;
    IF NOT og_has_role(o.buyer_id, 'BUYER') OR NOT og_has_role(o.seller_id, 'SELLER')
        OR EXISTS (SELECT 1 FROM og_compat.account_restrictions WHERE user_id IN (o.buyer_id, o.seller_id) AND closed_at IS NULL)
        OR EXISTS (
            SELECT 1 FROM public.seller_buyer_blocks b
            WHERE ((b.seller_id = o.seller_id AND b.buyer_id = o.buyer_id)
                OR (b.seller_id = o.buyer_id AND b.buyer_id = o.seller_id))
              AND b.unblocked_at IS NULL
              AND COALESCE(b.block_scope, 'ALL') IN ('PURCHASE', 'ALL')
        )
        OR NOT EXISTS (
            SELECT 1 FROM og_compat.seller_profiles s JOIN og_compat.ekyc_profiles e ON e.profile_id = s.ekyc_profile_id
            JOIN og_compat.ekyc_decisions d ON d.profile_id = e.profile_id
            WHERE s.user_id = o.seller_id AND s.state = 'APPROVED'
              AND e.state = 'VERIFIED' AND d.outcome = 'VERIFIED' AND e.reference_expires_at > clock_timestamp()
        )
        OR EXISTS (SELECT 1 FROM og_compat.ekyc_profiles WHERE user_id = o.seller_id AND state IN ('DRAFT', 'IN_PROGRESS', 'PENDING')) THEN
        RAISE EXCEPTION 'New transaction blocked by identity/restriction/party block' USING ERRCODE = '23514';
    END IF;
    RETURN to_jsonb(NEW);
END; $row$;
