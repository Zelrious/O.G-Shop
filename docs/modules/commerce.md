# Commerce Module

## Hủy sau khi tiếp nhận, KTV hủy, giao thất bại / hoàn hàng (UC82 phần còn lại) — TASK-0157 / 2026-12-15

- Quyết định chủ dự án (2026-12-15): giao thất bại sau khi ĐVVC đã lấy hàng vẫn **hoàn cả phí ship** (nền tảng chịu cước GHN); hủy khi hàng chưa gửi thì **trả hàng về kho**, hàng đã gửi và bị hoàn về thì **giữ không bán** tới khi Người bán kiểm tra và mở bán lại (BR-UC82-04); vận đơn GHN đã tạo nhưng chưa lấy hàng thì **gọi API hủy vận đơn GHN** trước khi hủy đơn.
- `OrderCancellationService` (viết lại) có năm người hủy: `BUYER`, `SELLER`, `KTV`, `SYSTEM`, `CARRIER`. Ma trận:
  - `PAID_HELD`: Người mua / Người bán (bắt buộc lý do) / KTV (bắt buộc lý do) / hệ thống quá hạn → hủy, nhả giữ hàng (`RELEASED`).
  - `SELLER_CONFIRMED`: Người mua, Người bán, KTV hủy **bắt buộc lý do** → hủy vận đơn đang chờ lấy (nếu có) → hoàn tiền + xu → trả hàng về kho (`RESTOCKED`). Hệ thống quá hạn bỏ qua.
  - `SHIPPED` (ĐVVC đã lấy hàng): Người mua/Người bán/KTV → 409 "Hàng đang được giao…". Chỉ `CARRIER` hủy được khi GHN báo hoàn/thất bại.
  - `DELIVERED`/`COMPLETED`: 409, hướng sang yêu cầu trả hàng (UC54).
  - Đơn đã `CANCELLED`: người dùng nhận "đã được hủy trước đó"; luồng tự động trả `null`, không hoàn/nhả lần hai.
- Lý do lưu vào `orders.cancellation_reason` (tối đa 500 ký tự) có tiền tố: "Người bán từ chối nhận đơn: …" (`PAID_HELD`), "Người bán hủy đơn: …" (sau tiếp nhận), "KTV hủy đơn: …"; ĐVVC: "Giao hàng không thành công, đơn vị vận chuyển hoàn hàng về Người bán | hủy vận đơn trước khi lấy hàng (status)".
- `OrderEntity.cancelAfterAcceptance(reason, now)`: chỉ từ `SELLER_CONFIRMED`/`SHIPPED`, gọi lại khi đã hủy thì bỏ qua.
- Nhật ký: mỗi lần hủy ghi một dòng `order_events` `ORDER_CANCELLED`, `command_key = UC82:CANCELLED:{orderId}` (unique, chống ghi đôi), `actor_id` = người hủy (null với hệ thống/ĐVVC), `metadata = {actor, fromStatus, stock, refundedCash, refundedCoins}`. Không thêm migration.
- Hàng hoàn về: `stock = AWAITING_INSPECTION` khi ĐVVC hoàn hàng sau khi đã lấy (`shipped_at` có giá trị). `OrderDetailResponse.stockAwaitingInspection` (chỉ thêm, chỉ khi đơn `CANCELLED`). Người bán `POST /api/v1/commerce/seller/orders/{id}/reopen-stock` → khóa đơn, kiểm chủ đơn, ghi `STOCK_REOPENED` (`UC82:STOCK_REOPENED:{id}`) rồi `CatalogCommerceFacade.reopenInspectedStock`; gọi lại trả "đã mở bán lại trước đó"; đơn không có hàng chờ kiểm tra → 409.
- KTV: `KtvOrderController` `POST /api/v1/ktv/orders/{id}/cancel` (`hasRole('KTV')`, body `{reason}` bắt buộc).
- `FulfillmentCommerceFacade.cancelAfterCarrierFailure(orderId, pickedUp, carrierStatus)` là cổng duy nhất fulfillment gọi để hủy đơn khi vận đơn chiều đi `RETURNED`/`FAILED`.
- Frontend: Người mua thấy "Hủy đơn & Hoàn tiền" cả khi `SELLER_CONFIRMED` (hộp thoại nêu vận đơn chờ lấy sẽ bị hủy); Người bán có nút "Hủy đơn" (bắt buộc lý do) khi `SELLER_CONFIRMED` và "Đã kiểm tra, mở bán lại" khi đơn hủy có hàng chờ kiểm tra; KTV có nút "Hủy đơn" + hộp thoại lý do trên trang chi tiết đơn ở Giám sát tiền giữ (chỉ khi `PAID_HELD`/`SELLER_CONFIRMED`).

## API màn người bán chặn KTV/Admin — TASK-0154 / 2026-12-14

- `SecurityConfig`: `/api/v1/commerce/seller/**` chỉ cho `BUYER`/`SELLER` (KTV/Admin 403). Không đòi riêng `SELLER` vì role nằm trong JWT sống 2 giờ, người bán vừa được duyệt sẽ bị chặn tới khi token làm mới; dữ liệu vẫn lọc theo `sellerId` trong `OrderManagementService`.

