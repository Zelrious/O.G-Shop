# TASK-0158: Người bán hết hạn eKYC — tạm ngưng bán, nhắc hạn, làm lại

- Trạng thái: DONE (chưa commit; cùng nhánh `feat/uc15-listing-quantity`, trên TASK-0156, 2026-12-15)
- Ngày: 2026-12-15
- Nguồn: giới hạn eKYC 3 tháng phát hiện ở TASK-0156; chủ dự án chọn "hướng 1: bắt buộc làm lại eKYC" và duyệt kế hoạch.

## Quyết định của chủ dự án (2026-12-15)

1. **Một luật cho mọi tin**: Người bán phải có eKYC còn hiệu lực mới đăng và bán được tin, áp cho cả tin cũ (1 món, `LEGACY_V14`) lẫn tin nhiều món. Rủi ro an toàn cho Người mua nằm ở danh tính Người bán, không ở số lượng món. Sửa dữ liệu mẫu để Người bán mẫu có eKYC còn hạn.
2. **Làm lại khi đã hết hạn**: được làm lại đầy đủ (CCCD + khuôn mặt + KTV duyệt) mà không cần quét khuôn mặt nhanh (vì không còn ảnh mẫu còn hạn), nhưng **chỉ với đúng số CCCD đã đăng ký** cho tài khoản. Đổi sang CCCD khác vẫn phải quét khuôn mặt nhanh khi eKYC còn hạn; đã hết hạn thì liên hệ hỗ trợ.
3. Theo đề xuất được duyệt: hết hạn thì tin **tự ẩn** khỏi chợ và **tự hiện lại** sau khi KTV duyệt eKYC mới (không đổi trạng thái tin); nhắc trước **14 ngày**, **3 ngày** và khi **đã hết hạn**; giữ hạn tối đa 3 tháng của V15, không thêm migration.

## Thiết kế

- **Kiểm hiệu lực** (`identity/infrastructure/persistence/SellerEkycValidityRepository`): eKYC còn hiệu lực = có hồ sơ `VERIFIED` với `reference_expires_at > clock_timestamp()`. Facade `IdentityCatalogFacade.isSellerEkycSuspended` / `findSuspendedSellerIds` (đặt tên phủ định để mock mặc định "không tạm ngưng").
- **Chặn bán**:
  - Gửi duyệt tin, mở bán lại tin, đóng phí đăng tin (`SellerProductService`, `ListingWorkflowService.payMock`) → 409 `EKYC_EXPIRED_SELLER_MESSAGE`; KTV duyệt tin của Người bán hết hạn → 409, không ghi quyết định.
  - Mua ngay và đặt từ giỏ (`IdentityCommerceFacade.requirePurchaseAllowed`) → 409 mã `SELLER_EKYC_EXPIRED`; xem trước giỏ hiện vấn đề chặn tương ứng.
