# TASK-0144 — Kế hoạch UC14 giai đoạn 3: gợi ý dựa trên embedding nội dung (pgvector)

- **Trạng thái:** ĐÃ DUYỆT VÀ ĐÃ LÀM (2026-12-06, D1 = bge-m3). Kết quả: [task](../progress/archive/TASK-0144-uc14-phase3-semantic.md).
- **Người thực hiện:** Antigravity (`agy`), theo 3 chỉ dẫn A, B, C. Claude kiểm tra sau mỗi đợt.
- **Cơ sở:** tài liệu nghiên cứu "Gợi Ý Sản Phẩm RAG" và hiện trạng sau TASK-0141/0142.

## 1. Vì sao cần làm

- Gợi ý hiện tại (TASK-0141/0142) chỉ dựa trên trùng danh mục và trùng chữ trong tiêu đề. Ví dụ "máy ảnh film Canon" và "Pentax K1000 cổ" không có từ chung nên khó được gợi ý cho nhau.
- O.G Shop là sàn đồ cũ, mỗi tin thường chỉ có 1 món. Bán xong là món đó biến mất, nên kiểu gợi ý "người mua A cũng mua B" của Shopee/Amazon gần như không có dữ liệu. Lõi gợi ý phải dựa vào **nội dung tin** (tiêu đề, mô tả, danh mục, tình trạng). Hành vi người dùng chỉ dùng để biết họ thích loại nội dung nào.
- DB đã cài pgvector 0.8.6, nên không cần thêm hệ thống mới như Qdrant hay OpenSearch.

## 2. Phạm vi

**Làm:**
1. Dịch vụ Python mới `services/embedding-service`. Nó tạo vector cho văn bản sản phẩm, chạy trên máy mình và chỉ nghe ở `127.0.0.1`.
2. Migration V72 thêm bảng `public.product_embeddings` và index HNSW.
3. Backend (module catalog):
   - job nền tạo hoặc cập nhật vector cho tin ACTIVE còn thiếu vector hoặc đã đổi nội dung;
   - "Sản phẩm tương tự" và "Gợi ý cho bạn" trộn điểm ngữ nghĩa với điểm heuristic hiện có;
   - tự lùi về cách hiện tại khi tắt tính năng, khi dịch vụ lỗi hoặc khi thiếu vector.
4. Script đánh giá offline (Recall@K, NDCG@K, độ phủ), so sánh trước và sau.
5. Test và tài liệu.

**Không làm trong task này:**
- tìm kiếm ngữ nghĩa ở ô tìm kiếm (UC12);
- trợ lý chat RAG;
- embedding ảnh;
- gọi LLM hay API ngoài;
- sửa frontend. API và `source` giữ nguyên.

## 3. Thiết kế

### 3.1. Dữ liệu (V72)

```sql
CREATE TABLE public.product_embeddings (
  product_id   bigint PRIMARY KEY REFERENCES public.products(product_id) ON DELETE CASCADE,
  model_name   varchar(100) NOT NULL,
  content_hash char(64)     NOT NULL,   -- sha256(model_name + văn bản đầu vào)
  embedding    vector(<DIM>) NOT NULL,  -- DIM theo model đã chọn (mục 5, D1)
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_product_embeddings_hnsw ON public.product_embeddings USING hnsw (embedding vector_cosine_ops);
```

- Bảng mới chưa có dữ liệu, nên không phải chuyển dữ liệu. Lock không đáng kể.
- Phục hồi: dù xóa bảng thì gợi ý vẫn tự lùi về heuristic.
- Thuộc module catalog. Chỉ lưu nội dung công khai, không có dữ liệu cá nhân.

### 3.2. Văn bản đầu vào cho mỗi tin

`"{title}. {tên các danh mục}. Tình trạng: {condition}. {description}"`. Chỉ lấy dữ liệu công khai của tin. Mô tả hiện ngắn (trung bình 93 ký tự), cắt ở 2.000 ký tự.

### 3.3. Dịch vụ embedding (Python, FastAPI)

- `POST /api/v1/embeddings`:
  - nhận `{texts: [...]}`, tối đa 64 văn bản, mỗi văn bản tối đa 4.000 ký tự;
  - trả `{model, dim, vectors}`, vector đã chuẩn hóa L2;
  - cần header `X-Internal-Token`.
- `GET /api/v1/embeddings/health`.
- Model nạp một lần khi khởi động. Tên model và token lấy từ biến môi trường. Thiếu token thì không khởi động (fail-closed, giống eKYC).

### 3.4. Backend

- `catalog/infrastructure/embedding/EmbeddingClient`: dùng RestClient, có timeout và token, giống `EkycClient`. Không thêm thư viện Java nào; vector truyền vào SQL dạng chuỗi `'[...]'::vector`.
- `catalog/application/ProductEmbeddingIndexer` chạy `@Scheduled`, mặc định mỗi 60 giây khi bật. Mỗi lượt:
  - lấy tối đa 32 tin ACTIVE mà chưa có vector hoặc có `content_hash` khác;
  - gọi dịch vụ, rồi upsert vào bảng;
  - nếu lỗi thì ghi log rồi thử lại ở lượt sau, không làm hỏng luồng nào khác.
- Cấu hình:
  - `app.recommendation.semantic.enabled`, mặc định `false`; ở local bật bằng biến môi trường;
  - `app.embedding.base-url`, `internal-token`, `model-name`, `timeout`;
  - `app.recommendation.semantic.weight`, mặc định 0,6.