## Hủy đơn đã thanh toán và tự hủy khi quá hạn tiếp nhận (UC82, BR-UC30-04) — TASK-0153 / 2026-12-09

- `OrderCancellationService.cancelPaidOrder(orderId, actor, actorId, reason)`: chỉ cho đơn `PAID_HELD` (Người bán chưa tiếp nhận). Khóa dòng đơn `FOR UPDATE` → kiểm quyền và trạng thái → `order.cancel` + `saveAndFlush` (trigger `settlement_operations` chỉ nhận `CANCELLATION` khi đơn đã `CANCELLED`) → `OrderCancellationRefundFacade` (payment) → `CatalogCommerceFacade.releaseProductReservation` (LEGACY: tin về `ACTIVE`; UC83: giữ hàng `FUNDED → RELEASED`) → UC39 `statusChanged(CANCELLED, lý do)` và UC40 `refundConfirmed(…, "UC82-CANCEL", tiền, xu)`.
- Ba lối vào: Người mua `POST /api/v1/commerce/orders/{id}/cancel` (cùng endpoint cũ; đơn `PAID_HELD` nay đi luồng này), Người bán `POST /api/v1/commerce/seller/orders/{id}/reject` (mới, bắt buộc `reason`, lưu "Người bán từ chối nhận đơn: …"), hệ thống `OrderExpiryScheduler` gọi `cancelOverdueSellerAcceptance()` mỗi 60 giây (tối đa 100 đơn/lượt, mỗi đơn một transaction, kiểm lại hạn dưới khóa; lý do "Người bán quá 2 ngày chưa tiếp nhận đơn").
- Đơn đã hủy gọi lại → trả "đã được hủy trước đó", không hoàn/nhả/báo lần hai. Đơn đã tiếp nhận trở đi → 409 (Người bán từ chối) hoặc 400 như cũ (Người mua). Hủy một đơn không đụng đơn khác cùng nhóm.
- `OrderEntity.markPaidHeld`/`approveFromReview` ghi `seller_accept_due_at = lúc đủ điều kiện thanh toán + 2 ngày` cho đơn LEGACY_V14 (đơn UC83 do service ghi từ bằng chứng thanh toán như trước). `isSellerAcceptOverdue(now)`. `confirmSellerOrder` quá hạn → 409 thay cho lỗi trigger 500 (UC83).
- `OrderDetailResponse` thêm `sellerAcceptDueAt` (chỉ thêm). Frontend: chi tiết đơn bán có nút "Từ chối nhận đơn" (hộp thoại nhập lý do) và dòng "Hạn tiếp nhận"; chi tiết đơn mua hiện hạn và nêu rõ hoàn cả xu.
- Migration V77: backfill hạn cho đơn LEGACY `PAID_HELD` cũ = `GREATEST(paid_at + 2 ngày, lúc migrate + 2 ngày)` và index một phần `idx_orders_paid_held_seller_accept_due`.
- Ngoài phạm vi (đã làm ở TASK-0157): KTV hủy, hủy sau khi đã tiếp nhận, giao thất bại/hoàn hàng. Tiền đến sau khi hủy (UC82 7a) đã có sẵn: IPN ghi hồ sơ đối soát và báo Admin, không mở lại đơn.

## Facade tín hiệu gợi ý cho catalog — TASK-0142 / 2026-12-06

- `RecommendationSignalFacade` (`DefaultRecommendationSignalFacade` + `RecommendationSignalRepository`): `cartProducts(buyerId)` và `purchasedProducts(buyerId, since)` chỉ trả `productId` + thời điểm, tối đa 50 dòng; đơn `PAYMENT_PENDING`/`CANCELLED`/`REFUNDED`/`EXPIRED` không tính. Dùng bởi UC14 ở module catalog.

## Tồn kho tin LEGACY trong giỏ theo trạng thái — TASK-0137 / 2026-12-05

- Giữ hàng/bán LEGACY_V14 chỉ đổi `status`, không đổi `quantity_*`; một số dòng có `quantity_total > 1`. Giỏ (`CartRepository.findCartItemsWithLiveProduct`) và `CartService.sellableQuantity` (thêm giỏ, đổi số lượng, nhập giỏ) tính LEGACY = 1 khi `ACTIVE`, 0 khi khác. UC83 vẫn dùng bộ đếm thật.
- Frontend `features/orders/orderStatus.ts` là nguồn nhãn trạng thái đơn cho UI; không hiện mã trạng thái thô.

## Mua ngay gỡ món khỏi giỏ của Người mua trước UC36 — TASK-0136 / 2026-12-05

- `CheckoutService.buyNow` gọi `CartService.deductPurchasedItems(buyerId, {productId: qty}, "BUY_NOW:{orderId}")` **trước** bước giữ hàng (giống `GroupCheckoutService`). Thứ tự bắt buộc: `DefaultCatalogCommerceFacade.reserveProduct` (LEGACY) tự gửi UC36 cho mọi người có món trong giỏ, nên Người mua phải rời danh sách trước khi giữ hàng.
- Hệ quả: Người mua không nhận UC36 "đang được giữ"/"đã bán hết" cho đơn của chính mình; người khác có cùng món trong giỏ vẫn nhận. Nếu bước sau lỗi, giao dịch rollback và giỏ được khôi phục. Đơn hết hạn/hủy không tự trả món về giỏ (giống đặt từ giỏ).