- **Ẩn khỏi chợ**: tìm kiếm (`CatalogService.searchProductsMulti`), gợi ý (`BuyerRecommendationService`, cá nhân hóa và tương tự), trang công khai của Người bán (`PublicSellerProfileService.getPublicProducts` trả trang rỗng). Trang chi tiết vẫn mở được qua liên kết cũ, trả `sellerSuspended = true`; giao diện báo "Người bán đang tạm ngưng bán…" và khóa nút giỏ/mua.
- **Nhắc hạn** (`EkycExpiryReminderService` + `EkycExpiryReminderScheduler`, mỗi giờ, tắt bằng `EKYC_EXPIRY_REMINDER_ENABLED=false`): quét Người bán có hồ sơ VERIFIED mới nhất hết hạn trong [−30 ngày, +14 ngày). Thông báo `EKYC_EXPIRING` (mốc 14 và 3 ngày) và `EKYC_EXPIRED`, mỗi mốc một lần nhờ khóa sự kiện `ekyc-expiring-14:<hồ sơ>`, `ekyc-expiring-3:<hồ sơ>`, `ekyc-expired:<hồ sơ>`. Bấm thông báo mở trang eKYC.
- **Làm lại** (`EkycWorkflowService`): `GET /ekyc/status` thêm `referenceExpiresAt`, `referenceExpired`. Đã hết hạn thì `startOrResume` mở hồ sơ mới không cần xác thực nhanh; `submitVerification` so mã băm CCCD với hồ sơ VERIFIED gần nhất, khác thì 400. KTV duyệt xong là tin hiện lại.
- **Frontend**: khung `EkycExpiryNotice` (sắp hết hạn trong 14 ngày / đã hết hạn, nút "Làm lại eKYC") ở trang eKYC và trang "Tin đăng của tôi"; trang eKYC bỏ bước quét khuôn mặt nhanh khi đã hết hạn; thông báo `EKYC_EXPIRING`/`EKYC_EXPIRED` dẫn tới `/seller-verification`.
- **Dữ liệu mẫu**: `database/seed/set_test_seller_ekyc.sql` (chạy `load_test_data.ps1 -SellerEkyc`) cấp eKYC giả lập VERIFIED cho `ban@gmail.com`, do `ktv@gmail.com` duyệt, hạn khoảng 89 ngày; chạy lại khi hết hạn để gia hạn, còn hạn thì giữ nguyên. Lưu ý: `development_test_data.sql` hiện không nạp được trên schema mới (thiếu `system_fee_policies`, có từ trước, ngoài phạm vi task này).

## Kiểm chứng

- Postgres `SellerEkycExpiryPostgresTest` 3/3:
  - tin cũ 1 món: còn hạn thì hiện ở tìm kiếm/trang Người bán và mua được; hết hạn thì ẩn, chi tiết `sellerSuspended`, mua ngay 409 `SELLER_EKYC_EXPIRED`, không tạo đơn, gửi tin mới 409; làm lại được duyệt thì hiện lại và mua được;
  - nhắc 14 ngày / 3 ngày / đã hết hạn, chạy hai lần vẫn một thông báo mỗi mốc, không nhắc người chỉ là Người mua, đã làm lại thì không nhắc hồ sơ cũ;
  - làm lại: còn hạn thì đòi xác thực nhanh; hết hạn thì mở được hồ sơ mới (lần 2) không cần xác thực nhanh, CCCD khác bị từ chối, đúng CCCD qua bước kiểm CCCD.
- Fixture `PublicRevisionTestFixture.publish` cấp eKYC còn hạn cho Người bán (luật mới áp cho mọi tin đang bán); `SellerIdentityTestFixture.shiftEkycExpiry` dời hạn cho test.
- Script dữ liệu mẫu chạy trên DB tạm: tạo mới, chạy lại giữ nguyên, hết hạn thì gia hạn (hồ sơ lần 2).
- Frontend: tsc, eslint sạch; `EkycExpiryNotice.test.tsx` 3/3, `ProductDetailView.test.tsx` thêm 2 ca (tạm ngưng khóa nút; bình thường không báo).
- Hồi quy: xem mục "Hồi quy" bên dưới.

## Hồi quy

- Toàn bộ backend trên Postgres tạm (pgvector pg17, DB `_test` riêng): 1902 test, 2 lỗi, cả hai đã xử lý:
  - `PublicSellerProfileServiceTest` (unit, JDBC giả trả `null`): kiểm "tạm ngưng" ở trang công khai đổi sang `NOT EXISTS` để `null` không bị coi là tạm ngưng; chạy lại 7/7.
  - `Uc60NotificationRouting`: lỗi đã biết khi chạy chung DB (hàng đợi thông báo tồn từ bộ khác), chạy trên DB mới 5/5.
- Các bộ cần DB riêng chạy thêm: Vouchers 13/13, AuthFlows 17/17, EmailRegistration 12/12, DatabaseExpansion 34/34, AccountGovernance 17/17 (thêm eKYC còn hạn cho Người bán trong `setup()`, vì luật mới chặn mua từ Người bán chưa có eKYC).
- Unit backend sau sửa: 1890, 0 lỗi.
- Frontend: tsc, eslint sạch; vitest toàn bộ đạt (một ca chat quá thời gian khi máy đang chạy backend song song, chạy lại 23/23).
