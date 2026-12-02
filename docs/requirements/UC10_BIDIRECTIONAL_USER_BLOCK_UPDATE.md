# TÀI LIỆU CẬP NHẬT YÊU CẦU NGHIỆP VỤ — CHẶN 2 CHIỀU GIỮA NGƯỜI DÙNG (`USER ↔ USER`) TÁCH BIỆT VỚI TỐ CÁO

- **Dự án**: Old but Gold (O.G Shop)
- **Mã task**: `TASK-0128` (Sheet `Quản lý Task` — Row 78, Tuần 12)
- **Ngày cập nhật**: 2026-12-01
- **Phiên bản Schema**: Flyway `V71__bidirectional_user_blocks.sql` (kế thừa `V20`/`V22`/`V31`/`V59`)
- **Use case liên quan**: `UC10` (trọng tâm), `UC18` (Trao đổi qua tin nhắn), `UC19` (Thương lượng giá), `UC13` (Xem chi tiết sản phẩm), `UC15` / Hồ sơ Người bán công khai, `UC24`/`UC25` (Thanh toán đơn hàng), `UC56` (Báo cáo/Kiểm duyệt tin nhắn — ranh giới tách biệt)
- **Mục đích tài liệu**: Ghi nhận đầy đủ sự thay đổi yêu cầu giữa đặc tả gốc trong Báo cáo Đồ án (bản đọc ngày `2026-10-10`, Bảng 32 `UC10`, Bảng 41 `UC18`, Bảng 42 `UC19`) và bản triển khai mở rộng mới nhất (`V59` → `V71`), giúp chủ dự án có đầy đủ dữ liệu chuẩn hóa để cập nhật **Chương 2/Chương 3 Báo cáo Đồ án**, **Đặc tả Use Case**, **Sơ đồ Activity/Sequence** và **Chương Thiết kế CSDL**.

---

## 1. Bối cảnh và Lý do Cập nhật Yêu cầu

Trong đặc tả gốc của Báo cáo Đồ án (Bảng 32 — `UC10`), chức năng quản lý danh sách chặn chỉ được thiết kế theo mô hình **1 chiều** và **1 mức duy nhất**:
- Chỉ có **AT04 — Người bán** mới có quyền chặn **AT03 — Người mua** (`seller_buyer_blocks` buộc `seller_id` phải mang vai trò `SELLER`).
- Chỉ có trạng thái nhị phân (*chặn toàn bộ* hoặc *không chặn*), chưa tách biệt nhu cầu chặn tin nhắn làm phiền với nhu cầu chặn mua hàng/xem sản phẩm.

Trong thực tế vận hành sàn thương mại điện tử đồ cũ C2C (nơi **một tài khoản vừa có thể là Người mua vừa có thể đăng ký trở thành Người bán**), mô hình 1 chiều bộc lộ 4 hạn chế rõ rệt:
1. **Người mua không thể chủ động bảo vệ mình**: Khi gặp Người bán nhắn tin quấy rối, thúc ép giao dịch ngoài sàn hoặc có trải nghiệm xấu, Người mua không có nút chặn cá nhân mà phải gửi báo cáo lên KTV.
2. **Nhầm lẫn giữa Chặn cá nhân và Tố cáo vi phạm**: Chặn là quyền kiểm soát tương tác riêng tư giữa 2 người dùng (không phạt uy tín, không khóa tài khoản toàn sàn); trong khi Tố cáo/Báo cáo là yêu cầu KTV xử lý vi phạm chính sách (`UC56`/`UC74`). Hai luồng cần được tách bạch hoàn toàn trên cả nghiệp vụ lẫn giao diện.
3. **Lỗ hổng ẩn sản phẩm & gian hàng khi đổi vai trò**: Nếu Người mua A chặn Người bán B ở mức không muốn giao dịch, nhưng sau đó A kích hoạt vai trò Người bán và đăng bán sản phẩm, B vẫn thấy và mua được hàng của A; đồng thời trang Hồ sơ Người bán công khai (`/sellers/:sellerId`) chưa áp dụng bộ lọc chặn.
4. **Cần phân mức chặn linh hoạt (`V59` → `V71`)**: Cho phép tách rõ 3 mức độ: **Chặn tin nhắn (`CHAT`)**, **Chặn mua hàng (`PURCHASE`)** và **Chặn cả hai (`ALL`)**.

