# TÀI LIỆU CẬP NHẬT YÊU CẦU NGHIỆP VỤ — HIỆU LỰC ĐỀ NGHỊ GIÁ (UC19) KHÔNG THEO THỜI GIAN

- **Dự án**: Old but Gold (O.G Shop)
- **Mã task**: `TASK-0149`
- **Ngày cập nhật**: 2026-12-07
- **Người duyệt**: Chủ dự án (duyệt phương án và 5 lựa chọn Q1–Q5 ngày 2026-12-07)
- **Phiên bản Schema**: Flyway `V75__offer_validity_without_expiry.sql` (kế thừa `V3`/`V22`/`V31`/`V71`)
- **Use case liên quan**: `UC19` (Thương lượng giá — trọng tâm), `UC18` (Trao đổi tin nhắn), `UC24`/`UC25` (Đặt hàng, thanh toán — giá thỏa thuận), `UC13` (Chi tiết sản phẩm — hiển thị giá đã thỏa thuận), `UC47` (Thông báo)
- **Mục đích**: Ghi nhận thay đổi giữa đặc tả gốc trong Báo cáo Đồ án (Bảng 42 `UC19`, bản đọc ngày 2026-10-10) và quy tắc mới, để cập nhật Báo cáo (Chương 2/3), đặc tả Use Case, sơ đồ và chương Thiết kế CSDL.

---

## 1. Bối cảnh và lý do

Đặc tả gốc UC19 có nhánh **7a "Đề nghị hết hiệu lực"** và hệ thống hỗ trợ hạn phản hồi (`expiresAt`) cho đề nghị đang chờ. Khi vận hành, cách hiểu "hết hiệu lực theo thời gian" gây ba vấn đề:

1. **Không phản ánh lý do thật khiến một mức giá mất giá trị.** Một mức giá thỏa thuận chỉ thật sự vô nghĩa khi món hàng không còn để bán, khi nội dung tin đã đổi, hoặc khi hai bên đã thỏa thuận lại. Thời gian trôi qua không làm thay đổi món hàng.
2. **Một đề nghị đang chờ chặn mọi đề nghị mới** (lỗi `OFFER_PENDING_EXISTS`), buộc người mua phải rút trước rồi mới trả giá lại.
3. **Nhiều giá đã chấp nhận cùng tồn tại** trong một hội thoại, người mua có thể chọn giá có lợi nhất kể cả khi hai bên đã thỏa thuận lại.

Ngoài ra, rà soát kỹ thuật phát hiện lỗi sẵn có: hệ thống so "phiên bản sản phẩm" (`products.version`), trường này tăng cả khi **người mua khác giữ hàng** chứ không chỉ khi người bán sửa tin. Kết quả là giá đã thỏa thuận có thể bị coi là "tin đã thay đổi" sai.

## 2. Quy tắc mới (đã chốt)

