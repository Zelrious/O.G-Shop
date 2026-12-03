# Session Handoff — O.G Shop (`2026-12-02`)

> Tài liệu bàn giao nhanh giúp phiên hội thoại mới nắm bắt tức thì toàn bộ ngữ cảnh, thành quả đã xác minh, quy tắc đã chốt và lộ trình kế tiếp mà không phải rà soát lại từ đầu.

---

## 1. Ảnh Chụp Trạng Thái Repository (Đã Xác Minh)

- **Workspace**: `D:\Khanh\Old but Gold\Source Code\O.G Shop`
- **Nhánh hiện tại**: `feat/bidirectional-user-block-v71` (tách từ `main` @ `6cb5469`)
- **Trạng thái Git**: **100 file đã sửa / tạo mới — CHƯA `git commit`, CHƯA `git push`, CHƯA tạo PR** (tuân thủ nghiêm quy tắc HITL Git).
- **Schema Flyway mới nhất**: `V71__bidirectional_user_blocks.sql` (`TASK-0129` và `TASK-0130` phát sinh **0** migration mới).
- **Google Sheet quản lý task**: `https://docs.google.com/spreadsheets/d/1NDpvEohZdoLV1OzMKAds4k2yZ6-pLdUgrg5R6GkWjF8/edit?usp=drivesdk`

---

## 2. Những Việc Đã Hoàn Thành Trên Working Tree Hiện Tại

| Task | Phạm vi | Trạng thái | Tài liệu chi tiết |
|---|---|---|---|
| **TASK-0128** | Chặn 2 chiều `User ↔ User` (`V71`), tách biệt hoàn toàn với Tố cáo KTV, mở `/blocked` + nút Chặn trong khung chat cho cả Buyer & Seller, ẩn gian hàng công khai `404` khi bị chặn mức `PURCHASE`/`ALL`, viết tài liệu cập nhật yêu cầu cho Báo cáo Đồ án | `IMPLEMENTED` *(chờ chạy `BidirectionalUserBlockPostgresTest` trên PostgreSQL 17 test biệt lập / CI)* | [TASK-0128](active/TASK-0128-bidirectional-user-blocks-v71.md), [UC10_BIDIRECTIONAL_USER_BLOCK_UPDATE.md](../requirements/UC10_BIDIRECTIONAL_USER_BLOCK_UPDATE.md) |
| **TASK-0129** | **Gói 1 — Đợt 1A**: Dữ liệu thật cho `SellerDashboardPage` (`GET /api/v1/commerce/seller/dashboard-summary`), khiếu nại từ chối eKYC (`SellerVerificationPage` → `POST /api/v1/trustsafety/system-issues`), KTV Escrow Monitor (`GET /api/v1/admin/payments/escrows` + giải ngân `UC71` + quyết toán), và giao diện duyệt thưởng xu KPI Seller (`/ktv/seller-kpi`, `/admin/seller-kpi`, Row 63) | `VERIFIED` | [TASK-0129](active/TASK-0129-real-data-seller-escrow-kpi-ekyc-complaint.md) |
| **TASK-0130** | **Gói 1 — Đợt 1B**: Thay thế 100% `useManagementStore` & `alert(...)` bằng API/PostgreSQL thật (**0 migration mới**) cho toàn bộ 5 trang Admin còn lại (`UC66` KTV Accounts, `UC77` Audit Logs + CSV, `UC72`/`UC50` System Fees, `UC57`/`UC58` Broadcasts, `UC52` Alerts) và badge chưa đọc `AdminLayoutShell` | `VERIFIED` | [TASK-0130](active/TASK-0130-admin-console-real-apis.md) |

### Bằng chứng kiểm thử gần nhất (tính tới cuối `TASK-0130`)
- **Backend (`Set-Location backend; .\mvnw.cmd verify -o`)**:
  - `Tests run: 1640, Failures: 0, Errors: 0, Skipped: 461`
  - Đóng gói `jar` + `spring-boot:3.5.16:repackage` → **`BUILD SUCCESS`**