## Sửa Mua ngay + voucher đơn hàng (409 `ck_order_items_prices`) — TASK-0135 / 2026-12-05

- `CheckoutService.buyNow` phải tuân `ck_order_items_prices` (V22): dòng `LEGACY_V14` luôn `voucher_allocation = 0` (voucher chỉ nằm ở `orders.voucher_discount_amount`); dòng `UC83` có `buyer_line_total = agreed*qty − voucher_allocation − points_allocation` (khớp `GroupCheckoutService`).
- `CheckoutView` hiển thị lỗi đặt hàng ngay dưới nút xác nhận (`role="alert"`).

## Gói K3: Thông báo đơn hàng (`UC39`, `UC40`, `UC41`, `UC42`, `UC45`) — TASK-0134 / 2026-12-05

- `OrderNotificationFacade` (commerce/application) là cổng duy nhất để module khác báo sự kiện đơn; `OrderNotificationService` đọc snapshot đơn bằng SQL và ghi `PlatformNotificationFacade.enqueue` trong cùng giao dịch (`REQUIRED`).
- Khóa sự kiện: `uc45:order:{id}`, `uc41:order:{id}:initial|reminder-15m`, `uc42:order:{id}`, `uc39:order:{id}:{STATUS}`, `uc40:order:{id}:review:{key}|refund:{key}`.
- Trạng thái và lý do hủy được truyền tường minh vì caller JPA có thể chưa flush. `points_*_discount_amount` là giá trị đ, hiển thị bằng đ.
- `OrderExpiryScheduler` gọi thêm `remindDuePayments(now)` (UC41, cửa sổ 15 phút, không gia hạn hạn 1 giờ).
- Payment (`RefundSettlementService`, `RoundDecisionSettlementAdapter`, `PaymentService`, `GroupPaymentService`) gọi facade qua setter tùy chọn.

## Gói K2: Mở Tiêu Xu Runtime 100% (`UC22` Q1), Thưởng +3.000 Xu Đơn Mua Đầu (`BR-UC22-07`), `CheckoutView` Tiêu Xu & UX Đồng Kiểm (`UC28`) — TASK-0132 / 2026-12-02

- **Mở cấu hình tiêu xu runtime (PO Q1 = 100%, không cần migration Flyway mới)**:
  - `CheckoutService` & `GroupCheckoutService`: gắn `@Value("${app.reward.cap-po-approved:false}")` trên `capPoApproved` (giữ mặc định Java `false` fail-closed khi chạy ngoài Spring hoặc khi tắt qua biến môi trường).
  - `application.yml`: mở mặc định runtime `canonical-policy-code: REWARD_CHECKOUT_STANDARD`, `max-redemption-percentage: 100`, `cap-po-approved: true` (có thể override/tắt qua `REWARD_CANONICAL_POLICY_CODE`, `REWARD_MAX_REDEMPTION_PERCENTAGE`, `REWARD_CAP_PO_APPROVED`). `application-test.yml` giữ tường minh `""`/`false` để bảo toàn bộ test chốt chặn `DEC-10.7A`.
- **Thưởng mua hàng lần đầu hoàn tất hợp lệ (`BR-UC22-07` / `BR-UC22-01`)**:
  - Bổ sung `FirstPurchaseRewardRepository` (`FIRST_PURCHASE_REWARD_COINS = 3000L`): khóa `public.users FOR UPDATE`, kiểm tra duy nhất 1 lần/tài khoản (`entry_type = 'CREDIT_COMPLETION'`, `command_key = 'FIRST_PURCHASE:{buyerId}'`), tự tạo `reward_accounts` nếu thiếu và ghi bút toán `CREDIT_COMPLETION` với `policy_id` chuẩn; an toàn trên H2/DB chưa cấp policy mà không làm lỗi giao dịch giải ngân.
  - Nối vào `OrderManagementService` tại 3 điểm hoàn tất hợp lệ (`completeBuyerOrder`, `disburseLegacyOrder`, `disburseUc83Order`) ngay sau khi flush `status = 'COMPLETED'`; không thưởng trên nhánh miễn hoàn do hỏng hàng (`EXEMPT_GOODS_REFUND`).
