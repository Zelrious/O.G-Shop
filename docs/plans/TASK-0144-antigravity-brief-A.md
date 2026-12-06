# Chỉ dẫn cho Antigravity — TASK-0144 đợt A: dịch vụ embedding + migration V72

Bạn là agent thực hiện. Repo: `D:\Khanh\Old but Gold\Source Code\O.G Shop` (Spring Boot + React + PostgreSQL/Flyway + các service Python).

## Quy tắc bắt buộc

1. Đọc trước: `AGENTS.md`, `.agents/rules/database.md`, `.agents/rules/security.md`, `.agents/rules/testing.md` và kế hoạch `docs/plans/TASK-0144-UC14-PHASE3-SEMANTIC-PLAN.md` (mục 3.1–3.3).
2. **Không commit, không push, không đổi nhánh, không stash/reset.** Working tree đang có nhiều thay đổi chưa commit của task khác. Không sửa, không revert file nào ngoài danh sách được phép bên dưới.
3. **Không tải model và không cài package** (pip/npm/maven). Mọi test phải chạy được mà không cần model thật.
4. Không gửi dữ liệu ra dịch vụ ngoài. Dịch vụ chỉ nghe ở `127.0.0.1`.
5. Không sửa các migration đã có (V1–V71).
6. Viết comment và thông báo lỗi bằng tiếng Việt, giống phong cách hiện có.

## File được tạo hoặc sửa

- Mới: `services/embedding-service/` gồm:
  - `app.py`
  - `internal_auth.py`
  - `embedder.py`
  - `requirements.txt`
  - `README.md`
  - `.env.example` (không có secret thật)
  - `tests/test_embedding_api.py`
  - `tests/__init__.py` nếu cần
- Mới: `backend/src/main/resources/db/migration/V72__product_embeddings.sql`
- Sửa: `.gitignore`, chỉ khi cần thêm `services/embedding-service/.env`.

## Yêu cầu chi tiết

### 1. `embedder.py`

- Lớp `Embedder` có hai thuộc tính `model_name`, `dim` và phương thức `encode(texts: list[str]) -> list[list[float]]`.
- Mỗi vector trả về đã chuẩn hóa L2, độ dài bằng `dim`.
- Bản thật dùng `sentence_transformers.SentenceTransformer(model_name)`, import lười bên trong hàm khởi tạo. Gọi `encode(..., normalize_embeddings=True)`.
- Model đọc từ biến môi trường `EMBEDDING_MODEL_NAME`. Mặc định `BAAI/bge-m3` (1024 chiều); số chiều lấy từ model sau khi nạp.
- Có `FakeEmbedder(dim=8)` cho test. Nó cho vector tất định: băm từng từ vào các ô, rồi chuẩn hóa. Nhờ vậy hai câu có nhiều từ chung sẽ gần nhau hơn.

### 2. `internal_auth.py`

- Giống `services/ekyc-service/internal_auth.py`: header `X-Internal-Token`, so sánh bằng `hmac.compare_digest`.
- Thiếu biến `EMBEDDING_INTERNAL_TOKEN` thì trả 503 cho mọi request. Sai hoặc thiếu token thì trả 401.

### 3. `app.py` (FastAPI)

- `GET /api/v1/embeddings/health` trả `{status, model, dim, ready}`, không cần token.
- `POST /api/v1/embeddings` (cần token):
  - body `{ "texts": [str] }`, từ 1 đến 64 văn bản; mỗi văn bản sau khi `strip` không rỗng và tối đa 4.000 ký tự;
  - vi phạm giới hạn thì trả 422;
  - trả `{ "model": str, "dim": int, "vectors": [[float]] }`.
- Embedder tạo một lần, có thể thay qua dependency để test dùng `FakeEmbedder`.
- `if __name__ == "__main__"`: chạy uvicorn ở host `127.0.0.1`, cổng lấy từ `EMBEDDING_PORT` (mặc định 8002).
- Không log nội dung văn bản; chỉ log số lượng.

### 4. `tests/test_embedding_api.py`

Dùng `fastapi.testclient` và `FakeEmbedder`. Kiểm tra:
- thiếu hoặc sai token thì 401;
- chưa cấu hình token thì 503;
- danh sách rỗng, 65 văn bản, văn bản rỗng, văn bản dài 4.001 ký tự đều trả 422;
- trường hợp hợp lệ: đúng số vector, đúng `dim`, chuẩn L2 ≈ 1;
- health không cần token.

### 5. `requirements.txt`

Liệt kê `fastapi`, `uvicorn`, `pydantic`, `sentence-transformers`, `numpy`, `python-dotenv`, ghi kèm phiên bản tối thiểu. **Không cài.**

### 6. `README.md`

Ghi: cách chạy, các biến môi trường, rằng dịch vụ chỉ dùng cho nội dung tin công khai, và cách chạy test.

### 7. `V72__product_embeddings.sql`

Tạo bảng `public.product_embeddings` đúng như mục 3.1 của kế hoạch, với `vector(1024)`. Thêm `COMMENT ON TABLE` bằng tiếng Việt. Index:
- HNSW `vector_cosine_ops`;
- index thường trên `(model_name)`.

Không tạo view `og_compat` (backend sẽ truy cập `public.product_embeddings` trực tiếp). Extension `vector` đã có từ V1, không cần `CREATE EXTENSION`.

## Khi xong, báo lại

- Danh sách file đã tạo hoặc sửa.
- Nếu bạn chạy được lệnh: kết quả `python -m pytest -q services/embedding-service/tests`. Không chạy được thì ghi "chưa chạy".
- Điểm nào bạn chưa chắc hoặc đã làm khác chỉ dẫn, kèm lý do.