---

## 2. Bảng Đối chiếu Trước — Sau (Phục vụ Viết Báo cáo Đồ án)

| Tiêu chí | Đặc tả gốc trong Báo cáo (`2026-10-10`) | Mở rộng đợt 1 (`V59` / `TASK-0127`) | Bản cập nhật hiện hành (`V71` / `TASK-0128`) |
|---|---|---|---|
| **Actor thực hiện `UC10`** | Chỉ `AT04 - Người bán` | Chỉ `AT04 - Người bán` | **`AT03 - Người mua` và `AT04 - Người bán`** (mọi tài khoản khách hàng; tuyệt đối cấm `KTV`/`ADMIN` chặn hoặc bị chặn) |
| **Chiều quan hệ chặn** | 1 chiều (`Seller → Buyer`) | 1 chiều (`Seller → Buyer`) | **2 chiều độc lập (`User A ↔ User B`)**: A và B có thể tự thiết lập/đổi mức/bỏ chặn riêng biệt; khi hiệu lực được kiểm tra thì áp dụng hợp của cả 2 chiều `(A, B)` và `(B, A)` |
| **Mức độ chặn (`block_scope`)** | Nhị phân (chặn toàn bộ) | 3 mức: `CHAT`, `PURCHASE`, `ALL` | Giữ nguyên 3 mức **`CHAT`**, **`PURCHASE`**, **`ALL`** áp dụng đồng nhất cho cả 2 chiều |
| **Ẩn sản phẩm & gian hàng** | Không đề cập ẩn hiển thị | Ẩn sản phẩm của Seller khỏi Buyer bị chặn (`PURCHASE`/`ALL`) trên Mall & Chi tiết SP | **Ẩn 2 chiều toàn diện** trên **Marketplace**, **Chi tiết sản phẩm (`UC13`)** và **Hồ sơ Người bán công khai (`/sellers/:sellerId`, `/products`, `/reviews` trả `404`)** — kể cả khi Người mua ban đầu sau này kích hoạt vai trò Người bán và đăng bài |
| **Luồng đặt hàng & thương lượng (`UC19`, `UC24`, `UC25`)** | Chặn đơn mới chiều `Seller → Buyer` | Chặn offer & đơn mới theo mức `PURCHASE`/`ALL` chiều `Seller → Buyer` | Chặn offer, `BuyNow`, `GroupCheckout` và giữ chỗ kho `inventory_reservations` ở **cả 2 chiều** theo đúng mức `PURCHASE`/`ALL` (vá luôn lỗi V22 khiến mức `CHAT` bị chặn nhầm ở tầng giữ chỗ kho UC83) |
| **Nghĩa vụ đơn cũ (`BR-UC10-02`, `BR-UC18-04`)** | Giữ lịch sử & nghĩa vụ đơn cũ | Giữ lịch sử & nghĩa vụ đơn cũ | **Bảo toàn tuyệt đối**: chặn/bỏ chặn không xóa đơn, không xóa hội thoại; nếu hai bên còn đơn hàng chưa kết thúc hoặc hồ sơ tranh chấp/trả hàng đang mở cho sản phẩm đó thì vẫn được nhắn tin trực tiếp xử lý nghĩa vụ cũ |
| **Tách biệt với Tố cáo (`UC56`/`UC74`)** | Chưa phân tách rõ trên UI | Có nút Báo cáo trên tin nhắn và nút Chặn cho Seller | **Tách bạch hoàn toàn cho cả hai vai trò**: nút **Chặn / Đổi mức chặn / Bỏ chặn** trên header hội thoại & trang `/blocked` (quản lý tương tác cá nhân, lý do lưu riêng tư, không tạo ticket KTV) tách riêng khỏi nút **Báo cáo** trên từng tin nhắn đối tác (gửi KTV xét duyệt vi phạm) |
| **Đường dẫn giao diện** | Trang quản lý chặn của Người bán | `/seller/blocked` + header chat (chỉ Seller) | **`/blocked`** dùng chung cho cả Người mua và Người bán (giữ `/seller/blocked` làm alias cho Seller Center) + nút **Chặn / Đổi mức chặn / Bỏ chặn** ngay trên header khung chat cho cả hai vai trò |