- **Đặt hàng tiêu xu & Đồng kiểm `UC28` (API + Frontend)**:
  - `OrderManagementDtos.OrderDetailResponse` (constructor tương thích ngược 40 tham số) & `OrderManagementService.mapToDetail`: bổ sung `pointsDiscountAmount`, `receivedAt`, `inspectionVideoOption` (đọc từ `og_compat.order_events` `RECEIPT_CONFIRMED`), `returnAllowed`.
  - `CheckoutView.tsx`: bổ sung thẻ **Sử dụng O.G Xu** dưới phần Voucher (`BR-UC22-04`), hiển thị số dư & giới hạn tối đa, nút **Dùng tối đa / Bỏ dùng xu**, tự động điều chỉnh (auto-clamp) khi đổi Voucher, cập nhật dòng giảm xu & tổng thanh toán trực tiếp, truyền `coinsToRedeem` vào `checkoutApi.buyNow` và đưa vào `payloadSignature` của `commandKey`.
  - `Uc83BuyerOrderPanel.tsx` & `BuyerOrderDetailView.tsx`: bổ sung hướng dẫn đồng kiểm & quay video mở kiện `UC28` (`BR-UC28-03` video lưu riêng trên thiết bị không tự tải lên/công khai), cảnh báo rủi ro nổi bật khi chọn `SKIPPED_AFTER_WARNING` (`BR-UC28-01`), hiển thị trạng thái đã ghi nhận theo đơn (`BR-UC28-02`), lưu ý đơn không đổi trả (`BR-UC28-04`) và dòng giảm từ O.G Xu trong chi tiết đơn.
- **Kiểm chứng**: Backend trọng tâm **120/120 PASS**, PostgreSQL 17 thật (`pgvector/pgvector:pg17`, V1–V71) **28/28 PASS** (`FirstPurchaseRewardPostgresTest`, `EarlyCompletionPostgresTest`, `GroupCheckoutPostgresTest`, `LegacyCheckoutPersistencePostgresTest`), full offline `mvnw verify -o` (**1648 run / 0 fail / 0 error / 471 skipped**, `BUILD SUCCESS`); Frontend `eslint` (0 lỗi/0 cảnh báo), `tsc -b` (0 lỗi), Vitest full `--maxWorkers=2` (**71/71 active files — 363/363 tests PASS**), `vite build` PASS (`580ms`).

## Gói 1 Đợt 1B: Quản Lý Chính Sách Phí Hệ Thống & Thông Báo Cập Nhật Phí (`UC72` + `UC50`) — TASK-0130 / 2026-12-02

- `AdminSystemFeeController` / `AdminSystemFeeService` / `AdminSystemFeeRepository` / `AdminSystemFeeDtos`: cung cấp `GET /api/v1/admin/system-fees`, `POST /api/v1/admin/system-fees/listing-policies`, `POST /api/v1/admin/system-fees/transaction-policies` (`@PreAuthorize("hasRole('ADMIN')")` + `SecurityConfig`).
- Tuân thủ bất biến lịch sử của trigger `og_guard_fee_policy()` (`V16`) trên `og_compat.listing_fee_policies`: không xóa/sửa chính sách cũ, yêu cầu `effectiveFrom` trong tương lai, kiểm tra chồng lấn, đóng mốc `effective_until` của bản hiện hành trước khi chèn phiên bản nối tiếp; tuân thủ trạng thái hợp lệ (`DRAFT`/`ACTIVE`/`RETIRED`) và `effective_to > effective_from` trên `og_compat.system_fee_policies`.
- Ghi nhật ký `audit_logs` (`UC77`) và phát thông báo xác nhận `UC50_FEE_POLICY_UPDATED` (`UC50`, đích `ADMIN_SYSTEM_FEES`) cho Admin; nối giao diện `AdminSystemFeesPage.tsx` + `adminFeesApi.ts` kèm mô phỏng top-up `BR-UC72-02` và gỡ 100% `useManagementStore`.
- Kiểm chứng: `AdminSystemFeeServiceTest` (3/3 PASS), `AdminConsoleEndpointsSecurityTest` (3/3 PASS), `AdminSystemFeesPage.test.tsx` PASS, full `mvnw verify -o` (1640 run / 0 fail / 0 error).

## Gói 1 Đợt 1A: Seller Dashboard dữ liệu thật & Giao diện Thưởng KPI Seller (Row 63) — TASK-0129 / 2026-12-02

- `OrderController` / `OrderManagementService` / `OrderRepository`: bổ sung `GET /api/v1/commerce/seller/dashboard-summary` trả về `SellerDashboardSummaryResponse` (tổng tiền Escrow đang giữ, số tiền tranh chấp, đếm đơn chờ đóng gói / đang giao / hoàn tất / tranh chấp và 5 đơn gần nhất cần xử lý của chính Seller từ JWT).
- Frontend `SellerDashboardPage.tsx` + `ordersApi.getSellerDashboardSummary()`: thay toàn bộ số liệu hardcode và đơn mẫu `#OG-ORD-8821` bằng dữ liệu thật kết hợp `listingApi.getSellerProducts` và `publicSellerApi.getPublicProfile`.
- Frontend `SellerKpiRewardsPage.tsx` + `sellerKpiApi.ts`: hoàn thiện giao diện quản trị & vận hành Thưởng KPI Người bán hàng tháng tại `/ktv/seller-kpi` và `/admin/seller-kpi`, nối đủ 6 endpoint của `SellerKpiRewardController` (lọc hàng đợi, đánh giá dry-run/persist, phê duyệt cấp xu, xem lịch sử & thu hồi clawback).
- Kiểm chứng: `OrderManagementServiceTest` PASS (67/67 trong bộ trọng tâm), `SellerDashboardPage.test.tsx` & `SellerKpiRewardsPage.test.tsx` PASS, full `mvnw verify -o` (1622 run / 0 fail / 0 error), full Frontend `lint`/`typecheck`/`vitest` (66/66 active files, 344/344 tests)/`build` PASS.

