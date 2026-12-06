# O.G Shop Embedding Microservice

Dịch vụ FastAPI nội bộ tạo vector embedding văn bản phục vụ gợi ý sản phẩm theo ngữ nghĩa (UC14 giai đoạn 3) của O.G Shop.

## Phạm vi dữ liệu và ranh giới bảo mật

- **Chỉ dùng cho nội dung tin đăng công khai** (tiêu đề, tên danh mục, tình trạng, mô tả của tin đăng sản phẩm). Tuyệt đối không gửi dữ liệu cá nhân (PII), hồ sơ eKYC, tin nhắn riêng tư hoặc bằng chứng tranh chấp vào dịch vụ này.
- Chạy hoàn toàn cục bộ trên máy chủ nội bộ, không gửi dữ liệu ra dịch vụ ngoài.
- Chỉ lắng nghe tại `127.0.0.1`. Trình duyệt không gọi trực tiếp; chỉ backend Spring Boot gọi kèm header `X-Internal-Token`.
- Không ghi log nội dung văn bản đầu vào hay giá trị token; chỉ ghi log số lượng văn bản đã mã hóa.

## Endpoint

- `GET /api/v1/embeddings/health`: trả `{status, model, dim, ready}`, không cần token.
- `POST /api/v1/embeddings`: yêu cầu header `X-Internal-Token`.
  - Body: `{ "texts": ["..."] }` gồm từ 1 đến 64 văn bản; mỗi văn bản sau khi `strip` không rỗng và tối đa 4.000 ký tự (vi phạm trả `422`).
  - Trả về: `{ "model": str, "dim": int, "vectors": [[float]] }` với mỗi vector đã chuẩn hóa L2.
  - Thiếu `EMBEDDING_INTERNAL_TOKEN` trả `503`; thiếu hoặc sai header `X-Internal-Token` trả `401`.

## Biến môi trường

Sao chép `.env.example` thành `.env` và cập nhật giá trị cục bộ:

| Biến | Mặc định | Mô tả |
|---|---|---|
| `EMBEDDING_INTERNAL_TOKEN` | *(bắt buộc)* | Mã xác thực nội bộ dùng cho header `X-Internal-Token`, khớp với backend Spring Boot. Nếu chưa cấu hình, mọi yêu cầu `POST /api/v1/embeddings` trả `503`. |
| `EMBEDDING_MODEL_NAME` | `BAAI/bge-m3` | Tên model `sentence-transformers` nạp khi khởi động (1024 chiều). |
| `EMBEDDING_PORT` | `8002` | Cổng lắng nghe trên `127.0.0.1`. |

## Cách chạy cục bộ

```powershell
python services/embedding-service/app.py
```

Dịch vụ lắng nghe mặc định tại `http://127.0.0.1:8002`.

## Bật gợi ý ngữ nghĩa trên môi trường dev (TASK-0146)

1. Tạo token ngẫu nhiên và đặt **cùng một giá trị** ở hai file local (cả hai đều bị `.gitignore`, không commit):
   - `services/embedding-service/.env`: `EMBEDDING_INTERNAL_TOKEN=<token>`;
   - `backend/.env` (và `.env` ở gốc nếu bạn chạy backend từ gốc repo): `EMBEDDING_INTERNAL_TOKEN=<token>`, `EMBEDDING_SERVICE_URL=http://127.0.0.1:8002`, `RECOMMENDATION_SEMANTIC_ENABLED=true`.

   ```powershell
   python -c "import secrets; print(secrets.token_urlsafe(48))"
   ```

2. Chạy dịch vụ trong một cửa sổ riêng. Lần đầu nạp model mất khoảng 1 phút; model `BAAI/bge-m3` (khoảng 4,3 GB trong cache) được tải về cache của Hugging Face nếu máy chưa có:

   ```powershell
   python services/embedding-service/app.py
   ```

   Kiểm tra: `GET http://127.0.0.1:8002/api/v1/embeddings/health` trả `"ready": true`.

3. Khởi động lại backend. Flyway chạy V72 (bảng vector), V73 (sự kiện gợi ý) và V74 (xác nhận hiển thị). Job nền `ProductEmbeddingIndexer` tạo vector cho tin ACTIVE theo lô 32 tin, mỗi 60 giây (`RECOMMENDATION_EMBEDDING_INDEXER_DELAY_MS`).

Dịch vụ tắt hoặc lỗi thì API gợi ý vẫn trả 200 bằng thuật toán heuristic. Muốn tắt hẳn, đặt `RECOMMENDATION_SEMANTIC_ENABLED=false`.

## Cách chạy test

Bộ test dùng `FakeEmbedder` nên chạy nhanh và không cần tải model thật:

```powershell
python -m pytest -q services/embedding-service/tests
```
