# TASK-0155: Nhóm B tổng kiểm thử 2026-12-08 — trần giá đề nghị (#12) và tin hết hàng (#8)

- Trạng thái: DONE — commit trên nhánh `fix/qa-group-b-offer-cap-sold-out`, chưa thử app thật
- Duyệt: 2026-12-15 ("Duyệt đề xuất"): làm #12, rồi #8 theo đặc tả 83 UC; #9 tách task riêng.
- Nhánh: `main` (`8e6a99c`); cây làm việc còn thay đổi chưa commit của TASK-0151/0153/eKYC, task này không đụng.

## Phạm vi

- **#12** — Đề nghị giá đầu tiên và trả giá khác không được vượt giá niêm yết hiện tại: 400 `OFFER_PRICE_ABOVE_LISTED`. Bằng giá niêm yết vẫn nhận. Đề nghị cũ đang chờ không đổi.
- **#8** — Đặc tả 83 UC (BR-UC12-01, BR-UC13-01): tin hết hàng vẫn xem được kèm nhãn "Hết hàng". Tách "xem được công khai" khỏi "mua được"; mua ngay, giỏ, trả giá vẫn chặn. Gợi ý chỉ đưa tin mua được. Cập nhật `CATALOG_API.md`.
- **#9** — số lượng khi đăng tin: task riêng, sau #8.

## Thay đổi

- Backend #12: `OfferService.requireWithinListedPrice` (propose + COUNTER).
- Backend #8: `ProductEntity.isPubliclyVisible()`, `PUBLICLY_VISIBLE_STATUSES`, `isSoldOut()`; `CatalogService` tìm kiếm theo trạng thái công khai, chi tiết dùng `findById` + `isPubliclyVisible`; `CatalogDtos` thêm `soldOut` (chi tiết hết hàng trả `quantityAvailable = 0`); `BuyerRecommendationService` (nguồn "tương tự" chỉ cần xem được, ứng viên phải còn hàng), `SemanticRecommendationSupport` (`quantity_available > 0`).
- Frontend: `OfferDialog` kiểm trần giá; `types.ts` thêm `soldOut`; `ProductCard` nhãn "Hết hàng"; `ProductDetailView` nhãn, thông báo, khóa thêm giỏ/mua ngay/trả giá (style nội tuyến, không đụng `styles.css` đang có thay đổi của task khác).
- Test: `ChatOfferPostgresTest.offerAndCounterCannotExceedListedPrice`; `CatalogServiceTest` (2 ca mới, mock `findById`); `MultipleCategoriesPostgresTest.soldOutListingsStayPublicWithLabelWhileHiddenOnesDoNot`; `RecommendationEventRecorderTest`, `BuyerRecommendationSemanticFallbackTest` (chữ ký mới); frontend `chat.test.tsx`, `ProductDetailView.test.tsx`, `Marketplace.test.tsx`.
- Tài liệu: `CATALOG_API.md`, `CHAT_OFFER_API.md`, `modules/catalog.md`, `modules/communication.md`, STATUS, BACKLOG (#9 → TASK-0156).

## Kiểm chứng

- Unit backend toàn bộ: 1919 ca, 0 lỗi (cây làm việc có cả thay đổi chưa commit của task khác).
- Postgres (container tạm `pgvector/pgvector:pg17`, đã xóa): ChatOffer 38/38, ChatPriorityFixes 5/5, BidirectionalUserBlock 3/3, MultipleCategories 4/4, Uc14BuyerRecommendations 11/11, Uc14RecommendationEvents 4/4, Uc14SemanticRecommendations 5/5, CheckoutIdempotency 7/7, LegacyCheckoutPersistence 8/8, Pr1MultiItemCartCheckout 12/12, Uc23PersistentCartSync 6/6, Uc36CartUnavailableNotifications 10/10, Uc37AddUnavailable 12/12.
- Frontend: `tsc` sạch, eslint sạch, vitest `marketplace`+`chat-offer`+`pages` 184 đạt / 3 bỏ qua.
- Chưa thử app thật: backend ở máy đang có V77 chưa commit (TASK-0153) sẽ tự áp vào DB dev khi khởi động.
