-- TASK-0156 (UC15 số lượng): tin đăng mới dùng mô hình nhiều món (workflow_model = 'UC83')
-- nhưng vẫn qua duyệt tay (bản duyệt MANUAL_V27, xem V27). V27 đã cho bản duyệt tay đi qua
-- phần tính phí và quyết định duyệt; ở đây chỉ nới thêm chốt mở bán: tin UC83 được ACTIVE khi
-- bản công khai là bản duyệt tay. Các điều kiện khác giữ nguyên: bản hiện hành = bản công khai,
-- giá và số lượng khớp bản duyệt, lựa chọn trả hàng và phương thức giao khớp, phí đã xác nhận,
-- hồ sơ Người bán đã được KTV duyệt và có quyền SELLER. Không đổi dữ liệu tin cũ.
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '120s';
SELECT pg_advisory_xact_lock(700048);

DO $migration$
DECLARE definition text;
BEGIN
    definition:=pg_get_functiondef('public.og70_row_products_og_guard_listing_activation(jsonb,jsonb,text,text,integer,text[])'::regprocedure);
    IF strpos(definition, 'r.provenance=''UC83''')=0 THEN RAISE EXCEPTION 'Unexpected listing activation adapter'; END IF;
    EXECUTE replace(definition, 'r.provenance=''UC83''', 'r.provenance IN (''UC83'',''MANUAL_V27'')');
END;
$migration$;