- **Frontend (`Set-Location frontend; npm run lint; npm run typecheck; npm run test; npm run build`)**:
  - `eslint . --max-warnings=0`: **PASS** (0 lỗi, 0 cảnh báo)
  - `tsc -b --pretty false`: **PASS** (0 lỗi)
  - `vitest run`: **71 passed | 2 skipped (73 files), 349 passed | 5 skipped (354 tests)**
  - `tsc -b && vite build`: **PASS**
- **Tài liệu (`powershell -ExecutionPolicy Bypass -File scripts/quality/validate-docs.ps1`)**: **PASS** (`9 core documents and 8 module documents`).

---

## 3. Chỉ Đạo & Quy Tắc Đã Chốt Của Chủ Dự Án

1. **Tạm hoãn phần AI và tài liệu nghiên cứu**:
   - Không triển khai AI kiểm duyệt ảnh/video bài đăng (`UC16` / Row 69 / Row 79) lúc này; tạm để sau phần nghiên cứu tài liệu.
   - Ưu tiên hoàn thiện toàn bộ tính năng thật cần thiết trên hệ thống trước.
2. **Quy tắc Git HITL & Authorship (bắt buộc tuyệt đối)**:
   - Không tự ý chạy `git commit`, `git push`, `gh pr create/edit` khi chưa có yêu cầu rõ ràng từ người dùng.
   - Khi được yêu cầu commit: dùng chuẩn Conventional Commits, tác giả duy nhất `Zelrious <huynhlongbaokhanh@gmail.com>`, **tuyệt đối không** thêm `Co-Authored-By` hay bất kỳ trailer AI nào.
3. **Approval Gate (`AGENTS.md` + `.agents/rules/approval-and-reporting.md`)**:
   - Trước khi chỉnh sửa code, cấu hình, DB hay tài liệu mới: bắt buộc trình bày đề xuất đầy đủ (lý do, phạm vi, file, đầu ra, kế hoạch kiểm thử, ưu/nhược điểm, giải thích thiết kế trọng tâm) và **chờ xác nhận rõ ràng** rồi mới làm.
4. **Tránh chồng chéo với phần việc của Khang trên Google Sheet**:
   - Các dòng đang gắn với Khang: **Row 53, 54, 55, 57, 62, 70, 71, 81, 84** (không tự ý sửa đè nếu không có chỉ đạo).

---

## 4. Các Hạng Mục Còn Lại (Đã Rà Soát Sẵn Để Chọn Làm Tiếp)

### A. Đóng gói Git hiện tại *(khuyến nghị làm trước khi mở gói mới)*
- Review diff và (khi người dùng ra lệnh) chia commit gọn trên nhánh `feat/bidirectional-user-block-v71` theo 3 mốc: `TASK-0128`, `TASK-0129`, `TASK-0130`.

### B. Dọn sạch 3 tham chiếu `useManagementStore` cuối cùng ở phía KTV *(phạm vi nhỏ)*
- Hiện toàn bộ Seller & Admin Console đã sạch `useManagementStore` (0 tham chiếu). Chỉ còn đúng 3 file phía KTV:
  1. `frontend/src/shared/layout/KtvLayoutShell.tsx` (dòng 8, 16): badge đếm sidebar KTV đang đọc `complaints`, `kycList`, `disputes` từ mock store.
  2. `frontend/src/pages/ktv/KtvDisputesPage.tsx` (dòng 14, 75): đã gọi API thật, nhưng còn biến fallback `mockDisputes`, `mockResolveDispute`.
  3. `frontend/src/pages/ktv/KtvKycPage.tsx` (dòng 4, 31): đã gọi API thật, nhưng còn biến fallback `mockKycList`, `mockApprove`, `mockReject`.

### C. Gói 2 — Hoàn Thiện Tính Năng Khách Hàng Còn Thiếu
1. **`UC09` — Bật / tắt xác thực hai lớp (2FA Email)**:
   - `AuthFlowService` đã thực thi kiểm tra `user_security_settings.email_2fa_enabled` lúc đăng nhập (`LOGIN_EMAIL_2FA`).
   - Còn thiếu: API bật/tắt 2FA trong `ProfileController` (kèm xác thực Quick Face Auth / Email OTP) và giao diện bật/tắt 2FA trong `frontend/src/features/profile/components/SecurityTab.tsx`.