---

## 3. Đặc tả `UC10` Cập nhật (Bản chuẩn hóa để thay thế Bảng 32 trong Báo cáo)

### Mã Use Case
`UC10`

### Tên Use Case
Quản lý danh sách chặn người dùng (Chặn 2 chiều theo mức độ)

### Mô tả
Người mua và Người bán xem danh sách tài khoản mình đang chặn, tìm kiếm tài khoản khách hàng khác để thiết lập chặn theo mức độ (`Chặn tin nhắn`, `Chặn mua hàng`, `Chặn cả tin nhắn & mua hàng`), thay đổi mức chặn hoặc bỏ chặn nhằm kiểm soát tương tác cá nhân 2 chiều mà vẫn bảo toàn nghĩa vụ giao dịch cũ và tách biệt hoàn toàn với tố cáo vi phạm.

### Actors
- `AT03 - Người mua`
- `AT04 - Người bán`
*(Nhân sự nội bộ `AT05 - Kỹ thuật viên` và `AT06 - Quản trị viên` không thuộc phạm vi chặn cá nhân.)*

### Pre-conditions
- Người dùng (`AT03` hoặc `AT04`) đã đăng nhập bằng tài khoản đang hoạt động và không đang bị hạn chế phạm vi `NEW_TRANSACTIONS`.

### Post-conditions
- Bản ghi quan hệ chặn của người thao tác đối với đối tượng được tạo mới, cập nhật mức chặn (`block_scope`) hoặc đánh dấu bỏ chặn (`unblocked_at`) kèm nhật ký kiểm toán (`audit_logs`).
- Hiệu lực chặn được áp dụng tức thì ở cả 2 chiều trên các luồng tin nhắn, thương lượng, hiển thị sản phẩm, hồ sơ người bán công khai và đặt mua mới.
- Lịch sử đơn hàng, lịch sử tin nhắn và lệnh chặn độc lập (nếu có) từ phía đối tác được giữ nguyên.

### Main flow
1. Người dùng mở trang **Danh sách tài khoản bị chặn** (`/blocked` hoặc `/seller/blocked`), hoặc bấm nút **Chặn / Đổi mức chặn** trực tiếp trên thanh tiêu đề hội thoại (`UC18`).
2. Hệ thống xác thực tài khoản khách hàng và tải danh sách các tài khoản đang do chính người dùng này chặn (kèm mức chặn hiện tại, thời điểm chặn và ghi chú cá nhân).
3. Người dùng tìm kiếm tài khoản khách hàng cần chặn theo tên hiển thị hoặc mã tài khoản (tối thiểu 2 ký tự), hoặc chọn trực tiếp đối tác đang trò chuyện.
4. Người dùng chọn mức chặn mong muốn (`CHAT` — Chặn tin nhắn; `PURCHASE` — Chặn mua hàng; `ALL` — Chặn cả hai), có thể nhập ghi chú cá nhân tùy chọn (tối đa 500 ký tự) và xác nhận.
5. Hệ thống kiểm tra quyền thao tác, xác minh đối tượng là tài khoản khách hàng hợp lệ (không phải chính mình, không phải `KTV`/`ADMIN`), khóa cặp tài khoản theo thứ tự chuẩn hóa (`ORDER BY user_id FOR UPDATE`) chống xung đột đồng thời.
6. Hệ thống lưu hoặc cập nhật bản ghi chặn riêng của người thao tác trong `public.seller_buyer_blocks` (`ON CONFLICT (seller_id, buyer_id) DO UPDATE`) và ghi nhận nhật ký thay đổi khi trạng thái/mức chặn/lý do thực sự thay đổi.
7. Hệ thống trả về danh sách chặn đã cập nhật và áp dụng ngay hiệu lực 2 chiều trên các luồng liên quan.