## Gói 3 UC83: UC27 videoOption khi xác nhận nhận hàng & bổ sung bằng chứng Vòng 1 — TASK-0123 / 2026-11-23

- `OrderController` / `OrderManagementService`: mở rộng `POST /api/v1/commerce/orders/{orderId}/confirm-received` nhận tùy chọn `ConfirmReceivedRequest(videoOption)` (`VIDEO_RECORDED` / `SKIPPED_AFTER_WARNING`), ghi `RECEIPT_CONFIRMED` vào `og_compat.order_events`, tương thích ngược 100%.
- `ReturnCaseCommerceController`: bổ sung `POST /api/v1/commerce/orders/{orderId}/return-case/supplement-evidence` ủy quyền sang `ReturnCaseService.supplementBuyerEvidenceRound1ForOrder(...)`.

## V58: Xu trừ trực tiếp phí vận chuyển & tự động điều chỉnh xu ưu tiên voucher — TASK-0122 / 2026-11-23

- `V58__allow_points_on_shipping_and_voucher_priority.sql` bổ sung `orders.points_shipping_discount_amount` (mặc định `0`), mở rộng `og_compat.orders`, `og70_write_view`, `og70_dispatch`, `og70_validate_graph` (`uq_discount_points_item` theo `(reward_entry_id, order_item_id, component)`), `og70_validate_row` và `og58_validate_discount_totals_for_group`.
- `GroupCheckoutService` áp dụng Voucher trước, tự động điều chỉnh (auto-clamp) `coinsToRedeem = min(coinsRequested, maxRedeemableCoins)` để không làm mất xu khi áp voucher sau khi chọn xu, phân bổ xu vào tiền hàng trước rồi phần dư trừ trực tiếp phí vận chuyển `CARRIER`.
- Kiểm chứng: `GroupCheckoutPackage2UnitTest` (5/5), `GroupCheckoutPostgresTest` (8/8 trên PostgreSQL 17 thật).

## Gói 2 UC83: Đơn 0đ fast-path, Voucher & Negotiated Offer trong GroupCheckoutService — TASK-0121 / 2026-11-23

- `GroupCheckoutService`: tích hợp `VoucherService` (voucher hàng hóa và `SHIPPING_DISCOUNT`, ghi `checkout_redemptions` và `discount_allocations`) và `NegotiatedCheckoutFacade` (`requireNotBlocked`, `bind`, `linkOrder` cho `acceptedOfferId`).
- Fast-path đơn 0đ (`expectedTotal == 0`): ghi `og_compat.zero_checkout_confirmations`, `order_fund_components` (`PLATFORM_GOODS_SUBSIDY` / `PLATFORM_SHIPPING_SUBSIDY`), `reward_ledger` (`DEBIT_CHECKOUT`) + `discount_allocations`, chuyển `orders -> PAID_HELD`, `inventory_reservations -> FUNDED`, `checkout_groups -> PAID` không qua VNPay.
- Kiểm chứng: `GroupCheckoutPackage2UnitTest` (3/3), `GroupCheckoutPostgresTest` (7/7 trên PostgreSQL 17 thật).

## Tách ranh giới ReturnCaseCommerceController — TASK-0120 / 2026-11-23

- `ReturnCaseCommerceController` loại bỏ phụ thuộc trực tiếp vào `OrderRepository` và `CaseRepository` (module `trustsafety`), chuyển toàn bộ sang gọi các phương thức order-scoped facade trên `ReturnCaseService`.
- Kiểm chứng: `ReturnCaseCommerceControllerTest` PASS.

## Order dispute & review integration — TASK-0117 / 2026-11-17

- Thêm `CommerceDisputeFacade` và `DefaultCommerceDisputeFacade` xử lý chuyển trạng thái đơn hàng và ký quỹ khi có khiếu nại (`markOrderDisputed`, `resolveDisputeReturnApproved`, `resolveDisputeRefund`, `resolveDisputeRelease`).
- Khóa thứ tự bất biến (`Order -> Shipment -> Payment`) ngăn ngừa deadlock và vi phạm tính toàn vẹn khi hoàn tiền hoặc giải ngân.
- Cập nhật `OrderEntity` với các trạng thái `STATUS_DISPUTED` và `STATUS_REFUNDED`, cho phép chuyển từ `STATUS_DISPUTED` sang `STATUS_COMPLETED` hoặc `STATUS_REFUNDED`.
- Frontend: Tích hợp `BuyerDisputeModal` (UC62) khi đơn hàng đã giao (`DELIVERED`), `SellerDisputeResponseModal` (UC63) khi đơn hàng có khiếu nại (`DISPUTED`), và `OrderReviewModal` (UC61) khi đơn hàng hoàn tất (`COMPLETED`).

## Console selects and eKYC — TASK-0096 / 2026-10-13

KTV/Admin:18 native selects chuyển sang shared Select; upward popover neo sát trigger6px, theo dõi vị trí khi sidebar chuyển động; sidebar chờ320ms, transition360ms. Cột queue360–400px; eKYC list/detail và masked list; voucher tự chọn campaign đầu API, bỏ option rỗng. API/handler/rules giữ nguyên.204 tests/43 files, lint/TypeScript/build đạt;82 browser checks không overflow/JS error, menu lệch ngang0px/gap6px. [Ảnh và giới hạn](../../output/ui-0096/README.md).