| Mã | Quy tắc |
|---|---|
| **BR-UC19-07** | Đề nghị giá **không hết hạn theo thời gian**. Hệ thống không nhận hạn phản hồi cho đề nghị mới. Đề nghị cũ đã có hạn vẫn được xử lý theo hạn cũ cho đến khi hết. |
| **BR-UC19-08** | Đề nghị (đang chờ, hoặc đã chấp nhận nhưng chưa dùng để đặt đơn) **hết hiệu lực vĩnh viễn** (`VOIDED`) khi: sản phẩm đã bán hết (`SOLD`), bị xóa, bị từ chối/gỡ; hoặc **nội dung tin thay đổi** (người bán sửa mô tả, giá, tình trạng, ảnh…). (Q1) |
| **BR-UC19-09** | Các tình trạng **tạm thời** không làm đề nghị hết hiệu lực, chỉ tạm khóa thao tác chấp nhận/đặt mua: hàng đang được người khác giữ, tin bị ẩn mà không sửa, quan hệ chặn mua, tài khoản bị hạn chế, yêu cầu eKYC chưa đáp ứng. Khi tình trạng chấm dứt, đề nghị dùng lại được. |
| **BR-UC19-10** | **Thay thế đề nghị đang chờ**: gửi đề nghị mới khi hội thoại đang có đề nghị chờ phản hồi (của mình hoặc giá người bán vừa trả lại) thì đề nghị cũ chuyển `SUPERSEDED`. Mỗi hội thoại vẫn chỉ có một đề nghị đang chờ. |
| **BR-UC19-11** | **Thay thế giá đã chấp nhận**: giá đã chấp nhận (chưa dùng) chỉ bị thay khi **một đề nghị mới hơn được chấp nhận**; đề nghị mới bị từ chối/rút thì giá cũ vẫn giữ. Mỗi hội thoại có tối đa một giá đã chấp nhận còn dùng được. (Q3) |
| **BR-UC19-12** | **Phí giao dịch** áp theo biểu phí tại thời điểm tạo đề nghị và được giữ nguyên khi đặt đơn (đúng con số người bán đã thấy khi chấp nhận). (Q2) |
| **BR-UC19-13** | **Chống spam**: mỗi tài khoản gửi tối đa **10 đề nghị (kể cả trả giá khác) mỗi hội thoại trong 24 giờ**. (Q4) |
| **BR-UC19-14** | Người bán **không có thao tác thu hồi** giá đã chấp nhận; muốn thoát giá cũ thì sửa tin (BR-UC19-08). (Q5) |
| (giữ) BR-UC19-01…06 | Giữ nguyên. Riêng BR-UC19-01 diễn đạt lại: "Mỗi hội thoại có tối đa một đề nghị đang chờ; đề nghị mới thay thế đề nghị đang chờ (BR-UC19-10)". |

## 3. Đối chiếu Trước — Sau

| Tiêu chí | Đặc tả gốc / code trước | Sau cập nhật |
|---|---|---|
| Hạn đề nghị | Có hạn phản hồi tùy chọn, scheduler 30 giây đổi `EXPIRED` | Không có hạn; `EXPIRED` chỉ còn cho dữ liệu cũ |
| Gửi đề nghị khi đang có đề nghị chờ | Lỗi 409 `OFFER_PENDING_EXISTS`, phải rút trước | Đề nghị cũ tự chuyển `SUPERSEDED` |
| Số giá đã chấp nhận dùng được / hội thoại | Không giới hạn | Tối đa 1 |
| Hàng bán hết, tin bị xóa/gỡ | Chặn lúc thao tác nhưng trạng thái vẫn "Chờ phản hồi"/"Đã chấp nhận" | Chuyển `VOIDED` kèm lý do, báo cả hai bên |
| Người khác đang giữ hàng | Giá thỏa thuận bị coi là "tin đã thay đổi" vĩnh viễn (lỗi) | Chỉ tạm khóa, dùng lại khi đơn kia hủy |
| Căn cứ "tin đã thay đổi" | `products.version` (tăng cả khi giữ hàng) | `products.content_revision` (chỉ tăng khi sửa nội dung/ảnh) + `public_revision_id` |
| Giỏ nhiều món mang giá thỏa thuận cũ | Bước xem trước lặng lẽ dùng giá niêm yết | Báo vấn đề "giá thỏa thuận không còn hiệu lực" cho món đó |
| Chống spam đề nghị | Không có (bị chặn gián tiếp bởi 409) | 10 đề nghị/hội thoại/24 giờ (429) |

## 4. Trạng thái đề nghị

| Trạng thái | Ý nghĩa | Chuyển từ |
|---|---|---|
| `PENDING` | Chờ phản hồi | (tạo mới) |
| `ACCEPTED` | Đã chấp nhận; nếu có đơn thì "đã dùng" | `PENDING` |
| `REJECTED` / `WITHDRAWN` / `COUNTERED` | Như cũ | `PENDING` |
| `EXPIRED` | Chỉ dữ liệu cũ có hạn phản hồi | `PENDING` |
| **`SUPERSEDED`** (mới) | Bị đề nghị mới thay thế | `PENDING`; `ACCEPTED` chưa dùng |
| **`VOIDED`** (mới) | Hết hiệu lực vì hàng/tin (`SOLD_OUT`, `LISTING_REMOVED`, `LISTING_CHANGED`) | `PENDING`; `ACCEPTED` chưa dùng |

Giá đã dùng cho đơn hàng không bao giờ đổi trạng thái (giữ lịch sử, BR-UC19-03/05).

