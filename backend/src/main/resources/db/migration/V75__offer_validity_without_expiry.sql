-- V75: Hiệu lực đề nghị giá không theo thời gian (TASK-0149 / UC19 BR-UC19-07..14)
-- 1. offers: snapshot content_revision, closed_at, closed_reason.
-- 2. Điền snapshot cho đề nghị còn mở khi bản công khai của tin chưa đổi (trước khi trigger mới bất biến hóa cột).
-- 3. Validator og25: thêm trạng thái SUPERSEDED / VOIDED (responded_at bắt buộc như các trạng thái đã đóng).
-- 4. og31_guard_offer_command: so content_revision thay products.version (version tăng cả khi người khác giữ hàng);
--    cho PENDING / ACCEPTED chưa có đơn -> SUPERSEDED / VOIDED; closed_* bắt buộc và bất biến.
-- 5. og31_guard_offer_checkout: so content_revision khi có snapshot.
-- 6. Gom tối đa một giá ACCEPTED chưa dùng mỗi hội thoại (giữ giá mới nhất).

ALTER TABLE public.offers ADD COLUMN IF NOT EXISTS product_content_revision BIGINT NULL;
ALTER TABLE public.offers ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ NULL;
ALTER TABLE public.offers ADD COLUMN IF NOT EXISTS closed_reason VARCHAR(32) NULL;

-- Index tạo trước mọi UPDATE: bảng có trigger DEFERRED nên không tạo index được sau khi đã có sự kiện chờ.
CREATE INDEX IF NOT EXISTS idx_offers_open_by_conversation
    ON public.offers (conversation_id, offer_id)
    WHERE record_type = 'offers' AND status IN ('PENDING', 'ACCEPTED');

COMMENT ON COLUMN public.offers.product_content_revision IS
    'Snapshot products.content_revision lúc tạo đề nghị; bất biến. NULL với dữ liệu cũ (so theo product_version).';
COMMENT ON COLUMN public.offers.closed_at IS 'Thời điểm đề nghị chuyển SUPERSEDED/VOIDED.';
COMMENT ON COLUMN public.offers.closed_reason IS
    'SUPERSEDED_BY_NEW_OFFER, SUPERSEDED_BY_ACCEPT, SOLD_OUT, LISTING_REMOVED, LISTING_CHANGED.';

-- 2. Snapshot cho đề nghị cũ còn mở. Chỉ điền khi bản công khai của tin chưa đổi kể từ lúc trả giá:
--    khi đó nội dung người mua đã thấy vẫn là nội dung hiện tại.
UPDATE public.offers o
SET product_content_revision = p.content_revision
FROM public.conversations c, public.products p
WHERE o.record_type = 'offers'
  AND c.record_type = 'conversations' AND c.conversation_id = o.conversation_id
  AND p.product_id = c.product_id
  AND o.creation_command IS NOT NULL
  AND o.product_content_revision IS NULL
  AND o.product_revision_id IS NOT DISTINCT FROM p.public_revision_id
  AND (o.status = 'PENDING'
       OR (o.status = 'ACCEPTED' AND NOT EXISTS (
            SELECT 1 FROM og_compat.order_items i WHERE i.accepted_offer_id = o.offer_id)));

-- 3. Validator dùng chung (mẫu vá như V41).
DO $migration$
DECLARE def text; status_target text; response_target text;
BEGIN
    def := pg_get_functiondef('public.og25_validate_existing_row(text,jsonb,boolean)'::regprocedure);
    status_target := $$(''EXPIRED''::character varying)::text]))) IS FALSE FROM jsonb_populate_record(NULL::og_compat.offers$$;
    response_target := $$(responded_by <> proposer_id)))) IS FALSE FROM jsonb_populate_record(NULL::og_compat.offers$$;
    IF (length(def) - length(replace(def, status_target, ''))) / length(status_target) <> 1 THEN
        RAISE EXCEPTION 'ck_offers_status target not found exactly once in og25_validate_existing_row';
    END IF;
    IF (length(def) - length(replace(def, response_target, ''))) / length(response_target) <> 1 THEN
        RAISE EXCEPTION 'ck_offers_response target not found exactly once in og25_validate_existing_row';
    END IF;
    def := replace(def, status_target,
        $$(''EXPIRED''::character varying)::text, (''SUPERSEDED''::character varying)::text, (''VOIDED''::character varying)::text]))) IS FALSE FROM jsonb_populate_record(NULL::og_compat.offers$$);
    def := replace(def, response_target,
        $$(responded_by <> proposer_id)) OR (((status)::text = ANY (ARRAY[''SUPERSEDED''::text, ''VOIDED''::text])) AND (responded_at IS NOT NULL)))) IS FALSE FROM jsonb_populate_record(NULL::og_compat.offers$$);
    EXECUTE def;