## KTV UI system — TASK-0094 / 2026-10-13

Thêm shared Select/Pagination/PageHeader; token surface/popover/disabled và semantic badge/button, sửa contrast card eKYC/khiếu nại, custom voucher/filter/page-size dropdown, phân trang 0 kết quả. Giữ sidebar và tất cả API/handler nghiệp vụ. 195 full-suite pass + 2 eKYC tests mới; final focused26, lint/TypeScript/build đạt. Browser48 geometry +8 contrast +2 dropdown checks, không overflow/JS error; sampled contrast light4,65/dark5,76. [Báo cáo và giới hạn](../../output/ui-0094/README.md).

## Voucher wallet và bulk — TASK-0093 / V32 / 2026-10-13

VoucherService/WalletRepository owns campaigns/revisions/grants/events and grant→order. Admin authors/edits/stops issuing; KTV filters real customers, explicit1–100 selections, preview/reason/confirm/revalidation and persisted per-item receipt. Own wallet/self-claim/xu balance/latest30; checkout eligible owned revision, immutable benefit/single-use, no voucher return after cancellation. React features/vouchers replaces local voucher pages and links from header/checkout. Full xu/multi-seller/audit viewer remains separate.

[API](../api/VOUCHERS_API.md), [design](../architecture/VOUCHER_WALLET_V32_20261013.md), [evidence](../../output/vouchers-0093/README.md).191 frontend/303 distinct executed backend pass across full+corrective runs;84 skipped; final20/lint/build/package pass. App V32/47 tables, backup/restore/upgrade/app preservation150/150.

## Giao diện mua/bán — TASK-0091 / 2026-10-13

Cart/checkout/Buyer-Seller order dùng nhãn gọn, outline icon và token hai theme; ChatLink chi tiết đơn giữ ngữ cảnh màn hình. Accepted-offer source/price/checkout, quyền và command hiện hành giữ nguyên. Frontend183/39, full lint/build đạt; không tạo đơn thật trong QA. [Bằng chứng](../../output/ui-0091/README.md).

## Chat/offer V31 — TASK-0090 / 2026-10-13

Checkout nhận offerId tùy chọn; preview listed/agreed, voucher trên giá agreed, fee snapshot, fingerprint, single-use/cancel/rollback/race và conversation-order link. Notice đơn theo offer cùng transaction. Current buy-now1 món giữ; full canonical multi-seller checkout chưa được nâng trạng thái.

[API](../api/CHAT_OFFER_API.md), [thiết kế/rollout](../architecture/CHAT_OFFER_V31_20261013.md), [test guide/ảnh](../../output/phase34-runtime/README.md). Năm task marketplace hoàn tất trong phạm vi hiện hành; app DB V31/47 bảng, backup/preservation150 nguồn đạt, runtime5174/8080 sẵn sàng. Các checkpoint dưới giữ lịch sử.

## Quản lý user KTV — TASK-0088 / 2026-10-12

AccountObligationsFacade trả tối đa 50 đơn ưu tiên mở. Checkout preview/buy-now dùng Identity facade: BUY_ALL riêng với BUY_EKYC và seller NEW_TRANSACTIONS. V30 tách mua hàng khỏi đăng/chat/bán; không tự hủy/refund/release đơn cũ. Native order/checkout/items guard và signed-token integration kiểm quyền mua, giữ old order đọc/xử lý. [Thiết kế/rollout](../architecture/ACCOUNT_GOVERNANCE_V30_20261012.md), [API](../api/ACCOUNT_MANAGEMENT_API.md), [Kiểm chứng](../../output/phase2-runtime/README.md). Các checkpoint dưới đây giữ lịch sử.

## Kiểm duyệt và phí đăng — TASK-0087 / 2026-10-12

ListingRewardFacade cấp CREDIT_FIRST_LISTING 10.000 xu một lần/Seller sau mở bán có proof duyệt, unique key và khóa user; rollback/retry/concurrency đã kiểm PostgreSQL. [Thiết kế/rollout](../architecture/MODERATION_LISTING_V27_20261012.md), [Ảnh và kiểm chứng](../../output/phase1-runtime/README.md). Bổ sung nguồn xu tin đầu của UC22; không kết luận hoàn tất mọi nguồn/sử dụng xu. Checkout quantity/canonical UC83 vẫn ngoài đợt 1.

## Thưởng đăng ký — TASK-0082 / V25 / 2026-10-10

`RegistrationCommerceFacade` cung cấp hai thao tác tham gia transaction do Identity mở: tạo địa chỉ đúng chủ và thưởng đăng ký đúng 3.000 xu. Không gọi repository xuyên module. Ledger CREDIT_REGISTRATION dùng command key theo user, unique một lần/user, chỉ chấp nhận account UC83 ACTIVE/email đã xác thực; không tạo policy/Admin/order giả. V25 delegate mọi validator cũ và giữ quy tắc số dư/nguồn thưởng cũ.

