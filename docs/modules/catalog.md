# Catalog Module

## TASK-0158 — Người bán hết hạn eKYC tạm ngưng bán (2026-12-15)

- Mọi tin (cả tin cũ 1 món) chỉ bán khi Người bán có eKYC còn hạn (`IdentityCatalogFacade.isSellerEkycSuspended` / `findSuspendedSellerIds`). Hết hạn: `searchProductsMulti`, gợi ý (`BuyerRecommendationService`) và trang công khai Người bán bỏ tin của họ; `getProductDetail` trả `sellerSuspended = true`; gửi duyệt, mở bán lại, đóng phí tin và KTV duyệt tin → 409. Không đổi trạng thái tin, nên KTV duyệt eKYC mới là tin hiện lại. [Task](../progress/active/TASK-0158-seller-ekyc-expiry.md)

## Tin hết hàng vẫn công khai — TASK-0155 / 2026-12-15

- `ProductEntity.isPubliclyVisible()` = chưa xóa + có `public_revision_id` + trạng thái `ACTIVE`/`RESERVED`/`SOLD`. Tìm kiếm (`searchProducts`) và chi tiết (`getProductDetail`) dùng định nghĩa này (BR-UC12-01, BR-UC13-01).
- `ProductEntity.isSoldOut()` = khác `ACTIVE` hoặc hết `quantity_available`. `ProductSummaryResponse` và `ProductDetailResponse` có thêm `soldOut`; chi tiết tin hết hàng trả `quantityAvailable = 0` (tin LEGACY `RESERVED` có thể chưa ghi `quantity_held`).
- `isPubliclyListed()` (chỉ `ACTIVE`) vẫn dùng cho mua ngay; gợi ý lọc thêm `!isSoldOut()` / `quantity_available > 0`. "Tương tự" của một tin hết hàng vẫn chạy, nhưng chỉ đưa món còn mua được.
- Frontend: `ProductCard` hiện nhãn "Hết hàng"; `ProductDetailView` hiện nhãn và thông báo, khóa "Thêm vào giỏ", "Mua ngay" và "Đề xuất Trả giá" (vẫn nhắn tin được). [Task](../progress/active/TASK-0155-qa-group-b-offer-cap-sold-out.md)

## TASK-0154 — Tìm kiếm escape ký tự đại diện (2026-12-14)

