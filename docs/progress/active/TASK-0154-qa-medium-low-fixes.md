# TASK-0154: Sửa nhóm A (lỗi mức TB/Thấp) từ đợt tổng kiểm thử 2026-12-08

- Trạng thái: DONE — commit `62d2bd0` trên nhánh `fix/qa-round-2026-12-08` (TASK-0152 là `58bea5b` ngay trước), PR #55
- Ngày: 2026-12-14
- Nhánh khi làm: `feat/chat-image-moderation` (cây làm việc còn thay đổi chưa commit của TASK-0151/0152/0153).
- Nguồn: `output/qa-2026-12-08/BAO_CAO_TONG_KIEM_THU.md` (git-ignored).
- Đã duyệt (2026-12-14): nhóm A — #1, #2, #5, #6, #13, #14, #15 và chặn KTV/Admin gọi API người bán. Duyệt tiếp (cùng ngày): escape LIKE ở các ô tìm kiếm còn lại.
- Không làm (chờ chốt): #8 tin hết hàng, #9 số lượng tin, #12 đề nghị giá vượt giá niêm yết. #7 đã có sẵn (giới hạn size 1–48, page âm → 0).

## Phạm vi

| # | Lỗi | Cách sửa |
|---|---|---|
| 1 | Sai mật khẩu đăng nhập báo "Phiên đăng nhập không hợp lệ." | Lỗi riêng `InvalidLoginCredentialsException` → "Email hoặc mật khẩu không đúng." (BR-UC03-01) |
| 2 | Regex SĐT `[3\|5\|7\|8\|9]` nhận dấu `\|` | `[35789]` |
| 5 | Kiểm tra SĐT khả dụng nhận `abc` | Kiểm định dạng trước |
| 6 | Tìm kiếm `%`/`_` khớp mọi tin | Escape ký tự đại diện LIKE |
| 13 | Giá lẻ trong đề nghị giá báo lỗi tiếng Anh | Message tiếng Việt cho `@Digits` |
| 14 | CSV dùng `form-data`; `cutoffAt` tương lai được nhận | `ContentDisposition.attachment()`; 400 khi cutoff ở tương lai |
| 15 | Trang chủ ghi "48h kiểm tra hàng" | "3 ngày" theo BR-UC62-02 |
| — | KTV/Admin gọi được `/commerce/seller/**` | Chỉ BUYER/SELLER (xem điều chỉnh bên dưới) |

## Kết quả

### Điều chỉnh so với đề xuất (đã ghi rõ lý do)

- **Chặn API người bán:** đề xuất là "chỉ SELLER", làm thực tế là `hasAnyRole("BUYER","SELLER")`. Lý do: role đọc từ claim `roles` trong JWT (sống 2 giờ), người bán vừa được KTV duyệt sẽ bị 403 tới khi token làm mới. KTV/Admin vẫn bị chặn (mục tiêu của lỗi); người mua chưa là người bán chỉ thấy dữ liệu rỗng vì service lọc theo `sellerId`.
- **cutoffAt tương lai:** chặn khi muộn hơn hiện tại quá 5 phút, không chặn tuyệt đối, vì các test Postgres hiện có cố ý dùng hiện tại + 60–120 giây để bù lệch đồng hồ app/DB.

### File

- Backend main: `identity/application/InvalidLoginCredentialsException.java` (mới), `AuthService.java`, `shared/api/ApiExceptionHandler.java`, `identity/api/ProfileDtos.java`, `identity/application/ProfileService.java`, `catalog/application/CatalogService.java`, `communication/api/ChatDtos.java`, `platform/application/AdminDashboardService.java`, `platform/api/AdminDashboardController.java`, `shared/config/SecurityConfig.java`.
- Frontend: `pages/HomePage.tsx`.
- Test: `shared/api/ApiExceptionHandlerAuthMessageTest.java` (mới), `catalog/application/CatalogSearchLikeEscapeTest.java` (mới), `shared/config/Task0154ValidationTest.java` (mới), `shared/config/Task0154EndpointSecurityTest.java` (mới), `AuthServiceTest.java` (+1 ca, ca sai mật khẩu kiểm lớp lỗi mới), `ProfileServiceTest.java` (+1), `AdminDashboardServiceTest.java` (+1), `MultipleCategoriesPostgresTest.java` (+1), `Pr2AdminReportsPostgresTest.java` (ca kỳ 2029 dùng cutoff mặc định + kiểm cutoff 2029 bị từ chối).
- Tài liệu: `docs/api/CATALOG_API.md`, `docs/modules/{identity,catalog,platform,commerce}.md`.

