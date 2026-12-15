-- DEVELOPMENT ONLY: eKYC giả lập (không có AI/KYC thật) cho Người bán mẫu ban@gmail.com của development_test_data.sql.
-- TASK-0158: Người bán phải có eKYC còn hạn (tối đa 3 tháng sau khi duyệt) mới đăng và bán được tin. Script tạo một hồ sơ
-- eKYC VERIFIED mới do KTV mẫu ktv@gmail.com duyệt khi Người bán chưa có eKYC còn hạn; chạy lại sau khi hết hạn để gia hạn.
-- Áp dụng cho schema hiện tại (og_compat, sau V22). Không ghi đè hồ sơ còn hạn; dừng nếu đang có hồ sơ làm dở.
-- Người bán mẫu không làm lại eKYC qua app được (mã CCCD giả lập không khớp CCCD thật): hãy chạy lại script này.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $fixture$
DECLARE
    v_seller_id BIGINT;
    v_ktv_id BIGINT;
    v_profile_id BIGINT;
    v_digest TEXT;
    v_asset_type TEXT;
BEGIN
    PERFORM pg_advisory_xact_lock(73939003);
    SELECT (new_values -> 'accounts' ->> 'seller')::BIGINT INTO v_seller_id FROM og_compat.audit_logs
    WHERE action = 'DEV_SEED_CREATED' AND request_id = 'og-shop-development-test-v1' ORDER BY log_id LIMIT 1;
    IF v_seller_id IS NULL OR NOT EXISTS (SELECT 1 FROM og_compat.users WHERE user_id = v_seller_id AND email = 'ban@gmail.com') THEN
        RAISE EXCEPTION 'Chỉ áp dụng cho Người bán mẫu do development_test_data.sql tạo (ban@gmail.com).';
    END IF;
    SELECT u.user_id INTO v_ktv_id FROM og_compat.users u
    WHERE u.email = 'ktv@gmail.com' AND og_has_role(u.user_id, 'KTV');
    IF v_ktv_id IS NULL THEN
        RAISE EXCEPTION 'Không tìm thấy KTV mẫu ktv@gmail.com có vai trò KTV.';
    END IF;
    IF EXISTS (SELECT 1 FROM og_compat.ekyc_profiles WHERE user_id = v_seller_id AND state = 'VERIFIED'
               AND reference_expires_at > clock_timestamp()) THEN
        RAISE NOTICE 'Người bán mẫu đã có eKYC còn hạn; giữ nguyên.';
        RETURN;
    END IF;
    IF EXISTS (SELECT 1 FROM og_compat.ekyc_profiles WHERE user_id = v_seller_id AND state IN ('DRAFT', 'IN_PROGRESS', 'PENDING')) THEN
        RAISE EXCEPTION 'Người bán mẫu đang có hồ sơ eKYC làm dở. Hãy xử lý trong app trước.';
    END IF;

    INSERT INTO og_compat.ekyc_profiles(user_id, revision_no)
    SELECT v_seller_id, COALESCE(max(revision_no), 0) + 1 FROM og_compat.ekyc_profiles WHERE user_id = v_seller_id
    RETURNING ekyc_profiles.profile_id INTO v_profile_id;
    v_digest := encode(sha256(convert_to('og-dev-seed-seller-ekyc:' || v_seller_id, 'UTF8')), 'hex');
    INSERT INTO public.identity_document_registry(document_digest, digest_key_version, user_id, first_profile_id, registered_at, record_type)
    VALUES (v_digest, 'TEST-HMAC', v_seller_id, v_profile_id, CURRENT_TIMESTAMP, 'identity_document_registry')
    ON CONFLICT (document_digest) DO NOTHING;
    FOREACH v_asset_type IN ARRAY ARRAY['CARD_FRONT', 'CARD_BACK', 'LIVE_FRAME', 'REFERENCE'] LOOP
        INSERT INTO og_compat.ekyc_private_assets(profile_id, asset_type, object_key, content_digest, expires_at)
        VALUES (v_profile_id, v_asset_type, 'private/dev-seed/' || gen_random_uuid(), v_digest, clock_timestamp() + INTERVAL '89 days');
    END LOOP;
    UPDATE og_compat.ekyc_profiles SET document_digest = v_digest, state = 'PENDING', submitted_at = clock_timestamp()
    WHERE ekyc_profiles.profile_id = v_profile_id;
    INSERT INTO og_compat.ekyc_decisions(profile_id, reviewed_by, outcome, command_key)
    VALUES (v_profile_id, v_ktv_id, 'VERIFIED', 'DEV-SEED-SELLER-EKYC:' || v_profile_id);
    RAISE NOTICE 'Người bán mẫu có eKYC giả lập VERIFIED (hồ sơ #%), hết hạn sau khoảng 89 ngày.', v_profile_id;
END;
$fixture$;
COMMIT;
