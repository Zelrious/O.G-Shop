# Chỉ dẫn cho Antigravity — TASK-0144 đợt C: test Postgres, đánh giá offline, tài liệu

Repo: `D:\Khanh\Old but Gold\Source Code\O.G Shop`. Đợt A và B đã xong và đã được kiểm tra.

## Quy tắc bắt buộc

1. Đọc trước: `AGENTS.md`, `.agents/rules/testing.md`, `.agents/rules/documentation-and-handoff.md`, mục 3.5 và mục 4 của `docs/plans/TASK-0144-UC14-PHASE3-SEMANTIC-PLAN.md`.
2. **Không commit, không push, không đổi nhánh, không stash/reset.** Không sửa code chính (`src/main`) trong đợt này. Thấy lỗi thì ghi vào báo cáo, không tự sửa.
3. **Không chạy migration hay ghi dữ liệu vào DB ứng dụng** (cổng 55432, DB `og_shop`). Script đánh giá chỉ được đọc.
4. Không tải model và không cài package.

## File được tạo hoặc sửa

- Mới: `backend/src/test/java/com/oldbutgold/shop/modules/catalog/application/Uc14SemanticRecommendationsPostgresTest.java`
- Mới: `services/embedding-service/tools/eval_recommendations.py` và `services/embedding-service/tests/test_eval_metrics.py`
- Sửa tài liệu:
  - `docs/modules/catalog.md`: thêm mục TASK-0144 ở đầu.
  - `docs/api/CATALOG_API.md`: ghi chú hành vi `similar` và `recommendations` khi bật ngữ nghĩa; API không đổi.
  - Mới: `docs/progress/archive/TASK-0144-uc14-phase3-semantic.md`. Trạng thái `IMPLEMENTED — chờ Claude kiểm tra`. Liệt kê file và các phần chưa kiểm.
- **Không** sửa `docs/progress/STATUS.md` và `BACKLOG.md`; Claude sẽ cập nhật sau khi kiểm tra.

## Yêu cầu chi tiết

### 1. `Uc14SemanticRecommendationsPostgresTest`

- Theo đúng mẫu `Uc14BuyerRecommendationsPostgresTest`:
  - `@EnabledIfEnvironmentVariable(named = "OGSHOP_TEST_DB_URL", ...)`;
  - `PostgresTestSafetyGuard`;
  - MockMvc và JWT.
- Bật `app.recommendation.semantic.enabled=true`. Thay `EmbeddingClient` bằng bean giả (`@MockitoBean` hoặc `@TestConfiguration`) trả vector cố định 1024 chiều. Không gọi dịch vụ thật.
- Các ca:
  1. Gọi `ProductEmbeddingIndexer.indexBatch()` thì mọi tin ACTIVE có vector. Gọi lại khi không đổi gì thì 0 tin được cập nhật. Sửa tiêu đề thì đúng tin đó được cập nhật.
  2. Hai tin **không có từ chung** trong tiêu đề nhưng vector giả gần nhau (ví dụ "Canon AE-1 film" và "Pentax K1000 cổ") thì `/products/{A}/similar` xếp B lên đầu, trước tin cùng danh mục có vector xa.
  3. Bộ lọc vẫn đúng khi bật ngữ nghĩa: tin HIDDEN/SOLD/đã xóa, tin của chính người xem, tin của người bán bị chặn (V71) không xuất hiện dù vector rất gần.
  4. Gợi ý cá nhân: người mua đã xem A thì nhận B (gần A về nghĩa) và không nhận lại A.
  5. Tự lùi: xóa hết `product_embeddings`, hoặc cho client giả ném lỗi, thì kết quả bằng khi tắt tính năng và HTTP vẫn 200.
- Dùng dữ liệu tự tạo trong test, có tiền tố rõ ràng, và dọn sau mỗi ca giống test UC14 hiện có. Không dùng dữ liệu cá nhân thật.

### 2. `eval_recommendations.py`

- Đọc DB qua biến `EVAL_DB_URL`, kết nối **chỉ đọc** (`SET TRANSACTION READ ONLY`). Dùng `psycopg`/`psycopg2` nếu đã có; nếu chưa có thì dừng và báo, không cài.
- Cách làm:
  - với mỗi người mua có ít nhất 3 tín hiệu (VIEW, giỏ, đơn, trả giá), giấu tương tác mới nhất;
  - tạo top 8 bằng hai cấu hình:
    - (a) heuristic: điểm danh mục giống backend, viết lại tối giản;
    - (b) trộn với cosine trên `product_embeddings`, `w = 0.6`;
  - chỉ xét ứng viên ACTIVE, không phải tin của chính người đó.
- Tính Recall@8, NDCG@8, độ phủ tin (số tin khác nhau xuất hiện / số tin ACTIVE) và độ phủ danh mục.
- In bảng markdown, ghi kèm số người mua được đánh giá và lưu ý rằng mẫu nhỏ.
- Tách hàm tính chỉ số ra để test được.
- `test_eval_metrics.py`: test Recall@K và NDCG@K bằng ví dụ tay (gồm trường hợp trúng ở vị trí 1, vị trí K, và không trúng).

## Khi xong, báo lại

- Danh sách file.
- Nếu chạy được: kết quả `python -m pytest -q services/embedding-service/tests`. Ghi rõ test Postgres chưa chạy (Claude sẽ chạy trên container pgvector tạm).
- Chỗ nào làm khác chỉ dẫn, kèm lý do.