2. **`UC23` & `UC36` — Giỏ hàng lưu theo User trong DB & cảnh báo món hàng hết / bị chặn**:
   - `frontend/src/shared/context/CartContext.tsx` đang lưu hoàn toàn trong `localStorage` (`og_cart_items`), không tách theo `userId` (đổi tài khoản vẫn dính giỏ cũ), chưa đồng bộ với bảng `carts` / `cart_items` đã có trong DB và chưa cảnh báo `UC36` khi sản phẩm `SOLD` / `RESERVED` hoặc bị chặn 2 chiều.
3. **`UC14` — Gợi ý sản phẩm (Rule-based, không dùng AI)**:
   - `frontend/src/pages/HomePage.tsx` hiện chỉ gọi `marketplaceApi.getProducts` thông thường; cần bổ sung endpoint + khối "Gợi ý cho bạn" / "Sản phẩm tương tự" dựa trên `interaction_events` (lịch sử xem/tìm kiếm) và cùng danh mục / khoảng giá.

### D. Gói 3 — Kiểm Thử PostgreSQL `V71`, E2E Toàn Luồng & Cloud DB
- Chạy `BidirectionalUserBlockPostgresTest` (`V71`) trên PostgreSQL 17 test biệt lập (`OGSHOP_TEST_DB_URL`, `OGSHOP_TEST_DB_ISOLATED=true`, `OGSHOP_TEST_ENABLE_FLYWAY=true`) hoặc qua Backend CI sau khi push PR.
- Kiểm thử E2E toàn luồng UI + PostgreSQL (`Row 80`, `Row 83`).
- Rà soát bảo mật endpoint, đồng bộ Flyway `V1–V71` lên Cloud DB và chốt kịch bản Demo (`Row 82`).

---

## 5. Lưu Ý Kỹ Thuật & Môi Trường Windows Quan Trọng

- **Spring Security fail-closed**: `backend/src/main/java/com/oldbutgold/shop/shared/config/SecurityConfig.java` kết thúc bằng `.anyRequest().denyAll()`. Mọi route mới bắt buộc phải khai báo matcher trong `SecurityConfig.java` ngoài `@PreAuthorize`.
- **Chạy kiểm thử tuần tự**: Không chạy Maven (`mvnw`) và Vitest song song trên máy Windows này (dễ nghẽn CPU gây timeout giả ở Vitest).
- **Công cụ PowerShell**: Máy này không có sẵn `rg` và `head`; dùng `git grep` và PowerShell `Select-Object -First N`.
- **Quy ước Frontend**:
  - `AlertType` chỉ gồm `'info' | 'success' | 'warning' | 'danger'` (không có `'error'`).
  - `PageResponse<T>` dùng `.items` (không dùng `.content`).
  - React Compiler ESLint cấm gọi `Date.now()` trực tiếp trong component/callback — đặt helper ở module scope.
- **Ràng buộc PostgreSQL `V16`/`V22` cần nhớ**:
  - `og_compat.listing_fee_policies` có trigger bất biến `og_guard_fee_policy()` (cấm sửa/xóa bản ghi lịch sử, chỉ đóng `effective_until > clock_timestamp()` và chèn chính sách nối tiếp).
  - `og_compat.system_fee_policies` chỉ cho phép `status IN ('DRAFT', 'ACTIVE', 'RETIRED')`.
  - `og_compat.notification_dispatches.event_id` trỏ FK sang `public.outbox_events(event_id)`.

---

## 6. Thứ Tự Đọc Nhanh Khi Mở Phiên Mới (`AGENTS.md` Mandatory Session Start)

1. `docs/progress/SESSION_HANDOFF_2026-12-02.md` *(file này)*
2. `docs/progress/STATUS.md`
3. `docs/modules/INDEX.md`
4. `docs/progress/BACKLOG.md`
5. Chỉ đọc thêm module doc (`docs/modules/<module>.md`) và active task (`TASK-0128`/`0129`/`0130`) liên quan trực tiếp tới phần việc người dùng chọn tiếp theo.
