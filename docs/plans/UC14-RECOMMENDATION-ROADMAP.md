# UC14: Đánh giá mức hoàn thiện và lộ trình tiếp theo của thuật toán gợi ý

- **Ngày đánh giá:** 2026-12-06, sau TASK-0141 → TASK-0146.
- **Kết luận:** đạt khoảng **85%** với phạm vi một sàn đồ cũ quy mô đồ án. Lần đánh giá trước (trước TASK-0145/0146) là khoảng 75%.
  - **Chức năng và kỹ thuật:** đã đủ để trình bày UC14 như một hệ thống hoàn chỉnh. Thuật toán có hai lớp kèm cơ chế quay về heuristic, có lọc an toàn, có đo lường và có test.
  - **Chất lượng gợi ý:** chưa có căn cứ chắc chắn. Phần thiếu chủ yếu là dữ liệu để chứng minh chất lượng, không phải thiếu tính năng.

## 1. Đã có

Số liệu kiểm tra trên DB dev ngày 06/12.

| Thành phần | Trạng thái | Task |
|---|---|---|
| Tín hiệu đầu vào | Xem, tìm kiếm, giỏ hàng, đơn đã mua, trả giá. Tín hiệu cũ giảm dần theo thời gian. Món đã tương tác không bị gợi ý lại. | 0141, 0142 |
| Chấm điểm heuristic | Theo danh mục và từ khóa. SQL lọc trước tối đa 200 ứng viên, sau đó tính điểm chính xác ở Java. | 0141 |
| Đa dạng | Mỗi người bán tối đa 2 món, mỗi danh mục chính tối đa 3 món. | 0141 |
| An toàn | Bỏ tin ẩn, đã bán, đã xóa, tin của chính người xem, và người bán bị chặn theo cả hai chiều (V71). | 0141, 0142 |
| Người mới | Nhận danh sách "Đang được quan tâm" (`POPULAR`). | 0142 |
| Sản phẩm tương tự | API công khai `/products/{id}/similar` và khối hiển thị ở trang chi tiết. | 0142 |
| Gợi ý theo nghĩa | Model bge-m3 chạy trên máy (dịch vụ `services/embedding-service`), V72 `product_embeddings`, job nền tạo vector. Trộn 0,6 điểm nghĩa với 0,4 điểm heuristic, chỉ cộng điểm nghĩa khi độ tương đồng từ 0,65 trở lên. 46/46 tin đã có vector. Dịch vụ lỗi thì tự quay về heuristic. | 0144, 0145 |
| Đo lường | V73 `recommendation_events` ghi lượt hiển thị và lượt bấm, có kiểm tra để không bị bơm số giả. | 0146 |
| Kiểm thử | Postgres UC14 23 ca, backend 1786 test, frontend 430 test, đều đạt. | 0141 → 0146 |

## 2. Còn thiếu (xếp theo mức ảnh hưởng)

1. **Chưa chứng minh được chất lượng bằng dữ liệu thật.** Đánh giá offline chỉ có 31 người mua, và ngưỡng 0,65 được chọn trên chính dữ liệu đó (Recall@8: heuristic 0,258, có điểm nghĩa 0,452). Tỉ lệ bấm thật (CTR) mới bắt đầu ghi từ 06/12.
2. **Chưa có dashboard tỉ lệ bấm cho admin.** Hiện chỉ xem được bằng câu SQL trong `docs/modules/catalog.md`.
3. **Số liệu trên dev bị lệch.** React StrictMode gọi API 2 lần nên mỗi lần mở trang ghi 2 bộ lượt hiển thị, làm tỉ lệ bấm thấp đi một nửa. Chưa có chính sách dọn dữ liệu cũ (lượt hiển thị của khách tăng theo lượt xem trang chi tiết).
4. **Khả năng mở rộng.** Truy vấn tìm láng giềng sắp xếp thêm theo `created_at` nên không dùng được index HNSW. Chưa ảnh hưởng với 46 tin, nhưng sẽ chậm khi lên hàng nghìn tin.
5. **Tin mới phải chờ tối đa khoảng 60 giây** mới có vector (`RECOMMENDATION_EMBEDDING_INDEXER_DELAY_MS`). Trong lúc đó tin vẫn được gợi ý theo heuristic.
6. **Chưa dùng ảnh**, chỉ dùng chữ. Đây là phần mở rộng, không bắt buộc.
7. **Khách chưa đăng nhập không có gợi ý ở trang chủ.** `/catalog/recommendations` chỉ dành cho `BUYER`; khách chỉ thấy khối "tương tự".

## 3. Lộ trình đề xuất

Mỗi bước là một task riêng. Mỗi bước đều phải trình phương án và chờ chủ dự án duyệt trước khi làm.

| Thứ tự | Việc | Kết quả mong đợi | Điều kiện bắt đầu |
|---|---|---|---|
| 1 | Dashboard tỉ lệ bấm cho admin (UC80): theo nguồn, nơi hiển thị, vị trí, khoảng ngày. Lọc lượt hiển thị trùng: đếm theo (người xem hoặc khách, món, nơi hiển thị) trong một khoảng ngắn, hoặc gộp theo request gần nhau. | Đọc được tỉ lệ bấm trong app; số liệu dev không còn bị nhân đôi. | Không có. Làm được ngay. |
| 2 | Đánh giá lại ngưỡng 0,65 và trọng số 0,6 trên dữ liệu bấm thật (bổ sung đầu vào cho `tools/eval_recommendations.py`); cân nhắc so sánh A/B giữa heuristic và có điểm nghĩa theo nhóm người dùng. | Ngưỡng và trọng số có căn cứ ngoài bộ dữ liệu đã dùng để chọn. | Có vài tuần dữ liệu `recommendation_events`. |
| 3 | Chính sách dọn `recommendation_events` (ví dụ giữ 180 ngày, hoặc gộp theo ngày). | Bảng không phình vô hạn. | Sau bước 1. |
| 4 | Truy vấn láng giềng dùng được HNSW: lấy top-K theo `<=>` trước, rồi mới lọc và sắp xếp phụ ở lớp ngoài. | Thời gian truy vấn ổn định khi số tin tăng. | Khi số tin ACTIVE vượt vài nghìn, hoặc đo thấy chậm. |
| 5 | Gợi ý cho khách ở trang chủ (`POPULAR` công khai). | Khách cũng thấy gợi ý ở trang chủ. | Chủ dự án quyết định có mở rộng UC14 cho khách hay không. |
| 6 | Tạo vector ngay khi tin được duyệt/sửa (sự kiện) thay vì chờ job định kỳ. | Tin mới có điểm nghĩa ngay. | Ưu tiên thấp. |
| 7 | Embedding ảnh (ví dụ CLIP) trộn với vector chữ. | Gợi ý tương tự tốt hơn với tin mô tả ngắn. | Mở rộng, cần duyệt model và tài nguyên máy. |

## 4. Việc vận hành còn lại trên dev

- Xóa container `og-shop-postgres-alpine-old` và backup `output/db-backup-2026-12-06/` khi chắc chắn không cần quay lại.
- Sửa nhãn mạng `og-shop_default` (hoặc khai báo `external`) để `docker compose` quản lý lại được container DB.
- Khi chạy backend local, phải đặt `DB_URL`/`DB_USERNAME`/`DB_PASSWORD` theo `LOCAL_DB_*`, vì `DB_URL` trong `backend/.env` trỏ tới DB cloud.
