# Chỉ dẫn cho Antigravity — TASK-0144 đợt B: backend dùng embedding cho gợi ý

Repo: `D:\Khanh\Old but Gold\Source Code\O.G Shop`. Đợt A (dịch vụ embedding, V72) đã xong và đã được kiểm tra.

## Quy tắc bắt buộc

1. Đọc trước: `AGENTS.md`, `backend/AGENTS.md`, `.agents/rules/backend.md`, `.agents/rules/testing.md`, mục 3.4 của `docs/plans/TASK-0144-UC14-PHASE3-SEMANTIC-PLAN.md`, `docs/modules/catalog.md`.
2. **Không commit, không push, không đổi nhánh, không stash/reset.** `BuyerRecommendationService.java` đang có thay đổi chưa commit của TASK-0141/0142: sửa tiếp trên bản hiện tại, không viết lại từ đầu, không bỏ hành vi đang có (tín hiệu mạnh, loại món đã xem, `POPULAR`, `diversify`, lọc chặn V71).
3. **Không thêm dependency Maven** (không dùng `pgvector-java`). Vector truyền vào SQL dạng chuỗi `'[0.1,0.2,...]'` kèm `::vector`; luôn dùng tham số `?`, không nối chuỗi dữ liệu người dùng vào SQL.
4. Controller không đổi; API và trường `source` giữ nguyên. Không sửa frontend.
5. Controller chỉ gọi application service. Module khác không được đọc repository của catalog.

## File được tạo hoặc sửa

- Mới: `backend/src/main/java/com/oldbutgold/shop/modules/catalog/infrastructure/embedding/EmbeddingClient.java`
- Mới: `backend/src/main/java/com/oldbutgold/shop/shared/config/EmbeddingProperties.java`, hoặc đặt trong catalog nếu hợp lý hơn; nêu lý do.
- Mới: `backend/src/main/java/com/oldbutgold/shop/modules/catalog/application/ProductEmbeddingIndexer.java`
- Mới: `backend/src/main/java/com/oldbutgold/shop/modules/catalog/application/SemanticRecommendationSupport.java` (hoặc tên tương đương), nơi tính vector sở thích, truy vấn láng giềng và trộn điểm.
- Sửa: `backend/src/main/java/com/oldbutgold/shop/modules/catalog/application/BuyerRecommendationService.java`
- Sửa: `backend/src/main/resources/application.yml`
- Sửa nếu cần: lớp bật `@EnableScheduling` (đã có scheduler khác, kiểm tra trước).
- Test mới trong `backend/src/test/java/com/oldbutgold/shop/modules/catalog/application/`:
  - `SemanticRecommendationSupportTest`
  - `ProductEmbeddingIndexerTest`
  - `BuyerRecommendationSemanticFallbackTest`

## Yêu cầu chi tiết

### 1. Cấu hình (`application.yml`)

```yaml
app:
  embedding:
    base-url: ${EMBEDDING_SERVICE_URL:http://localhost:8002}
    internal-token: ${EMBEDDING_INTERNAL_TOKEN:}
    model-name: ${EMBEDDING_MODEL_NAME:BAAI/bge-m3}
    connect-timeout: ${EMBEDDING_CONNECT_TIMEOUT:PT2S}
    read-timeout: ${EMBEDDING_READ_TIMEOUT:PT30S}
  recommendation:
    semantic:
      enabled: ${RECOMMENDATION_SEMANTIC_ENABLED:false}
      weight: ${RECOMMENDATION_SEMANTIC_WEIGHT:0.6}
      neighbors: ${RECOMMENDATION_SEMANTIC_NEIGHBORS:50}
      indexer-delay-ms: ${RECOMMENDATION_EMBEDDING_INDEXER_DELAY_MS:60000}
```

### 2. `EmbeddingClient`

- Viết theo mẫu `identity/infrastructure/ekyc/EkycClient.java`: RestClient, header `X-Internal-Token`, đủ timeout.
- `List<float[]> embed(List<String> texts)`.
- Mọi lỗi (mạng, 4xx/5xx, số chiều sai) thì ném một exception riêng của catalog, để phía gọi tự lùi về cách cũ.

