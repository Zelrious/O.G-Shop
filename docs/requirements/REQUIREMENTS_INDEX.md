# Requirements Index

- [Nhật ký đối chiếu và điều chỉnh Use Case (UC Alignment Log)](use-cases-83/CHANGELOG_UC_ALIGNMENT.md) — Ghi nhận các điểm điều chỉnh giữa code thực tế và đặc tả UC (UC08, UC02/UC06, UC05, UC10, UC18/UC56/UC74, hệ sinh thái UC83).
- [Cập nhật yêu cầu UC10 — Chặn 2 chiều User ↔ User theo 3 mức tách biệt Tố cáo (TASK-0128 / V71)](UC10_BIDIRECTIONAL_USER_BLOCK_UPDATE.md) — Bản đặc tả chuẩn hóa, bảng đối chiếu trước–sau và hướng dẫn cập nhật Báo cáo Đồ án.

Đây là danh mục requirement sống của dự án và có thể được cập nhật liên tục. Tài liệu trong `reference/requirements/` chỉ là nguồn tham khảo trừ khi `reference/SOURCE_REGISTER.md` đánh dấu rõ là `APPROVED`; thay đổi requirement phải cập nhật traceability, module liên quan và kế hoạch kiểm thử trước khi triển khai.

## Functional use cases

| ID | Tên | Module chính | Trạng thái |
|---|---|---|---|
| UC-01 | Quản lý tài khoản và phiên | Identity | PLANNED |
| UC-02 | Xác minh Seller | Identity | PLANNED |
| UC-03 | Quản lý tin đăng | Catalog | PLANNED |
| UC-04 | Tìm kiếm và xem chi tiết | Catalog | PLANNED |
| UC-05 | Chat | Communication | PLANNED |
| UC-06 | Trả giá | Communication | PLANNED |
| UC-07 | Checkout | Commerce | PLANNED |
| UC-08 | Thanh toán | Payment | PLANNED |
| UC-09 | Seller xử lý đơn | Commerce | PLANNED |
| UC-10 | Vận chuyển | Fulfillment | PLANNED |
| UC-11 | Kiểm tra hàng | Fulfillment | PLANNED |
| UC-12 | Tạo và phản hồi khiếu nại | Trust & Safety | PLANNED |
| UC-13 | Phân xử tranh chấp | Trust & Safety | PLANNED |
| UC-14 | Hoàn hàng và hoàn tiền | Fulfillment, Payment | PLANNED |
| UC-15 | Đánh giá và uy tín | Trust & Safety | PLANNED |
| UC-16 | Báo cáo và kiểm duyệt | Trust & Safety | PLANNED |
| UC-17 | Quản lý user và quyền | Trust & Safety, Identity | PLANNED |
| UC-18 | Dashboard quản trị | Platform | PLANNED |
| UC-19 | Thông báo và audit | Platform | PLANNED |

Chi tiết BR và NFR được bổ sung dần khi chủ dự án chốt từng luồng. Nội dung từ tài liệu tham khảo không tự động trở thành yêu cầu bắt buộc.