END;
$migration$;

-- 4. Guard lệnh đề nghị.
CREATE OR REPLACE FUNCTION public.og31_guard_offer_command() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, og_compat AS $$
DECLARE c public.conversations; p public.products; listing_changed boolean;
BEGIN
    IF NEW.creation_command IS NULL THEN RETURN NEW; END IF;
    IF NEW.creation_request IS NULL OR jsonb_typeof(NEW.creation_request) <> 'object' OR NEW.product_version IS NULL OR NEW.product_version < 0 THEN
        RAISE EXCEPTION 'Managed offer requires command and listing snapshot' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'INSERT' AND NEW.status <> 'PENDING' THEN
        RAISE EXCEPTION 'New offer must be pending' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'INSERT' AND (NEW.product_content_revision IS NULL OR NEW.closed_at IS NOT NULL OR NEW.closed_reason IS NOT NULL) THEN
        RAISE EXCEPTION 'New offer requires content snapshot and must be open' USING ERRCODE = '23514';
    END IF;
    SELECT * INTO STRICT c FROM public.conversations WHERE conversation_id = NEW.conversation_id;
    IF TG_OP = 'INSERT' OR (NEW.status = 'ACCEPTED' AND OLD.status = 'PENDING') THEN
        PERFORM 1 FROM public.users WHERE record_type = 'users' AND user_id IN (c.buyer_id, c.seller_id) ORDER BY user_id FOR UPDATE;
        SELECT * INTO STRICT p FROM public.products WHERE product_id = c.product_id;
        -- Nội dung tin đổi: so content_revision (chỉ tăng khi sửa nội dung/ảnh). Dữ liệu cũ chưa có snapshot so version.
        listing_changed := CASE WHEN NEW.product_content_revision IS NOT NULL
                                THEN NEW.product_content_revision <> p.content_revision
                                ELSE NEW.product_version <> p.version END;
        IF p.status <> 'ACTIVE' OR p.deleted_at IS NOT NULL OR p.quantity_available < 1
            OR listing_changed OR NEW.product_revision_id IS DISTINCT FROM p.public_revision_id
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
            OR NEW.product_content_revision IS DISTINCT FROM OLD.product_content_revision
            OR NEW.creation_command <> OLD.creation_command OR NEW.creation_request IS DISTINCT FROM OLD.creation_request
            OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
            OR NEW.fee_policy_id <> OLD.fee_policy_id OR NEW.buyer_system_fee <> OLD.buyer_system_fee OR NEW.seller_system_fee <> OLD.seller_system_fee
            OR NEW.buyer_subtotal <> OLD.buyer_subtotal OR NEW.seller_proceeds <> OLD.seller_proceeds
            OR NEW.conversation_id <> OLD.conversation_id OR NEW.parent_offer_id IS DISTINCT FROM OLD.parent_offer_id
            OR (OLD.checkout_request IS NOT NULL AND NEW.checkout_request IS DISTINCT FROM OLD.checkout_request)
            OR (OLD.closed_at IS NOT NULL AND (NEW.closed_at IS DISTINCT FROM OLD.closed_at OR NEW.closed_reason IS DISTINCT FROM OLD.closed_reason)) THEN
            RAISE EXCEPTION 'Offer snapshot immutable' USING ERRCODE = '23514';
        END IF;
        IF NEW.status <> OLD.status THEN
            IF NEW.version <> OLD.version + 1 THEN
                RAISE EXCEPTION 'Illegal offer transition or version' USING ERRCODE = '23514';
            END IF;
            IF NEW.status IN ('SUPERSEDED', 'VOIDED') THEN
                -- Chỉ đề nghị còn mở: đang chờ, hoặc đã chấp nhận nhưng chưa dùng cho đơn nào.
                IF NOT (OLD.status = 'PENDING' OR (OLD.status = 'ACCEPTED' AND OLD.checkout_request IS NULL
                        AND NOT EXISTS (SELECT 1 FROM og_compat.order_items i WHERE i.accepted_offer_id = OLD.offer_id))) THEN
                    RAISE EXCEPTION 'Only open offers can be superseded or voided' USING ERRCODE = '23514';
                END IF;
                IF NEW.closed_at IS NULL OR NEW.closed_reason IS NULL
                    OR (NEW.status = 'SUPERSEDED' AND NEW.closed_reason NOT IN ('SUPERSEDED_BY_NEW_OFFER', 'SUPERSEDED_BY_ACCEPT'))
                    OR (NEW.status = 'VOIDED' AND NEW.closed_reason NOT IN ('SOLD_OUT', 'LISTING_REMOVED', 'LISTING_CHANGED')) THEN
                    RAISE EXCEPTION 'Closed offer requires matching closed_at and closed_reason' USING ERRCODE = '23514';
                END IF;
            ELSIF OLD.status <> 'PENDING' THEN
                RAISE EXCEPTION 'Illegal offer transition or version' USING ERRCODE = '23514';
            ELSIF NEW.closed_at IS NOT NULL OR NEW.closed_reason IS NOT NULL THEN
                RAISE EXCEPTION 'closed_at/closed_reason only for SUPERSEDED or VOIDED' USING ERRCODE = '23514';
            END IF;
        ELSIF NEW.closed_at IS DISTINCT FROM OLD.closed_at OR NEW.closed_reason IS DISTINCT FROM OLD.closed_reason THEN
            RAISE EXCEPTION 'closed_at/closed_reason change requires a status transition' USING ERRCODE = '23514';
        END IF;
        IF NEW.status = 'ACCEPTED' AND OLD.status = 'PENDING' AND OLD.expires_at IS NOT NULL AND OLD.expires_at <= CURRENT_TIMESTAMP THEN
            RAISE EXCEPTION 'Offer expired before acceptance' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