[Thiết kế V25](../../database/docs/EMAIL_REGISTRATION_V25.md). 12 ca đăng ký PostgreSQL đạt, gồm lỗi ghi ledger thật làm rollback user/OTP, xác nhận đồng thời, chặn duplicate/sai số xu và địa chỉ đúng chủ. V25 local giữ 47/47 fingerprints sau backup/restore/migration. Những nguồn xu khác trong UC22 và sử dụng xu khi checkout thuộc công việc tiếp nối; không nâng nghiệm thu toàn bộ Commerce.

## Diagram báo cáo — TASK-0081 / 2026-10-10

[UC01–UC18 đã có 36 ảnh kiểm nguồn/native/PDF](../requirements/use-cases-83/report-uc01-18/README.md), gồm UC13 và các điểm nối thao tác mua/giỏ. Thay 34 ảnh được duyệt và thêm hai ảnh UC11, giữ Hình 3.3–3.38 và ảnh ngoài phạm vi. 2FA chỉ dành cho Người mua/Người bán theo quyết định người dùng. Đây là cập nhật yêu cầu/diagram; không nâng trạng thái code/schema/nghiệm thu module.

## Report diagrams — TASK-0079 / 2026-10-10

[UC19–UC83 đã có đủ 130 Activity/Sequence trong báo cáo](../requirements/use-cases-83/report-from-uc19/README.md), kiểm native/PDF trọn trang. RS-02/RS-05 được chốt và đồng bộ theo xác nhận người dùng; chuẩn Activity/Sequence gọn được giữ. Đây là tài liệu, không nâng trạng thái code/database/nghiệm thu module.

## Diagram presentation — TASK-0077 / 2026-10-10

Mã Activity/Sequence hiện dùng [cách trình bày gọn](../requirements/use-cases-83/diagram-presentation/README.md): bỏ legend khỏi ảnh, rút nhãn và giữ đủ đường đi theo đặc tả. UC82 trong báo cáo đã thay bằng hai hình mới. Kiểm nguồn/1.000 đường đi và render 166 PNG đạt; ảnh UC79–UC83 đã kiểm trọn một trang trên PDF. Đây là cập nhật trình bày tài liệu.

## Report diagrams — TASK-0076 / 2026-10-10

Đã chèn Activity/Sequence UC82 theo source TASK-0075, giữ đặc tả hủy từng đơn. Mỗi hình cùng title/caption nằm trọn một trang, kiểm native/PDF bản sao cùng layout. [Bằng chứng](../requirements/use-cases-83/report-insertion/README.md). Không đổi code/schema/nghiệm thu module.

## Current use-case documents — TASK-0075 / 2026-10-10

[Bộ 83 đặc tả/166 Activity–Sequence](../requirements/use-cases-83/README.md) đã đọc lại trực tiếp báo cáo và viết theo 830 trường hiện hành; [rà soát](../requirements/use-cases-83/REVIEW.md) ghi các điểm nguồn cần làm rõ. UC10/UC20–UC24/UC29–UC31/UC61/UC82 giữ lựa chọn lúc đặt, voucher trước xu, giỏ/nhóm đơn, lịch sử và hủy theo từng đơn. Đây là yêu cầu và diagram ở mức yêu cầu; trạng thái code/schema/nghiệm thu của module không được nâng từ kết quả tài liệu. [Bàn giao](../handoff/USE_CASE_83_AGENT_HANDOFF.md).

## Database report — TASK-0072 / 2026-10-09

[TASK-0072](../progress/archive/TASK-0072-database-design-report.md) đã điền chương bảng database trong báo cáo Google Docs theo schema V23: danh sách 48 bảng và 48 bảng chi tiết/907 trường, giữ mẫu native và kiểm tra căn lề, ghim tiêu đề, căn giữa chiều dọc. Đây là cập nhật tài liệu; trạng thái triển khai module vẫn theo code/kiểm thử. PDF/HTML export bị từ chối 403, chưa kiểm bố cục trang.

## Public policies — TASK-0071 / 2026-10-09

[TASK-0071](../progress/archive/TASK-0071-public-use-case-policies-and-coins.md) sửa UC20–UC25/UC82: 3.000 xu đăng ký, 10.000 xu bài đầu mở bán, 3.000 xu mua đầu hoàn tất, 500 xu gửi đánh giá, 400/500 xu nhận 4/5 sao; tính một lần mỗi mốc/đánh giá. Voucher trước, xu sau, trừ cả hàng/phí giao đến 0 đồng; hủy hoặc hoàn hợp lệ trả xu, không cấp lại voucher. Uy tín tách riêng. Chỉ cập nhật báo cáo, chưa sửa code/database V23.

## Database consolidation — TASK-0070 / V23

9 bảng: cart_items/checkout_groups/orders/order_items/inventory_reservations/vouchers/voucher_products/voucher_grants/reward_ledger. Cart header/point balance lưu users; voucher versions, redemptions, allocations và grant history gộp vào chủ thể. Stock, voucher và point races cùng checkout 0đ đã kiểm chứng.

