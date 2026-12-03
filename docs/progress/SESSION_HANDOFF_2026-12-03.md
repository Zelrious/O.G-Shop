# Session Handoff — O.G Shop (`2026-12-03`)

> Ghi nhận tiến trình làm việc tính tới thời điểm chốt commit & mở PR trên nhánh `feat/k2-coins-checkout-uc28`.

---

## 1. Ảnh Chụp Trạng Thái Repository

- **Workspace**: `D:\Khanh\Old but Gold\Source Code\O.G Shop`
- **Nhánh hiện tại**: `feat/k2-coins-checkout-uc28` (tách sau `ed36906` — Gói K1)
- **Schema Flyway mới nhất**: `V71__bidirectional_user_blocks.sql` (`TASK-0132` và `TASK-0133` phát sinh **0** migration mới)

---

## 2. Hạng Mục Đã Hoàn Thành Trong Đợt Này

### A. Gói K2 (`TASK-0132` — `2026-12-02`)
- Mở tiêu xu runtime 100% (`UC22`), thưởng `+3.000 xu` đơn mua đầu (`BR-UC22-07`, `FirstPurchaseRewardRepository`), mở rộng `OrderDetailResponse` (`pointsDiscountAmount`, `receivedAt`, `inspectionVideoOption`, `returnAllowed`).
- Nâng cấp `CheckoutView.tsx`, `Uc83BuyerOrderPanel.tsx`, `BuyerOrderDetailView.tsx` cho tiêu xu O.G và đồng kiểm `UC28`.

### B. Tinh Gọn Admin Console, Component Dùng Chung & Redesign Seller Center (`TASK-0133` — `2026-12-03`)
1. **Quy định thiết kế giao diện (đã lưu vào `.agents/rules/frontend.md` và `frontend/AGENTS.md` — ignored local):**
   - Không lộ mã nội bộ (`UCxx`, `BR-UCxx-*`, `PO-xx`, tên bảng/cột DB) trên giao diện người dùng.
   - Bắt buộc dùng `<Select>` cho combobox và `<DateTimePicker>` cho chọn ngày/giờ (khóa trực quan logic `futureOnly`/`min`/`max`).
   - Tiết chế cỡ chữ & kích thước đối tượng (`36px` md / `32px` sm), tương thích 100% Light & Dark Mode qua `--og-color-*`.
   - Chỉ sử dụng icon dạng outline (`Icon.tsx`, `strokeWidth: 1.75–2`), tuyệt đối không dùng emoji thay cho icon UI.
2. **Component dùng chung:**
   - Tạo mới `DateTimePicker` (`date` & `datetime` 24h tiếng Việt, hỗ trợ `futureOnly`, `min`, `max`, kèm unit tests).
   - Bổ sung các icon outline (`eyeOff`, `pencil`, `moreHorizontal`, `trash`) vào `Icon.tsx`.
   - Bổ sung đầy đủ các biến thể màu `Badge` (`active`, `sold`, `reserved`, `hidden`, `draft`) đồng bộ Light & Dark Mode.
3. **Admin Console:**
   - `AdminDashboardPage`: KPI strip gọn nhẹ, 5 tab tách bạch, chống đè nhãn trục X trên biểu đồ SVG (`DashboardCharts.tsx` + `dashboardFormatters.ts`), sửa tương phản Dark Mode `BarList`, `keep-previous-data` chống giật khi lọc/chuyển tab, dùng `DateTimePicker` cho khoảng ngày tùy chỉnh.
   - `AdminSystemFeesPage`: gỡ Tab 2 phí giao dịch đơn hàng lỗi thời, bỏ sạch mã `UC/BR-UC`, dùng `DateTimePicker` khóa quá khứ, đồng bộ Dark Mode.
   - `SellerKpiRewardsPage`: sửa lỗi lệch textbox, sửa Dark Mode, tinh gọn thanh tiêu chí & hàng đợi; gỡ mục GHN chưa tích hợp khỏi `AdminLayoutShell`.
   - `AdminEscalatedCasesPage` & `Uc83SettlementConfirmPanel`: sửa Dark Mode, thay `<select>` bằng `<Select>`, gỡ chuỗi `UC83` khỏi UI.
4. **Seller Center — Quản lý tin đăng (`SellerListingsPage`, `SellerListingItem`, `ListingModerationModal`):**
   - Tối ưu bố cục Seller Center (`sidebar 252px`, `gap 22px`, content mở rộng linh hoạt).
   - Redesign Product Card 3 khu vực cân đối (`76×76px` ảnh vuông có `onError` fallback | Badge trạng thái + Tên + Metadata + tóm tắt lý do từ chối `line-clamp: 2` | Giá bán nổi bật + menu `•••` portal theo trạng thái).
   - Click trực tiếp vào tin đang bán để mở xem; click tin bị từ chối hoặc chưa mở bán để mở `ListingModerationModal` 3 vùng (Header cố định / Body cuộn độc lập hiển thị trọn vẹn phản hồi nhiều dòng của KTV / Footer cố định; Mobile chuyển thành Bottom Sheet).
   - Thay combobox sắp xếp bằng `<Select>` dùng chung, thêm nút xóa nhanh ô tìm kiếm và `<ConfirmDialog>` khi ẩn tin đăng.

---

## 3. Lộ Trình Kế Tiếp (Gợi Ý Sau Khi Merge PR)
- Tiếp tục rà soát và đồng bộ các màn hình còn lại trong Seller Center / Admin Console theo bộ quy định UI mới (nếu có yêu cầu).
- Triển khai các hạng mục Gói 2 khách hàng (`UC09` bật/tắt 2FA Email, `UC23`/`UC36` giỏ hàng DB, `UC14` gợi ý sản phẩm rule-based) và Gói 3 kiểm thử PostgreSQL `V71` + E2E.