### Alternative flow
- **4a. Thay đổi mức chặn đang có**: Người dùng chọn **Đổi mức chặn** trên một tài khoản đã chặn, chọn mức mới (`CHAT` / `PURCHASE` / `ALL`) và xác nhận; hệ thống giữ nguyên mốc `blocked_at` ban đầu, cập nhật `block_scope`/`reason` và ghi nhật ký; tiếp tục bước 7.
- **4b. Bỏ chặn tài khoản**: Người dùng chọn **Bỏ chặn** đối với tài khoản do chính mình chặn; hệ thống chỉ cập nhật `unblocked_at = CURRENT_TIMESTAMP` trên bản ghi của người thao tác, **không** gỡ bỏ bản ghi chặn (nếu có) từ chiều ngược lại của đối tác; tiếp tục bước 7.
- **4c. Hủy thao tác hoặc chỉ xem danh sách**: Hệ thống giữ nguyên dữ liệu hiện có và kết thúc use case.

### Exception
- **5a. Tài khoản mục tiêu không hợp lệ** (tự chặn bản thân, tài khoản không tồn tại, đã xóa mềm, hoặc mang vai trò `KTV`/`ADMIN`): Hệ thống từ chối với HTTP `400 BLOCK_TARGET_INVALID` (và tầng CSDL chặn độc lập bằng trigger `og31_guard_block()` với SQLSTATE `23514`).
- **5b. Người thao tác không có quyền** (là `KTV`/`ADMIN` hoặc đang bị khóa thao tác `NEW_TRANSACTIONS`): Hệ thống từ chối với HTTP `403` (`AccessDenied` / `ACCOUNT_ACTION_RESTRICTED`).
- **6a. Lỗi kết nối / máy chủ khi lưu**: Hệ thống giữ nguyên trạng thái trước đó, hiển thị thông báo lỗi và cho phép thử lại.

### Business rules (cập nhật)
- **`BR-UC10-01` (Độc lập theo từng người dùng)**: Mỗi tài khoản `BUYER`/`SELLER` sở hữu danh sách chặn riêng (`(blocker_id, blocked_id)` duy nhất). Hai bên A và B có thể đồng thời chặn nhau với các mức khác nhau; việc A bỏ chặn không hủy lệnh chặn của B.
- **`BR-UC10-02` (Bảo toàn lịch sử & nghĩa vụ cũ)**: Chặn hoặc bỏ chặn tuyệt đối không xóa đơn hàng, hội thoại, tin nhắn hay hồ sơ khiếu nại cũ. Nếu giữa hai bên vẫn còn đơn hàng chưa ở trạng thái kết thúc (`COMPLETED`/`CANCELLED`/`REFUNDED`) hoặc còn hồ sơ trả hàng/tranh chấp chưa đóng (`CLOSED`/`REJECTED`) gắn với sản phẩm đó, hai bên vẫn được phép nhắn tin trực tiếp để hoàn tất nghĩa vụ.
- **`BR-UC10-03` (Hiệu lực 2 chiều theo mức `block_scope`)**:
  - Mức **`CHAT`** hoặc **`ALL`**: Ngăn gửi tin nhắn mới và tạo hội thoại mới ở cả 2 chiều (ngoài ngoại lệ nghĩa vụ cũ ở `BR-UC10-02`). Mức `CHAT` đơn thuần **không** chặn xem sản phẩm, xem hồ sơ gian hàng hay đặt mua hàng.
  - Mức **`PURCHASE`** hoặc **`ALL`**:
    1. Ngăn tạo/chấp nhận đề nghị trả giá (`UC19`), ngăn đặt mua đơn lẻ (`BuyNow`) và đơn nhóm giỏ hàng (`GroupCheckout` — `UC24`/`UC25`) ở cả 2 chiều (`HTTP 403 SELLER_BUYER_BLOCKED` & DB trigger `23514`).
    2. Tự động ẩn toàn bộ sản phẩm đang mở bán của nhau trên **Marketplace** và **Chi tiết sản phẩm (`UC13` trả `404`)**, đồng thời ẩn **Hồ sơ Người bán công khai** (`/api/v1/public/sellers/{sellerId}`, `/products`, `/reviews` trả `404`) đối với người xem đã đăng nhập có quan hệ chặn — áp dụng ngay cả khi người mua ban đầu sau này mới đăng ký trở thành Người bán.