## 5. Đặc tả UC19 cập nhật (thay Bảng 42)

- **Post-conditions**: Đề nghị được chấp nhận là giá thỏa thuận duy nhất còn hiệu lực của hội thoại, dùng để tham chiếu khi đặt hàng; chưa tạo đơn hoặc giữ hàng. Giá này còn hiệu lực đến khi được dùng, bị thay bằng giá mới được chấp nhận, hoặc món hàng/tin không còn như lúc thỏa thuận.
- **Main flow**: giữ nguyên bước 1–9.
- **Alternative flow** (bổ sung):
  - 3a. Hội thoại đang có đề nghị chờ phản hồi: hệ thống thông báo đề nghị mới sẽ thay thế; khi gửi, đề nghị cũ chuyển "Đã được thay".
  - 8b. Hội thoại đã có giá đã chấp nhận chưa dùng: giá cũ chuyển "Đã được thay"; giá mới là giá thỏa thuận hiện hành.
- **Exception** (sửa):
  - 4b. Giá không hợp lệ hoặc vượt giới hạn 10 đề nghị/24 giờ: yêu cầu sửa hoặc thử lại sau.
  - 7a. Đề nghị đã được thay, hoặc hết hiệu lực do sản phẩm bán hết/tin bị gỡ/tin đã thay đổi, hoặc người thao tác không được phản hồi: hiển thị tình trạng mới và lý do. (Không còn "hết hạn theo thời gian".)
  - 7b. Sản phẩm tạm thời không bán được (đang được giữ, bị ẩn, có quan hệ chặn…): tạm khóa chấp nhận/đặt mua, giữ đề nghị.
- **Business rules**: BR-UC19-01…06 (01 diễn đạt lại) và BR-UC19-07…14 ở mục 2.
- **Sơ đồ**: Activity/Sequence UC19 hiện ghi nhánh 7a là "Đề nghị hết hiệu lực hoặc người thao tác không được phản hồi" — vẫn đúng ngữ nghĩa mới, không cần vẽ lại. Có thể bổ sung nhánh 3a/8b nếu Báo cáo cần chi tiết.

## 6. Thay đổi thiết kế CSDL (cho chương Thiết kế CSDL)

Bảng `offers` (V75):

| Cột | Kiểu | Ý nghĩa |
|---|---|---|
| `product_content_revision` | `BIGINT NULL` | Snapshot `products.content_revision` lúc tạo đề nghị; bất biến. Đề nghị cũ được điền nếu tin chưa đổi bản công khai, còn lại để trống (so theo `product_version` như trước). |
| `closed_at` | `TIMESTAMPTZ NULL` | Thời điểm chuyển `SUPERSEDED`/`VOIDED`. |
| `closed_reason` | `VARCHAR(32) NULL` | `SUPERSEDED_BY_NEW_OFFER`, `SUPERSEDED_BY_ACCEPT`, `SOLD_OUT`, `LISTING_REMOVED`, `LISTING_CHANGED`. |

Ràng buộc: trạng thái thêm `SUPERSEDED`, `VOIDED`; chỉ `PENDING` hoặc `ACCEPTED` chưa có đơn mới được chuyển sang hai trạng thái này; `closed_at`/`closed_reason` bắt buộc với hai trạng thái mới và bất biến; kiểm tra "tin đã thay đổi" ở trigger chấp nhận và tạo đơn dùng `content_revision` thay `version`.

## 7. Ảnh hưởng ngoài UC19

- **UC24/UC25 (đặt hàng)**: link/tab cũ mang mã giá đã bị thay → báo rõ "giá đã được thay/hết hiệu lực"; giỏ nhiều món báo vấn đề cho món tương ứng.
- **UC13**: "giá đã thỏa thuận" trên trang sản phẩm chỉ lấy giá còn hiệu lực.
- **UC47 (thông báo)**: thêm loại `OFFER_VOIDED` gửi hai bên khi đề nghị hết hiệu lực do hàng/tin.
- **UC14 (gợi ý)**: tín hiệu "đã trả giá" không đổi.

## 8. Việc cần làm ngoài repo

- Cập nhật Bảng 42 (UC19) và chương Thiết kế CSDL (bảng `offers`) trong Báo cáo Google Docs theo mục 5 và 6.