- **Sản phẩm tương tự:** lấy K = 50 láng giềng gần nhất của tin đang xem bằng `<=>` trong SQL, kèm đủ bộ lọc hiện tại (ACTIVE, chưa xóa, không phải tin của người xem, không thuộc người bán bị chặn, bỏ chính tin đó). Gộp với ứng viên heuristic, rồi tính:
  `điểm = w·sim + (1−w)·heuristic_chuẩn_hóa`
  trong đó `sim = 1 − cosine_distance`, và heuristic được chuẩn hóa về 0..1 theo giá trị lớn nhất trong lượt.
  Vẫn chạy `diversify` (tối đa 2 món mỗi người bán, 3 món mỗi danh mục).
- **Gợi ý cho bạn:**
  - vector sở thích = trung bình có trọng số các vector của món trong lịch sử (trọng số = trọng số tín hiệu hiện có × bán rã theo thời gian);
  - lấy láng giềng gần nhất của vector đó, gộp với ứng viên heuristic rồi trộn điểm như trên;
  - vẫn loại món đã xem, trong giỏ, đã mua, đã trả giá;
  - người mới vẫn nhận `POPULAR` như hiện tại.
- **Tự lùi về cách cũ:** khi tính năng tắt, thiếu vector của tin nguồn hoặc của lịch sử, hoặc truy vấn vector lỗi, thì trả đúng kết quả của thuật toán hiện tại.

### 3.5. Đánh giá offline

Script Python chỉ đọc DB, đặt ở `services/embedding-service/tools/eval_recommendations.py`:
- Cách làm: với mỗi người mua có ít nhất 3 tín hiệu, giấu tương tác mới nhất, gợi ý từ phần còn lại, rồi xem món bị giấu có lọt top K hay không.
- Báo cáo Recall@8, NDCG@8, độ phủ danh mục và độ phủ tin, cho hai cấu hình: heuristic thuần và trộn ngữ nghĩa.
- Dữ liệu nhỏ (32 người, 46 tin đang bán), nên kết quả chỉ mang tính minh họa. Phải ghi rõ điều này trong báo cáo.

## 4. Tiêu chí hoàn thành

1. Bộ test `Uc14BuyerRecommendationsPostgresTest` hiện có (10 ca) vẫn đạt khi tính năng tắt và cả khi bật.
2. Thêm các test mới đạt:
   - Python: xác thực token, giới hạn đầu vào, vector chuẩn hóa. Dùng model giả nên không phải tải model khi chạy test.
   - Backend unit: công thức trộn điểm, tự lùi khi client lỗi hoặc tính năng tắt, vector sở thích.
   - Postgres với pgvector:
     - job nền ghi vector;
     - "tương tự" xếp theo vector mà vẫn giữ đủ bộ lọc;
     - hai tin khác chữ nhưng cùng nghĩa (dữ liệu test cố định) được xếp gần nhau;
     - tự lùi khi thiếu vector.
3. Backend chạy đủ bộ test, 0 lỗi; frontend không đổi.
4. Trên app thật (bật tính năng, chạy dịch vụ local):
   - `/products/{id}/similar` trả món cùng nghĩa;
   - gợi ý cá nhân khác trước;
   - tắt dịch vụ thì vẫn trả kết quả.
5. Có bảng số đánh giá offline cho hai cấu hình.
6. Tài liệu đã cập nhật: `docs/modules/catalog.md`, `docs/api/CATALOG_API.md` (ghi chú hành vi), `STATUS.md`, `BACKLOG.md`, file task. Không commit.

## 5. Quyết định cần chủ dự án chọn

| Mã | Câu hỏi | Đề xuất |
|---|---|---|
| D1 | Model embedding | **`BAAI/bge-m3`** (dense 1024 chiều, tốt cho tiếng Việt, tải khoảng 2,3 GB, cần khoảng 2,5 GB RAM). Phương án nhẹ: `intfloat/multilingual-e5-small` (384 chiều, khoảng 470 MB). |
| D2 | Cho phép tải model từ Hugging Face về máy | Cần đồng ý. `sentence-transformers` và `torch` đã có sẵn trong Python của máy, nên không phải cài thêm gói Python. |
| D3 | Cho Antigravity chạy lệnh (test, docker) không hỏi từng bước (`--dangerously-skip-permissions`) | **Không.** Antigravity chỉ sửa file (`--mode accept-edits`); Claude chạy test và kiểm chứng. |
| D4 | Tạo container test tạm `pgvector/pgvector:pg17` (cổng 55532) để chạy test Postgres, xóa sau khi xong | Có (các task trước đã làm như vậy). |

## 6. Thứ tự thực hiện và kiểm tra

| Đợt | Antigravity làm | Claude kiểm tra |
|---|---|---|
| A | Dịch vụ embedding, test Python, migration V72 | Review diff; chạy pytest; chạy V72 trên container test |
| B | `EmbeddingClient`, indexer, trộn điểm cho tương tự và cá nhân, test unit | Review diff; `mvnw test`; chạy test Postgres UC14 |
| C | Test Postgres mới, script đánh giá, tài liệu | Chạy toàn bộ test; app thật; số đánh giá; cập nhật sheet |

Mỗi đợt có file chỉ dẫn riêng: `docs/plans/TASK-0144-antigravity-brief-{A,B,C}.md`.

## 7. Rủi ro

- Model lớn làm chậm khởi động máy dev. Có thể đổi sang e5-small (D1).
- Dữ liệu ít, nên chỉ số đánh giá dao động mạnh. Không nên khẳng định "tốt hơn X%" trong báo cáo.
- `BuyerRecommendationService` đang có thay đổi chưa commit của TASK-0141/0142. Antigravity phải sửa tiếp trên đó, không được ghi đè.
- Tắt dịch vụ embedding thì vector cũ vẫn còn trong bảng; tin sửa nội dung sau đó sẽ dùng vector cũ tới khi dịch vụ chạy lại. Chấp nhận được, vì bộ lọc ACTIVE vẫn áp dụng.
