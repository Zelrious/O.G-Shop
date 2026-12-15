# TASK-0152: Sửa các lỗi mức Cao từ đợt tổng kiểm thử 2026-12-08

- Trạng thái: DONE — #3, #4, #16, #10 xong (commit `58bea5b`, PR #55); #11 tách thành TASK-0153
- Ngày: 2026-12-08
- Nhánh khi làm: `feat/chat-image-moderation` (`4e53d6b`); working tree còn thay đổi chưa commit của TASK-0151 và eKYC/avatar — task này không đụng các phần đó.
- Nguồn: báo cáo `output/qa-2026-12-08/BAO_CAO_TONG_KIEM_THU.md` (git-ignored).
- Đã duyệt (2026-12-08): sửa #3, #4, #16, #10 (hướng: ẩn tin chưa có phiên bản công khai). #11 tách task riêng.

## Phạm vi

| # | Lỗi | Cách sửa |
|---|---|---|
| 3 | Đổi mật khẩu sai mật khẩu hiện tại → 401 → frontend đăng xuất | Trả 400 với thông báo rõ |
| 4 | Xóa trống SĐT rồi đặt số mới không cần OTP (BR-UC05-02) | Đòi OTP khi số mới khác số cũ, kể cả số cũ trống |
| 16 | Bộ lọc “Đồ cổ” (VINTAGE) không tồn tại ở backend; thiếu POOR/FOR_PARTS | Đổi danh sách lọc theo enum backend |
| 10 | Tin ACTIVE chưa có `public_revision_id` hiện ở tìm kiếm/chi tiết/mua ngay nhưng giỏ hàng chặn | Mọi đường công khai đòi phiên bản công khai |

## Kết quả

### Đã xong

- **#3** `ProfileService.changePassword`: sai mật khẩu hiện tại ném `IllegalArgumentException` → 400 `INVALID_INPUT` "Mật khẩu hiện tại không chính xác." (trước: `BadCredentialsException` → 401 → `authorizedFetch` coi là hết phiên và đăng xuất).
- **#4** `ProfileService.updateProfile`: `isPhoneChanging = !newPhone.isEmpty() && !currentPhone.equals(newPhone)` (bỏ điều kiện số cũ phải khác rỗng). Xóa số vẫn không cần OTP.
- **#16** `HomePage.tsx`, `AppHeader.tsx`: bỏ "Đồ cổ" (VINTAGE), thêm "Có hao mòn" (POOR) và "Lấy linh kiện" (FOR_PARTS); `CartPage.tsx` CONDITION_MAP theo enum backend.

File: `ProfileService.java`, `ProfileServiceTest.java` (+2 ca), `AuthFlowsPostgresTest.java`, `HomePage.tsx`, `AppHeader.tsx`, `CartPage.tsx`, `HomePageConditionFilter.test.tsx` (mới), `docs/modules/identity.md`.

Kiểm chứng:
- `ProfileServiceTest` 30/30; toàn bộ unit backend 1327 chạy / 0 lỗi; `AuthFlowsPostgresTest` đạt.
- Frontend: tsc, eslint sạch; vitest 436 đạt.
- App thật (2026-12-09, DB dev): sai mật khẩu cũ → 400, `GET /profile` sau đó vẫn 200 (không mất phiên); xóa số của `mua` → 200, đặt lại số không OTP → 400 "yêu cầu nhập mã OTP" (đã khôi phục số `0900000002` bằng SQL); trang chủ không còn "Đồ cổ", bấm "Có hao mòn" gửi `condition=POOR` → 200.

### #10 — xong (hướng b, duyệt lại 2026-12-09)

Lần đầu làm theo hướng "ẩn tin" thì hỏng 30 ca Postgres, nên đã hoàn tác và xin duyệt lại; chủ dự án chọn hướng (b): ẩn tin + sửa fixture + bỏ hợp đồng mua ngay tin legacy chưa có phiên bản.

- Code: `ProductEntity.isPubliclyListed()` (ACTIVE + chưa xóa + có `public_revision_id`) dùng ở `CatalogService` (tìm kiếm, chi tiết), `DefaultCatalogCommerceFacade` (`getActiveProduct`, `getProductForCheckoutLock` → 409 "Tin này chưa được mở bán công khai nên chưa thể đặt mua."), `BuyerRecommendationService`, `SemanticRecommendationSupport`, `PublicSellerProfileRepository`.
- Test: helper mới `shared/testsupport/PublicRevisionTestFixture.publish(jdbc, productId)` đi đủ chuỗi phiên bản UC83 → nộp duyệt → KTV duyệt → đánh giá phí → thu phí nếu có, giữ nguyên `created_at`/`updated_at`. Gắn vào hàm tạo tin của Uc14BuyerRecommendations (kể cả 205 tin tạo hàng loạt), Uc14RecommendationEvents, Uc14SemanticRecommendations, CheckoutIdempotency, LegacyCheckoutPersistence, Uc36CartUnavailableNotifications, BidirectionalUserBlock. Ca mới `buyNowRejectsListingWithoutPublicRevision` (409, không tạo đơn, tin vẫn ACTIVE). Unit: `CatalogServiceTest` thêm ca ẩn chi tiết; fixture unit có `publicRevisionId`.
- Kiểm chứng: 7 bộ Postgres từng hỏng nay đạt hết (Uc14Buyer 11/11, Events 4/4, Semantic 5/5, CheckoutIdempotency 7/7, Legacy 8/8, Uc36 10/10, Block 3/3). Chạy toàn bộ backend: 194 lỗi ở 20 bộ chạy sau cùng, do phiên UC82 song song ghi `V77__seller_accept_deadline.sql` vào cùng thư mục giữa chừng (Flyway sai checksum V77); chạy lại 20 bộ đó trên DB sạch → tổng 1858 chạy / 0 lỗi / 276 bỏ qua (có lẫn code đang làm dở của phiên UC82). Uc14Buyer chậm hơn (51 s → 140 s) do tạo 205 phiên bản.
- App thật (DB dev, tắt Flyway để không áp V77 của phiên kia; DB vẫn V76): tìm kiếm 46 → 32 tin, không còn 14 tin `[TEST P…]`; chi tiết P01 → 404; gợi ý không chứa tin ẩn; mua ngay P01 → 409 "Tin này chưa được mở bán công khai…", không tạo đơn; thêm giỏ P01 → 409 như trước.
- Dữ liệu dev: 14 tin `[TEST P01…P20]` (LEGACY_V14) không còn công khai cho tới khi được gửi duyệt lại.
- Tài liệu: `docs/modules/catalog.md`, `docs/api/CATALOG_API.md`.

### #11 — tách task riêng (TASK-0153, phiên riêng)

Hủy đơn đã thanh toán kèm hoàn tiền (UC82) chưa có trong code; `seller_accept_due_at` được ghi nhưng không job nào đọc.