- `CatalogService.searchProducts` escape `%`, `_`, `\` trong `query` bằng helper dùng chung `shared/persistence/SqlLikePatterns.escape` (ký tự thoát `\`), nên `query=%` không còn trả mọi tin.

## Một định nghĩa "tin mở bán công khai" — TASK-0152 / 2026-12-09

- `ProductEntity.isPubliclyListed()` = `ACTIVE` + chưa xóa + có `public_revision_id`. Tìm kiếm, chi tiết, gợi ý (heuristic + ngữ nghĩa), mua ngay (`DefaultCatalogCommerceFacade.getActiveProduct` và `getProductForCheckoutLock`) và hồ sơ người bán công khai đều dùng điều kiện này, khớp với giỏ hàng/thanh toán nhóm vốn đã đòi phiên bản công khai.
- Lý do: tin LEGACY chưa qua duyệt mới (chỉ có phiên bản `LEGACY_MIGRATION`; V16 ghi rõ không là bằng chứng nội dung khi thanh toán) trước đây hiện ở tìm kiếm và mua ngay được nhưng thêm vào giỏ bị từ chối.
- Hợp đồng đổi: mua ngay tin ACTIVE chưa có phiên bản công khai nay bị từ chối (409 `ProductStateConflictException`, không tạo đơn). Tin LEGACY vẫn mua ngay được nếu đã có phiên bản công khai.
- Test Postgres tạo tin bằng SQL phải gọi `shared.testsupport.PublicRevisionTestFixture.publish(jdbc, productId)` để có phiên bản công khai hợp lệ (đủ chuỗi nộp duyệt → KTV duyệt → đánh giá phí → thu phí nếu có).
- Dữ liệu dev: 14 tin seed `[TEST P01…]` không còn công khai cho tới khi được gửi duyệt lại. Báo cáo admin UC80 không đổi. [Task](../progress/active/TASK-0152-qa-high-priority-fixes.md)

## Đo lượt hiển thị và lượt bấm của gợi ý — TASK-0146 / 2026-12-06

- Bảng `public.recommendation_events` lưu mỗi món theo `request_id`, nơi hiển thị, nguồn, vị trí và người xem. V74 phân biệt danh sách API đã gửi (`SERVED`) với lượt hiển thị đã được giao diện xác nhận (`IMPRESSION`). Khóa duy nhất `(request_id, product_id, event_type)` ngăn ghi trùng lượt bấm.
- Frontend gọi `POST /api/v1/catalog/recommendations/{requestId}/impressions` sau khi render kết quả hiện hành. Phản hồi bị giao diện bỏ qua chỉ để lại `SERVED` và không tính vào CTR. Các dòng `IMPRESSION` có từ trước V74 giữ nguyên.
- Endpoint `POST /api/v1/catalog/recommendations/{requestId}/clicks` kiểm tra món, cửa sổ 24 giờ và người xem. Nếu lượt bấm đến trước xác nhận, nó xác nhận riêng món được bấm. Dòng `CLICK` sao chép nguồn, nơi hiển thị và vị trí từ `IMPRESSION`.
- V73 cũng tạo lại `ix_interaction_user_recent` và `ix_interaction_product_metric` trên `interaction_events` (có ở V20, mất khi gộp bảng ở V22).
- Chưa có: dashboard admin, dọn dữ liệu cũ (lượt hiển thị của khách ở trang chi tiết tăng theo lượt xem trang).
- Đánh giá mức hoàn thiện (khoảng 85%) và lộ trình tiếp theo của UC14: [UC14-RECOMMENDATION-ROADMAP](../plans/UC14-RECOMMENDATION-ROADMAP.md).

Tỉ lệ bấm theo nguồn và nơi hiển thị trong 30 ngày:

```sql
SELECT surface, source,
       count(*) FILTER (WHERE event_type = 'IMPRESSION') AS impressions,
       count(*) FILTER (WHERE event_type = 'CLICK')      AS clicks,
       round(100.0 * count(*) FILTER (WHERE event_type = 'CLICK')
             / NULLIF(count(*) FILTER (WHERE event_type = 'IMPRESSION'), 0), 2) AS ctr_percent
FROM public.recommendation_events
WHERE occurred_at >= now() - interval '30 days'
  AND event_type IN ('IMPRESSION', 'CLICK')