-- 5. Guard tạo đơn từ giá thỏa thuận.
CREATE OR REPLACE FUNCTION public.og31_guard_offer_checkout() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, og_compat AS $$
DECLARE a public.offers; c public.conversations; o public.orders; p public.products;
BEGIN
  IF NEW.accepted_offer_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO STRICT a FROM public.offers WHERE offer_id=NEW.accepted_offer_id FOR UPDATE;
  SELECT * INTO STRICT c FROM public.conversations WHERE conversation_id=a.conversation_id;
  SELECT * INTO STRICT o FROM public.orders WHERE order_id=NEW.order_id;
  IF a.status<>'ACCEPTED' OR c.buyer_id<>o.buyer_id OR c.seller_id<>o.seller_id OR c.product_id<>NEW.product_id
    OR a.offered_item_price<>NEW.agreed_price THEN RAISE EXCEPTION 'Offer price/party mismatch' USING ERRCODE='23514'; END IF;
  IF a.creation_command IS NOT NULL THEN
    SELECT * INTO STRICT p FROM public.products WHERE product_id=NEW.product_id;
    IF a.checkout_request IS NULL OR NEW.quantity<>1
      OR (CASE WHEN a.product_content_revision IS NOT NULL THEN a.product_content_revision<>p.content_revision
               ELSE a.product_version<>p.version END)
      OR a.product_revision_id IS DISTINCT FROM p.public_revision_id THEN RAISE EXCEPTION 'Offer checkout source invalid' USING ERRCODE='23514'; END IF;
  END IF; RETURN NEW;
END; $$;

-- 6. Tối đa một giá ACCEPTED chưa dùng mỗi hội thoại: giữ giá mới nhất, các giá cũ hơn -> SUPERSEDED.
UPDATE public.offers o
SET status = 'SUPERSEDED', version = o.version + 1,
    closed_at = CURRENT_TIMESTAMP, closed_reason = 'SUPERSEDED_BY_ACCEPT'
WHERE o.record_type = 'offers'
  AND o.creation_command IS NOT NULL
  AND o.status = 'ACCEPTED'
  AND o.checkout_request IS NULL
  AND NOT EXISTS (SELECT 1 FROM og_compat.order_items i WHERE i.accepted_offer_id = o.offer_id)
  AND EXISTS (
      SELECT 1 FROM public.offers newer
      WHERE newer.record_type = 'offers' AND newer.conversation_id = o.conversation_id
        AND newer.status = 'ACCEPTED' AND newer.offer_id > o.offer_id
        AND newer.checkout_request IS NULL
        AND NOT EXISTS (SELECT 1 FROM og_compat.order_items i WHERE i.accepted_offer_id = newer.offer_id));

