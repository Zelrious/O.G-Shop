# TASK-0159: Làm lại giao diện không gian KTV và Admin

- Trạng thái: IN_PROGRESS — xong Đợt 0 đến 5, PR #59 đang chờ review lại; Đợt 6 chưa làm
- Ngày bắt đầu: 2026-12-23
- Nhánh: `feat/console-redesign-v2` (tạo từ `origin/main` a9a4f3a, worktree `og-wt-console`)
- Thiết kế: Figma `NjkXM9AD5ttheh2dIwUY0Q`, trang "03 — Redesign v2 · KTV & Admin"; chủ dự án đã duyệt thiết kế và kế hoạch.

## Phạm vi

Chỉ đổi giao diện frontend. Không đổi backend, API, DB; không thêm thư viện. Route `/ktv` trên giao diện được siết cho khớp quyền sẵn có của máy chủ (xem lượt review 2). Thiết kế lệch với `.agents/rules/frontend.md` hoặc với dữ liệu API thì theo quy tắc và API.

## Các đợt

| Đợt | Nội dung | Trạng thái |
|---|---|---|
| 0 | Sửa Figma theo API, tạo nhánh, lấy mốc test | Xong |
| 1 | Khung sidebar/topbar và component dùng chung | Xong |
| 2 | Việc cần làm (trang mới tại `/ktv`), Kiểm duyệt tin, eKYC, Khiếu nại | Xong |
| 3 | Escrow và chi tiết, Người dùng, Voucher KTV, KPI | Xong |
| 4 | Cảnh báo khẩn, Leo thang SLA, Sự cố GHN, Thông báo diện rộng | Xong |
| 5 | Tổng quan Admin, Phí, Voucher Admin, Tài khoản KTV, Nhật ký | Xong |
| 6 | Kiểm duyệt tin nhắn, Tranh chấp | Chờ thay đổi đang sửa dở ở hai trang này lên `main` |

## Đợt 1

- `ConsoleShell` là khung chung; `KtvLayoutShell` và `AdminLayoutShell` chỉ còn khai báo menu. Số việc chờ của KTV tách ra `useKtvQueueCounts`, giữ nguyên cách đếm và các API cũ.
- Menu chia nhóm, có thanh trên hiện vị trí trang. Admin có thêm mục "Sự cố vận đơn GHN": trang đã có route nhưng bị bỏ khỏi menu từ commit 30ac272, không thấy tài liệu ghi lý do.
- Sidebar mở sẵn khi màn hình rộng từ 1200px; bỏ ghim thì tự thu gọn như trước. Lựa chọn ghim được nhớ trên trình duyệt. Từ 900px trở xuống, menu mở đè bằng nút trên thanh trên.
- Component mới trong `shared/components/Console`: thẻ số liệu, hàng đợi + chi tiết, thanh quyết định, lựa chọn phương án, bảng. Các trang bắt đầu dùng từ Đợt 2.
- CSS khung cũ trong `styles.css`, `ui-theme.css`, `ui-system.css` gom về `Console/console.css`.

## Kiểm chứng Đợt 1

- Test khung cũ đổi nhãn menu theo thiết kế; ca khẳng định menu Admin không có mục GHN đổi thành có mục đó.
- Trình duyệt với API giả: KTV và Admin, sáng và tối, 1440/1100/375px. Chưa chạy với backend thật.
- Nội dung bên trong từng trang chưa đổi, nên vẫn còn mã UC và tên bảng CSDL ở vài trang; xử lý ở đợt của trang đó.

## Đợt 2