- **`BR-UC10-04` (Cấm chặn nhân sự & không thay thế xử phạt)**: Không cho phép tự chặn hoặc chặn tài khoản `KTV`/`ADMIN`. Hành động chặn chỉ giới hạn tương tác giữa cặp tài khoản đó, không trừ điểm uy tín và không khóa tài khoản đối tác trên toàn sàn.
- **`BR-UC10-05` (Tách biệt hoàn toàn với Tố cáo/Báo cáo)**: Nút **Chặn** quản lý quyền riêng tư cá nhân, không sinh báo cáo kiểm duyệt (`chat_moderation_reports`). Khi cần KTV can thiệp xử phạt theo `UC56`/`UC74`, người dùng sử dụng nút **Báo cáo** trên từng tin nhắn vi phạm cụ thể.

---

## 4. Ảnh hưởng lan tỏa sang các Use Case khác (để đồng bộ chương Báo cáo)

1. **`UC18` — Trao đổi qua tin nhắn**:
   - Bổ sung vào `BR-UC18-04`: Quan hệ chặn cá nhân 2 chiều theo `UC10` (mức `CHAT` hoặc `ALL`, do bất kỳ bên nào thiết lập) ngăn gửi tin nhắn mới ở cả 2 chiều, trừ trường hợp còn đơn hàng/hồ sơ đang mở cho sản phẩm trong hội thoại.
   - Giao diện hội thoại hiển thị trạng thái phân biệt `blockedByMe` (hiện nút `Đổi mức chặn` + `Bỏ chặn`) và `blockedByPeer` (chỉ hiện nút `Chặn` nếu muốn chặn ngược lại, **không** hiện nút `Bỏ chặn` lệnh của đối tác).
2. **`UC19` — Thương lượng giá**:
   - Bổ sung vào `BR-UC19-04`: Điều kiện đủ tư cách của hai bên khi đề xuất/chấp nhận/counter offer bao gồm không tồn tại quan hệ chặn 2 chiều ở mức `PURCHASE` hoặc `ALL`.
3. **`UC13` — Xem chi tiết sản phẩm & Tìm kiếm Marketplace**:
   - Khi người dùng đã đăng nhập, danh sách tìm kiếm và trang chi tiết sản phẩm tự động lọc bỏ sản phẩm thuộc mọi tài khoản đang có quan hệ chặn 2 chiều mức `PURCHASE`/`ALL` với người xem (trả `404` khi truy cập trực tiếp đường dẫn sản phẩm).
4. **Hồ sơ Người bán công khai (`/sellers/:sellerId`)**:
   - Các endpoint `/api/v1/public/sellers/{sellerId}`, `/products`, `/reviews` đọc ngữ cảnh đăng nhập tùy chọn (`@AuthenticationPrincipal Jwt`, khách vãng lai vẫn truy cập bình thường) và trả `404 SELLER_PROFILE_NOT_FOUND` (kèm `Cache-Control: no-store`) nếu giữa người xem và chủ gian hàng có quan hệ chặn 2 chiều mức `PURCHASE`/`ALL`.
5. **`UC24` / `UC25` — Thanh toán đơn hàng (`BuyNow` & `GroupCheckout`)**:
   - Cả hai luồng kiểm tra `NegotiatedCheckoutFacade.requireNotBlocked(buyerId, sellerId)` (ứng dụng) và 2 lớp trigger DB (`og31_guard_blocked_order` trên `orders`, `og_guard_new_transaction` / `og70_row_inventory_reservations_og_guard_new_transaction` trên `inventory_reservations`) đều kiểm tra 2 chiều theo đúng mức `PURCHASE`/`ALL`.

---

## 5. Thiết kế CSDL & Hợp đồng API (Phục vụ Chương Thiết kế Hệ thống)