### 3. `ProductEmbeddingIndexer`

- `@Scheduled(fixedDelayString = "${app.recommendation.semantic.indexer-delay-ms:60000}")`. Chỉ làm việc khi `enabled=true`.
- Mỗi lượt lấy tối đa 32 tin `status='ACTIVE' AND deleted_at IS NULL` mà:
  - chưa có dòng trong `public.product_embeddings`, hoặc
  - có `content_hash` khác hash hiện tại, hoặc
  - có `model_name` khác model hiện tại.
- Văn bản đầu vào theo mục 3.2 của kế hoạch; `content_hash = sha256(model_name + "\n" + text)` dạng hex.
- Gọi client theo lô, rồi upsert (`INSERT ... ON CONFLICT (product_id) DO UPDATE`).
- Gọi client lỗi thì log `warn` một dòng (không log nội dung) rồi kết thúc lượt. Không ném lỗi ra ngoài.
- Có phương thức public `int indexBatch()` để test và kiểm tra thủ công gọi trực tiếp.

### 4. Trộn điểm

**Sản phẩm tương tự:**
- Nếu bật và tin nguồn có vector: lấy `neighbors` láng giềng gần nhất bằng SQL. Truy vấn phải `JOIN og_compat.products p` với đủ điều kiện đang dùng: `p.status='ACTIVE'`, `p.deleted_at IS NULL`, không phải tin của người xem, không thuộc người bán bị chặn, không phải chính tin nguồn. Sắp xếp theo `e.embedding <=> ?::vector`.
- Gộp tập ứng viên này với ứng viên heuristic (`findCandidateIds`). Với mỗi ứng viên:
  `final = w·sim + (1−w)·(heuristic / maxHeuristic)`
  trong đó `sim = 1 − distance`, kẹp về khoảng [0, 1]; ứng viên không có vector thì `sim = 0`.
- Sau đó vẫn qua `isRecommendable`, rồi sắp xếp ổn định như cũ và `diversify`.

**Gợi ý cho bạn:**
- Vector sở thích = trung bình có trọng số các vector của món trong lịch sử. Trọng số là trọng số tín hiệu hiện có (VIEW 3, SEARCH khớp chia đều, giỏ 5, đã mua 4, trả giá 6) nhân `timeDecay`. Chuẩn hóa L2 kết quả.
- Lấy láng giềng của vector sở thích như trên, nhưng **loại thêm** `excludedProductIds`.
- Không có vector lịch sử nào thì bỏ qua phần ngữ nghĩa. `POPULAR` giữ nguyên.

**Tự lùi về cách cũ:** khi `enabled=false`, thiếu vector, hoặc client/SQL ném lỗi thì trả **đúng** kết quả thuật toán hiện tại. Ghi log `debug`, không trả 5xx.

### 5. Test unit (Mockito, không cần DB)

- Công thức trộn: chuẩn hóa heuristic; ứng viên không có vector thì `sim = 0`; `w = 0` cho kết quả giống heuristic thuần.
- Vector sở thích: trọng số và bán rã đúng; chuẩn L2 = 1; lịch sử rỗng thì trả rỗng.
- Indexer:
  - chỉ lấy tin thiếu vector hoặc khác hash;
  - client lỗi thì không ghi DB và không ném lỗi;
  - tắt tính năng thì không gọi client.
- Tự lùi: client ném lỗi thì `similarProducts` và `recommendForBuyer` trả giống hệt khi tắt tính năng.

## Khi xong, báo lại

- Danh sách file, kèm giải thích ngắn công thức đã cài.
- Nếu chạy được: kết quả `backend\mvnw.cmd -o test -Dtest="*Semantic*,*EmbeddingIndexer*,BuyerRecommendation*"`. Không chạy được thì ghi "chưa chạy".
- Chỗ nào làm khác chỉ dẫn, kèm lý do.