- **Việc cần làm** (`/ktv`): 5 thẻ số lượng và bảng gộp việc đầu mỗi hàng đợi. Việc quá hạn hoặc còn dưới 6 giờ lên đầu, sau đó là việc chờ lâu nhất. Hạn lấy từ `currentRound.ktvDueAt` máy chủ trả (hồ sơ trả hàng, khiếu nại); loại khác không có hạn. Hàng đợi tải lỗi được nêu tên. Trang đọc hết các trang của mỗi hàng đợi rồi mới xếp (sửa theo review PR #59, xem cuối file).
- **Kiểm duyệt tin**: bố cục hàng đợi + chi tiết; quyết định xong tự chuyển sang tin kế tiếp. Giữ nguyên khóa chống gửi trùng, xử lý xung đột phiên bản và duyệt hàng loạt.
- **eKYC**: không cho phê duyệt khi chưa tải được giấy tờ (trước đây vẫn duyệt được); chặn bấm lặp; duyệt hàng loạt phải xác nhận và cảnh báo hồ sơ chưa mở; hiện giá trị đọc từ ảnh khi khác giá trị khai. Mở thẳng hồ sơ bằng `?profileId=`.
- **Khiếu nại**: hàng đợi + chi tiết, lọc Đang mở / Đã đóng, dòng tiến trình; xác nhận, từ chối và chuyển Admin phải xác nhận lần hai. Lỗi tải danh sách Admin không còn che mất hồ sơ.
- Dùng chung: `ConfirmDialog` bỏ emoji và thêm `confirmDisabled`; `BulkActionBar` dùng class thay cho style trực tiếp; bỏ CSS `og-review-*`, `og-kyc-*` không còn dùng.

## Kiểm chứng Đợt 2

- Test mới: Việc cần làm (3), eKYC (3), Khiếu nại (2), Kiểm duyệt tin (1). Test cũ chỉ đổi chuỗi: tiêu đề hồ sơ eKYC, bỏ "(HTTP 409)" ở nút tải lại, bỏ mã `SYSTEM_ISSUE`.
- Trình duyệt với API giả: 1440px và 375px, sáng và tối; đã thử từ chối, duyệt, duyệt hàng loạt. Chưa chạy với backend thật.

## Đợt 3

- **Escrow**: bỏ hộp thoại đối soát, gộp nội dung vào trang chi tiết đơn (thêm cột "Đang chờ lệnh", căn cứ, kết quả). Từ khóa, trạng thái và trang nằm trong địa chỉ nên quay lại từ chi tiết vẫn giữ chỗ đang xem. Mã khoản tiền, nghiệp vụ, trạng thái đơn và hồ sơ dịch sang tiếng Việt tại `features/management/escrowLabels.ts`; mã chưa có nhãn được hiện nguyên.
- **Hủy đơn (UC82)**: lỗi hiện ngay trong hộp thoại, giữ lại lý do đã nhập.
- **Người dùng**: hàng đợi + chi tiết; hộp thoại biện pháp dùng lựa chọn có mô tả hệ quả, giữ nguyên khóa chống gửi trùng. `AccountDetailView` dùng chung với trang Tình trạng tài khoản của người dùng: trang đó cũng hiện trạng thái đơn, hồ sơ bằng tiếng Việt.
- **Voucher KTV**: hai cột (chương trình, khách hàng); không cho xác nhận khi không còn ai đủ điều kiện; xóa lý do sau khi xử lý xong. Giữ ô chọn chương trình có tìm kiếm thay cho danh sách thẻ trong thiết kế.
- **KPI** (KTV và Admin dùng chung): chọn chu kỳ từ danh sách thay cho gõ YYYY-MM; tháng đang diễn ra chỉ chạy thử được; thẻ số liệu đếm đủ mọi trạng thái kể cả khi đang lọc bảng; bộ lọc ID chỉ gửi khi bấm Lọc.
- Dùng chung: `Modal` và `useDialogFocus` (tách từ `ConfirmDialog`). Xóa `seller-kpi.css`.

## Kiểm chứng Đợt 3

- Test mới: Escrow (1), KPI (2). Test cũ sửa theo việc gộp hộp thoại Escrow vào trang chi tiết và theo nhãn mới.
- Trình duyệt với API giả: 1440px và 375px, một số màn ở chế độ tối. Chưa chạy với backend thật.

## Đợt 4

- **Cảnh báo khẩn**: cảnh báo thanh toán và thông báo quản trị nằm cạnh nhau thay cho hai tab. Loại, nguồn, mức độ dịch sang tiếng Việt tại `features/management/adminOpsLabels.ts`.
- **Hồ sơ leo thang SLA**: sửa lỗi cũ: giao diện đọc `state`, `slaDeadline` trong khi backend trả `caseState`, `slaOverdueHours`, `completeSubmissionAt`, nên cột trạng thái và hạn luôn trống. Khiếu nại hệ thống có tab riêng. Người nhận bồi thường cố định là người gửi (backend bắt buộc), voucher chọn từ danh sách; ẩn form khi đã bồi thường. Phải chọn phương án, không chọn sẵn "Hoàn 100%".
- **Sự cố GHN**: hàng đợi + chi tiết. Hỏi xác nhận trước khi đổi trạng thái đơn; khóa phương án backend chắc chắn từ chối; `return_fail` và các trạng thái hoàn hàng khác được tính vào nhóm "Giao hoặc hoàn lỗi" (trước đây bị sót).
- **Thông báo diện rộng**: form soạn nằm cạnh lịch sử; phải có số người nhận lớn hơn 0 mới xem trước được; gửi lỗi vẫn giữ bản soạn và khóa chống phát trùng.
- `Uc83SettlementConfirmPanel` (dùng chung với Tranh chấp của KTV) đổi sang component chung và nhãn tiếng Việt. Xóa `admin-escalated-cases.css`.
- Còn thiếu: chưa có API cho Admin đọc bằng chứng của hồ sơ trả hàng, nên Admin quyết định Vòng 2 mà không xem được bằng chứng ngay trên trang.

Kiểm chứng: test mới gồm Leo thang (2), Sự cố GHN (1), Thông báo (1), nhãn (3); test cũ sửa theo giao diện mới. Trình duyệt với API giả ở 1440px và 375px. Chưa chạy với backend thật.

## Đợt 5

- **Tổng quan Admin**: giữ logic tải và xuất CSV. Doanh thu và tài khoản mới dùng biểu đồ cột (tổng phát sinh trong kỳ), tổng tài khoản dùng đường. Biểu đồ tròn vai trò đổi thành thanh tỷ trọng. Bảng màu phân loại đã kiểm tra với người mù màu ở cả hai chế độ. Khung hoàn trả hiện số hồ sơ theo kết quả; bảng theo danh mục nằm ở tab riêng. Số tiền hoàn và tỷ lệ tranh chấp trong thiết kế chưa có vì API không trả.
- **Phí hệ thống**: báo ngay khi mốc hiệu lực không nằm sau phiên bản đã lên lịch (backend từ chối trường hợp này); bấm Làm mới không xóa mức phí đang soạn. Xóa `admin-system-fees.css`.
- **Voucher Admin**: bảng + khung soạn, lọc theo trạng thái, kiểm tra trước khi gửi; giữ cơ chế mã lệnh chống gửi trùng.
- **Tài khoản KTV**: hộp thoại chung, lỗi hiện trong hộp thoại.
- **Nhật ký**: nhãn tiếng Việt tại `features/management/auditLabels.ts`; mã chưa có nhãn hiện nguyên. Ô tìm kiếm so theo mã gốc ở backend, không tìm được theo nhãn tiếng Việt của hành động.
- Dùng chung: menu thao tác của dòng (`TableActionDropdown`) đặt theo màn hình nên không bị bảng cắt; thêm `og-cx-form`, `og-cx-tiles`, `og-cx-box`, `og-cx-menu`.

Kiểm chứng: test mới gồm nhãn nhật ký (3), Phí (1), Voucher (2); test cũ sửa theo giao diện mới, gồm một câu kiểm tra style nội tuyến của menu ở `KtvDisputesPage.test.tsx`. Trình duyệt với API giả ở 1440px và 375px. Chưa chạy với backend thật.

## Điều chỉnh giao diện Admin sau khi người dùng xem (2026-12-23)

- `StatCard` có `tone` (màu theo ý nghĩa) và `trend`; thêm `Trend`, `StatMeta` (biểu tượng + số, tên đầy đủ ở chú giải), `Money`. Áp cho mọi trang có thẻ số liệu, kể cả KTV vì dùng chung.
- Tổng quan: tăng/giảm so với kỳ liền trước cùng số ngày, gọi lại API báo cáo có sẵn (thêm 3 lượt gọi mỗi lần tải: doanh thu, người dùng, hoàn trả). Không dùng `revenueChangePercent` của backend vì số đó so hai mốc cuối của biểu đồ (ví dụ hôm nay với hôm qua), không phải hai kỳ. Hồ sơ hoàn trả tăng thì hiện màu xấu.
- `NumberInput`: ô nhập số nguyên tự thêm dấu phẩy hàng nghìn. Dùng cho Phí hệ thống, mô phỏng phí và Voucher Admin; bỏ dòng tiền nhỏ dưới ô.
- Tiền và số ở Admin thống nhất kiểu `1,000,000 VNĐ`. Trang khách hàng, người bán và vài khung KTV vẫn dùng kiểu `1.000.000 ₫`.
- Mã biểu phí do giao diện sinh: `LISTING_V{số kế tiếp}_{năm hiệu lực}`; API vẫn nhận mã từ client và từ chối mã trùng, khi đó trang tải lại để tính mã mới.

## Sửa theo review PR #59, lượt 1 (2026-12-24)

- **`NumberInput`**: chỉ nhận chữ số hoặc số có dấu phẩy đúng nhóm nghìn. Số âm, `50.000`, `1,5`, chữ cái, hơn 13 chữ số được giữ nguyên trong ô kèm lỗi và chặn gửi form; `onChange` không được gọi. Gõ và xóa từng ký tự trong số đã có dấu phẩy vẫn tự nhóm lại.
- **Việc cần làm**: `ktvWorkQueue.ts` đọc hết các trang (50 dòng mỗi lượt) của tin đăng, eKYC, tranh chấp, tin nhắn trước khi xếp quá hạn, sắp đến hạn, chờ lâu nhất. Không dựa vào `total` để dừng.
- Còn lại: `/ktv/system-issues` chỉ trả tối đa 100 khiếu nại, mới trước, không phân trang; vượt 100 khiếu nại đang mở thì cần sửa backend. Tin nhắn dùng thời điểm báo cáo mới nhất của hội thoại vì API không trả thời điểm đầu tiên.

Commit `f828c2c`, CI đạt cả 5 mục.

Kiểm chứng: ESLint, TypeScript, build đạt; Vitest 515 đạt, 5 bỏ qua. Trình duyệt Chromium với backend thật trên CSDL tạm (61 báo cáo cùng mức `HIGH`, báo cáo #62 chờ lâu nhất nằm ở trang cuối của API: nút mở đúng `?reportId=62`; phí và voucher: `-50000` không gửi yêu cầu nào, `50,000` lưu đúng 50000).

## Sửa theo review PR #59, lượt 2 (2026-12-24)

- **eKYC**: hồ sơ đang xem được giữ cố định, kể cả khi trang tự mở hồ sơ đầu tiên. Khi hồ sơ rời hàng chờ, trang báo "Hồ sơ này không còn trong hàng chờ", đóng form từ chối, xóa lý do và để KTV tự chọn hồ sơ khác. Chỉ tự chuyển sang hồ sơ kế tiếp sau khi chính KTV xử lý thành công. Hồ sơ còn chờ nhưng nằm ngoài 50 dòng đầu vẫn mở được từ đường dẫn.
- **Khiếu nại**: hồ sơ chưa tiếp nhận hiện "Tiếp nhận để xem nội dung."
- **Quyền Admin**: máy chủ trả 403 cho tài khoản chỉ có quyền Admin ở mọi API `/api/v1/ktv/**`, trừ tranh chấp. Các trang KTV tương ứng, gồm `/ktv`, giờ đưa Admin về `/admin`. Admin vẫn vào được Kiểm duyệt tin đăng, Tranh chấp, Thưởng KPI; menu chỉ hiện ba trang này.

Kiểm chứng: ESLint, TypeScript, build đạt; Vitest 526 đạt, 5 bỏ qua. Trình duyệt Chromium với backend thật trên CSDL tạm: hồ sơ được duyệt ở nơi khác trước khi bấm "Xử lý việc gấp nhất"; hồ sơ được duyệt ở nơi khác khi đang mở form từ chối, máy chủ báo lỗi và hồ sơ kế tiếp không bị thay đổi; tiếp nhận khiếu nại; Admin mở `/ktv` và `/ktv/moderation`.