Lưu ý: `ApiExceptionHandler`, `ProfileService`, `ProfileServiceTest`, `CatalogService` đã có thay đổi chưa commit của TASK-0152 trước đó; khi tách commit cần chọn từng hunk.

### Kiểm chứng (2026-12-14)

- Test nhắm mục tiêu: ApiExceptionHandlerAuthMessage 2/2, AuthService 10/10, ProfileService 31/31, AdminDashboardService 6/6, CatalogSearchLikeEscape 1/1, CatalogService 11/11, Task0154Validation 2/2, Task0154EndpointSecurity 3/3, AdminConsoleEndpointsSecurity 3/3.
- Toàn bộ unit backend: 1894 chạy / 0 lỗi / 588 bỏ qua — BUILD SUCCESS.
- Postgres (container tạm `pgvector:pg17` cổng 55499, đã xóa sau khi chạy): MultipleCategories 3/3 (ca mới: `query` + `%` và `Category_test` trả 0), Pr2AdminReports 6/6 (sau khi sửa ca 2029).
- `AuthFlowsPostgresTest` 18/19, `EmailRegistrationPostgresTest` 11/12: ca hỏng duy nhất mỗi bộ là ca đếm số bảng sau migration (mong 48/49, thực tế 65/66) — lỗi cũ do test chưa cập nhật theo các migration sau V26, không liên quan task này; hai bộ chỉ chạy khi có `OGSHOP_EXPANSION_TEST_DB_URL` (CI không đặt). Các ca đăng nhập đạt.
- Frontend: tsc sạch, eslint `HomePage.tsx` sạch, vitest `src/pages` 118 đạt / 3 bỏ qua.
- Chưa thử trên app thật.

### Đợt 2 — escape LIKE ở các ô tìm kiếm còn lại