### 5.1. Cơ sở dữ liệu (Flyway `V71__bidirectional_user_blocks.sql`)
- **Bảng tái sử dụng**: `public.seller_buyer_blocks` với khóa chính `(seller_id, buyer_id)` và cột `block_scope VARCHAR(20) NOT NULL DEFAULT 'ALL'` (`CHECK (block_scope IN ('CHAT', 'PURCHASE', 'ALL'))`).
- **Quy ước ngữ nghĩa cột** (giữ tên cột vật lý để tương thích 100% với `og_compat.seller_buyer_blocks` và bộ validator `og70_*` từ `V22`):
  - `seller_id` đại diện cho **`blocker_user_id`** (người chủ động chặn, `BUYER` hoặc `SELLER`).
  - `buyer_id` đại diện cho **`blocked_user_id`** (người bị chặn, `BUYER` hoặc `SELLER`).
  - Hai hàng `(A, B)` và `(B, A)` tồn tại độc lập trên cùng bảng.
- **Chỉ mục mới**: `idx_seller_buyer_blocks_buyer_active ON public.seller_buyer_blocks (buyer_id, seller_id) WHERE unblocked_at IS NULL` tối ưu truy vấn chiều ngược.
- **5 hàm/trigger CSDL được đồng bộ**: `og31_guard_block()`, `og31_chat_permission()`, `og31_guard_blocked_order()`, `og31_guard_offer_command()`, `og_guard_new_transaction()` & `og70_row_inventory_reservations_og_guard_new_transaction()`.

### 5.2. Hợp đồng API (Tương thích ngược)
- `GET /api/v1/chat/blocks`: Mở cho cả `BUYER` và `SELLER` (trước đây chỉ `SELLER`); trả danh sách tài khoản do actor hiện tại chặn kèm `blockScope`.
- `GET /api/v1/chat/blocks/search?query=`: Mở cho cả `BUYER` và `SELLER`; tìm tài khoản khách hàng (`BUYER`/`SELLER`), ẩn `KTV`/`ADMIN` và chính mình.
- `POST /api/v1/chat/blocks`: Mở cho cả `BUYER` và `SELLER`; body `{ buyerId (alias targetUserId), blocked, reason?, blockScope? }`; ghi `audit_logs` (`entity_type = 'SELLER_BUYER_BLOCK'`).
- `GET /api/v1/chat/conversations` & `GET /api/v1/chat/conversations/{id}`: Giữ trường `blocked`, bổ sung `blockedByMe`, `myBlockScope`, `blockedByPeer`.
- `GET /api/v1/public/sellers/{sellerId}[/products|/reviews]`: Đọc JWT tùy chọn của người xem; trả `404` khi có quan hệ chặn 2 chiều mức `PURCHASE`/`ALL`.

---

## 6. Gợi ý Vị trí Chèn vào Báo cáo Đồ án

Khi cập nhật file Báo cáo Đồ án (`Báo_cáo_đồ_án.docx` / Google Docs), có thể dùng trực tiếp tài liệu này cho 4 vị trí:
1. **Chương 2 / Mục Đặc tả Use Case (Bảng 32 — `UC10`, Bảng 41 — `UC18`, Bảng 42 — `UC19`)**: Chép trực tiếp Mục 3 và bổ sung ghi chú Mục 4 vào phần Quy tắc nghiệp vụ (`BR-UC10-01..05`, `BR-UC18-04`, `BR-UC19-04`).
2. **Sơ đồ Activity / Sequence của `UC10`**: Đổi tên swimlane actor từ `Người bán` sang `Người mua / Người bán`, thêm bước chọn `block_scope` (`CHAT` / `PURCHASE` / `ALL`) và nhánh đổi mức chặn (`4a`).
3. **Chương 3 / Thiết kế CSDL (`public.seller_buyer_blocks`)**: Bổ sung ghi chú cột `block_scope`, ngữ nghĩa 2 chiều (`seller_id` = người chặn, `buyer_id` = người bị chặn), chỉ mục `idx_seller_buyer_blocks_buyer_active` và 5 hàm bảo vệ tính toàn vẹn ở tầng PostgreSQL (`V71`).
4. **Chương 4 / Kết quả Triển khai & Kiểm thử**: Đính kèm ảnh chụp màn hình `/blocked` (dưới vai trò Người mua và Người bán), khung chat có nút `Chặn` tách biệt với nút `Báo cáo`, và kết quả kiểm thử tự động (xem nhật ký đối chiếu trong `TASK-0128`).