GROUP BY surface, source
ORDER BY surface, source;
```

Thay `GROUP BY surface, source` bằng `GROUP BY position` để xem tỉ lệ bấm theo vị trí.

## Ngưỡng độ tương đồng cho gợi ý ngữ nghĩa — TASK-0145 / 2026-12-06

- `app.recommendation.semantic.min-similarity` (mặc định 0,65, biến `RECOMMENDATION_SEMANTIC_MIN_SIMILARITY`): láng giềng có cosine dưới ngưỡng bị lọc ngay trong SQL (`<=> ≤ 1 − ngưỡng`) và tính `sim = 0` khi trộn điểm. Món không đạt ngưỡng chỉ còn điểm heuristic.
- Lý do: với bge-m3 trên tin ngắn, cặp cùng danh mục có trung vị cosine 0,588, cặp khác danh mục 0,549; khoảng 90% cặp khác danh mục dưới 0,667. Không có ngưỡng thì mọi ứng viên đều được cộng điểm và lấp cuối danh sách.
- Ngưỡng gắn với model: đổi model phải đo lại bằng `tools/eval_recommendations.py --min-similarity`.

## Gợi ý UC14 giai đoạn 3: trộn điểm ngữ nghĩa bằng pgvector — TASK-0144 / 2026-12-06

- Bảng `public.product_embeddings` (V72): một vector `vector(1024)` cho mỗi tin, kèm `model_name`, `content_hash`, index HNSW cosine. Chỉ chứa nội dung công khai của tin. Xóa bảng thì gợi ý vẫn tự lùi về heuristic.
- Dịch vụ `services/embedding-service` (FastAPI, `127.0.0.1:8002`, model `BAAI/bge-m3`), bắt buộc header `X-Internal-Token`; thiếu token cấu hình thì trả 503.
- `ProductEmbeddingIndexer` (`@Scheduled`, mặc định 60 giây): mỗi lượt tối đa 32 tin ACTIVE thiếu vector hoặc đổi nội dung (`sha256(model + "\n" + văn bản)`). Văn bản: `"{title}. {danh mục}. Tình trạng: {condition}. {description≤2000}"`. Dịch vụ lỗi thì ghi một dòng `warn` và thử lại lượt sau.
- `SemanticRecommendationSupport`: lấy 50 láng giềng gần nhất (`<=>`) với đủ bộ lọc công khai/chặn/loại trừ; "tương tự" dùng vector của tin nguồn, "gợi ý cho bạn" dùng vector sở thích (trung bình có trọng số tín hiệu × bán rã 7 ngày). Điểm cuối `0,6·sim + 0,4·heuristic/maxHeuristic`, sau đó vẫn `isRecommendable` + `diversify`.
- Bật bằng `RECOMMENDATION_SEMANTIC_ENABLED=true` (mặc định tắt). Tắt, thiếu vector hoặc lỗi SQL thì trả đúng kết quả heuristic. API và `source` không đổi.
- Giới hạn đã biết: truy vấn láng giềng sắp xếp thêm theo `created_at`, nên không dùng index HNSW (chưa đáng kể với 46 tin). bge-m3 cho cosine khá sát nhau ở văn bản ngắn (0,37–0,69), nên mọi ứng viên đều có điểm ngữ nghĩa dương và cuối danh sách có thể là món ít liên quan; đã thêm ngưỡng ở TASK-0145.

## Gợi ý UC14 giai đoạn 2, sản phẩm tương tự, làm sạch lượt xem — TASK-0142 / 2026-12-06

- Tín hiệu mạnh qua facade: `commerce.RecommendationSignalFacade` (giỏ hàng, đơn đã mua không tính hủy/hoàn/hết hạn/chờ thanh toán) và `NegotiatedCheckoutFacade.findOfferedProductsForBuyer` (đề nghị trả giá do Buyer gửi). Trọng số danh mục: trả giá 6, giỏ 5, đã mua 4, xem 3, tìm 3. Các món này cũng bị loại khỏi gợi ý. Lỗi đọc tín hiệu mạnh chỉ ghi log, gợi ý vẫn chạy.
- `source=POPULAR` khi không có món cá nhân hóa nào: xếp theo số người xem khác nhau trong 30 ngày (UC14 3a + BR-UC14-03 đã sửa đặc tả).
- `GET /products/{id}/similar`: dùng chung bộ chấm điểm/đa dạng hóa; frontend `SimilarProducts` dưới trang chi tiết (ẩn khi rỗng).
- `InteractionEventRecorder.recordProductView`: chặn lượt xem lặp 10 phút bằng `pg_advisory_xact_lock` + `NOT EXISTS` trong một transaction; `track=false` không ghi. Frontend `fetchLiveProductStatus` (giỏ, bấm gợi ý) dùng `track=false`.
- `public.interaction_events` chưa có index theo `user_id`/`product_id`; truy vấn gợi ý quét toàn bảng (chưa đáng kể ở dữ liệu hiện tại) — cần migration riêng khi dữ liệu lớn.

## Gợi ý cá nhân hóa UC14 — TASK-0141 / 2026-12-06

- `BuyerRecommendationService` đọc tín hiệu đã gom từ `og_compat.interaction_events`: mỗi món đã xem là 1 tín hiệu (kèm số lượt), mỗi cụm từ khóa là 1 tín hiệu (số lần tìm = số `occurred_at` khác nhau, vì một lần tìm ghi tới 12 dòng). Cửa sổ: 60 tín hiệu trong 90 ngày. Bên ghi `InteractionEventRecorder` không đổi vì báo cáo UC80 đếm theo dòng.
- Trọng số: bán rã theo thời gian thật (chu kỳ 7 ngày) × `1 + 0.5·ln(số lượt)`. Điểm danh mục của một lần tìm chia đều cho các món khớp.
- Món đã xem trong cửa sổ bị loại khỏi gợi ý (quyết định chủ dự án). Lượt xem cũ hơn 90 ngày không còn là tín hiệu và có thể xuất hiện lại.
- Ứng viên: chấm điểm sơ bộ bằng SQL (danh mục + `strpos` cụm/từ khóa) rồi cắt 200, sau đó tính lại điểm ở Java và áp lại quy tắc công khai/chặn.
- Đa dạng hóa: tối đa 2 món/người bán, 3 món/danh mục chính; thiếu thì bù theo thứ tự điểm. API không đổi.

## Ẩn Sản Phẩm 2 Chiều Khi Có Quan Hệ Chặn Mức `PURCHASE`/`ALL` — TASK-0128 / 2026-12-01

- `CatalogService.searchProductsMulti` và `CatalogService.getProductDetail` tự động ẩn sản phẩm 2 chiều thông qua `NegotiatedCheckoutFacade.findPurchaseBlockedSellerIdsForBuyer(viewerId)` (`V71`): nếu A chặn B ở mức `PURCHASE`/`ALL` thì A không thấy sản phẩm của B và (kể cả khi A sau này đăng bán) B cũng không thấy hoặc truy cập được sản phẩm của A (`404 ProductNotFoundException`).

## Hiển thị Giá Offer đã Chấp thuận trên Mall — TASK-0099 / 2026-10-20

- `CatalogDtos`: Bổ sung `agreedPrice` và `acceptedOfferId` vào `ProductSummaryResponse` và `ProductDetailResponse`.
- `CatalogService`: Tiêm `NegotiatedCheckoutFacade`, nhận `Long buyerId` từ JWT; khi `buyerId` khác `sellerId`, làm giàu `agreedPrice` và `acceptedOfferId` từ offer `ACCEPTED` còn hiệu lực. Giữ nguyên `listed_price` và thuật toán tìm kiếm/sắp xếp theo giá niêm yết.
- `CatalogController`: Nhận `@AuthenticationPrincipal Jwt jwt` để chuyển tiếp `buyerId` xuống service.
- UI Mall/Detail: Hiển thị giá thỏa thuận, huy hiệu "Giá của bạn", gạch ngang giá niêm yết và link trực tiếp sang checkout kèm `offerId`.

## KTV UI system — TASK-0094 / 2026-10-13

Thêm shared Select/Pagination/PageHeader; token surface/popover/disabled và semantic badge/button, sửa contrast card eKYC/khiếu nại, custom voucher/filter/page-size dropdown, phân trang 0 kết quả. Giữ sidebar và tất cả API/handler nghiệp vụ. 195 full-suite pass + 2 eKYC tests mới; final focused26, lint/TypeScript/build đạt. Browser48 geometry +8 contrast +2 dropdown checks, không overflow/JS error; sampled contrast light4,65/dark5,76. [Báo cáo và giới hạn](../../output/ui-0094/README.md).

## Hero/product contrast — TASK-0092 / 2026-10-13

Hero chia intro/search desktop, thu gọn386,9→234,4px ở1440 (39,4%), mobile highlight2×2. Product title/price/seller/location/condition/hover thay màu cố định bằng theme tokens; dark title/price tương phản12,83:1. Giữ catalog/search API và nội dung listing. [Bằng chứng và giới hạn](../../output/ui-0092/README.md).

## Marketplace/listing UI — TASK-0091 / 2026-10-13

Home/marketplace/product detail và Seller listing/form dùng outline icon/surface sáng-tối. Liên hệ người bán mở chat nhanh desktop hoặc hội thoại mobile; permission/price/media/workflow hiện hành giữ từ API. Không đổi schema/service. [Frontend183/39, full lint/build và ảnh](../../output/ui-0091/README.md).

## Chat/offer V31 — TASK-0090 / 2026-10-13

ConversationCatalogFacade đọc/lock product context, quantity_available, version/public revision. Snapshot offer thay đổi tin sẽ không được accept/checkout; public price giữ nguyên. Adapter trong infrastructure, contract application; không truy cập repository chéo.

[API](../api/CHAT_OFFER_API.md), [thiết kế/rollout](../architecture/CHAT_OFFER_V31_20261013.md), [test guide/ảnh](../../output/phase34-runtime/README.md). Năm task marketplace hoàn tất trong phạm vi hiện hành; app DB V31/47 bảng, backup/preservation150 nguồn đạt, runtime5174/8080 sẵn sàng. Các checkpoint dưới giữ lịch sử.

## Quản lý user KTV — TASK-0088 / 2026-10-12

SellerProductService/ListingWorkflowService gọi Identity facade trước create/edit/media/submit/publish/pay-to-open; quyền đọc/ẩn tin cũ giữ. V28/V29 kiểm thêm ở SQL và serialize với quyết định KTV. Không thêm biện pháp tự ẩn listing đang bán; checkout chặn seller không khả dụng. Hồi quy moderation/category/fee và negative SQL giữ lịch sử đợt 1. [Thiết kế/rollout](../architecture/ACCOUNT_GOVERNANCE_V30_20261012.md), [API](../api/ACCOUNT_MANAGEMENT_API.md), [Kiểm chứng](../../output/phase2-runtime/README.md). Các checkpoint dưới đây giữ lịch sử.

## Kiểm duyệt và phí đăng — TASK-0087 / 2026-10-12

Đã nối DTO đầy đủ và UI KTV danh sách–chi tiết, history, role/version/key/locking; duyệt có fee assessment theo immutable MANUAL_V27, chuyển chờ phí rồi mở bán. Sửa nội dung/media đang bán ẩn tin và cần xét lại; phí bổ sung bảo toàn receipt cũ. Seller có trang kết quả và modal mock fee, owner API. [Thiết kế/rollout](../architecture/MODERATION_LISTING_V27_20261012.md), [API](../api/CATALOG_API.md), [Ảnh và kiểm chứng](../../output/phase1-runtime/README.md). PostgreSQL gồm stale/retry/rollback/race/tổng giá×quantity và tăng/giảm/ngưỡng; UI không suy diễn dữ liệu thiếu. UC73/phần UC15/UC17 đã kiểm local; AI UC16/full eKYC/quantity checkout không thuộc đợt 1, V27 chưa apply app DB. Các checkpoint dưới đây là lịch sử.

## Diagram báo cáo — TASK-0081 / 2026-10-10

[UC01–UC18 đã có 36 ảnh kiểm nguồn/native/PDF](../requirements/use-cases-83/report-uc01-18/README.md), gồm UC12–UC17, công khai/media, AI hỗ trợ và duyệt/phí. Thay 34 ảnh được duyệt và thêm hai ảnh UC11, giữ Hình 3.3–3.38 và ảnh ngoài phạm vi. 2FA chỉ dành cho Người mua/Người bán theo quyết định người dùng. Đây là cập nhật yêu cầu/diagram; không nâng trạng thái code/schema/nghiệm thu module.

## Report diagrams — TASK-0079 / 2026-10-10

[UC19–UC83 đã có đủ 130 Activity/Sequence trong báo cáo](../requirements/use-cases-83/report-from-uc19/README.md), kiểm native/PDF trọn trang. RS-02/RS-05 được chốt và đồng bộ theo xác nhận người dùng; chuẩn Activity/Sequence gọn được giữ. Đây là tài liệu, không nâng trạng thái code/database/nghiệm thu module.

## Diagram presentation — TASK-0077 / 2026-10-10

Mã Activity/Sequence hiện dùng [cách trình bày gọn](../requirements/use-cases-83/diagram-presentation/README.md): bỏ legend khỏi ảnh, rút nhãn và giữ đủ đường đi theo đặc tả. Kiểm nguồn/1.000 đường đi và render 166 PNG đạt; ảnh UC79–UC83 đã kiểm trọn một trang trên PDF. Đây là cập nhật trình bày tài liệu.

## Current use-case documents — TASK-0075 / 2026-10-10

[Bộ 83 đặc tả/166 Activity–Sequence](../requirements/use-cases-83/README.md) đã đọc lại trực tiếp báo cáo và viết theo 830 trường hiện hành; [rà soát](../requirements/use-cases-83/REVIEW.md) ghi các điểm nguồn cần làm rõ. UC12–UC17/UC73 giữ điều kiện công khai/media, cảnh báo AI, duyệt trước và đủ phí trước mở bán; phí tăng tính phần còn thiếu. Đây là yêu cầu và diagram ở mức yêu cầu; trạng thái code/schema/nghiệm thu của module không được nâng từ kết quả tài liệu. [Bàn giao](../handoff/USE_CASE_83_AGENT_HANDOFF.md).

## Database report — TASK-0072 / 2026-10-09

[TASK-0072](../progress/archive/TASK-0072-database-design-report.md) đã điền chương bảng database trong báo cáo Google Docs theo schema V23: danh sách 48 bảng và 48 bảng chi tiết/907 trường, giữ mẫu native và kiểm tra căn lề, ghim tiêu đề, căn giữa chiều dọc. Đây là cập nhật tài liệu; trạng thái triển khai module vẫn theo code/kiểm thử. PDF/HTML export bị từ chối 403, chưa kiểm bố cục trang.

## Public policies — TASK-0071 / 2026-10-09

[TASK-0071](../progress/archive/TASK-0071-public-use-case-policies-and-coins.md) rút gọn UC12–UC17/UC72–UC73 theo nội dung cần khai, ảnh/video, KTV duyệt và phí trước mở bán; giữ biểu phí/cộng dồn đã chốt. Bài đăng đầu được duyệt và mở bán nhận 10.000 xu một lần; vi phạm nội dung có mức trừ/hạn đăng do KTV quyết định. Chỉ sửa báo cáo, chưa thay code/database V23.

## Database consolidation — TASK-0070 / V23

7 bảng: categories/products/product_categories/product_revisions/product_media/listing_fee_charges/business_policies. Media, revision/AI/moderation history và policy được gộp theo chủ thể/loại dòng; fee receipt nằm payment_confirmations. Concurrent moderation và optimistic locking qua adapter views đã kiểm chứng.

Local og_shop đã migrate/validate V23: 48 bảng nghiệp vụ, 49 gồm Flyway history; 104 nguồn khớp fingerprint trước/sau. Backend entity/join-table dùng schema og_compat. 252 tests: 251 pass, 1 Windows symlink skip; 33 expansion PostgreSQL pass. [Bàn giao V22](../architecture/DATABASE_CONSOLIDATION_V22_20261009.md), [dictionary 48 bảng](../../database/docs/DATABASE_TABLE_DICTIONARY_V22.md). API/UI/worker canonical còn cần nối; checkpoint V21/baseline dưới đây là lịch sử.

V22 tạo cấu trúc 48 bảng; V23 đã căn bộ đếm ID qua mọi loại dòng, kiểm thử tạo mới profile/legacy verification/voucher/payment sau populated upgrade đạt. Trạng thái runtime hiện hành là V23.

## Database expansion — TASK-0069 / V21

V16: revision/media/checklist/AI-run, lượng khả dụng và moderation proof; phí tin policy/assessment/charge/receipt cộng dồn. ACTIVE UC83 cần duyệt/đủ phí/Seller, legacy giữ provenance. [Bàn giao và ma trận 83 UC](../architecture/DATABASE_EXPANSION_V21_20261009.md). Local og_shop V1–V21 đã migrate/validate; 249 tests, 0 failures/errors, 1 Windows symlink skip; 30 expansion PostgreSQL tests đạt. Đây là nền database và mapping tương thích, chưa nghiệm thu các API/UI mới. Phần Database review và trạng thái baseline cũ bên dưới ghi tình trạng trước TASK-0069.


## Database review — 2026-10-09

Theo [bản rà soát 83 UC](../architecture/DATABASE_COVERAGE_83_USE_CASES_20261009.md), UC12–UC17/UC72–UC73 cần G03/G04/G05: bản tin/media/checklist bất biến, lượng, phí tin cộng dồn và APPROVED_AWAITING_FEE. Media hiện giới hạn một video; service duyệt còn chuyển thẳng ACTIVE. Chưa triển khai các thay đổi này; trạng thái bên dưới là baseline trước rà soát.

- Status: IMPLEMENTED
- Requirements: UC-03, UC-04
- Completion: 2 use cases implemented (UC-03, UC-04), 0/2 verified
- Last reviewed: 2026-09-20

## Purpose and scope

Quản lý category, tin đăng một món hàng, media, tìm kiếm, bộ lọc và trang chi tiết sản phẩm. Cung cấp chức năng quản lý tin đăng cho Người bán và duyệt hàng cho Người mua.

## Out of scope

Reservation, giá offer được chấp nhận, thanh toán, upload Cloudinary và moderation case.

## Owned paths

- `backend/src/main/java/com/oldbutgold/shop/modules/catalog/`
- `frontend/src/features/marketplace/`
- `frontend/src/features/listing/`
- Flyway tables: `categories`, `products`, `product_media`

## Dependencies

- Identity: thông qua `IdentityCatalogFacade` để kiểm tra quyền Người bán từ database và lấy tóm tắt Người bán công khai (`sellerId`, `displayName`, `trustLabel`). Tuyệt đối không truy cập trực tiếp Identity repository hoặc map `UserEntity` vào Catalog entity.
- Trust & Safety: để ẩn nội dung vi phạm (giai đoạn sau).

## Security invariants

- Chỉ owner hợp lệ sửa tin đăng; nếu truy cập tài nguyên của Seller khác, trả về HTTP 404 để chống ID enumeration.
- Product đang tham gia giao dịch (`RESERVED`, `SOLD`) không bị sửa đổi hay chuyển trạng thái tùy tiện.
- `products.listed_price` là giá Seller niêm yết; hiển thị rõ "Giá niêm yết" trên UI.
- Chống ghi đè đồng thời (Concurrent updates) thông qua JPA Optimistic Locking (`products.version` mapping sang HTTP 409 `PRODUCT_VERSION_CONFLICT`).
- Chợ công khai chỉ hiển thị sản phẩm `ACTIVE` và chưa xóa mềm (`deleted_at IS NULL`).

## Completed tasks

- [x] Tạo package boundary và tài liệu module.
- [x] V3 tách `listed_price` khỏi giá hiển thị và snapshot giá sản phẩm khi mở conversation.
- [x] V5 seed 8 danh mục MVP chuẩn hóa (`electronics`, `fashion`, `home-living`, `books-stationery`, `sports-outdoors`, `collectibles`, `mother-baby`, `other`) với display order ổn định.
- [x] Triển khai `CatalogService` & `CatalogController`: tìm kiếm, lọc danh mục/tình trạng/khoảng giá, sắp xếp theo allowlist, phân trang, và xem chi tiết sản phẩm `ACTIVE`.
- [x] Triển khai `SellerProductService` & `SellerProductController`: quản lý tin đăng, tạo `DRAFT`, sửa tin (`DRAFT`/`ACTIVE`/`HIDDEN`), publish (`DRAFT`/`HIDDEN` -> `ACTIVE`), hide (`ACTIVE` -> `HIDDEN`), khóa không cho sửa khi `RESERVED`/`SOLD`.
- [x] Triển khai `IdentityCatalogFacade` liên module để kiểm tra seller capability và batch lookup tóm tắt người bán.
- [x] Triển khai Frontend Marketplace (`/marketplace`, `/products/:productId`) và Seller Listings (`/seller/listings`, `/seller/listings/new`, `/seller/listings/:productId/edit`).
- [x] Kiểm thử toàn diện Backend (39/39 tests pass), Frontend (24/24 tests pass) và Database tests V1->V5 pass.

## TASK-0156 — Số lượng khi đăng tin (2026-12-15)

- Tin mới `workflow_model = 'UC83'` (bộ đếm `quantity_total/held/sold/unavailable`), tin cũ `LEGACY_V14` giữ 1 món. `ProductEntity` dùng `@DynamicUpdate`: lưu tin chỉ ghi cột đổi, không ghi đè bộ đếm do trigger giữ hàng cập nhật.
- V78: chốt mở bán nhận phiên bản `MANUAL_V27`. Phiên bản tin chụp `return_allowed`, `delivery_options` cho tin nhiều món.
- `CatalogCommerceFacade.sellableQuantity` cho commerce biết số món còn mua được.
- Gửi/duyệt tin nhiều món gọi `IdentityCatalogFacade.ensureSellerProfileApproved` (xem [identity](identity.md)). [Task](../progress/active/TASK-0156-uc15-listing-quantity.md)

## Remaining tasks

- [ ] Tích hợp Cloudinary tải ảnh sản phẩm thật (TASK-0009).
- [ ] Tích hợp Buy Now và reservation chống bán trùng (TASK-0014).
- [ ] Nghiệm thu trọn vẹn UC-03/UC-04 sau khi tích hợp flow mua hàng.

## Expected changes

- Bổ sung adapter upload media sau khi Cloudinary được tích hợp.
- Tích hợp trạng thái `RESERVED` khi kích hoạt luồng Buy Now (TASK-0014).