Local og_shop đã migrate/validate V23: 48 bảng nghiệp vụ, 49 gồm Flyway history; 104 nguồn khớp fingerprint trước/sau. Backend entity/join-table dùng schema og_compat. 252 tests: 251 pass, 1 Windows symlink skip; 33 expansion PostgreSQL pass. [Bàn giao V22](../architecture/DATABASE_CONSOLIDATION_V22_20261009.md), [dictionary 48 bảng](../../database/docs/DATABASE_TABLE_DICTIONARY_V22.md). API/UI/worker canonical còn cần nối; checkpoint V21/baseline dưới đây là lịch sử.

V22 tạo cấu trúc 48 bảng; V23 đã căn bộ đếm ID qua mọi loại dòng, kiểm thử tạo mới profile/legacy verification/voucher/payment sau populated upgrade đạt. Trạng thái runtime hiện hành là V23.

## Database expansion — TASK-0069 / V21

V17/V21: quantity integer, group/order/item snapshots, giữ lượng, grant/voucher/points allocations và ledger; checkout toàn trợ giá 0đ có confirmation riêng. Deferred constraints yêu cầu một transaction cho toàn checkout. [Bàn giao và ma trận 83 UC](../architecture/DATABASE_EXPANSION_V21_20261009.md). Local og_shop V1–V21 đã migrate/validate; 249 tests, 0 failures/errors, 1 Windows symlink skip; 30 expansion PostgreSQL tests đạt. Đây là nền database và mapping tương thích, chưa nghiệm thu các API/UI mới. Phần Database review và trạng thái baseline cũ bên dưới ghi tình trạng trước TASK-0069.


## Database review — 2026-10-09

Theo [bản rà soát 83 UC](../architecture/DATABASE_COVERAGE_83_USE_CASES_20261009.md), UC20–UC24/UC29–UC31/UC82 cần G05/G06: lượng >1, nhiều giữ hàng, checkout group, snapshot cờ trả/ưu đãi, grant/points ledger và hủy theo giai đoạn. Live schema vẫn CHECK quantity=1; code checkout một món. Chưa triển khai các thay đổi này; trạng thái bên dưới là baseline trước rà soát.

- Status: PLANNED
- Requirements: UC-07, UC-09
- Completion: 0/2 use cases verified
- Last reviewed: 2026-09-17

## Purpose and scope

Quản lý cart, checkout group, reservation, Order và thao tác xử lý đơn của Seller.

## Out of scope

Provider payment, shipment tracking và dispute resolution.

## Owned paths

- `backend/src/main/java/com/oldbutgold/shop/modules/commerce/`
- `frontend/src/features/checkout/` và `frontend/src/features/orders/` khi được tạo
- Flyway tables Cart, CartItem, Order, OrderItem

## Dependencies

- Identity, Catalog, Communication, Payment và Platform.

## Security invariants

- Một Order thuộc đúng một Seller.
- Reservation được tạo trong checkout transaction.
- Checkout khóa Product theo thứ tự ổn định.
- Total và offer price được xác nhận lại ở server.
- OrderItem giữ snapshot lịch sử.
- Offer được chấp nhận chỉ cập nhật giá giao dịch trong `order_items`, không ghi đè `products.listed_price`.
- `total_amount = subtotal + buyer_system_fee + shipping_fee`; `seller_proceeds = subtotal - seller_system_fee`.
- `accepted_offer_id` chỉ được dùng một lần và phải được xác minh `ACCEPTED` trong checkout transaction.

## Completed tasks

- [x] Tạo package boundary và tài liệu module.
- [x] V3 snapshot giá niêm yết, giá thỏa thuận, phí hai phía và seller proceeds trên order/order item.
- [x] **UC08 Quick Face Auth cho checkout yêu cầu eKYC**: `BuyNowRequest` thêm `quickAuthResultId`, `IdentityCommerceFacade.requireQuickAuthResult` verify kết quả xác thực nhanh còn hiệu lực (hết hạn 15 phút). Trigger DB `og_validate_quick_auth_match` đảm bảo phải có attempt `MATCH` trước khi tạo result. Test: `CheckoutServiceTest` 4 ca mới, `DefaultIdentityCommerceFacadeTest` 4 ca mới.
- [x] **Tích hợp PR #17 Dual-Track (`LEGACY_V14` + `UC83`), Checkout UI `commandKey` & Vá eKYC `GroupCheckoutService` (TASK-0119)**: Hợp nhất `CheckoutService`/`CheckoutDtos` (`commandKey`, `REWARD_CHECKOUT_STANDARD`), cập nhật tối thiểu `CheckoutView.tsx`/`checkoutApi.ts` gửi `commandKey`, bổ sung `quickAuthResultId` và kiểm tra eKYC (`isUserVerified`, `requireQuickAuthResult`) vào `GroupCheckoutService` theo UC24/UC08, bổ sung `V56` và truyền `order.getId()` trong `OrderReviewService` (`CREDIT_REVIEW` cho UC61).

## Remaining tasks

- [ ] Chốt reservation timeout.
- [ ] Thiết kế checkout command contract.
- [ ] Triển khai row-lock và transaction.
- [ ] Kiểm thử hai Buyer checkout đồng thời.

## Expected changes

Đây là module rủi ro cao; code chỉ được thêm cùng migration và PostgreSQL concurrency test.
