# TASK-0156: UC15 — Đăng tin bán nhiều món (số lượng)

- Trạng thái: DONE (chưa commit, nhánh `feat/uc15-listing-quantity` tạo từ TASK-0157, 2026-12-15)
- Ngày: 2026-12-15
- Nhánh: `feat/uc15-listing-quantity` (trên `feat/uc82-cancellation-remaining` = TASK-0157)
- Nguồn: rà soát 83 UC ngày 2026-12-15 (UC15 còn thiếu số lượng); chủ dự án duyệt kế hoạch.

## Quyết định của chủ dự án (2026-12-15)

1. **Tin mới bán theo nhiều món**: mọi tin tạo mới dùng mô hình bộ đếm (`workflow_model = 'UC83'`): bán từng phần, còn mở bán tới khi hết, mua được qua giỏ hàng. Tin cũ (`LEGACY_V14`) giữ nguyên, chỉ bán 1 món.
2. **Giá mỗi món; giá thỏa thuận mua đúng 1 món**: giá niêm yết là giá mỗi món. Đặt theo giá trả giá (UC19) luôn mua đúng 1 món, cả ở Mua ngay lẫn giỏ hàng.
3. **Đổi số lượng qua sửa tin + duyệt lại**: tăng số lượng thu phần phí bổ sung (UC72); giảm không hoàn phí; không giảm dưới số đã bán + đang giữ + chờ kiểm tra.
4. **Hồ sơ Người bán lập từ eKYC đã duyệt + bù cho Người bán cũ**: DB bắt buộc hồ sơ Người bán (`seller_profiles`) đã duyệt để mở bán tin nhiều món và để giữ hàng. Giữ nguyên các chốt DB, không nới.

## Thiết kế

- **V78** (`V78__manual_review_multi_quantity_listings.sql`): chốt mở bán `og70_row_products_og_guard_listing_activation` nhận phiên bản tin `provenance` `UC83` hoặc `MANUAL_V27` (duyệt tay của KTV). Không đổi dữ liệu. Các chốt còn lại giữ nguyên (giá, số lượng, `return_allowed`, `delivery_options` trùng phiên bản công khai, phí đã đóng, hồ sơ Người bán đã duyệt, vai trò SELLER).
- **Hồ sơ Người bán** (`SellerProfileApprovalRepository.ensureApproved`): nếu đủ eKYC VERIFIED còn hạn + địa chỉ lấy hàng + tài khoản ngân hàng thì lập/cập nhật `seller_profiles` (PENDING_REVIEW → quyết định APPROVED với người duyệt là KTV đã duyệt eKYC, lý do "Theo quyết định duyệt eKYC #…"). Thiếu gì thì trả danh sách thiếu, không ghi gì. Khóa `users` rồi `seller_profiles` (FOR UPDATE). Gọi khi: KTV duyệt eKYC, Người bán lưu cài đặt gian hàng, gửi tin nhiều món, KTV duyệt tin nhiều món. Bù cho Người bán cũ chạy dần lúc dùng, không có migration sửa dữ liệu.
- **Catalog**: `CreateOrUpdateProductRequest.quantity` (1–999). `ProductEntity.useMultiQuantityModel` (tin mới), `changeQuantity` (khóa dòng FOR UPDATE; tin cũ ≠ 1 → 400; dưới số đã dùng → 409). `@DynamicUpdate` để lưu tin không ghi đè bộ đếm do trigger giữ. Phiên bản tin chụp thêm `return_allowed`, `delivery_options`.
- **Mua ngay**: `BuyNowRequest.quantity`, `GET /checkout/preview?quantity=`. Tiền hàng = giá mỗi món × số món; dòng đơn mang giá mỗi món; giữ hàng `inventory_reservations` đúng số món. Quá số còn lại → 409 "Chỉ còn N món có thể mua."; giá thỏa thuận + nhiều món → 400; tin cũ + nhiều món → 400. Fingerprint chống trùng tính cả số món.
- **Giỏ hàng**: dòng có giá thỏa thuận mà số lượng > 1 → vấn đề chặn `OFFER_SINGLE_ITEM` (xem trước) / 400 (đặt).
- **Frontend**: ô "Số lượng" trong form đăng tin (gợi ý phí tính trên tổng giá trị; tin cũ khóa ô; chặn giảm dưới số đã dùng), "Đã bán x/y" ở danh sách tin, "Còn X món" + chọn số món ở trang sản phẩm, trang thanh toán xem giá và đặt theo số món.

## Kiểm chứng

- Postgres `Uc15ListingQuantityPostgresTest` 5/5: Người bán cũ chưa có hồ sơ → gửi tin 3 món tự lập hồ sơ từ eKYC; phí 10% × 80.000 × 3 = 24.000; mua 2 món (bán một phần, vẫn mở bán), mua quá số còn → 409, mua món cuối → SOLD; thiếu ngân hàng chặn gửi tin, lưu cài đặt đủ thì lập hồ sơ; giảm dưới số đang giữ → 409, tăng 3 → 5 thì ẩn tin, duyệt lại, chỉ thu 16.000 chênh; tin cũ chỉ bán 1 món; 2 Người mua tranh món cuối chỉ 1 người giữ được.
- Unit: `CheckoutQuantityRuleTest`, `SellerProductServiceTest` (đổi sang tra cứu có khóa); toàn bộ unit backend 1887, 0 lỗi.
- Hồi quy Postgres: chạy cả 55 bộ. Ba bộ catalog (`ListingWorkflow` 13/13, `MultipleCategories` 3/3, `ProductModeration` 16/16) phải sửa fixture: Người bán trong test nay có eKYC + địa chỉ + ngân hàng (`SellerIdentityTestFixture`), ba ca kiểm hành vi tin cũ dùng tin `LEGACY_V14`. Hai bộ chat đạt khi dùng URL `127.0.0.1` đúng chốt an toàn (34/34, 37/37). `Uc60NotificationRouting` lỗi 1 ca khi chạy chung DB (hàng đợi thông báo tồn từ bộ khác), chạy trên DB mới 5/5. Các bộ còn lại 0 lỗi.
- Frontend: tsc, eslint sạch; `ListingQuantity.test.tsx` 3/3, `CheckoutQuantity.test.tsx` 2/2.

## Giới hạn đã biết

- DB giới hạn tham chiếu eKYC tối đa 3 tháng sau khi duyệt (`reference_expires_at <= verified_at + 3 months`, V15). Vì mọi tin mới đều là tin nhiều món, Người bán có eKYC quá 3 tháng sẽ **không đăng được tin mới nào** và Người mua không đặt được tin nhiều món của họ cho tới khi Người bán làm lại eKYC. Tin cũ (1 món) không bị ảnh hưởng. **Đã xử lý ở [TASK-0158](TASK-0158-seller-ekyc-expiry.md)**: chủ dự án chọn bắt buộc làm lại eKYC, áp cho mọi tin (cả tin cũ), có nhắc hạn và luồng làm lại.
- Thêm vào giỏ từ trang sản phẩm vẫn thêm 1 món; chỉnh số món trong giỏ như cũ.
- Chưa thử trên app thật / bản sao DB dev.