- Helper dùng chung `shared/persistence/SqlLikePatterns.escape` (thoát `\`, `%`, `_`; giữ null). `CatalogService` chuyển sang dùng helper này (bỏ hàm riêng `escapeLikePattern`; test cũ `CatalogSearchLikeEscapeTest` thay bằng `SqlLikePatternsTest`).
- Áp vào: `ChatRepository.list/count/searchBuyers` (với `searchBuyers` chỉ escape vế `ILIKE`, vế so `user_id::text` giữ nguyên), `ChatModerationRepository.appendFilters`, `AccountManagementRepository.search/count`, `DefaultVoucherIdentityFacade.search`, `KtvEscrowRepository.findAllEscrowOrders` (phát hiện thêm khi rà). SQL không đổi vì PostgreSQL mặc định dùng `\` làm ký tự thoát.
- Rà toàn bộ `LIKE`/`ILIKE` còn lại: `AdminKtvRepository` đã escape sẵn; `ChatRepository` dòng `context_snippet LIKE ?` (giá trị UUID nội bộ) và `AuthFlowRepository` (hằng tiền tố) không nhận từ khóa người dùng.
- Kiểm chứng: `SqlLikePatternsTest` 1/1; `ChatOfferPostgresTest` ca mới `conversationSearchTreatsLikeWildcardsLiterally` đạt (`q=""` > 0, `q="%"`/`"_"` = 0); `MultipleCategoriesPostgresTest` 3/3; toàn bộ unit backend 1896 chạy / 0 lỗi / 590 bỏ qua.
- **Phát hiện (đã sửa ở đợt 3):** `ChatOfferPostgresTest` có 11 ca khác hỏng với "Tin này chưa được mở bán công khai…" — fixture tạo tin không có `public_revision_id`, bị chặn bởi thay đổi #10 của TASK-0152 (bộ này cần `OGSHOP_CHAT_TEST_DB_URL` nên đợt đó chưa chạy). Chưa sửa. Các bộ khác cũng chưa dùng `PublicRevisionTestFixture` và có mua hàng, cần chạy lại để xác nhận: Pr1MultiItemCartCheckout, Uc23PersistentCartSync, Uc37AddUnavailable, Vouchers, Pr3KtvEscrowMonitor, DatabaseExpansion.

### Đợt 3 — sửa fixture test sau TASK-0152 #10 (duyệt 2026-12-14)

- `ChatOfferPostgresTest`: fixture gọi `PublicRevisionTestFixture.publish` **trong** `TransactionTemplate` tạo tin (gọi ngoài giao dịch thì trigger DB báo "Approval must assess listing fee" vì quyết định duyệt và đánh giá phí phải cùng giao dịch).
- `VouchersPostgresTest`: fixture tin gọi `publish`; 5 lệnh `BuyNowRequest` thêm `commandKey` ("VOUCHER-"+UUID) — lỗi cũ hơn, bắt buộc từ commit UC83 `393a54e`, không do task này.
- Kiểm chứng (Postgres tạm, đã xóa): ChatOffer 37/37, Vouchers 13/13; các bộ có mua hàng/tạo tin chưa dùng fixture đều đạt không cần sửa: Pr1MultiItemCartCheckout 12/12, Uc23PersistentCartSync 6/6, Uc37AddUnavailable 12/12, Pr3KtvEscrowMonitor 7/7, Row63 3/3, ChatImageScan 7/7, AccountGovernance 17/17, Uc60 5/5, Uc52 8/8, Uc47 4/4, Uc56 10/10.
- `DatabaseExpansionPostgresTest` 31/34: 3 ca hỏng do test cũ theo thời migration (đếm 36 so với 77 migration, dấu vân tay `case_evidence`, `rewardLedgerSerializesDeductions` không còn ném lỗi) — cùng loại với ca đếm bảng của AuthFlows/EmailRegistration, không liên quan #10; chưa sửa.

### Đợt 4 — cập nhật 5 ca test theo thời migration (duyệt 2026-12-14)

- Bỏ số đếm cứng (lỗi thời mỗi khi thêm migration), thay bằng bất biến:
  - `AuthFlowsPostgresTest.migrationPreservesV25AndCleanDatabaseMatchesUpgradedSchema` (đổi tên từ `...Reaches26With48Tables`): DB migrate sạch có cùng tập bảng với DB nâng cấp từ V25.
  - `EmailRegistrationPostgresTest.upgradePreservesLegacyAccountAndShortPasswordLogin`: tạo DB sạch tạm, so tập bảng với DB nâng cấp từ V24 (thay cho 48).
  - `DatabaseExpansionPostgresTest.cleanMigrationsValidate`: không còn migration chờ, phiên bản hiện tại = migration mới nhất, không có lượt migrate lỗi (thay cho "V36, 48 bảng").
  - `populatedV21Upgrade...`: tập bảng sau nâng cấp bằng DB migrate sạch (thay cho 48); danh sách cột được thêm sau V21 bổ sung `case_evidence.request_id` (V46), `checkout_groups.reward_policy_id` (V51), `orders.points_shipping_discount_amount` (V58), `reward_ledger.expires_at` (V48), `seller_profiles.allow_public_avatar` (V60). Đã dò toàn bộ: không cột V21 nào bị mất.
- `rewardLedgerSerializesDeductions`: ca cũ mong `DELETE FROM reward_ledger` (view `og_compat`) ném lỗi; nay view trả 0 dòng, không xóa gì. Đã thử trực tiếp: bảng gốc `public.reward_ledger` vẫn chặn xóa và sửa ("reward_ledger is append-only"), sổ và số dư không đổi — **không phải lỗ hổng**. Ca được viết lại: xóa qua view = 0 dòng, xóa/sửa bảng gốc bị chặn, số dòng và số dư giữ nguyên.
- Kiểm chứng (Postgres tạm, đã xóa): DatabaseExpansion 34/34, AuthFlows 19/19, EmailRegistration 12/12.
- Tiêu đề cột CSV nhật ký Admin không dấu.
- Nhóm B (#8, #9, #12) chờ chủ dự án chốt.

### Đợt 5 — review PR #55 (2026-12-15)

- CI `verify` đỏ ở `ReturnCaseServicePostgresTest.reportFourCasesAndLegacyUsesFinalDecisionsAndOneCutoff`: ca dùng `cutoff = now + 3600s`, nay bị `CUTOFF_CLOCK_SKEW` (5 phút) từ chối. Đổi thành `now + 240s`: vẫn là một mốc chung cho báo cáo, CSV và bản có dữ liệu cũ, vẫn sau mọi dữ liệu ca tạo. Rà toàn bộ test: không còn ca nào truyền `cutoffAt` vượt 5 phút.
- Link hỏng tới file task: thêm `TASK-0152` và `TASK-0154` vào repo bằng `git add -f` (theo tiền lệ TASK-0150).
