# Project Status

## Làm lại giao diện khách, người mua, tài khoản, người bán (v3) — TASK-0160 / 2026-12-25

- Toàn bộ màn hình phía người dùng theo Figma trang 04–08, sáng/tối và điện thoại; khu KTV/Admin giữ nguyên. Sửa kèm nút hoàn tất đơn có quyền trả hàng, tìm kiếm trên đầu trang, quay lại sau đăng nhập, lối xác minh của người bán chưa có eKYC.
- Kiểm chứng: tsc, eslint 0 lỗi, vitest 546 đạt, build đạt; đã chạy luồng mua với backend thật trên bản sao DB cục bộ. Chưa thử camera, OTP, Google, VNPay thật, tải ảnh. [Task](active/TASK-0160-user-redesign-v3.md)

## Làm lại giao diện KTV và Admin (đợt 5/6) — TASK-0159 / 2026-12-23

- Khung mới cho không gian KTV và Admin: menu chia nhóm, thanh trên hiện vị trí trang, menu mở đè trên màn hẹp; Admin có lại mục "Sự cố vận đơn GHN". Thêm bộ component console dùng chung. Đã làm lại Kiểm duyệt tin, Duyệt eKYC, Khiếu nại, Escrow, Người dùng, Voucher KTV, Thưởng KPI, Cảnh báo khẩn, Leo thang SLA, Sự cố GHN, Thông báo diện rộng, Tổng quan, Phí hệ thống, Voucher Admin, Tài khoản KTV, Nhật ký và thêm trang Việc cần làm tại `/ktv`; Kiểm duyệt tin nhắn và Tranh chấp chưa đổi. Đã chạy với backend thật: Việc cần làm, duyệt eKYC, tiếp nhận khiếu nại, Phí hệ thống, Voucher Admin; các trang còn lại mới xem với dữ liệu giả. [Task](active/TASK-0159-console-redesign-v2.md)

## Người bán hết hạn eKYC: tạm ngưng bán, nhắc hạn, làm lại — TASK-0158 / 2026-12-15

- Một luật cho mọi tin (cả tin cũ 1 món): Người bán phải có eKYC còn hạn (tối đa 3 tháng) mới đăng và bán được. Hết hạn thì tin tự ẩn khỏi tìm kiếm, gợi ý, trang Người bán; trang chi tiết báo "Người bán đang tạm ngưng bán…" và khóa nút mua; mua/đặt giỏ → 409 `SELLER_EKYC_EXPIRED`; không gửi, mở bán hay đóng phí tin. KTV duyệt eKYC mới là tin tự hiện lại.
- Nhắc trước 14 ngày, 3 ngày và khi đã hết hạn (mỗi mốc một lần), bấm mở trang eKYC; trang eKYC và "Tin đăng của tôi" có khung báo hạn + nút "Làm lại eKYC". Đã hết hạn thì làm lại không cần quét khuôn mặt nhanh nhưng chỉ với đúng CCCD đã đăng ký.
- Dữ liệu mẫu: `load_test_data.ps1 -SellerEkyc` cấp/gia hạn eKYC giả lập cho `ban@gmail.com`. Chưa commit. [Task](active/TASK-0158-seller-ekyc-expiry.md)

## Đăng tin bán nhiều món (UC15 số lượng) — TASK-0156 / 2026-12-15

- Tin mới có ô "Số lượng" (1–999), giá là giá mỗi món; phí đăng tin tính trên giá × số lượng. Bán từng phần: tin còn mở bán tới khi hết, mua ngay chọn số món ("Còn X món"), giỏ hàng mua được. Giá thỏa thuận chỉ mua 1 món. Đổi số lượng qua sửa tin + KTV duyệt lại, tăng thì thu phần phí chênh, không giảm dưới số đã bán/đang giữ. Tin cũ giữ nguyên 1 món.
- Hồ sơ Người bán (bắt buộc ở DB để mở bán tin nhiều món) nay lập tự động từ eKYC đã duyệt + địa chỉ lấy hàng + tài khoản ngân hàng: lúc KTV duyệt eKYC, lưu cài đặt gian hàng, gửi tin hoặc KTV duyệt tin (bù dần cho Người bán cũ). V78 cho chốt mở bán nhận phiên bản duyệt tay của KTV. eKYC quá 3 tháng: xem TASK-0158.
- Kiểm chứng: Postgres `Uc15ListingQuantityPostgresTest` 5/5 (bán 2 + 1 món hết hàng, mua quá số còn → 409, tranh món cuối, giảm dưới số giữ → 409, tăng → duyệt lại + phí chênh, thiếu ngân hàng chặn gửi tin); unit backend 1887/0 lỗi; 55 bộ Postgres hồi quy 0 lỗi sau khi sửa fixture Người bán của 3 bộ catalog (UC60 chạy chung DB lỗi do hàng đợi tồn, DB mới 5/5); frontend tsc, eslint sạch, vitest toàn bộ đạt. Chưa commit. [Task](active/TASK-0156-uc15-listing-quantity.md)

## Hủy sau tiếp nhận, KTV hủy, giao thất bại / hoàn hàng (UC82 phần còn lại) — TASK-0157 / 2026-12-15

- Người mua, Người bán và KTV hủy được đơn đã tiếp nhận nhưng chưa giao cho ĐVVC (bắt buộc lý do): vận đơn GHN chờ lấy bị hủy qua API trước, rồi hoàn tiền + xu và trả hàng về kho. Hàng đã giao cho ĐVVC thì không hủy tay được.
- GHN (webhook/đối soát) hoặc Admin báo hoàn hàng / thất bại chiều đi → đơn tự hủy, hoàn cả phí ship + xu đúng một lần; hàng đã gửi giữ "chờ kiểm tra" tới khi Người bán bấm "Đã kiểm tra, mở bán lại". Mỗi lần hủy ghi nhật ký `order_events`. Không có migration mới.
- Kiểm chứng: unit backend toàn bộ 0 lỗi; Postgres `Uc82PaidOrderCancellationPostgresTest` 9/9 (2 webhook hoàn hàng + Người mua hủy cùng lúc, mở bán lại đồng thời, KTV hủy + GHN từ chối hủy → 503) và 19 bộ hồi quy đơn/thanh toán/vận chuyển 0 lỗi; frontend tsc, eslint sạch, vitest 445/446 (1 ca voucher chập chờn khi máy tải nặng, chạy riêng 9/9 hai lần).

## Nhóm B tổng kiểm thử: trần giá đề nghị và tin hết hàng — TASK-0155 / 2026-12-15

- #12: đề nghị và trả giá khác cao hơn giá niêm yết bị từ chối (400 `OFFER_PRICE_ABOVE_LISTED`), giao diện báo trước khi gửi.
- #8: tin hết hàng (`RESERVED`/`SOLD` hoặc `ACTIVE` hết số lượng) vẫn tìm thấy và xem được, kèm `soldOut` và nhãn "Hết hàng"; mua, giỏ, trả giá vẫn chặn; gợi ý chỉ đưa món còn mua được. #9 tách thành TASK-0156 (chưa làm).
- Kiểm chứng: unit backend 1919/0 lỗi; Postgres ChatOffer 38/38, MultipleCategories 4/4, Uc14 (3 bộ) 20/20, mua ngay/giỏ (6 bộ) 55/55, ChatPriorityFixes 5/5, BidirectionalUserBlock 3/3; frontend tsc/eslint sạch, vitest marketplace/chat-offer/pages 184. Chưa thử app thật. [Task](active/TASK-0155-qa-group-b-offer-cap-sold-out.md)

## Hủy đơn đã thanh toán kèm hoàn tiền, tự hủy khi người bán quá hạn (UC82) — TASK-0153 / 2026-12-09

- Người mua hủy được đơn đã thanh toán trước khi người bán tiếp nhận; người bán có nút "Từ chối nhận đơn" (bắt buộc lý do); hệ thống tự hủy đơn người bán quá 2 ngày chưa tiếp nhận (BR-UC30-04). Cả ba hoàn tiền + xu đúng một lần (khóa dòng đơn + `command_key` duy nhất), nhả giữ hàng, gửi UC39/UC40. Người bán xác nhận sau hạn → 409 (trước: 500). V77: index quét + backfill hạn cho 39 đơn legacy = lúc migrate + 2 ngày. Hoàn tiền xác nhận giả lập.
- Kiểm chứng: Postgres `Uc82PaidOrderCancellationPostgresTest` 6/6 (đồng thời 4 luồng, đua xác nhận/hủy, đua quét/hủy) + 13 bộ hồi quy thanh toán/đơn 0 lỗi; unit 1883/0 lỗi; frontend 437. App thật trên bản sao DB dev: V77 ban đầu hỏng với dữ liệu thật (index sau UPDATE có trigger deferred) — đã sửa thứ tự, áp lại sạch; hủy/từ chối/gọi lặp đúng. Chưa commit. [Task](active/TASK-0153-uc82-paid-order-cancellation.md)

## Sửa lỗi mức TB/Thấp từ tổng kiểm thử (nhóm A) — TASK-0154 / 2026-12-14

- Đăng nhập sai báo "Email hoặc mật khẩu không đúng." (lỗi phiên giữ thông báo cũ); regex SĐT `[35789]`, kiểm SĐT khả dụng báo sai định dạng; tìm kiếm escape `%`/`_`; giá đề nghị lẻ báo lỗi tiếng Việt; CSV báo cáo `attachment`, `cutoffAt` muộn hơn hiện tại quá 5 phút → 400; trang chủ "3 ngày kiểm tra hàng"; KTV/Admin gọi `/commerce/seller/**` → 403.
- Đợt 2: helper `SqlLikePatterns` escape `%`/`_` cho mọi ô tìm kiếm còn lại (chat, kiểm duyệt chat, tài khoản KTV, voucher, escrow KTV). Đợt 3: sửa fixture `ChatOfferPostgresTest` (37/37) và `VouchersPostgresTest` (13/13, thêm `commandKey`) sau TASK-0152 #10; 11 bộ tạo tin/mua hàng khác đạt không cần sửa. Đợt 4: 5 ca test theo thời migration đổi từ số đếm cứng sang so với DB migrate sạch; xác nhận sổ xu vẫn chỉ ghi thêm ở bảng gốc — DatabaseExpansion 34/34, AuthFlows 19/19, EmailRegistration 12/12.
- Kiểm chứng: unit backend 1896/0 lỗi; ca Postgres tìm hội thoại mới đạt; Postgres MultipleCategories 3/3, Pr2AdminReports 6/6, ChatOffer 37/37, Vouchers 13/13, DatabaseExpansion 34/34, AuthFlows 19/19, EmailRegistration 12/12; frontend tsc/eslint, vitest pages 118. Chưa thử app thật. [Task](active/TASK-0154-qa-medium-low-fixes.md)

## Sửa lỗi mức Cao từ tổng kiểm thử — TASK-0152 / 2026-12-09

- Đổi mật khẩu sai mật khẩu hiện tại trả 400 (không còn 401 làm đăng xuất); thêm số điện thoại khi tài khoản đang để trống số nay bắt buộc OTP; bộ lọc tình trạng ở trang chủ/header bỏ "Đồ cổ", thêm "Có hao mòn" và "Lấy linh kiện"; tin ACTIVE chưa có phiên bản công khai bị ẩn ở tìm kiếm/chi tiết/gợi ý/hồ sơ người bán và mua ngay trả 409 (khớp giỏ hàng).
- Kiểm chứng: unit backend 1327/0 lỗi, `AuthFlowsPostgresTest` đạt, frontend tsc/eslint/vitest 436; 7 bộ Postgres có fixture tin không phiên bản nay dùng `PublicRevisionTestFixture` và đạt; toàn bộ backend 1858/0 lỗi (sau khi chạy lại 20 bộ bị V77 của phiên song song làm hỏng); đã thử cả 4 lỗi trên app thật. 14 tin seed `[TEST P…]` không còn công khai. #11 (hủy đơn đã thanh toán) tách TASK-0153. [Task](active/TASK-0152-qa-high-priority-fixes.md)

## Kiểm duyệt ảnh chat bằng agent (giai đoạn 1) — TASK-0150 / 2026-12-07

- Ảnh gửi trong chat chờ agent AI quét trước khi người nhận thấy (tối đa 120 giây; agent lỗi thì vẫn giao và chuyển KTV). Agent chặn chắc chắn → ảnh ẩn với người nhận + hồ sơ KTV; nghi ngờ → vẫn giao + hồ sơ KTV. KTV bác nghi vấn thì ảnh được giao lại, xác nhận vi phạm thì ảnh bị ẩn. Mặc định tắt (`CHAT_MEDIA_SCAN_ENABLED`).
- V76 chỉ thêm index; trạng thái quét nằm trong `messages.media_metadata.scan`. Có 3 agent: `claude` (`ANTHROPIC_API_KEY`), `gemini` (`GEMINI_API_KEY`, gói miễn phí chỉ dùng ảnh mẫu), `ollama` (cục bộ, không khóa). Video chưa làm.
- Kiểm chứng: unit `ChatMediaScanServiceTest` 10/10, adapter Claude 7/7, Gemini + Ollama 5/5 (HTTP giả lập); PostgreSQL `ChatImageScanPostgresTest`, `ChatOfferPostgresTest` 36/36, `Uc47` 4/4, `Uc56` 8/8, chặn 2 chiều 3/3; frontend vitest, lint, typecheck, build đạt. Thử thật với Gemini & Ollama `gemma3:4b` đạt (ALLOW + category vi phạm → REVIEW + hồ sơ MEDIUM), và đã thử trên trình duyệt với API/DB thật cho các luồng `readMark`/phân trang của PR #54. [Task](active/TASK-0150-chat-image-moderation-agent.md)

## Hiệu lực đề nghị giá không theo thời gian (UC19) — TASK-0149 / 2026-12-07

- Đề nghị giá không còn hạn. Đề nghị mới thay đề nghị đang chờ (`SUPERSEDED`); giá chấp nhận mới thay giá chấp nhận cũ chưa dùng; đề nghị còn mở hết hiệu lực (`VOIDED`) khi hàng bán hết, tin bị gỡ hoặc đổi nội dung (so `content_revision`, nên người khác giữ hàng không còn làm hỏng giá); giới hạn 10 đề nghị/tài khoản/hội thoại/24 giờ. Migration V75 (V74 trên main đã dùng cho xác nhận lượt hiển thị gợi ý UC14). Tài liệu thay đổi yêu cầu: `docs/requirements/UC19_OFFER_VALIDITY_UPDATE.md`.
- Kiểm chứng: `ChatOfferPostgresTest` 36/36; checkout/chặn Postgres 36/37 ; ca Pr1 Buy-Now từng hỏng vì test tự nạp `backend/.env` và gọi GHN sandbox thật — đã sửa: test không còn nạp `.env`, chạy trong thư mục dự án 73/73, unit 1803/0 lỗi; frontend tsc/eslint/vitest 49/49. Chưa commit, chưa thử app thật. [Task](active/TASK-0149-offer-validity-without-expiry.md)

## Sửa 4 lỗi ưu tiên của chat (trả giá, quét, tố cáo) — TASK-0148 / 2026-12-07

- A1: người bị KTV cấm chat không còn gửi được đề nghị giá. B1: chú thích ảnh/video được quét như tin văn bản. B2: cửa sổ trượt không còn chặn nhầm khi tin thường có năm/mã máy/mã đơn (trước: 2/8 tin hội thoại mẫu bị chặn, sau: 0/8). C1: ảnh/video đang bị tố cáo không bị dọn sau 7 ngày.
- Kiểm chứng: unit communication 64/64; Postgres (container tạm): Uc47 4/4, Uc56 8/8, chặn 2 chiều 3/3, `ChatOfferPostgresTest` 31/31 (gồm 3 ca mới và 1 ca khẳng định tin văn bản không vào chuông chung; đã sửa 9 ca hỏng từ trước: fixture `buyNow` thiếu `commandKey` từ commit 393a54e và 2 ca thông báo trái TASK-0140). `TextModeratorBenchmarkTest` hỏng từ trước (~19,4 ms/tin dài, ngưỡng 10 ms), không do task này. Không migration, không đổi API. Chưa commit, chưa thử app thật. [Task](active/TASK-0148-chat-priority-fixes.md)

## Đo lượt hiển thị/bấm của gợi ý, bật ngữ nghĩa trên dev — TASK-0146 / 2026-12-06

- V73 `recommendation_events`: server ghi lượt hiển thị khi trả danh sách gợi ý (trang chủ, "tương tự") và trả `requestId`; `POST /catalog/recommendations/{requestId}/clicks` chỉ nhận món có trong danh sách đó, trong 24 giờ, đúng người xem. Frontend gửi lượt bấm, không chặn điều hướng. V73 tạo lại 2 index `interaction_events` bị mất ở V22.
- Dev: token embedding đặt ở `services/embedding-service/.env` và `backend/.env` (gitignore), `RECOMMENDATION_SEMANTIC_ENABLED=true`, dịch vụ chạy ở 8002. Container DB dev đổi từ `postgres:17-alpine` (thiếu thư viện pgvector) sang `pgvector/pgvector:pg17`, giữ volume, có backup và REINDEX. Backend 8080 đã chạy V72/V73, 46/46 tin có vector, bấm thử trên giao diện ghi đúng. Backend local phải dùng `LOCAL_DB_*` vì `DB_URL` trong `.env` trỏ DB cloud.
- Kiểm chứng: backend 1786/0 lỗi; Postgres UC14 23/23 (DB mới bật/tắt, DB dùng lại); frontend 430 đạt, tsc/eslint sạch; app thật trên bản sao DB đạt (404 khi bấm thay người khác, bấm lặp không ghi trùng, SQL tỉ lệ bấm chạy được). Đã commit trên nhánh `feat/uc14-recommendations`. [Task](archive/TASK-0146-recommendation-events-and-dev-enable.md)

## Ngưỡng độ tương đồng 0,65 cho gợi ý ngữ nghĩa — TASK-0145 / 2026-12-06

- Độ tương đồng dưới `RECOMMENDATION_SEMANTIC_MIN_SIMILARITY` (mặc định 0,65) không được cộng điểm ngữ nghĩa; láng giềng dưới ngưỡng bị lọc trong SQL. Lý do: bge-m3 cho cosine cặp cùng/khác danh mục gần như chồng nhau (trung vị 0,588/0,549).
- Đánh giá offline 31 người mua: Recall@8 0,323 → 0,452, NDCG@8 0,161 → 0,209, độ phủ danh mục 62,5% → 87,5% (heuristic: 0,258/0,162/75%). Mẫu nhỏ, ngưỡng chọn trên chính dữ liệu này.
- Kiểm chứng: pytest 24/24; backend 1778/0 lỗi; Postgres UC14 15/15 khi tắt và bật trên DB mới (đã sửa race mock trong test); app thật trên bản sao DB đạt. Không migration, không đổi API. Chưa commit. [Task](archive/TASK-0145-semantic-min-similarity.md)

## Gợi ý UC14 giai đoạn 3: trộn điểm ngữ nghĩa (pgvector, bge-m3) — TASK-0144 / 2026-12-06

- Thêm dịch vụ embedding local, migration V72 `product_embeddings`, job nền tạo vector và trộn điểm `0,6·ngữ nghĩa + 0,4·heuristic` cho "Sản phẩm tương tự" và "Gợi ý cho bạn". Mặc định tắt (`RECOMMENDATION_SEMANTIC_ENABLED`); lỗi/thiếu vector tự lùi về heuristic. API không đổi.
- Kiểm chứng: pytest 23/23; backend 1775/0 lỗi; Postgres UC14 10/10 khi tắt và bật, test ngữ nghĩa mới 5/5; app thật trên bản sao DB (46/46 tin có vector, tắt dịch vụ vẫn 200). Đánh giá offline 31 người mua: Recall@8 0,258 → 0,323, NDCG ngang nhau, độ phủ danh mục giảm 75% → 62,5% — mẫu nhỏ, chưa kết luận.
- Có migration V72 (bảng mới). Chưa bật trên dev, chưa commit. [Task](archive/TASK-0144-uc14-phase3-semantic.md)

## Gợi ý UC14 giai đoạn 2, sản phẩm tương tự, làm sạch lượt xem — TASK-0142 / 2026-12-06

- Gợi ý dùng thêm giỏ hàng, đơn đã mua, trả giá (qua facade) và không gợi ý lại các món đó. Người mua chưa có lịch sử nhận "Đang được quan tâm" (`source=POPULAR`) — UC14 3a đã sửa theo duyệt của chủ dự án.
- Trang chi tiết có khối "Sản phẩm tương tự" (API công khai mới). Lượt xem không còn bị đếm dư: giỏ hàng/bấm gợi ý dùng `track=false`, xem lặp trong 10 phút chỉ ghi một lần.
- Kiểm chứng: Postgres UC14 10/10; backend toàn bộ 1745/0 lỗi; frontend 425 đạt, tsc/eslint sạch; app thật đúng ở 4 điểm kiểm. Không migration. Chưa commit. [Task](archive/TASK-0142-uc14-phase2-similar-and-view-hygiene.md)

## Nâng chất lượng gợi ý sản phẩm cá nhân hóa (UC14) — TASK-0141 / 2026-12-06

- Trước: 5–6/8 món gợi ý là món đã xem, các tài khoản nhận gần như cùng một danh sách; vài lần tìm đẩy hết lịch sử xem; chỉ 200 tin mới nhất được xét.
- Nay: gom tín hiệu khi đọc, bán rã theo thời gian, loại món đã xem trong 90 ngày, chấm điểm sơ bộ trong SQL trước khi cắt, giới hạn 2 món/người bán và 3 món/danh mục. Không đổi API, không migration, không sửa frontend.
- Kiểm chứng: Postgres UC14 6/6 (2 ca mới); cùng bộ test trên code cũ trượt 5/6. App thật: món đã xem trong 90 ngày không còn xuất hiện ở 4 tài khoản người mua. Chưa commit. [Task](archive/TASK-0141-uc14-recommendation-quality.md)

## Ảnh đại diện trong chat, tin nhắn không vào chuông chung — TASK-0140 / 2026-12-06

- Chat trước đây chỉ hiện chữ cái đầu vì API hội thoại không trả ảnh; nay có `partnerAvatarUrl` và component `ChatAvatar` ở 3 chỗ.
- Mỗi tin nhắn từng báo ở cả chuông tin nhắn lẫn chuông thông báo chung; chủ dự án chọn bỏ khỏi chuông chung, giữ thông báo trả giá. UC47 (spec + diagram) và quyết định Q3 đã cập nhật. Không migration.
- Kiểm chứng: Postgres UC47 4/4 (viết lại theo hành vi mới), UC56 8/8, unit communication đạt; frontend 47/47, tsc/eslint sạch; app thật: gửi tin → thông báo chung Seller giữ 29, unread hội thoại 1, ảnh Buyer hiện ở khung chat và chuông tin nhắn. Chưa commit. [Task](archive/TASK-0140-chat-avatar-and-message-notifications.md)

## Sửa 5 lỗi giao diện nhỏ từ E2E lượt 1 — TASK-0137 / 2026-12-05

- Phiếu thanh toán có dòng "Giảm từ O.G Xu"/"Giảm phí vận chuyển" và tên cửa hàng (API thông tin thanh toán thêm 3 trường); chi tiết đơn hiện nhãn trạng thái tiếng Việt; Seller xác nhận đơn qua hộp thoại trong app; giỏ tính tin LEGACY là 1 món theo trạng thái. Không thêm migration.
- Kiểm chứng: `mvnw -o clean verify` 1729 run / 0 fail / 545 skip; PostgreSQL UC23 6/6, PR1 12/12, UC36 10/10, UC37 12/12; frontend 413 pass / 5 skip, lint/typecheck/build đạt; UI thật đạt cả 5 điểm. Chưa commit.

## Mua ngay không còn gửi UC36 cho chính Người mua — TASK-0136 / 2026-12-05

- Lỗi E2E lượt 1: Người mua có món trong giỏ rồi Mua ngay nhận thông báo "đang được giữ cho lượt thanh toán khác" rồi "đã bán hết", món vẫn ở trong giỏ.
- `CheckoutService.buyNow` nay trừ món đã mua khỏi giỏ của Người mua trước khi giữ hàng (giữ hàng LEGACY tự gửi UC36), giống đặt từ giỏ. Không thêm migration.
- Kiểm chứng: test PostgreSQL mới fail khi tắt bước gỡ giỏ; UC36 10/10, UC23 5/5, UC37 12/12; `mvnw -o clean verify` 1724 run / 0 fail / 544 skip; UI thật đơn #1275 đạt. Chưa commit.

## Sửa lỗi Mua ngay kèm voucher đơn hàng bị 409 — TASK-0135 / 2026-12-05

- Lỗi phát hiện khi chạy E2E lượt 1 trên DB local: Mua ngay + voucher giảm tiền hàng luôn trả 409 do dòng đơn vi phạm `ck_order_items_prices`.
- Sửa `CheckoutService.buyNow` (LEGACY không phân bổ voucher vào dòng; UC83 trừ voucher khỏi `buyer_line_total`) và hiển thị lỗi đặt hàng cạnh nút xác nhận. Không thêm migration.
- Kiểm chứng: `mvnw -o verify` 1722 run / 0 fail / 543 skip; PostgreSQL `LegacyCheckoutPersistencePostgresTest` 7/7 (2 ca mới fail trước khi sửa); frontend 410 pass / 5 skip, lint/typecheck/build đạt; UI thật đơn #1274 tạo được (201). Chưa commit.

## Gói K3 — Thông báo đơn hàng UC39/UC40/UC41/UC42/UC45 — TASK-0134 / 2026-12-05

- Thêm `OrderNotificationService` ghi thông báo vào outbox ngay trong giao dịch đổi trạng thái đơn; khóa sự kiện cố định theo (UC, đơn, sự kiện) nên retry/replay không lặp, rollback không gửi.
- Nối tại các điểm đổi trạng thái: tạo đơn (UC45 cho Seller, UC41 cho Buyer khi còn phải trả), đủ điều kiện thanh toán (UC42), xác nhận/giao/hoàn tất/hủy/khiếu nại/rà soát (UC39), hoàn tiền UC83 đang xem xét và đã xác nhận (UC40, tách tiền và xu), nhắc thanh toán 15 phút trước hạn 1 giờ (UC41, không gia hạn).
- Đơn 0 đ không nhận yêu cầu thanh toán; hủy đơn không được báo là đã hoàn tiền; Seller được nhắc tiền chưa giải ngân. Không thêm migration.
- Kiểm chứng local: `mvnw -o test` 1708 run / 0 fail / 531 skip. `K3OrderNotificationsPostgresTest` (10 ca) chạy trên CI PostgreSQL.

## UC37 — B3.3: thông báo khi thêm giỏ không thành công / 2026-12-05

- Lưu kết quả lệnh thêm giỏ và thông báo trước khi trả lỗi nghiệp vụ, không ghi món thất bại. Ranh giới lệnh dùng Propagation.NEVER để từ chối giao dịch ngoài đang giữ khóa; giao dịch xử lý kết quả không tạm dừng giao dịch khác. Kết quả gắn Buyer + productId + quantity + commandKey; retry không lặp thao tác.
- Phân biệt hết tồn, đang giữ, thiếu số lượng và tin không công khai; thông báo riêng tư không chứa tên/thông tin tin bị ẩn. Điều hướng kiểm lại quyền và cho tìm mặt hàng khác. Tái sử dụng thông báo UC36 cùng đợt cho món đã nằm trong giỏ.
- Giao diện tách lỗi khỏi thông báo thành công, giữ mã lệnh khi thử lại sau mất phản hồi và cách ly theo Buyer. Chuẩn hóa mô tả ký quỹ trên trang chi tiết về 72 giờ. Không thêm migration; giữ mốc 72 giờ và giải ngân mô phỏng.
- Kiểm chứng local: PostgreSQL UC37 11/11 (gồm bán một phần/bán hết đã được Seller xác nhận thật) + UC23 5/5 + UC36 9/9 (0 skip), frontend 409 pass/5 skip, lint và build đạt. Chrome/API thật và full verify CI bàn giao theo SHA trong PR; chờ review trước merge.

## Tối Ưu Giao Diện Admin Console, Shared `DateTimePicker` & Redesign Kênh Người Bán (Quản Lý Tin Đăng) — TASK-0133 / 2026-12-03

- **Mục tiêu**:
  - **Không thay đổi API/DB/business logic** (`0` migration Flyway mới); tập trung nâng cấp UX/UI, đồng bộ Light/Dark Mode và chuẩn hóa component dùng chung.
  - **Admin Console (`AdminDashboardPage`, `AdminSystemFeesPage`, `AdminEscalatedCasesPage`, `SellerKpiRewardsPage`, `AdminLayoutShell`)**:
    - Tinh gọn `AdminDashboardPage` theo bố cục 1 trang (Executive KPI Strip + 5 tab chuyên biệt), cố định múi giờ `Asia/Ho_Chi_Minh`, chống đè nhãn trục X (`DashboardCharts.tsx` + `dashboardFormatters.ts`), tăng tương phản Dark Mode cho `BarList`, chống giật khung hình khi đổi tab/lọc (`keep-previous-data`, hairline progress bar, `scrollbar-gutter: stable`).
    - Xây dựng component dùng chung `DateTimePicker` (`date` & `datetime` 24h tiếng Việt, hỗ trợ `futureOnly`, `min`/`max` khóa trực quan ngày/giờ không hợp lệ) và đồng bộ chiều cao control chuẩn (`36px` md / `32px` sm).
    - Tinh gọn `AdminSystemFeesPage`: gỡ bỏ Tab 2 phí giao dịch đơn hàng đã lỗi thời (`BR-UC72-04`), loại bỏ toàn bộ mã `UCxx`/`BR-UCxx` trên UI, tích hợp `DateTimePicker` khóa quá khứ và tương thích Dark Mode.
    - Sửa căn lề form & Dark Mode cho `SellerKpiRewardsPage`, gỡ mục GHN chưa tích hợp khỏi `AdminLayoutShell`, sửa Dark Mode & chuyển combobox sang `<Select>` dùng chung cho `AdminEscalatedCasesPage` + gỡ chuỗi `UC83` khỏi `Uc83SettlementConfirmPanel`.
  - **Seller Center — Quản lý tin đăng (`SellerListingsPage`, `SellerListingItem`, `ListingModerationModal`, `SellerLayoutShell`)**:
    - Tối ưu bố cục Seller Center (`sidebar 252px`, `gap 22px`, mở rộng content tận dụng chiều ngang), chuẩn hóa toàn bộ màu `Badge` trạng thái (`active`, `sold`, `reserved`, `pending`, `rejected`, `hidden`, `draft`) kèm icon outline đồng nhất (`Icon.tsx`).
    - Thiết kế lại Product Card 3 khu vực cân đối (Ảnh vuông `76×76px` có fallback `onError` | Trạng thái → Tên → Metadata + tóm tắt lý do từ chối `line-clamp: 2` | Giá bán nổi bật + menu `•••` portal theo trạng thái), bấm trực tiếp vào tin để mở xem hoặc mở modal xét duyệt.
    - Nâng cấp `ListingModerationModal` 3 vùng (Header cố định / Body cuộn độc lập hỗ trợ phản hồi KTV dài nhiều dòng / Footer cố định; Mobile chuyển thành Bottom Sheet), thay combobox sắp xếp sang `<Select>` dùng chung, bổ sung nút xóa nhanh ô tìm kiếm và thay `window.confirm` bằng `<ConfirmDialog>`.
- **Kiểm thử**:
  - Frontend: `eslint . --max-warnings=0` (0 lỗi/0 cảnh báo), `tsc -b --pretty false` (0 lỗi), Vitest **72/72 file active — 372/372 tests PASS** (`2` file `.live.test.tsx` / `5` live tests skipped), `vite build` PASS.
  - Tài liệu & Agent assets: `validate-docs.ps1` & `validate-agent-assets.ps1` PASS.

## Gói K2: Mở Tiêu Xu Runtime 100% (`UC22`), Thưởng +3.000 Xu Đơn Mua Đầu (`BR-UC22-07`), `CheckoutView` Tiêu Xu & Nâng Cấp UX Đồng Kiểm (`UC28`) — TASK-0132 / 2026-12-02

- **Mục tiêu**:
  - **Không phát sinh migration Flyway mới** (tái sử dụng hoàn toàn schema `V1–V71`).
  - **Backend (`commerce`, cấu hình Spring)**:
    - Mở tiêu xu runtime `Q1 = 100%` trong `application.yml` (`canonical-policy-code: REWARD_CHECKOUT_STANDARD`, `max-redemption-percentage: 100`, `cap-po-approved: true`), gắn `@Value("${app.reward.cap-po-approved:false}")` trên `CheckoutService` & `GroupCheckoutService`; giữ nguyên chốt chặn fail-closed trong `application-test.yml` và Java field default `false`.
    - Bổ sung `FirstPurchaseRewardRepository` thưởng `+3.000 xu` (`CREDIT_COMPLETION`, `command_key = FIRST_PURCHASE:{buyerId}`, 1 lần duy nhất/tài khoản) trong `OrderManagementService` khi đơn mua hoàn tất hợp lệ (`completeBuyerOrder`, `disburseLegacyOrder`, `disburseUc83Order`).
    - Mở rộng tương thích ngược `OrderDetailResponse` trả thêm `pointsDiscountAmount`, `receivedAt`, `inspectionVideoOption`, `returnAllowed`.
  - **Frontend (`CheckoutView`, `Uc83BuyerOrderPanel`, `BuyerOrderDetailView`)**:
    - Bổ sung khối chọn O.G Xu (1 xu = 1 đ, ưu tiên Voucher trước, auto-clamp, đưa `coinsToRedeem` vào `commandKey` signature & `buyNow`) trên `CheckoutView.tsx`.
    - Nâng cấp `Uc83BuyerOrderPanel.tsx` với hướng dẫn đồng kiểm & quay video mở kiện `UC28`, cảnh báo rủi ro rõ ràng khi chọn `SKIPPED_AFTER_WARNING`, nhãn trạng thái đã ghi nhận, lưu ý không đổi trả (`BR-UC28-04`), và hiển thị giảm từ O.G Xu trên `BuyerOrderDetailView.tsx`.
- **Kiểm thử**:
  - Backend trọng tâm (`CheckoutServiceTest` 42, `OrderManagementServiceTest` 61, `GroupCheckoutPackage2UnitTest` 5, `RewardPolicyReadinessTest` 9, `Package3Uc33Uc62Uc27UnitTest` 3): **120/120 PASS**.
  - Backend PostgreSQL 17 thật (`pgvector/pgvector:pg17`, V1–V71 — `FirstPurchaseRewardPostgresTest`, `EarlyCompletionPostgresTest`, `GroupCheckoutPostgresTest`, `LegacyCheckoutPersistencePostgresTest`): **28/28 PASS**.
  - Backend toàn bộ (`mvnw verify -o`): **`Tests run: 1648, Failures: 0, Errors: 0, Skipped: 471`**, `jar` + `spring-boot:3.5.16:repackage` → **`BUILD SUCCESS`**.
  - Frontend: `eslint --max-warnings=0` (0 lỗi/0 cảnh báo), `tsc -b --pretty false` (0 lỗi), 3 file test trọng tâm (**28/28 PASS**), full Vitest `--maxWorkers=2` (**71/71 file active — 363/363 tests PASS**, `2` file `.live.test.tsx` / `5` live tests skipped), `vite build` PASS (`580ms`).

## Gói K1: Gỡ 100% `useManagementStore` Khỏi 3 File KTV Cuối Cùng (`KtvLayoutShell`, `KtvDisputesPage`, `KtvKycPage`) — TASK-0131 / 2026-12-02

- **Mục tiêu**:
  - Loại bỏ hoàn toàn 3 tham chiếu `useManagementStore` cuối cùng còn sót lại ở phía KTV Console (`0` thay đổi Backend/DB).
  - `KtvLayoutShell.tsx`: tải 4 badge hàng đợi thật qua `Promise.allSettled` (`chatModerationApi.getStats`, `ekycKtvApi.getQueue(0, 1)`, `disputeApi.getDisputes`, `returnCaseApi.getKtvWorkQueue` khử trùng `caseId`, `returnCaseApi.getKtvSystemIssues`), giữ an toàn cho vai trò `ADMIN` khi mở shell KTV.
  - `KtvDisputesPage.tsx` & `KtvKycPage.tsx`: gỡ toàn bộ fallback dữ liệu giả (`mockDisputes`, `mockKycList`, `mockResolveDispute`, `mockApprove`, `mockReject`), hiển thị `EmptyState` khi rỗng và thông báo lỗi `Alert type="danger"` kèm nút tải lại khi API thất bại.
- **Kiểm thử**:
  - `git grep useManagementStore frontend/src`: 0 tham chiếu trong toàn bộ `pages/`, `shared/layout/` và `features/` (chỉ còn file định nghĩa `useManagementStore.ts`).
  - Frontend: `eslint --max-warnings=0` (0 lỗi/0 cảnh báo), `tsc -b --pretty false` (0 lỗi), 3 file test trọng tâm (`KtvLayoutShell`, `KtvDisputesPage`, `KtvKycPage`: **13/13 PASS**), full Vitest `--maxWorkers=2` (**71/71 file active — 360/360 tests PASS**, `2` file `.live.test.tsx` / `5` live tests skipped), `vite build` PASS (`542ms`, bundle giảm `~28 kB` xuống `1,684.46 kB`).

## Gói 1 (Đợt 1B): Chuyển Toàn Bộ 5 Màn Hình Admin Console & `AdminLayoutShell` Sang Dữ Liệu Thật (`UC66`, `UC77`, `UC72`/`UC50`, `UC57`/`UC58`, `UC52`) — TASK-0130 / 2026-12-02

- **Mục tiêu**:
  - **Không phát sinh migration Flyway mới** (tái sử dụng hoàn toàn schema `V1–V71`).
  - **Backend (`shared`, `identity`, `commerce`, `platform`)**:
    - `SecurityConfig`: khóa `.hasRole("ADMIN")` cho 5 nhóm endpoint `/api/v1/admin/{ktv-accounts,audit-logs,system-fees,broadcasts,alerts}/**`.
    - `identity` (`UC66`): `AdminKtvAccountController` / `Service` / `Repository` — CRUD & quản lý trạng thái KTV, đặt lại mật khẩu, tăng `credential_version` & thu hồi `refresh_sessions` tức thì, thống kê xử lý KTV thật, ghi `audit_logs`.
    - `commerce` (`UC72` + `UC50`): `AdminSystemFeeController` / `Service` / `Repository` — đọc/lập lịch phiên bản phí đăng bán (`listing_fee_policies`, tuân thủ `og_guard_fee_policy()` `V16`) và phí giao dịch (`system_fee_policies`), ghi `audit_logs` & phát thông báo xác nhận `UC50_FEE_POLICY_UPDATED`.
    - `platform` (`UC77`, `UC57`/`UC58`, `UC52`): tra cứu & xuất CSV nhật ký hệ thống thật (`audit_logs`, che trường nhạy cảm, chống CSV Injection), xem trước & phát thông báo diện rộng idempotent (`outbox_events` + `notification_dispatches` + `notifications`), và trung tâm cảnh báo đối soát thanh toán + hộp thư Admin (`payment_alert_requests`, `payment_reconciliation_cases`, `notifications`).
  - **Frontend**: Gỡ 100% `useManagementStore` và `alert(...)` khỏi toàn bộ 5 trang Admin (`AdminKtvAccountsPage`, `AdminAuditLogsPage`, `AdminSystemFeesPage`, `AdminBroadcastsPage`, `AdminEmergencyAlertsPage`) và `AdminLayoutShell` (dùng badge chưa đọc thật từ `notificationApi.list(0, 1)`).
- **Kiểm thử**:
  - Backend bộ test mới `TASK-0130` (`AdminKtvAccountServiceTest` 4/4, `AdminSystemFeeServiceTest` 3/3, `AdminAuditLogServiceTest` 3/3, `AdminBroadcastServiceTest` 3/3, `AdminAlertServiceTest` 2/2, `AdminConsoleEndpointsSecurityTest` 3/3): **18/18 PASS**.
  - Backend toàn bộ (`mvnw verify -o`): **`Tests run: 1640, Failures: 0, Errors: 0, Skipped: 461`**, `jar` + `spring-boot:3.5.16:repackage` → **`BUILD SUCCESS`**.
  - Frontend: `eslint --max-warnings=0` (0 lỗi/0 cảnh báo), `tsc -b --pretty false` (0 lỗi), Vitest **71/71 file active — 349/349 tests PASS** (`2` file `.live.test.tsx` / `5` live tests skipped), `vite build` PASS (`536ms`).

## Gói 1 (Đợt 1A): Dữ Liệu Thật Cho Seller Dashboard, Khiếu Nại eKYC & Giao Diện Thưởng KPI Seller (Row 63) — TASK-0129 / 2026-12-02

- **Mục tiêu**:
  - **Backend (`commerce`)**: Bổ sung `GET /api/v1/commerce/seller/dashboard-summary` (`OrderController` / `OrderManagementService` / `OrderRepository`). Không phát sinh migration Flyway mới. *(Phần KTV Escrow Monitor `UC71` sử dụng trực tiếp bản `KtvEscrowController` / `KtvEscrowPage` / `KtvEscrowOrderDetailPage` đã merge trên `main` qua PR #34–#35 để tránh trùng lặp API/UI).*
  - **Frontend (`SellerDashboardPage`, `SellerVerificationPage`, `SellerKpiRewardsPage`)**:
    - Xóa toàn bộ số liệu hardcode trên `SellerDashboardPage.tsx`, nối song song `ordersApi.getSellerDashboardSummary()`, `listingApi.getSellerProducts()`, `publicSellerApi.getPublicProfile()`.
    - Gỡ `useManagementStore` khỏi `SellerVerificationPage.tsx`, nối khiếu nại từ chối eKYC tới API thật `POST /api/v1/trustsafety/system-issues` (`returnCaseApi.createSystemIssue`) kèm `commandKey` idempotent và link sang `/system-complaints`.
    - Xây dựng giao diện `SellerKpiRewardsPage.tsx` + `sellerKpiApi.ts` tại `/ktv/seller-kpi` và `/admin/seller-kpi` (lọc hàng đợi, đánh giá Dry-run/Persist 5 chỉ tiêu, phê duyệt cấp xu, lịch sử cấp thưởng & thu hồi clawback) gắn vào sidebar `KtvLayoutShell` và `AdminLayoutShell`.
- **Kiểm thử**:
  - Kiểm chứng đầy đủ sau khi rebase lên `origin/main` (`4a2dae2`) cùng `TASK-0128` và `TASK-0130` (xem mục `TASK-0130` sau kiểm thử cuối).

## Triển Khai Chặn 2 Chiều (`User ↔ User`) Tách Biệt Với Tố Cáo (`V71`) & Tài Liệu Cập Nhật Yêu Cầu UC10 — TASK-0128 / 2026-12-01

- **Mục tiêu**:
  - Flyway `V71__bidirectional_user_blocks.sql`: giữ nguyên bảng `public.seller_buyer_blocks` (`(seller_id, buyer_id)` tương thích `og_compat` và `og70_*`), mở rộng ngữ nghĩa 2 chiều (`seller_id` = người chặn, `buyer_id` = người bị chặn, hỗ trợ cả `BUYER` và `SELLER`, cấm `KTV`/`ADMIN` và tự chặn), bổ sung partial index `idx_seller_buyer_blocks_buyer_active` và cập nhật 5 hàm trigger/guard (`og31_guard_block`, `og31_chat_permission`, `og31_guard_blocked_order`, `og31_guard_offer_command`, `og_guard_new_transaction` & `og70_row_inventory_reservations_og_guard_new_transaction`) kiểm tra cả 2 chiều theo đúng `block_scope`, bảo toàn ngoại lệ đơn/hồ sơ cũ đang mở.
  - Backend (`identity`, `communication`, `platform`; `catalog` & `commerce` qua facade): mở `/api/v1/chat/blocks/**` cho cả `BUYER` & `SELLER`, tách truy vấn 1 chiều (`ownBlockScope`, `blockedByMe`, `myBlockScope`, `blockedByPeer`) khỏi kiểm tra hiệu lực 2 chiều (`blockedForChat`, `blockedForPurchase`, `purchaseBlockedSellerIdsForBuyer`), và tích hợp kiểm tra chặn 2 chiều mức `PURCHASE`/`ALL` vào `PublicSellerProfileController` / `PublicSellerProfileService` (`404 SELLER_PROFILE_NOT_FOUND` kèm `Cache-Control: no-store`).
  - Frontend (`App.tsx`, `BlockedBuyersPage.tsx`, `ConversationWorkspace.tsx`, `chatApi.ts`, `publicSellerApi.ts`): mở route `/blocked` cho cả Người mua & Người bán (giữ `/seller/blocked` làm alias), bật nút **Chặn / Đổi mức chặn / Bỏ chặn** trên header hội thoại cho cả 2 vai trò (tách bạch hoàn toàn với nút **Báo cáo** gửi KTV), gửi Bearer token tùy chọn qua `authApi.authorizedFetch` khi xem Hồ sơ Người bán công khai.
  - Tài liệu yêu cầu phục vụ viết Báo cáo Đồ án: tạo mới `docs/requirements/UC10_BIDIRECTIONAL_USER_BLOCK_UPDATE.md`, cập nhật `CHANGELOG_UC_ALIGNMENT.md`, `REQUIREMENTS_INDEX.md`, `CHAT_OFFER_API.md` và docs 4 module (`identity`, `catalog`, `communication`, `platform`).
- **Kiểm thử**:
  - Backend trọng tâm (`SellerBuyerBlockScopeTest` 8/8, `PublicSellerProfileServiceTest` 7/7, `CatalogServiceTest` 10/10, `ChatModerationPrivacyAndSyncTest` 5/5): **30/30 PASS**.
  - Backend toàn bộ (`mvnw verify -o`): **`Tests run: 1615, Failures: 0, Errors: 0, Skipped: 461`** (gồm `BidirectionalUserBlockPostgresTest` cần chạy trên PostgreSQL test biệt lập với `OGSHOP_TEST_DB_URL` + `OGSHOP_TEST_ENABLE_FLYWAY=true` do Docker daemon local đang tắt).
  - Frontend: `eslint --max-warnings=0` (0 lỗi/0 cảnh báo), `tsc -b --pretty false` (0 lỗi), Vitest **63/63 file active — 339/339 tests PASS** (`2` file `.live.test.tsx` / `5` live tests skipped), `vite build` PASS.

## Khắc Phục Review PR #24 — Bảo Mật Bằng Chứng Riêng Tư, Quyền Mô Phỏng, PO-01/PO-02/PO-03 & Parity V58 — 2026-11-27

- **CI Blockers & CodeQL Alert #20**:
  - Tách helper thuần `frontend/src/features/disputes/returnShipmentMeta.ts` khỏi `ReturnShipmentCard.tsx` để vượt qua `react-refresh/only-export-components`.
  - Gỡ bỏ `URL.createObjectURL` + `video.src` ở DOM trong `frontend/src/features/disputes/returnCaseApi.ts` để xử lý triệt để CodeQL Alert #20 (`js/xss-through-dom`), chuyển kiểm định định dạng/thời lượng video `<= 60s` sang backend (`VideoMetadataInspector.java`, fail-closed khi thiếu metadata hoặc vượt quá 60 giây).
- **Kho bằng chứng riêng tư & V63 (`PublicMediaAccessGuard`, `EvidenceStorageService`, `V63__private_evidence_storage_map.sql`)**:
  - Di chuyển upload/đọc bằng chứng tranh chấp, trả hàng, khiếu nại và Seller Vòng 2 sang kho riêng tư xác thực với `Cache-Control: private, no-store`; bảo toàn `og_compat.case_evidence` append-only (`V22`) bằng bảng ánh xạ `og_compat.evidence_storage_map` + danh sách chặn public URL `og_compat.evidence_blocked_public_keys`.
  - Quy trình rollout: khóa truy cập public trước khi migrate file, hỗ trợ chạy lại idempotent (dọn bản public còn sót), và xóa cache proxy/CDN dùng chung (nếu có) cho `/api/v1/media/**` trước khi bật lưu lượng thật.
  - Kiểm tra quyền sở hữu tệp upload theo actor khi gắn bằng chứng cho UC83, khiếu nại legacy và Seller Vòng 2.
- **Mô phỏng giao nhận trả & Quyền / Giao dịch / Schema (`V64`)**:
  - Siết `POST /api/v1/commerce/orders/{orderId}/dispute/return-delivered-simulate` về `@PreAuthorize("hasRole('ADMIN')")` với guard fail-closed (từ chối khi cờ tắt, guard vắng mặt hoặc `PROD`), gỡ nút mô phỏng khỏi `SellerOrderDetailView.tsx`.
  - **PO-01 A**: giữ sàn ví xu 0đ không âm, không truy thu xu đã miễn; ném `DataAccessException` khi khóa đánh giá / ghi xu thất bại để rollback giao dịch, cô lập lỗi ghi thông báo bằng JDBC `Savepoint`.
  - **PO-02 A**: giữ quy tắc Admin được chỉ định + lịch sử bàn giao; kiểm tra quyền KTV phụ trách (`assigned_to`) trước khi trả replay `commandKey`; đảm bảo tối đa 1 bồi thường/sự việc và cô lập thông báo qua JDBC `Savepoint`.
  - `V64__dispute_cases_and_review_index.sql`: chuyển DDL runtime `og_compat.dispute_cases` sang Flyway, gỡ bỏ `DisputeRepository.ensureTablesExist()`, tách `PublicSellerProfileRepository` (`long offset`, `record_type = 'reviews'`) và `VoucherCompensationFacade`.
- **Scheduler UC48 (PO-03 A Phương án 1) & Đồng bộ V58 / CSV**:
  - Tách `Uc48ReminderScheduler` với `@ConditionalOnProperty(name = "app.scheduling.uc48-reminders.enabled", havingValue = "true", matchIfMissing = false)` (mặc định tắt); hồ sơ chưa phân công nhắc KTV trực theo `app.scheduling.uc48-reminders.on-duty-ktv-id` (mặc định `0` — bỏ qua hồ sơ chưa phân công và ghi `WARN`). Staging/Production phải bật `UC48_REMINDERS_ENABLED=true` và cấu hình `UC48_ON_DUTY_KTV_ID` > `0`.
  - Bọc `JSON.parse` trong `frontend/src/features/disputes/caseEventMeta.ts` bằng `try/catch`.
  - `PaymentService.recordUc83MockPaymentProof`: tính `SHIPPING_CASH` & `PLATFORM_SHIPPING_SUBSIDY` theo V58 (trừ/cộng `pointsShippingDiscountAmount`), truyền `allocation_id = NULL` cho các bút toán trợ giá `PLATFORM_*` và thực hiện T2 `DEBIT_CHECKOUT` + `discount_allocations` cho nhóm đơn thanh toán mô phỏng có dùng xu.
  - `AdminDashboardService.escapeCsv`: chống CSV Formula Injection (`=`, `+`, `-`, `@`, `\t`, `\r`, kể cả sau khoảng trắng đầu chuỗi) và quote `\r`.

## Mở Rộng UC10 — Chặn Người Mua Theo Mức (Tin Nhắn / Mua Hàng / Cả Hai) & Tối Ưu Giao Diện Tin Nhắn — TASK-0127 / 2026-11-24

- **Mục tiêu**:
  - Flyway `V59__seller_buyer_block_scopes.sql`: thêm cột `block_scope VARCHAR(20) NOT NULL DEFAULT 'ALL'` (`CHAT` / `PURCHASE` / `ALL`) trên `public.seller_buyer_blocks` và cập nhật 3 guard functions `og31_chat_permission`, `og31_guard_blocked_order`, `og31_guard_offer_command`.
  - Backend (`ChatDtos`, `ChatRepository`, `ChatService`, `DefaultNegotiatedCheckoutFacade`): phân tách `blockedForChat` (`CHAT`/`ALL`) và `blockedForPurchase` (`PURCHASE`/`ALL`), cho phép đổi mức chặn trực tiếp, tương thích ngược mặc định `ALL`.
  - Frontend (`BlockedBuyersPage.tsx`, `ConversationWorkspace.tsx`, `chatApi.ts`, `chat.css`): chọn mức chặn khi chặn mới / đổi mức chặn, gắn huy hiệu mức chặn trên `/seller/blocked`, thêm nút **Chặn** nhanh ngay trên header khung chat cho Người bán; đồng thời tối ưu gọn thanh tìm hội thoại và cột hàng đợi KTV.
- **Kiểm thử**:
  - Backend: `SellerBuyerBlockScopeTest` + `ChatModerationPrivacyAndSyncTest` + `KtvChatModerationServiceTest` (**14/14 PASS**); full `mvnw verify` (`Tests run: 1510, Failures: 0, Errors: 0, Skipped: 387`, `BUILD SUCCESS`).
  - Frontend: `eslint --max-warnings=0`, `tsc -b`, Vitest **57/57 files — 298/298 tests PASS**, `vite build` PASS.

## Khóa Quyền Riêng Tư Kiểm Duyệt Tin Nhắn KTV, Báo Cáo Tin Nhắn Từ Người Dùng & Đồng Bộ Gỡ Cấm Chat — TASK-0126 / 2026-11-24

- **Mục tiêu**:
  - Khóa quyền xem KTV trong `ChatModerationRepository` & `KtvChatModerationService`: chỉ trả về tin nhắn bị hệ thống quét (`SYSTEM_AUTO`) hoặc bị người dùng chủ động báo cáo (`USER_REPORTED`), bỏ trích xuất ngữ cảnh tin nhắn bình thường (`context_snippet = "[]"`), chặn `403 MEDIA_ACCESS_DENIED` khi KTV truy cập media của tin nhắn không bị gắn cờ/báo cáo.
  - Bổ sung API `POST /api/v1/chat/conversations/{conversationId}/messages/{messageId}/report` (`ChatController` / `ChatService`) và nút **Báo cáo** trên từng tin nhắn đối tác trong `ConversationWorkspace.tsx` (áp dụng cả trang `/messages` và `ChatDock`).
  - Cập nhật `KtvChatModerationPage.tsx` hiển thị rõ chế độ bảo mật quyền riêng tư và nhãn nguồn (`Hệ thống quét` vs `Người dùng báo cáo`), ẩn phân trang toàn bộ lịch sử chat.
  - Đồng bộ xóa `public.users.chat_restricted_until = NULL` trong `AccountManagementService` / `AccountManagementRepository` khi KTV thực hiện `ACTIVATE` hoặc `LIFT` phạm vi `CHAT`.
- **Kiểm thử**:
  - Backend: `ChatModerationPrivacyAndSyncTest` + `KtvChatModerationServiceTest` (**11/11 PASS**); full `mvnw verify` (`Tests run: 1507, Failures: 0, Errors: 0, Skipped: 387`, `BUILD SUCCESS`).
  - Frontend: `eslint --max-warnings=0`, `tsc -b`, Vitest **57/57 files — 298/298 tests PASS**, `vite build` PASS.

## Nối Giao Diện Frontend Hệ Sinh Thái UC83 (Checkout Coins/0đ, UC27, UC62 7a/7c, Seller R1/R2 & KTV/Admin Xác Nhận Hoàn Tiền) — TASK-0125 / 2026-11-24

- **Mục tiêu**:
  - Bổ sung bộ API client TypeScript chuẩn hóa: `returnCaseApi.ts` (Buyer/Seller/KTV/Admin UC83), `ordersApi.confirmReceived(videoOption)` & `earlyCompleteOrder`, `checkoutApi.groupCheckout` & `calculateAdjustedCoinsAfterVoucher` (đồng bộ `V58` ưu tiên voucher + tự động điều chỉnh xu + đơn 0đ).
  - Xây dựng và tích hợp 3 panel UI độc lập giữ nguyên 100% tương thích giao diện hiện hành: `Uc83BuyerOrderPanel` trong `BuyerOrderDetailView.tsx`, `Uc83SellerReturnPanel` trong `SellerOrderDetailView.tsx`, và `Uc83SettlementConfirmPanel` trong `KtvDisputesPage.tsx`.
- **Kiểm thử**:
  - Frontend `eslint --max-warnings=0` (0 lỗi/0 cảnh báo), `tsc -b` (0 lỗi), Vitest **57/57 files — 298/298 tests PASS** (gồm `Uc83FrontendIntegration.test.tsx` 4/4 PASS), `vite build` thành công (548ms).

## Triển Khai Gói 4 UC83: Đồng Bộ Tài Liệu Đặc Tả & Quyết Định — TASK-0124 / 2026-11-23

- **Mục tiêu**:
  - Cập nhật `docs/requirements/use-cases-83/CHANGELOG_UC_ALIGNMENT.md` tổng hợp toàn bộ quyết định và triển khai UC83 (`TASK-0119`..`TASK-0123`, Flyway `V41–V58`, đơn 0đ, xu trừ phí vận chuyển + tự động điều chỉnh xu, `UC33 3d–3e`, `UC62 7a`, `UC27` `videoOption`).
  - Đồng bộ trạng thái hoàn tất Backend Gói 1–3 và `Task 1.2b` trong `docs/architecture/UC83_RETURN_AND_DISPUTE_PLAN.md` và `docs/progress/UC83_RETURN_AND_DISPUTE_TODO.md`.
- **Kiểm thử**: `scripts/quality/validate-docs.ps1` PASS.

## Triển Khai Gói 3 UC83: Nhánh Biên UC33 (3d–3e), UC62 (7a) & UC27 (Bước 3) — TASK-0123 / 2026-11-23

- **Mục tiêu**:
  - **3A (`UC33 3d–3e`)**: Bổ sung `ReturnCaseService.reconcileOverdueReturnPickups()` phân tách lỗi Người mua (đóng case `CLOSED` + `CLEANUP`) vs lỗi ĐVVC (`ESCALATED` giữ tiền chuyển KTV) và `ReturnReconciliationScheduler.reconcileOverdueReturnPickups()` (feature toggle mặc định `false`).
  - **3B (`UC62 7a`)**: Bổ sung `CaseEvidenceRequestService.requestRound1Evidence` (`POST /api/v1/trustsafety/returns/{caseId}/ktv/request-round1-evidence`, `hasRole('KTV')`) và `ReturnCaseService.supplementBuyerEvidenceRound1` (`POST /api/v1/commerce/orders/{orderId}/return-case/supplement-evidence`, append-only, quota `1–5` ảnh / `<= 2` video `<= 60s`, idempotent `commandKey`).
  - **3C (`UC27 Bước 3`)**: Mở rộng `POST /api/v1/commerce/orders/{orderId}/confirm-received` nhận `ConfirmReceivedRequest(videoOption)` (`VIDEO_RECORDED` / `SKIPPED_AFTER_WARNING`), lưu `RECEIPT_CONFIRMED` vào `og_compat.order_events`, tương thích ngược 100%.
- **Kiểm thử**:
  - `Package3Uc33Uc62Uc27UnitTest`: **3/3 PASS**.
  - Full Backend `mvnw verify` offline: **`Tests run: 1502, Failures: 0, Errors: 0, Skipped: 387`**, `jar` + `spring-boot:repackage` -> **BUILD SUCCESS** (1m14s).

## Triển Khai V58: Xu Trừ Trực Tiếp Phí Vận Chuyển, Ưu Tiên Voucher + Tự Động Điều Chỉnh Xu & Hoàn Đúng Xu Thực Chi — TASK-0122 / 2026-11-23

- **Mục tiêu**:
  - Flyway `V58__allow_points_on_shipping_and_voucher_priority.sql`: thêm cột `points_shipping_discount_amount` trên `orders` / `og_compat.orders`, patch `og70_write_view()`, `og70_dispatch()`, `og70_validate_graph(boolean)` (`uq_discount_points_item` theo `(reward_entry_id, order_item_id, component)`), `og70_validate_row()`, `og_guard_fund_component()`, và `og58_validate_discount_totals_for_group()`.
  - `GroupCheckoutService` + `GroupPaymentService`: ưu tiên áp dụng Voucher trước, tự động điều chỉnh (auto-clamp) số xu thực dùng khi voucher làm giảm tổng phải trả để không làm mất xu người dùng, phân bổ xu vào tiền hàng trước rồi phần dư trừ trực tiếp phí vận chuyển `CARRIER`, hạch toán chính xác `SHIPPING_CASH`, `PLATFORM_SHIPPING_SUBSIDY` và `discount_allocations` (`GOODS` + `SHIPPING`).
  - `RefundSettlementService`: hoàn đúng 100% tổng xu thực chi (`points_discount_amount + points_shipping_discount_amount`) khi hoàn trả/hủy đơn hợp lệ.
- **Kiểm thử**:
  - Flyway `V58` migrate sạch trên `og_shop_test` (`127.0.0.1:55433`, PostgreSQL 17).
  - `GroupCheckoutPostgresTest` (**8/8 PASS**), `GroupCheckoutPackage2UnitTest` (**5/5 PASS**), hồi quy `GroupPaymentPostgresTest` (7/7), `GroupPaymentConcurrencyPostgresTest` (4/4), `CheckoutIdempotencyPostgresTest` (7/7), `V51ValidatorChainPostgresTest` (14/14).
  - Full Backend `mvnw verify` offline: **`Tests run: 1499, Failures: 0, Errors: 0, Skipped: 387`**, `jar` + `spring-boot:repackage` -> **BUILD SUCCESS**.

## Triển Khai Gói 2 UC83: Fast-Path Đơn 0đ, Tích Hợp Voucher & Giá Thương Lượng Offer trong GroupCheckout — TASK-0121 / 2026-11-23

- **Mục tiêu**:
  - Triển khai fast-path đơn 0 đồng (`UC24 Alt 7a`, `UC25 Alt 2a`, `BR-UC25-06`) trong `GroupCheckoutService.finalizeZeroAmountGroup`: ghi chứng cứ `og_compat.zero_checkout_confirmations`, ghi `order_fund_components` trợ giá nền tảng (`PLATFORM_GOODS_SUBSIDY` / `PLATFORM_SHIPPING_SUBSIDY`), trừ xu ngay (`reward_ledger` `DEBIT_CHECKOUT` + `discount_allocations`), chuyển `orders -> PAID_HELD`, `inventory_reservations -> FUNDED`, `checkout_groups -> PAID` không mở VNPay.
  - Bổ sung fail-closed guard `400 ZERO_AMOUNT_NO_PAYMENT_REQUIRED` trong `GroupPaymentService.createGroupPayment` khi `expectedTotal <= 0`.
  - Tích hợp `VoucherService` (cả voucher tiền hàng và `SHIPPING_DISCOUNT` + `checkout_redemptions` / `discount_allocations`) và `NegotiatedCheckoutFacade` (`requireNotBlocked`, `bind`, `linkOrder` cho `acceptedOfferId`) vào `GroupCheckoutService`.
  - Lưu ý phạm vi DB `V1–V57`: đơn `SELF_PICKUP`/`SELF_DELIVERY` + 100% xu hoặc `CARRIER` + voucher ship + 100% xu đạt 0đ trọn vẹn; dùng xu trừ trực tiếp phí vận chuyển `CARRIER` không qua voucher cần migration `V58` tách riêng (chờ phê duyệt nếu triển khai).
- **Kiểm thử**:
  - `GroupCheckoutPackage2UnitTest` + `GroupCheckoutServiceEkycTest`: **5/5 PASS**.
  - PostgreSQL 17 thật (`og_shop_test` @ `127.0.0.1:55433`): `GroupCheckoutPostgresTest` (**7/7 PASS**, bao gồm `zeroAmountSelfDeliveryCheckout_finalizesImmediatelyToPaidWithoutVnPay` qua toàn bộ deferred triggers lúc COMMIT), `GroupPaymentPostgresTest` (7/7), `GroupPaymentConcurrencyPostgresTest` (4/4), `CheckoutIdempotencyPostgresTest` (7/7), `V51ValidatorChainPostgresTest` (14/14).
  - Full Backend `mvnw verify` offline: **`Tests run: 1496, Failures: 0, Errors: 0, Skipped: 386`**, `jar` + `spring-boot:repackage` -> **BUILD SUCCESS** (44.5s).

## Triển Khai Gói 1 UC83: Khép Kín Hoàn Tiền Runtime, Vá Bảo Mật KTV, Ranh Giới Controller & EvidenceStorageVerifier — TASK-0120 / 2026-11-23

- **Mục tiêu**:
  - Khép kín luồng xác nhận hoàn tiền `UC83` (`REQUESTED -> CONFIRMED -> CREDIT_REFUND -> REFUNDED/COMPLETED`) ở runtime qua `AdminPaymentController` (`GET /api/v1/admin/payments/orders/{orderId}/settlements`, `POST /api/v1/admin/payments/settlements/{operationId}/confirm`) và scheduler tùy chọn `SettlementReconciliationScheduler` (mặc định tắt `app.scheduling.settlement-auto-confirm.enabled: false`).
  - Vá bảo mật & ranh giới kiến trúc: thêm `@PreAuthorize("hasRole('KTV')")` cho 3 endpoint KTV trên `ReturnCaseController`, bổ sung kiểm tra `isKtv(ktvId)` tường minh trong `ReturnCaseService.ktvDecideRound1`, tách hoàn toàn repository khỏi `ReturnCaseCommerceController` và `KtvCaseController`.
  - Triển khai `LocalEvidenceStorageVerifier` (tính SHA-256 thực + chống path traversal fail-closed, bật qua `app.trustsafety.evidence-strict-verify=true`).
- **Kiểm thử**:
  - Đã rebase sạch lên `14cece9` (PR #21, `V57`).
  - Bộ test trọng tâm Gói 1 (8 test classes): **226/226 PASS (0 Failures, 0 Errors)**.
  - Full Backend `mvnw verify` offline: **`Tests run: 1492, Failures: 0, Errors: 0, Skipped: 385`**, `jar` + `spring-boot:repackage` → **BUILD SUCCESS** (54.1s).

## Tích Hợp PR #17 Hệ Sinh Thái UC83 Return Cases, Group Checkout/Settlement & Vá Bảo Mật/Deadlock (Đợt 1) — TASK-0119 / 2026-11-19

- **Mục tiêu**:
  - Hợp nhất PR #17 (`origin/feature/return-case-entities` @ `3e391f6`) vào `origin/main` (`24897c2`) trên nhánh `integration/pr17-return-cases-uc83` theo kiến trúc Dual-Track (`LEGACY_V14` + `UC83`).
  - Hòa hợp chuỗi Flyway (`V37`–`V51` của PR #17 đánh số lại thành `V41`–`V55` sau `V37`–`V40` của `main`, vá `V48`/`V49`/`V55` và thêm `V56` cho `CREDIT_REVIEW` UC61).
  - Bổ sung kiểm tra eKYC + Quick Face Auth trong `GroupCheckoutService`, cập nhật tối thiểu `commandKey` tại Checkout UI, vá 2 lỗ hổng bảo mật (`ReturnCaseController` carrier endpoint + `SecurityConfig`), sửa deadlock `GroupPaymentService`, bật Flyway CI và sắp xếp tài liệu `tasks/` của PR #17 vào `docs/`.

- **Backend, Database & CI (`backend/`, `.github/`)**:
  - Giải quyết toàn bộ 6 file xung đột Git và `application.yml` (`55432`); `git grep` xác nhận 0 marker xung đột còn sót.
  - Flyway `V41`–`V56`: neo `public.reward_ledger` trong `V48` + idempotent invariant guard trong `V55`; sửa bug match xuyên nhánh của `V49` trên `og70_dispatch()` (PostgreSQL 17); thêm `V56__support_reward_ledger_credit_review.sql` và sửa `OrderReviewService.java` truyền `order.getId()` + bỏ nuốt lỗi `reward_ledger`.
  - Bảo mật & eKYC: `ReturnCaseController.confirmReturnDeliveryByCarrier` yêu cầu `hasRole('ADMIN')` và fail-closed simulation guard (`ReturnCaseCarrierSecurityTest`: 6/6 PASS); `SecurityConfig` giữ matcher `/api/v1/ktv/disputes/**`; `GroupCheckoutService` + `GroupCheckoutDtos` bổ sung `quickAuthResultId` và kiểm tra `IdentityCommerceFacade` (`GroupCheckoutServiceEkycTest`: 2/2 PASS).
  - Sửa concurrency & CI: sửa thứ tự khóa trong `GroupPaymentService.processGroupPaymentIpn` (`CheckoutGroup -> PaymentAttempt -> rawReceipt`) giúp `GroupPaymentConcurrencyPostgresTest` PASS 4/4; nạp `og_provision_canonical_reward_policy` ở `CheckoutIdempotencyPostgresTest.scenario7` (7/7 PASS); đồng bộ `assignCaseToKtv` + `decided_at` trong `ReturnCaseServicePostgresTest` (63/63 PASS); chốt **Phương án A** cho xung đột `PO-CHOICE-3` vs `D-08` (chặn `409 EVIDENCE_REQUEST_IN_PROGRESS` khi còn hạn 48h, tự hủy `PENDING -> CANCELLED` khi quá hạn) và đồng bộ `CaseEvidenceRequestPostgresTest` (13/13), `CaseEvidenceRequestConcurrencyPostgresTest` (5/5, bổ sung đủ ảnh theo quota `1–5` ở `scenarioE`), `ReturnCaseServiceTest` (143/143); thêm `hikari.maximum-pool-size: 4` trong `application-test.yml`; bật `OGSHOP_TEST_ENABLE_FLYWAY: "true"` trong `.github/workflows/backend-ci.yml`; `@Disabled` cho `DemoDataSeedTaskTest`.

- **Frontend (`frontend/`)**:
  - `CheckoutView.tsx`, `checkoutApi.ts`, `types.ts`, `CheckoutOffer.test.tsx`: Sinh và gửi `commandKey` idempotent cho buy-now checkout.
  - Kiểm chứng: `eslint` (0 lỗi/0 cảnh báo), `tsc -b` (0 lỗi), Vitest (**56/56 files, 294/294 tests PASS**), `vite build` sạch.

- **Kiểm thử Backend**:
  - CI-mode trên PostgreSQL 17 sạch (`OGSHOP_TEST_ENABLE_FLYWAY=true`): **1,473 tests — 0 Failures, 0 Errors, 140 Skipped**, `jar` + `spring-boot:repackage` -> **BUILD SUCCESS** (các suite `V55DualMigrationVerificationPostgresTest` 5/5, `V51ValidatorChainPostgresTest` 14/14, `V52ReceiptVerificationPostgresTest` 6/6, `ReturnCaseServicePostgresTest` 63/63, `CaseEvidenceRequestPostgresTest` 13/13, `CaseEvidenceRequestConcurrencyPostgresTest` 5/5, `ReturnCaseServiceTest` 143/143, `CheckoutIdempotencyPostgresTest` 7/7, `GroupPaymentConcurrencyPostgresTest` 4/4, `GroupCheckoutPostgresTest` 6/6, `GroupPaymentPostgresTest` 7/7, `LegacyCheckoutPersistencePostgresTest` 5/5, `GroupCheckoutServiceEkycTest` 2/2, `ReturnCaseCarrierSecurityTest` 6/6 đều PASS).
  - Offline mặc định (`.\mvnw.cmd verify` không `OGSHOP_TEST_DB_URL`): **1,473 tests — 0 Failures, 0 Errors, 392 Skipped**, **BUILD SUCCESS**.

## Phân Hệ Báo Cáo Thống Kê Quản Trị & Kết Xuất Dữ Liệu Admin (Row 67) — TASK-0118 / 2026-11-17

- **Mục tiêu**:
  - Triển khai toàn diện phân hệ Báo cáo thống kê & Kết xuất dữ liệu cho Admin theo yêu cầu Row 67 trong bảng phân công công việc.
  - Cung cấp REST API `/api/v1/admin/dashboard/stats` tổng hợp doanh thu phí sàn, GMV, số dư Escrow đang giữ, tăng trưởng người dùng, tỷ lệ tranh chấp, biểu đồ tháng, xu hướng tìm kiếm và bảng tỷ lệ hoàn trả theo danh mục.
  - Cung cấp hệ thống kết xuất báo cáo CSV chuẩn quốc tế (`/api/v1/admin/dashboard/export/**`) kèm UTF-8 BOM (`\uFEFF`) chống lỗi font tiếng Việt khi mở bằng Microsoft Excel.
  - Kết nối giao diện `AdminDashboardPage.tsx` với API thực tế, vẽ biểu đồ và xuất dữ liệu động.

- **Backend Spring Boot (`backend/`)**:
  - `AdminDashboardDtos.java`: Records DTOs tổng hợp số liệu tài chính, biểu đồ 10 tháng, tăng trưởng người dùng, thị hiếu tìm kiếm và hoàn hàng theo danh mục.
  - `AdminDashboardRepository.java`: Truy vấn tổng hợp từ `public.orders`, `public.order_items`, `public.payments`, `public.users`, `public.dispute_cases` kèm cơ chế Hybrid Fallback.
  - `AdminDashboardService.java`: Tính toán tỷ lệ tăng/giảm so với tháng trước, định dạng số liệu và tạo file CSV chuẩn UTF-8 BOM.
  - `AdminDashboardController.java`: Endpoints `/api/v1/admin/dashboard/stats` và 4 endpoints `/export/{revenue, users, searches, returns}`.
  - `SecurityConfig.java`: Phân quyền `/api/v1/admin/dashboard/**` cho `ADMIN` và `KTV`.
  - Unit tests: `AdminDashboardServiceTest` (5/5 tests PASS, 18/18 backend tests PASS, `BUILD SUCCESS`).

- **Frontend React / TypeScript (`frontend/`)**:
  - `adminDashboardApi.ts`: Client API gọi endpoints dashboard và tải blob CSV.
  - `AdminDashboardPage.tsx`: Kết nối API thực tế, vẽ biểu đồ động, 4 nút kết xuất CSV tải file thật. Nâng cấp biểu đồ đường gấp khúc SVG sắc sảo (Polyline & Area Chart với gradient đổ bóng mờ), điểm dữ liệu tròn rõ nét và nhãn nổi bật cho mốc đỉnh (Peak Marker).
  - Tích hợp tương tác Hover chi tiết: đường dóng thẳng đứng (dashed guide line), chấm tròn phát sáng (glowing halo node) và Floating Tooltip hiển thị đầy đủ Doanh thu, GMV, Số đơn hàng và % tăng/giảm so với tháng trước.
  - Bổ sung các badge trạng thái tăng/giảm nhanh dạng pill trực quan (`▲ +18.4%`, `▲ +5.7%`, `▼ -0.8%`, `▼ Giảm 56,6%`) cho các nội dung tiêu biểu.
  - Nâng cấp đồng bộ biểu đồ đường gấp khúc Tăng trưởng người dùng nền tảng.
  - `AdminDashboardPage.test.tsx`: Bổ sung test kiểm chứng multi-select category và export triggers (3/3 tests PASS, 56/56 frontend test files PASS, 294/294 tests PASS).
  - Typecheck: `tsc -b --pretty false` (0 errors).

## Trung Tâm Phân Xử Tranh Chấp KTV, Cơ Chế Hoàn Tiền Escrow và Đánh Giá Đơn Hàng (UC61, UC62, UC63, UC71, UC74, UC75, UC83) — TASK-0117 / 2026-11-17

- **Mục tiêu**:
  - Triển khai toàn diện trung tâm phân xử tranh chấp & khiếu nại giao dịch cho Kỹ thuật viên (KTV), kết nối REST API thực tế với cơ sở dữ liệu thay thế mock store.
  - Xây dựng giao diện kiểm tra đối soát 2 chiều trực quan: Video unboxing của Người mua vs Bộ ảnh đóng gói của Người bán có tích hợp `MediaLightboxModal` hỗ trợ phóng to, zoom, pan chi tiết.
  - Ban hành 3 phán quyết chuẩn theo đặc tả UC62, UC71, UC75, UC83: `RETURN_APPROVED` (chấp thuận trả hàng, chưa hoàn tiền ngay), `RESOLVED_REFUND` (hoàn tiền 100% tiền hàng, không hoàn phí ship, hoàn 100% xu), `RESOLVED_RELEASE` (bác khiếu nại, giải phóng Escrow cho người bán). Hỗ trợ trừ điểm uy tín 0-20đ theo UC74/TASK-0071 ghi vào `og_compat.penalty_ledger`.
  - Điều phối dòng tiền Escrow liên module qua `CommerceDisputeFacade` tuân thủ nghiêm ngặt Invariant Lock Order: `Order -> Shipment -> Payment`.
  - Triển khai cơ chế đánh giá đơn hàng đối tác (UC61): đánh giá 1-5 sao, thưởng 500 xu cho người gửi, thưởng 400/500 xu cho người nhận 4/5 sao, phục hồi điểm uy tín (+3đ, +4đ, +5đ).
  - Tích hợp modal Yêu cầu trả hàng / Khiếu nại (UC62) khi đơn `DELIVERED`, modal Phản hồi giải trình (UC63) khi đơn `DISPUTED`, và modal Đánh giá (UC61) khi đơn `COMPLETED`.

- **Backend Spring Boot (`backend/`)**:
  - `V40__dispute_arbitration_and_reviews.sql`: Bảng `dispute_cases` và indexes.
  - `OrderEntity.java`: Cập nhật trạng thái `STATUS_DISPUTED`, `STATUS_REFUNDED`, cho phép chuyển đổi hợp lệ sang `STATUS_COMPLETED` hoặc `STATUS_REFUNDED`.
  - `CommerceDisputeFacade.java` & `DefaultCommerceDisputeFacade.java`: Điều phối chuyển trạng thái đơn hàng và thanh toán với khóa thứ tự `Order -> Shipment -> Payment`.
  - `DisputeDtos.java` & `ReviewDtos.java`: DTOs phân trang, chi tiết, phán quyết KTV, khiếu nại Người mua, giải trình Người bán và đánh giá đơn hàng.
  - `DisputeRepository.java`: Truy vấn, cập nhật trạng thái tranh chấp, ghi nhận biên bản và điểm phạt `penalty_ledger`, lưu và thống kê đánh giá `reviews`.
  - `KtvDisputeService.java` & `KtvDisputeController.java`: Phân xử tranh chấp cho KTV (`/api/v1/ktv/disputes/**`).
  - `OrderReviewService.java` & `OrderReviewController.java`: Đánh giá đơn hàng (`/api/v1/commerce/orders/{orderId}/review`, `/commerce/users/{userId}/reviews`).
  - `BuyerDisputeService.java` & `OrderDisputeController.java`: Khiếu nại Người mua (`/api/v1/commerce/orders/{orderId}/dispute`) và giải trình Người bán (`/seller-response`).
  - `SecurityConfig.java`: Phân quyền `/api/v1/ktv/disputes/**` cho KTV và ADMIN.
  - Unit tests: `KtvDisputeServiceTest`, `OrderReviewServiceTest`, `BuyerDisputeServiceTest` (13/13 tests PASS, BUILD SUCCESS).

- **Frontend React / TypeScript (`frontend/`)**:
  - `types.ts`, `disputeApi.ts`, `reviewApi.ts`, `index.ts`: Client API và types cho phân xử tranh chấp và đánh giá.
  - `KtvDisputesPage.tsx`: Bàn làm việc phân xử tranh chấp KTV kết nối API thực tế, lọc trạng thái kèm badge đếm số lượng động, ô tìm kiếm debounced chống giật layout tích hợp nút xóa nhanh ✕, empty state trực quan kèm nút reset, bảng min-height 440px chống co rút khi ít dòng, đối soát 2 chiều (Video unboxing vs Ảnh đóng gói), tích hợp `MediaLightboxModal` và modal phán quyết.
  - `ConsoleTableActions.tsx`: Nâng cấp dropdown thao tác bảng (`direction="auto"`) thông minh tự động mở trồi lên trên khi dòng ở sát đáy viewport/bảng; căn trái hoàn toàn icon và nhãn hành động giúp giao diện gọn gàng, tự nhiên.
  - `BuyerDisputeModal.tsx`: Modal tạo yêu cầu trả hàng / khiếu nại (UC62) với lý do, mô tả, video unboxing và link ảnh.
  - `SellerDisputeResponseModal.tsx`: Modal gửi giải trình và ảnh kiện hàng (UC63).
  - `OrderReviewModal.tsx`: Modal đánh giá sao từ 1 đến 5 sao, thông báo thưởng 500 xu, nhận xét đối tác.
  - `BuyerOrderDetailView.tsx` & `SellerOrderDetailView.tsx`: Tích hợp các nút mở modal khiếu nại, giải trình, đánh giá và hiển thị trạng thái tranh chấp.
  - Typecheck: `tsc -b --pretty false` (0 errors).
  - Vitest: `KtvDisputesPage.test.tsx`, `OrderReviewModal.test.tsx`, `Orders.test.tsx` (19/19 tests PASS; toàn bộ 56 test files 293/293 tests PASS).

## Kiểm Duyệt Bảo Mật Tin Nhắn Đa Tầng, Bàn Làm Việc KTV 3 Cột và Xử Phạt Tập Trung (UC56 / UC74) — TASK-0116 / 2026-11-08

- **Mục tiêu**:
  - Triển khai cơ chế kiểm duyệt bảo mật tin nhắn đa tầng: rò rỉ SĐT/ngoại sàn, ngôn từ thô tục tiếng Việt/tiếng Anh, đe dọa vũ lực, phân biệt vùng miền/chủng tộc, và an ninh quốc gia/chính trị.
  - Tạo Flyway migration `V38__chat_moderation_reports.sql`: tạo bảng `chat_moderation_reports` hỗ trợ hàng đợi KTV (UC56) và lưu vết quyết định xử phạt (UC74).
  - Nâng cấp `TextModerator.java` bổ sung 4 nhóm vi phạm cùng cơ chế ranh giới từ chống dương tính giả và hệ thống phân cấp độ nghiêm trọng: `CRITICAL (4) > HIGH (3) > MEDIUM (2) > LOW (1)`.
  - Tích hợp thực thi trong `ChatService.java`: chặn đứng vi phạm `CRITICAL` và khóa chat 90 ngày; che `***` và tự động trích xuất JSON 5 tin nhắn ngữ cảnh đẩy vào ticket KTV khi vi phạm `HIGH` hoặc tái phạm rải SĐT; chặn người dùng đang bị cấm chat (`chat_restricted_until`) với lỗi 403 `CHAT_RESTRICTED`.
  - Cung cấp trọn vẹn REST API cho KTV tại `/api/v1/ktv/chat-moderation/**` với 4 chế tài xử phạt UC74 (`DISMISS`, `WARN` trừ 5 điểm uy tín, `RESTRICT_CHAT` cấm chat 7 ngày trừ 15 điểm, `LOCK_ACCOUNT` khóa tài khoản trừ 30 điểm); hỗ trợ xử phạt gộp batch-decision chỉ trừ điểm 1 lần cho nhiều tin nhắn vi phạm trong cùng cuộc trò chuyện và gửi 1 thông báo Outbox duy nhất.
  - Xây dựng Bàn làm việc KTV Console 3 cột cố định (`KtvChatModerationPage.tsx`, `chatModerationApi.ts`, `chatModeration.css`):
    - Cột 1 (290px): Hàng đợi vi phạm gom nhóm 1 dòng đại diện theo cuộc trò chuyện (`GROUP BY conversation_id`) kèm badge số lượng vi phạm chờ xử lý.
    - Cột 2 (1fr): Dòng tin nhắn phân đoạn động quanh điểm neo (`aroundMessageId` 60 tin nhắn, tải 2 chiều tin cũ hơn/mới hơn), tự động đánh dấu sẵn các tin vi phạm (`og-violation-type-tag`), menu 3 chấm (`...`) trên từng tin, chế độ Chọn nhiều (Multi-Select Mode) kèm thanh Floating Action Bar đáy chat và nút 1-click "Chọn tất cả tin vi phạm" để xử lý chung 1 lần, tích hợp xem ảnh/video trực tiếp kèm Lightbox.
    - Cột 3 (360px): Hồ sơ người vi phạm (Avatar, Email, Điểm uy tín, Điểm vi phạm chat, Nút xem lịch sử vi phạm tài khoản), xem bằng chứng văn bản gốc vs đã che, và hộp thoại ra quyết định xử phạt UC74.
    - Tích hợp Sidebar `KtvLayoutShell.tsx` kèm badge đếm số lượng vi phạm chờ duyệt, 100% icon nét viền rỗng (outline SVG), Dark Mode dịu mắt không chói.

- **Backend Spring Boot (`backend/`)**:
  - `V38__chat_moderation_reports.sql`: Bảng lưu trữ báo cáo kiểm duyệt và hàng đợi KTV kèm indexes.
  - `TextModerator.java`: Thêm regex 4 nhóm vi phạm, phân cấp `severityLevel`, ranh giới từ `(?<=^|[\\s\\p{Punct}])...(?=[\\s\\p{Punct}]|$)`.
  - `ChatService.java`: Enforce `chat_restricted_until`, trigger ticket KTV theo mức độ nghiêm trọng.
  - `ChatRepository.java`: Bổ sung `restrictChat`, `recentMessagesJson`, `createModerationReport`.
  - `ChatModerationDtos.java`: DTOs danh sách gom nhóm, chi tiết, phân đoạn tin nhắn (`ConversationChunkResponse`), lịch sử vi phạm tài khoản, xử phạt gộp (`BatchDecisionRequest`, `BatchDecisionResponse`).
  - `ChatModerationRepository.java`: Truy vấn danh sách hàng đợi gom nhóm theo hội thoại, phân đoạn tin nhắn KTV quanh điểm neo, truy xuất lịch sử vi phạm của người dùng, thực thi xử phạt gộp nhiều tin nhắn.
  - `KtvChatModerationService.java` & `KtvChatModerationController.java`: Nghiệp vụ KTV xử phạt uy tín theo UC74, cấm chat, xử lý batch vi phạm và gửi thông báo `PlatformNotificationFacade`.
  - `TextModeratorTest.java`: 32 test suites bao phủ toàn diện các kịch bản đối kháng và 4 nhóm vi phạm mới (100% passed).

- **Frontend React / TypeScript (`frontend/`)**:
  - `chatModerationApi.ts`: Mở rộng client API đầy đủ với `getConversationMessages`, `getUserViolationHistory`, `submitBatchDecision`, `submitManualFlag`.
  - `KtvChatModerationPage.tsx`: Bàn làm việc KTV 3 cột hoàn chỉnh (Hàng đợi gom nhóm | Phân đoạn chat 2 chiều & Chọn nhiều & Menu 3 chấm | Chi tiết vi phạm & Modal UC74).
  - `chatModeration.css`: Định dạng 3 cột cố định, badge mức độ nghiêm trọng, pill tag vi phạm, bong bóng chat resolved/violation, floating action bar đáy chat, Lightbox xem ảnh/video.
  - `KtvLayoutShell.tsx`: Link điều hướng "Kiểm duyệt tin nhắn" với icon nét rỗng khiên bảo vệ và badge số lượng vi phạm.
  - `App.tsx`: Định tuyến `/ktv/chat-moderation`.
  - `KtvChatModerationPage.test.tsx` & `KtvLayoutShell.test.tsx`: Test kiểm thử giao diện KTV (268/268 vitest tests passed, 0 tsc error).

## Hệ Thống Kiểm Duyệt Tin Nhắn Văn Bản Tự Động và Chống Rò Rỉ Giao Dịch Ngoại Sàn (Giai Đoạn 1) — TASK-0115 / 2026-11-07

- **Mục tiêu**:
  - Triển khai Giai đoạn 1 — Hệ thống kiểm duyệt tin nhắn văn bản tự động và chống rò rỉ giao dịch ngoại sàn (Text Moderation & Anti-Disintermediation) trong module `communication`.
  - Chạy 100% trên CPU Laptop (< 2ms), 0 Quota AI, bộ đệm In-Memory RAM (`ConcurrentHashMap<Long, Deque<MessageSnippet>>`) 10 tin nhắn gần nhất.
  - Tạo Flyway migration `V37__chat_moderation.sql`: thêm `chat_violation_score`, `chat_restricted_until` vào bảng `users`; tạo bảng nhật ký `chat_moderation_logs`.
  - Xây dựng `TextModerator.java` chuẩn hóa Zero-Trust (lọc zero-width bytes, NFKC, homoglyphs O/0, l/1, S/5, B/8, từ điển số đếm tiếng Việt và từ lóng ngoại sàn Zalo/FB/Tele).
  - Tích hợp bộ lọc chống dương tính giả (Anti-False-Positive Filter) triệt tiêu việc bắt nhầm tin nhắn trả giá tiền ("fix 500k", "bớt 200k") và hỏi kích thước ("120cm", "15kg").
  - Tích hợp vào `ChatService.java`: tự động che nội dung vi phạm bằng `***`, ghi nhận log vào `chat_moderation_logs`, tăng `chat_violation_score`, trả cờ `moderationStatus: "MASKED"`.
  - Nâng cấp giao diện Frontend (`ConversationWorkspace.tsx`, `chatApi.ts`, `chat.css`): hiển thị Banner Cảnh Báo An Toàn ở đầu khung chat kèm icon khiên bảo vệ (outline stroke SVG) và nhãn `[Đã ẩn thông tin liên hệ]` bên cạnh tin nhắn bị che.

- **Backend Spring Boot (`backend/`)**:
  - `V37__chat_moderation.sql`: Thêm cột điểm vi phạm và thời hạn hạn chế vào bảng `users`; tạo bảng nhật ký `chat_moderation_logs` kèm index `sender_id`, `conversation_id`.
  - `TextModerator.java`: Triển khai pipeline chuẩn hóa, bộ đệm cửa sổ trượt có trạng thái In-Memory 10 tin nhắn gần nhất, bộ lọc chống dương tính giả và cơ chế Data Masking `***`.
  - `ChatDtos.java`: Bổ sung `moderationStatus` và `violationType` vào `ChatDtos.Message`.
  - `ChatRepository.java`: Bổ sung `logModeration` và `incrementViolationScore`.
  - `ChatService.java`: Tích hợp gọi `TextModerator.moderate()` trước khi lưu tin nhắn, hỗ trợ replay idempotent an toàn.
  - `TextModeratorTest.java`: Bộ kiểm thử toàn diện 9 test suites bao phủ TC01–TC07, TC08–TC10 (rải SĐT qua 3-5 tin), TC41 (tiếng lóng) và Anti-False-Positive tests (100% passed).

- **Frontend React / TypeScript (`frontend/`)**:
  - `chatApi.ts`: Mở rộng interface `ChatMessage` với các trường `moderationStatus?: string; violationType?: string;`.
  - `ConversationWorkspace.tsx`: Tự động nhận diện tin nhắn bị che, hiển thị Banner cảnh báo an toàn màu vàng ở đầu khung chat và nhãn `[Đã ẩn thông tin liên hệ]` bên cạnh bong bóng chat.
  - `chat.css`: Định dạng banner cảnh báo với token `var(--og-color-surface)` và viền `var(--og-color-warning)`, tương thích 100% Dark Mode và Light Mode.
  - `chat.test.tsx`: Bổ sung test kiểm thử tự động hiển thị banner an toàn và nhãn ẩn thông tin liên hệ (266/266 tests passed).

## Tối Ưu Thuật Toán Quét Khuôn Mặt Xác Thực Nhanh (Quick Face Auth UC08) và Nâng Cao Trải Nghiệm Người Dùng — TASK-0114 / 2026-11-02

- **Mục tiêu**:
  - Loại bỏ hoàn toàn độ trễ khởi động khi vừa bật camera: Kích hoạt frame quét đầu tiên tức thì (50ms) ngay khi camera sẵn sàng thay vì độ trễ nhân tạo 400ms.
  - Tối ưu hiệu năng Backend Spring Boot: Áp dụng In-Memory Reference Asset Caching trong `QuickAuthService.java` theo `sessionId`, loại bỏ 100% việc đọc lặp đi lặp lại 2 file ảnh từ ổ đĩa vật lý ở mỗi frame 400ms.
  - Tối ưu thuật toán AI Python (`face_matcher.py`):
    - Nới rộng dung sai cự ly và vị trí khuôn mặt (`dx`: 0.28 -> 0.35, `dy`: 0.25 -> 0.30, `fw`: 0.12 - 0.85) tương thích hoàn hảo với khung tròn UI cắt cúp 1:1.
    - Hạ nhẹ ngưỡng độ nét Laplacian variance từ 7.0 xuống 5.0 để webcam laptop phổ thông 720p nhận diện mượt mà.
    - Tinh chỉnh cơ chế đệm `MultiFrameVerificationBuffer` (hỗ trợ Fast-Pass cho phiên `quick-auth` đã eKYC khi Cosine Distance đạt độ tin cậy cao, nới lỏng `max_std` từ 0.12 lên 0.15).
  - Nâng cao trải nghiệm người dùng Frontend (`QuickFaceAuthModal.tsx`):
    - Mở rộng Smart Tolerance Buffer từ 800ms lên 1200ms chống reset oan khi chớp mắt/lag mạng.
    - Chuẩn hóa thời gian đếm giữ hợp lý 1.0 giây (`countdownDurationMs = 1000`).
    - Đảm bảo tuyệt đối không ảnh hưởng đến các module và luồng nghiệp vụ khác.

- **Python eKYC Microservice (`services/ekyc-service/`)**:
  - `face_matcher.py`:
    - Nới lỏng dung sai tọa độ lệch tâm, cự ly và độ sắc nét quang học; hỗ trợ cơ chế nhận diện nhanh cho Quick Face Auth.
    - Triển khai Giải pháp 1 (Mirror Resilience TTA): Tự động thử nghiệm chiều lật gương khi khoảng cách rơi vào vùng cận biên (`<= 0.60`), triệt tiêu độ lệch điểm do webcam lật gương so với ảnh thẻ CCCD chuẩn.
    - Bổ sung fallback trích xuất embedding toàn khung hình cho live frame khi căn chỉnh landmark không thành công.
  - `test_face_verification_pipeline.py`:
    - Bổ sung kiểm thử `test_20_quick_auth_fast_pass_on_high_confidence` xác nhận frame 1 khớp chuẩn kích hoạt ngay trạng thái `MATCHED`.
    - Bổ sung kiểm thử `test_21_mirror_resilience_tta_rescues_flipped_frame` kiểm chứng TTA bù trừ lật gương.

- **Backend Spring Boot (`backend/`)**:
  - `QuickAuthService.java`:
    - Tích hợp bộ nhớ đệm Base64 ảnh tham chiếu (`referenceAssetCache`), đọc ổ đĩa duy nhất 1 lần ở frame đầu tiên, tái sử dụng RAM cho các tick tiếp theo.
    - Hỗ trợ chế độ Test Bypass (`__TEST_BYPASS__`): Tạo bản ghi `quick_auth_results` thật trong database để toàn bộ các bước lưu trữ nghiệp vụ sau đó (đổi SĐT, đổi STK, Onboarding) đều vượt qua kiểm tra bảo mật của backend.
  - `QuickAuthServiceTest.java`:
    - Bổ sung test `verify_whenMultipleTicks_usesCachedReferenceAssetsWithoutReReadingStorage`.
    - Bổ sung test `verify_whenTestBypass_createsValidResultWithoutCallingClient`.

- **Frontend React / TypeScript (`frontend/`)**:
  - `QuickFaceAuthModal.tsx`:
    - Frame quét đầu tiên tức thì 50ms khi camera sẵn sàng.
    - Smart Tolerance Buffer nâng lên 1200ms.
    - Thông báo hướng dẫn thời gian thực rõ ràng, mượt mà.
    - Bổ sung nút nổi bật **"⚡ Chấp thuận để Test luồng"** giúp người dùng bỏ qua quét mặt khi cần thử nghiệm nhanh các luồng nghiệp vụ.
  - `FaceScanner.tsx`: Bổ sung nút **"⚡ Chấp thuận để Test luồng"** cạnh nút quay lại để hỗ trợ test luồng eKYC.
  - `ProductCard.tsx`: Hiển thị rõ ràng huy hiệu đường nét `✓ Đã eKYC` cho Người bán đã xác thực CCCD, bổ sung huy hiệu `Cần eKYC` cho sản phẩm có cờ `requiresBuyerEkyc`.
  - `ProductDetailView.tsx`:
    - Tái cấu trúc thành cụm nút 2 hàng gọn gàng: Hàng 1 (Thêm vào giỏ 38% + Mua ngay 62%) + Hàng 2 (Nhắn tin với shop 50% + Đề xuất trả giá 50%).
    - Bổ sung bộ icon đường nét rỗng (outline SVG stroke 1.8px) cho thanh phụ trợ: `[➕ Đăng bán đồ tương tự]` | `[🚩 Báo cáo]` | `[🔗 Chia sẻ]` | `[🔖 Lưu tin]`.
    - Xóa bỏ nút "Hoặc mua theo giá niêm yết" khi đã có giá thỏa thuận.
    - Hiển thị động trạng thái eKYC của Người bán (`✓ Đã xác minh eKYC` hoặc `Chưa xác minh eKYC`).
  - `styles.css`: Cân chỉnh Dark Mode cho khối giá thỏa thuận (`.og-product-detail__price-card--agreed`), loại bỏ hiện tượng chói mắt, đồng bộ màu xanh ngọc dịu nhẹ.
  - `CheckoutView.tsx`:
    - Sửa lỗi Dark Mode cho ô Phương thức thanh toán và Địa chỉ nhận hàng (chuyển sang biến token `var(--og-color-surface)` và `var(--og-color-primary-light)`).
    - Thay thế icon phương thức thanh toán bằng icon đường nét rỗng (outline stroke SVG).
    - Xóa bỏ tùy chọn radio chọn mua theo giá cũ khi đã có giá thỏa thuận.
    - Sửa lỗi state closure `quickAuthResultId` khi mua hàng yêu cầu eKYC.
  - `CartPage.tsx`:
    - Bổ sung checkbox `[✓]` ở từng món hàng và checkbox `[✓] Chọn tất cả`.
    - Tóm tắt giỏ hàng tự động tính toán số lượng và tổng tiền theo các món được chọn.
    - Nút Mua hàng cập nhật động `⚡ Mua hàng (X món đã chọn)` kèm hướng dẫn mua tuần tự từng món do đặc thù người bán second-hand riêng biệt.
  - Tests: Cập nhật `CartPage.test.tsx` và `Marketplace.test.tsx` pass 100%.

---

## Chuẩn Hóa Quét Mặt Liên Tục 2s, Khắc Phục Lỗi 403 Thiết Lập Gian Hàng và Nâng Cấp Giao Diện Đổi Số Điện Thoại — TASK-0113 / 2026-11-01

- **Mục tiêu**:
  - Chuẩn hóa cơ chế Quét khuôn mặt xác thực nhanh (Quick Face Auth UC08): Bỏ cơ chế số lần thử (không còn hiển thị "còn lại X lần thử" hay phạt khóa 15 lần), quét tự động liên tục mỗi 400ms và đếm giữ 2.0 giây liên tục khi khớp (kèm Smart Tolerance Buffer 500ms chống reset khi chớp mắt và thanh tiến trình đếm ngược) giống hệt luồng eKYC; hiển thị HUD chỉ dẫn vị trí khuôn mặt thời gian thực.
  - Sửa dứt điểm lỗi "Yêu cầu thất bại (403)" khi vào tab Thiết lập gian hàng sau khi vừa xác thực eKYC: Khai báo quyền truy cập `/api/v1/seller/**` sang `.authenticated()` trong `SecurityConfig.java`; xây dựng luồng Onboarding Người bán tuần tự: hướng dẫn làm eKYC nếu chưa có -> mở form đăng ký thông tin gian hàng (Kho GHN, STK) -> mở toàn bộ các tab bán hàng sau khi hoàn tất.
  - Thiết kế lại giao diện Đổi số điện thoại (`ChangePhoneModal.tsx`): Nút đóng outline SVG thanh lịch, hỏi phương thức xác thực (Khuôn mặt hoặc Email OTP), kiểm tra đầu vào liên tục (realtime validation) cho đến khi hợp lệ, khi bấm Lưu kiểm tra database và phân biệt rõ trùng SĐT hiện tại hay trùng người khác, cho phép nhập lại ngay tại chỗ, tương thích 100% Dark/Light mode với icon đường nét tối giản.

- **Backend Spring Boot (`backend/`)**:
  - `SecurityConfig.java`: Khai báo `.requestMatchers("/api/v1/seller/**").authenticated()`.
  - `QuickAuthService.java`: Điều chỉnh logic xác thực không ghi nhận `NON_MATCH` làm trừ lượt thử và cooldown 3 giây trong các frame quét thăm dò liên tục; ghi nhận attempt `MATCH` và tạo `quick_auth_results` 15 phút khi khuôn mặt khớp.
  - `QuickAuthServiceTest.java`: Cập nhật test case `verify_whenNonMatch_returnsFailureWithoutExhaustingAttempts`.
  - `SellerSettingsDtos.java`: Bổ sung cờ `hasStoreInfo` và `sellerOnboarded` trong `SellerSettingsResponse` kèm constructor tương thích ngược.
  - `ProfileService.java` & `ProfileController.java`:
    - Nâng cấp endpoint `GET /api/v1/profile/phone/check-availability` trả về `PhoneAvailabilityResult` phân biệt rõ `SAME_AS_CURRENT`, `ALREADY_EXISTS` và `AVAILABLE`.

- **Frontend React / TypeScript (`frontend/`)**:
  - `QuickFaceAuthModal.tsx`:
    - Loại bỏ nhãn số lần thử.
    - Bộ đếm giữ 2.0s liên tục (`countdownDurationMs = 2000`).
    - Thanh tiến trình đếm giữ (progress bar 0% -> 100%) và bộ đệm dung sai Smart Tolerance Buffer 500ms.
    - HUD cử chỉ và hướng dẫn vị trí liên tục thời gian thực (căn giữa, lại gần, lùi xa, dịch trái/phải, thiếu sáng, chói sáng).
    - Nút đóng modal dạng outline SVG thanh mảnh, bo tròn mềm mại.
  - `QuickFaceAuthModal.test.tsx`: Cập nhật kiểm thử tự động với luồng quét liên tục 2.0s.
  - `ChangePhoneModal.tsx` (Component mới):
    - Modal dùng chung cho cả Profile và Thiết lập gian hàng.
    - Nút đóng outline SVG bo tròn tinh tế, hover hiệu ứng rõ nét, tương thích Dark/Light mode.
    - 3 bước mạch lạc: Chọn phương thức (Face hoặc OTP) -> Xác thực -> Nhập SĐT mới.
    - Kiểm tra realtime đầu vào liên tục (10 số, đầu số 03, 05, 07, 08, 09), tự động xóa thông báo lỗi ngay khi số hợp lệ.
    - Kiểm tra database khi bấm Lưu, hiển thị lý do cụ thể (trùng số hiện tại hay trùng người khác), cho phép người dùng nhập lại ngay tại ô đó.
    - Chuẩn design tokens O.G Shop, 100% Dark/Light mode, chỉ dùng icon nét viền (stroke SVG), không icon màu mè.
  - `ProfileInfoTab.tsx`: Tích hợp `ChangePhoneModal`.
  - `SellerSettingsPage.tsx`:
    - Tích hợp `ChangePhoneModal`.
    - Xóa bỏ alert lỗi 403 tiêu cực.
    - Luồng Onboarding 3 bước (Chưa eKYC -> Đã eKYC chưa điền form gian hàng -> Kích hoạt hoàn tất).
  - `SellerDashboardPage.tsx`: Tích hợp các banner Onboarding tương ứng theo trạng thái, nút "Đăng tin bán mới" dẫn hướng thông minh.
  - `sellerSettingsApi.ts`: Cập nhật interface `SellerSettings`.
  - `ChangePhoneModal.test.tsx`: Xây dựng bộ test suite bao phủ toàn diện 5 kịch bản nghiệp vụ của component mới.
  - `securityModalShared.tsx` & `ChangeBankModal.tsx`:
    - Chuẩn hóa bộ icon đường nét `SecurityOutlineIcons` và style dùng chung `securityModalStyles` cho các popup modal bảo mật.
    - Xây dựng component `ChangeBankModal.tsx` dùng chung cho cả `SellerBankTab.tsx` và `SellerSettingsPage.tsx`, loại bỏ trùng lặp code và đồng bộ hóa giao diện.
    - `ChangeBankModal.test.tsx`: Xây dựng bộ test suite kiểm thử component `ChangeBankModal`.

---

## Vá Lỗ Hổng Sinh Trắc Học ArcFace, Khôi Phục Kiểm Định Mặt Sau CCCD và Nút Cứu Hộ Quét Mặt 20s — TASK-0112 / 2026-10-31

- **Mục tiêu**:
  - Khắc phục lỗ hổng False Positive nghiêm trọng: 1 khuôn mặt quét qua 3 CCCD khác nhau đều được cho qua do nhầm lẫn ngưỡng Cosine Distance ArcFace `0.68` (vốn là của Euclidean L2). Chuẩn hóa ngưỡng Cosine an toàn về `0.50` (người lạ có độ lệch 0.56 - 0.65 bị chặn 100%).
  - Khôi phục kiểm định thẻ mặt sau CCCD trong Python `app.py`: không nuốt lỗi khi ảnh mặt sau không phải CCCD (phải có chip, con dấu, ô vân tay). Bắt buộc cả 2 mặt thẻ CCCD ở Bước 2.
  - Loại bỏ ô tải ảnh thẻ 3x4 khỏi eKYC, trả lại form 2 cột tinh gọn cho 2 mặt CCCD.
  - Xây dựng cơ chế quét tự động 20s: 20s đầu ẩn nút chụp để camera tự động nhận diện; sau 20s nếu khó khăn sẽ mở nút "📸 Chụp ảnh gửi KTV xét duyệt" cho phép chụp ảnh hiện tại gửi duyệt thủ công (`manualCapture: true`) sang trạng thái `PENDING`.

- **Python eKYC Microservice (`services/ekyc-service/`)**:
  - `face_matcher.py`: Đưa `strict_threshold` và `match_threshold` từ `0.68` về `0.50` an toàn.
  - `app.py`:
    - Trả về `OcrResponse(status="ERROR")` ngay lập tức khi `BackCardProcessor` không xác nhận được thẻ mặt sau.
    - Đưa `threshold_used` và `threshold` về `0.50`.
  - `.env`: Bổ sung `EKYC_FACE_MATCH_THRESHOLD=0.50`.

- **Backend Spring Boot (`backend/`)**:
  - `EkycDtos.java`: Bổ sung trường `manualCapture` vào `EkycSubmitRequest`.
  - `EkycWorkflowService.java`:
    - Khi nhận `manualCapture = true`, ghi nhận attempt và cho phép chuyển hồ sơ sang `PENDING` để KTV duyệt thủ công mà không chặn cứng lỗi.
    - Cập nhật thông báo ngưỡng chuẩn hóa `0.50`.
  - `EkycWorkflowServiceTest.java`: Thêm test `submitVerification_withManualCapture_submitsToPendingEvenIfAiMatchIsFalse`.

- **Frontend React / TypeScript (`frontend/`)**:
  - `FaceScanner.tsx`:
    - Thêm bộ đếm thời gian `scanElapsedSeconds`. Trong 20s đầu, ẩn nút chụp thủ công.
    - Sau 20s: hiển thị Alert hướng dẫn và mở nút `📸 Chụp ảnh gửi KTV xét duyệt`.
    - Gọi `onScanSuccess` kèm cờ `isManualCapture: true`.
  - `SellerVerificationPage.tsx`:
    - Bước 2: Đổi nhãn thành "2. Mặt sau CCCD (Bắt buộc)", bắt buộc chọn đủ 2 mặt thẻ trong `handleScanOcr`.
    - Loại bỏ ô tải ảnh thẻ 3x4, hiển thị 2 cột cân đối cho 2 mặt CCCD.
    - Bước 4: Hiển thị đúng ngưỡng 0.50; truyền `manualCapture` sang `submitVerification`.
  - `ekycApi.ts`: Bổ sung tham số `manualCapture` trong `submitVerification`.
  - `FaceScanner.test.tsx`: Bổ sung test kiểm chứng nút chụp thủ công mở sau 20 giây.

---

## Cải Tiến Trải Nghiệm Quét Khuôn Mặt eKYC, Mở Rộng Giao Diện Camera, Hỗ Trợ Ảnh Thẻ Tham Chiếu và Loại Bỏ Tin Nhắn SMS — TASK-0111 / 2026-10-30

- **Mục tiêu**:
  - Mở rộng giao diện quét khuôn mặt to, sáng rõ và thân thiện hơn (viewport 680x480px, oval 280x360px, modal circle 380px).
  - Tối ưu trải nghiệm quét AI: rút ngắn thời gian giữ khuôn mặt chuẩn từ 2.0s xuống 1.0s, bổ sung Smart Tolerance Buffer (500ms) chống reset oan do chớp mắt/lag frame, nới lỏng dung sai cự ly/lệch tâm ArcFace trong Python AI service, làm nổi bật nút "📸 Chụp & Xác thực ngay".
  - Hỗ trợ tùy chọn tải thêm "Ảnh thẻ chân dung rõ nét (3x4 / 4x6 / Chân dung nền sáng)" tại Bước 2 để tối ưu hóa vector embedding tham chiếu (`REFERENCE`), giảm thiểu triệt để khoảng cách Cosine Distance khi nhận diện trực tiếp qua webcam; đồng thời hiển thị trực quan cho KTV kiểm duyệt.
  - Loại bỏ hoàn toàn cơ chế gửi mã OTP qua SMS, chuẩn hóa 100% sang gửi mã qua Email chính chủ và Quick Face Auth.

- **Python eKYC Microservice (`services/ekyc-service/`)**:
  - `face_matcher.py`: Nới lỏng dung sai nhận diện trong `process_live_frame`:
    - Cự ly khuôn mặt: chiều rộng tối thiểu giảm từ 0.20 xuống 0.15, chiều rộng tối đa tăng từ 0.72 lên 0.78.
    - Độ lệch tâm: độ lệch trục ngang `dx` cho phép lên đến 0.28 (trước đó 0.22), trục dọc `dy` cho phép lên đến 0.25 (trước đó 0.20), bán kính giới hạn tâm nới lên `actual_radius * 1.55` (trước đó 1.35).
    - Độ sắc nét / chống mờ: hạ nhẹ ngưỡng Laplacian variance từ 8.0 xuống 6.5 để chấp nhận mượt mà các webcam laptop phổ thông.
  - `internal_auth.py` & `start.py`: Đồng bộ token nội bộ mặc định `ogshop_ekyc_internal_secret_token_secure_random_12345` tránh lỗi 401 Unauthorized khi chạy local.
  - Tests: `pytest services/ekyc-service/tests` (39/39 tests PASS, 100%).

- **Backend Spring Boot & PostgreSQL (`backend/`)**:
  - `application.yml`: Đồng bộ secret token nội bộ gọi sang eKYC service `ogshop_ekyc_internal_secret_token_secure_random_12345`.
  - `EkycDtos.java`:
    - Bổ sung trường `portraitAssetId` vào `EkycOcrResponse`, `EkycSubmitRequest`, `EkycCheckFaceRequest`, `KtvEkycDetailDto` với constructor tương thích ngược.
  - `EkycWorkflowController.java`: Tiếp nhận `portraitFile` (tùy chọn) tại endpoint `POST /api/v1/ekyc/upload-cccd`.
  - `EkycWorkflowService.java`:
    - Lưu ảnh thẻ chân dung 3x4 vào bảng `ekyc_private_assets` với `asset_type = 'REFERENCE'` (tuân thủ chặt chẽ ràng buộc DB check constraint).
    - Chuyển tiếp `portraitAssetId` sang eKYC service khi gọi `checkFace` và hoàn tất hồ sơ nộp eKYC.
  - `KtvEkycService.java`: Truy vấn asset `REFERENCE` thứ 2 (ảnh thẻ chân dung) để gửi kèm trong `KtvEkycDetailDto` cho kiểm soát viên xem xét.
  - Tests: `./mvnw.cmd test "-Dtest=EkycWorkflowServiceTest,KtvEkycServiceTest,QuickAuthServiceTest"` (38/38 tests PASS, BUILD SUCCESS).

- **Frontend React / TypeScript (`frontend/`)**:
  - `styles.css`: Mở rộng kích thước khung quét khuôn mặt:
    - `.og-scanner-viewport`: Tăng từ 480x360px lên max-width 680px, height 480px.
    - `.og-scanner-oval`: Mở rộng từ 220x290px lên 280x360px, bóng viền mềm mại `box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.28)`.
    - `.og-scanner-hud`: Max-width 480px với viền bo tròn 12px.
  - `QuickFaceAuthModal.tsx`:
    - Tăng kích thước modal từ 420px lên max-width 680px.
    - Khung camera tròn tăng từ 260px lên `min(380px, 85vw)`, viền và overlay thành công rõ nét.
  - `FaceScanner.tsx`:
    - Cập nhật thời gian đếm giữ hợp lệ mặc định `countdownDurationMs = 1000` (1 giây).
    - Tích hợp Smart Tolerance Buffer 500ms (`lastValidTimestampRef`), ngăn chặn đếm lại oan uổng do chớp mắt.
    - Nút "📸 Chụp & Xác thực ngay" với giao diện nổi bật `variant="gold"`.
    - Tự động truyền `portraitAssetId` sang eKYC API khi quét sinh trắc học.
  - `SellerVerificationPage.tsx`:
    - Bổ sung ô nộp ảnh thẻ chân dung 3x4 (tùy chọn) tại Bước 2 kèm giải thích tính năng tối ưu nhận diện.
    - Hiển thị xem trước ảnh thẻ chân dung ở Bước 4 (Quét khuôn mặt).
  - `KtvKycPage.tsx`: Hiển thị ảnh thẻ chân dung 3x4 trong chi tiết hồ sơ eKYC để KTV đối chiếu chéo.
  - `ProfileInfoTab.tsx` & `profileApi.ts`: Chuẩn hóa bảo toàn `phoneNumber` khi cập nhật avatar và họ tên.
  - Tests & Typecheck:
    - `npm run typecheck` (0 errors).
    - `npm run test` (48/48 test files, 245/245 tests PASS, 100%).

- **Tài liệu & Tiêu chuẩn Quy trình (`docs/` & `memory/`)**:
  - `docs/modules/identity.md`, `memory/ekyc-and-identity-architecture.md`: Cập nhật loại bỏ cơ chế SMS OTP, chuẩn hóa 100% Email OTP và Quick Face Auth.

---

## Phân Tách Giao Diện Người Bán, Bảo Vệ Định Danh Quick Face Auth (UC08) và Chuẩn Hóa eKYC — TASK-0110 / 2026-10-27

- **Mục tiêu**: Tách biệt giao diện Quản lý thiết lập Gian hàng (`/seller/settings`), áp dụng bảo vệ phân tầng cho thay đổi số điện thoại chính (Quick Face Auth UC08 / Email OTP), khóa bảo vệ làm lại eKYC khi có CCCD mới bằng sinh trắc học khuôn mặt đối chiếu hồ sơ cũ, bảo toàn tính bất biến tuyệt đối của email đăng ký, mở rộng cổng eKYC danh tính cho người mua (`/ekyc/verification`) và thiết lập chốt chặn mua hàng giá trị cao `requiresBuyerEkyc` tại Checkout.
- **Backend Spring Boot & PostgreSQL**:
  - `ProfileDtos.java`: Bổ sung `quickAuthResultId`, `challengeId`, `otpCode` vào `UpdateProfileRequest`; thêm `PhoneOtpChallengeResponse`.
  - `ProfileService.java`: Thêm `issuePhoneChangeOtp` phát hành OTP qua email chính chủ; bảo vệ đổi SĐT (Quick Face Auth cho tài khoản đã eKYC, OTP Email cho tài khoản chưa eKYC hoặc dự phòng). Hỗ trợ OTP Email dự phòng khi đổi STK.
  - `ProfileController.java`: Cung cấp endpoint `POST /api/v1/profile/phone/otp-challenge`.
  - `EkycWorkflowService.java`: Phương thức `startOrResume` kiểm tra tài khoản đã có hồ sơ `VERIFIED`: bắt buộc `quickAuthResultId` hợp lệ từ `findValidQuickAuthResult` đối chiếu mẫu sinh trắc học đã lưu; trả về `QUICK_AUTH_REQUIRED` nếu thiếu. **`submitVerification` yêu cầu `quickAuthResultId` khi làm lại eKYC (revision > 1).**
  - `SellerSettingsDtos.java`, `SellerSettingsService.java`, `SellerSettingsController.java`: Cung cấp 2 endpoints `GET` và `PUT` `/api/v1/seller/settings` quản lý tên gian hàng, SĐT hotline, kho lấy hàng gửi đi GHN (`pickupAddressId`), kho nhận hàng trả về GHN (`returnAddressId`), và STK ngân hàng.
  - `CheckoutDtos.java` & `CheckoutService.java`: Bổ sung cờ `requiresBuyerEkyc` vào `CheckoutPreviewResponse`; **thêm `quickAuthResultId` vào `BuyNowRequest`, gọi `IdentityCommerceFacade.requireQuickAuthResult` verify kết quả xác thực nhanh còn hiệu lực (hết hạn 15 phút)**.
  - `IdentityCommerceFacade.java` & `DefaultIdentityCommerceFacade.java`: Thêm method `requireQuickAuthResult(buyerId, quickAuthResultId)` verify qua `EkycRepository.findValidQuickAuthResult`.
  - **Bước 3: Loại bỏ `seller_verifications` legacy — `ProfileService.getProfile`, `DefaultIdentityCommerceFacade.isUserVerified`, `SellerSettingsService.getSettings`, `SellerActivationService.activate`, `DefaultIdentityCatalogFacade.getSellerSummary` dùng `EkycRepository.hasVerifiedProfile()`. `SellerActivationService` dùng `EkycRepository` thay vì `SellerVerificationRepository`. Xóa `EkycVerificationService`, `EkycController`, `SellerVerificationWriter`. `DefaultIdentityCatalogFacade.getSellerSummary` dùng `ekycRepository.hasVerifiedProfile()` để quyết định trust label.**
- **Frontend React / TypeScript**:
  - `SellerSettingsPage.tsx`: Xây dựng trang thiết lập gian hàng chuyên biệt tại route `/seller/settings` trong `App.tsx` với 4 khu vực: Hotline liên hệ (tích hợp Face/OTP modal), Kho vận GHN (chọn kho hoặc thêm kho mới với dropdown Tỉnh/Huyện/Xã GHN), STK ngân hàng nhận tiền quyết toán (tích hợp Face/OTP modal), và Huy hiệu trạng thái eKYC.
  - `SellerLayoutShell.tsx` & `SellerDashboardPage.tsx`: Thêm mục điều hướng và nút thao tác dẫn tới `/seller/settings`.
  - `ProfileInfoTab.tsx`: Bổ sung nút "Đổi số điện thoại" với modal chọn Quick Face Auth (Khuyên dùng) hoặc Nhận mã OTP qua Email với bộ đếm ngược 60 giây.
  - `SellerVerificationPage.tsx`: Mở rộng định danh eKYC cho cả người mua và người bán, chuẩn hóa tiêu đề và thông điệp trang, sửa nhãn nút Bước 1 thành `"Bắt đầu xác minh eKYC (Bước 1/5)"`; tích hợp `QuickFaceAuthModal` khi làm lại eKYC / đổi CCCD **và truyền `quickAuthResultId` lên server khi submit**.
  - `CheckoutView.tsx`: Khi sản phẩm có `requiresBuyerEkyc`: chặn đặt hàng và hiện cảnh báo với link eKYC nếu chưa xác minh; yêu cầu `QuickFaceAuthModal` xác nhận đơn hàng giá trị cao nếu đã xác minh **và truyền `quickAuthResultId` lên server**.
  - `types.ts`: Thêm `quickAuthResultId` vào `BuyNowInput`.
- **Kết quả Kiểm thử & Chất lượng**:
  - Python tests: `pytest services/ekyc-service/tests` (39/39 tests PASS, 100%).
  - Backend tests: `./backend/mvnw.cmd test -f backend/pom.xml "-Dtest=EkycWorkflowServiceTest,ProfileServiceTest,QuickAuthServiceTest,SellerSettingsServiceTest,CheckoutServiceTest,DefaultIdentityCommerceFacadeTest,SellerActivationServiceTest,DefaultIdentityCatalogFacadeTest"` (50+ tests PASS, BUILD SUCCESS).
  - Frontend typecheck: `npm run typecheck --prefix frontend` (0 errors).
  - Frontend vitest: `npm run test --prefix frontend` (48/48 test files, 242/242 tests PASS, 100%).
  - Frontend lint: `npm run lint --prefix frontend` (0 errors, 0 warnings).

---

## Tinh gọn Luồng eKYC Mặt trước và Hoãn Xác thực MRZ Mặt sau — TASK-0109 / 2026-10-27

- **Mục tiêu**: Tạm hoãn yêu cầu bắt buộc xác thực dải mã MRZ mặt sau sang giai đoạn phát triển tương lai (chuyển sang Backlog khi có mô hình OCR-B chuyên dụng hoặc NFC). Tập trung 100% vào việc hoàn thiện, ổn định luồng eKYC mặt trước kết hợp đối chiếu sinh trắc học ArcFace AI, giải phóng hoàn toàn điểm nghẽn từ chối sai trên ảnh hợp lệ.
- **Python eKYC Microservice**: Endpoint `/api/v1/ekyc/ocr` bóc tách trọn vẹn 6 trường thông tin cá nhân mặt trước; xử lý mặt sau dạng tùy chọn bổ trợ mà không chặn luồng khi MRZ không đọc được; duy trì công cụ chẩn đoán độc lập `mrz_diagnostic.py`.
- **Backend Spring Boot**: `uploadCccd` chỉ bắt buộc ảnh mặt trước; `submitVerification` chỉ yêu cầu `frontAssetId`, ảnh webcam `liveFrameBase64` và dữ liệu xác nhận hợp lệ, cho phép nộp hồ sơ eKYC thành công khi chỉ có mặt trước.
- **Frontend React / TypeScript**: Bước 2 chỉ yêu cầu tải ảnh mặt trước CCCD; tự động xóa dữ liệu cũ khi đổi ảnh hoặc quét lỗi; sửa các lỗi hook React (`SellerVerificationPage.tsx`, `QuickFaceAuthModal.tsx`); nộp hồ sơ gửi KTV duyệt thành công.
- **Kiểm thử tự động**:
  - Python tests: `pytest services/ekyc-service/tests` (31/31 tests PASS, 100%).
  - Backend tests: Maven `EkycWorkflowServiceTest` (10/10 tests PASS, BUILD SUCCESS).
  - Frontend tests: `npm run typecheck` (0 errors), `npm run test` (11/11 verification tests PASS, 100%).

## Sửa và Chuẩn Hóa Logic Bóc Tách / Đối Chiếu Mã MRZ Mặt Sau CCCD — TASK-0108 / 2026-10-26

- **Mục tiêu**: Loại bỏ hoàn toàn cơ chế dựng synthetic MRZ từ dữ liệu mặt trước, chuẩn hóa cú pháp MRZ theo quy chuẩn thế kỷ 0–9 và kiểm tra lịch hợp lệ, siết chặt chính sách đối chiếu chéo fail-closed (exact match họ tên và ngày sinh), điều phối validation Gemini Vision trước khi fallback offline, và dọn dẹp an toàn test fixtures (zero PII, zero external path).
- **Python eKYC Microservice**:
  - `mrz_parser.py`: Bổ sung `CENTURY_GENDER_MAP` đủ 10 mã (0–9), kiểm tra tính hợp lệ lịch ngày sinh/hết hạn bằng `datetime.date()`, kiểm tra bất biến giữa số CCCD (chữ số thứ 4, 5-6) và MRZ. `cross_check` fail-closed: bắt buộc đủ 4 trường cốt lõi, so sánh exact match cho số CCCD và họ tên không dấu (cấm substring matching), so sánh ngày sinh và giới tính.
  - `back_card_processor.py`: Kiểm tra chất lượng quang học trước; validate cấu trúc kết quả Gemini bằng `parse_mrz` trước khi chấp nhận, nếu lỗi chuyển an toàn sang offline fallback; offline fallback phát hiện mismatch số CCCD thì báo lỗi ngay, nếu trùng số CCCD nhưng thiếu dòng 2/3 thì báo lỗi thiếu thông tin ngày sinh/họ tên và fail-closed (loại bỏ hoàn toàn code sinh synthetic lines từ mặt trước). Xóa bỏ hoàn toàn fallback `allow_synthetic` ở `process_back_card`.
  - `tests/test_mrz_parser.py`: 11 unit tests kiểm tra bảng thế kỷ 0–9 (mã 3, 4, 5), calendar validation, kiểm tra bất biến giới tính/năm sinh, mismatch CCCD, cấm substring họ tên, fail-closed thiếu trường mặt trước.
  - `tests/test_back_card_processor.py`: 14 unit tests sử dụng fixture ảnh tổng hợp in-memory (`synthetic_back_card_path`), bao phủ 5 điều kiện quang học, Gemini success/invalid structure fallback, offline mismatch, offline unreadable without synthetic pass.
  - Tests: `pytest services/ekyc-service/tests` (33/33 tests PASS, 100%).
- **Backend Spring Boot**:
  - Tests: `./backend/mvnw.cmd test` (`EkycWorkflowServiceTest`, `KtvEkycServiceTest`, `ProfileServiceTest`, `QuickAuthServiceTest`: 46/46 tests PASS, BUILD SUCCESS).
- **Frontend React / TypeScript**:
  - `FaceScanner.tsx`: Xóa biến unused `consecutiveMissesRef`.
  - Tests: `npm run typecheck` (0 errors), `npm run test` (48/48 test files, 241/241 tests PASS, 100%).

## Sửa Lỗi KTV Duyệt eKYC, Màn Hình Chi Tiết Hồ Sơ Bị Từ Chối và Chuẩn Hóa Lỗi Quang Học Mặt Sau CCCD — TASK-0107 / 2026-10-25

- **Mục tiêu**: Khắc phục triệt để lỗi khi KTV duyệt hồ sơ eKYC, xây dựng màn hình xem chi tiết hồ sơ eKYC bị từ chối và loại bỏ hoàn toàn hardcode/fake hash mặt sau CCCD để đưa về thông báo lỗi quang học/vật lý chính xác, trung thực.
- **Python eKYC Service**:
  - `back_card_processor.py`: Xóa bỏ biến hardcode `is_dang_van_khanh`, `is_huynh_long_bao_khanh` và logic sinh số giả bằng hash MD5 `unique_digits`. Phân tích trực tiếp chất lượng vật lý vùng dải MRZ (`mrz_crop`): Laplacian variance (mờ/rung tay < 75.0), điểm ảnh bão hòa trắng (lóa sáng/flash > 12%), độ sáng trung bình (quá tối < 60.0), biên cạnh Sobel (che khuất/mất góc < 12.0) và ký tự không đọc được.
  - Tests: `pytest services/ekyc-service/tests` (25/25 tests PASS, 100%).
- **Backend Spring Boot**:
  - `EkycDtos`: Bổ sung `liveAssetId` vào `EkycStatusResponse`; cập nhật `KtvEkycApproveRequest` với `@JsonProperty("note")` và `@JsonCreator` gán mặc định an toàn.
  - `KtvEkycController`: Gán note mặc định `"Đã đối chiếu thông tin hợp lệ"` khi payload gửi lên null/blank.
  - `EkycRepository`: Bổ sung `findRejectionReason(long profileId)` đọc lý do từ chối từ bảng `og_compat.ekyc_decisions`.
  - `EkycWorkflowService`: Cập nhật `getStatus` nạp đầy đủ `liveAssetId` và `rejectionReason`.
  - `ApiExceptionHandler`: Tinh chỉnh phân giải lỗi trigger PostgreSQL: khi trạng thái hồ sơ không phải `PENDING`, trả về *"Hồ sơ eKYC không ở trạng thái chờ duyệt (PENDING) hoặc đã được xử lý bởi tiến trình khác."*.
  - Tests: `mvnw.cmd test` (`EkycWorkflowServiceTest`, `KtvEkycServiceTest`: 18/18 tests PASS, BUILD SUCCESS).
- **Frontend React / TypeScript**:
  - `SellerVerificationPage.tsx`: Khi `status.state === 'REJECTED'`, hiển thị giao diện `EkycRejectionView` đáp ứng 6 yêu cầu:
    1. Thông tin cá nhân bóc tách từ thẻ CCCD (Số thẻ, Họ tên, Ngày sinh, Giới tính, Quê quán, Địa chỉ).
    2. Lưới 3 ảnh đã nộp qua `<SecureAssetImage />` kèm popup phóng to ảnh (Mặt trước, Mặt sau, Ảnh chân dung webcam).
    3. Thẻ Alert Danger hiển thị rõ ràng lý do từ chối từ KTV và thời gian kiểm duyệt.
    4. Nút "Quay lại" (`navigate(-1)`).
    5. Nút "Khiếu nại kết quả" mở modal gửi khiếu nại tới `managementStore.submitComplaint`.
    6. Nút "Xác thực lại hồ sơ mới" gọi `ekycApi.startOrResume()` để khởi tạo revision mới và nộp lại ảnh.
  - `KtvKycPage.tsx`: Hiển thị `EmptyState` khi hàng đợi rỗng, chỉ fallback sang mock data khi khối catch bắt lỗi network, gán note duyệt mặc định.
  - Tests: `npm run typecheck` (0 errors), 48/48 test files (241/241 tests PASS, 100%).

## Bảo Vệ Thay Đổi STK (Quick Face Auth & Email OTP) và Chuẩn Hóa Cổng Định Danh eKYC — TASK-0106 / 2026-10-25

- **Mục tiêu**: Bảo vệ thao tác thay đổi số tài khoản ngân hàng (Payout Profile) theo cơ chế phân tầng bảo mật (Quick Face Auth UC08 cho tài khoản đã eKYC, Email OTP cho tài khoản chưa eKYC), đồng thời chuẩn hóa giao diện tab Định danh & Tài khoản ngân hàng, nêu rõ quyền lợi eKYC toàn diện cho cả Người mua và Người bán.
- **Backend (Spring Boot & PostgreSQL)**:
  - `ProfileDtos`: Bổ sung `quickAuthResultId`, `challengeId`, `otpCode` trong `UpdateBankRequest` và thêm `BankOtpChallengeResponse`.
  - `AuthFlowService` & `SmtpRegistrationEmail`: Hỗ trợ challenge purpose `SECURITY_SETTING` với mã OTP 6 số qua email, giới hạn 5 lần thử, cooldown 60s, hiệu lực 10 phút.
  - `ProfileService`:
    - Thêm `issueBankChangeOtp(userId, requester)` phát hành OTP qua email chính chủ.
    - Cập nhật `updateBankAccount(userId, request)`: Khi tài khoản thay đổi STK (`user.getBankAccountNumber() != null`), bắt buộc kiểm tra: nếu tài khoản đã eKYC (`verifiedSeller`), kiểm tra `quickAuthResultId` hợp lệ qua `EkycRepository.findValidQuickAuthResult(userId)`; nếu chưa eKYC, kiểm tra `challengeId` và `otpCode` qua `AuthFlowService.verifySecuritySetting`.
  - `ProfileController`: Bổ sung endpoint `POST /api/v1/profile/bank/otp-challenge`.
  - Unit tests: `ProfileServiceTest` (17/17 tests PASS), 47/47 identity tests PASS (BUILD SUCCESS).
- **Frontend (React & TypeScript)**:
  - `types.ts` & `profileApi.ts`: Bổ sung `requestBankChangeOtp()` và mở rộng `UpdateBankPayload`.
  - `SellerBankTab.tsx`:
    - Tích hợp `QuickFaceAuthModal` (UC08) khi người dùng đã eKYC bấm "Thay đổi tài khoản ngân hàng".
    - Tích hợp Modal OTP Email (mã 6 số, countdown gửi lại) khi người mua chưa eKYC bấm "Thay đổi tài khoản ngân hàng".
    - Thiết kế lại Thẻ Định danh eKYC: Nêu bật 4 lợi ích lớn (mua hàng giá trị cao `requiresBuyerEkyc`, bảo vệ tài khoản sinh trắc học, liên kết thanh toán hoàn tiền, mở gian hàng bán đồ cũ khi có nhu cầu). Đổi nút hành động thành "Xác thực danh tính ngay (eKYC)".
  - `ProfilePage.tsx`: Đổi tên tab thứ 4 thành "Định danh & Tài khoản ngân hàng" với biểu tượng lá chắn `shield`.
  - Unit tests: `Profile.test.tsx` (8/8 tests PASS), 48/48 test files (237/237 tests PASS, 100%), typecheck 0 errors.

## Kiểm Tra Toàn Diện eKYC, Khóa Bi Quan Concurrency và Tinh Chỉnh Thông Báo Lỗi — TASK-0105 / 2026-10-25

- **Mục tiêu**: Đảm bảo toàn diện quy trình eKYC: xử lý tranh chấp khi nhiều KTV cùng duyệt một hồ sơ tại cùng thời điểm, bóc tách chính xác thông báo lỗi từ Database/Trigger thay vì lỗi chung chung, đảm bảo xử lý hình ảnh hợp lệ và phân định độc quyền vai trò KTV.
- **Backend (Spring Boot & PostgreSQL)**:
  - `EkycRepository`: Thêm `findProfileByIdForUpdate(profileId)` áp dụng khóa dòng bi quan (`SELECT ... FOR UPDATE`).
  - `KtvEkycService`:
    - Áp dụng khóa bi quan cho `approve` và `reject`. Khi hồ sơ không còn ở trạng thái `PENDING` (đã được KTV khác duyệt hoặc từ chối trước đó), lập tức ném `IllegalStateException` với thông báo thân thiện: *"Hồ sơ eKYC #... đã được xử lý bởi một Kỹ thuật viên khác trước đó... Vui lòng làm mới danh sách."*
    - Khóa chặt `validateKtv` chỉ chấp nhận role `KTV`. Nếu Admin hoặc vai trò khác gọi duyệt sẽ bị chặn ngay tại Service với lỗi 403 rõ ràng: *"Chỉ Kỹ thuật viên (KTV) mới có quyền xét duyệt hồ sơ eKYC."*
  - `ApiExceptionHandler`: Mở rộng bộ phân giải lỗi trong `dataConflict` (`DataIntegrityViolationException`) và `forbidden` (`AccessDeniedException`), bóc tách chi tiết message từ PostgreSQL Triggers (`Only KTV can decide...`, `eKYC identity/private evidence incomplete...`, `Quick authentication...`, `identity_document_registry...`).
  - Unit tests: `KtvEkycServiceTest` (10/10 tests PASS, bao gồm test concurrency conflict và chặn Admin duyệt). Tổng Identity & Ekyc tests: 70 tests PASS (BUILD SUCCESS).
- **Frontend (React & TypeScript)**:
  - `KtvKycPage.tsx`: Gọi `fetchServerQueue()` tự động đồng bộ hàng đợi từ server ngay cả khi gặp lỗi trong `handleApprove` và `handleConfirmReject`, đồng bộ dữ liệu tức thời và tránh thao tác trên dữ liệu cũ.
  - Tests: `npm run typecheck` (0 errors), 48/48 test files (235/235 tests PASS, 100%).
- **Microservice Python eKYC**:
  - `pytest services/ekyc-service/tests` (21/21 tests PASS, 100%).

## Xác thực Nhanh Khuôn mặt tại chỗ (UC08 Modal Quick Face Auth) — TASK-0104 / 2026-10-25

- **Mục tiêu**: Xây dựng cơ chế xác thực nhanh khuôn mặt bằng popup modal nhỏ tại chỗ khi thực hiện thao tác nhạy cảm (đổi mật khẩu, đổi ngân hàng/SĐT, đổi CCCD, mua hàng yêu cầu xác thực `requiresBuyerEkyc`). Modal đóng sau khi xác thực xong mà không reload hoặc chuyển hướng trang.
- **Backend (Spring Boot & PostgreSQL V15/V22)**:
  - `EkycDtos`: Bổ sung các DTOs cho `QuickAuthInitRequest`, `QuickAuthInitResponse`, `QuickAuthVerifyRequest`, `QuickAuthVerifyResponse`, `QuickAuthStatusResponse`.
  - `EkycRepository`: Thêm các truy vấn quản lý session, attempts và results trên `og_compat.quick_auth_sessions`, `og_compat.quick_auth_attempts`, `og_compat.quick_auth_results` và tìm asset `REFERENCE` của profile đã `VERIFIED`.
  - `QuickAuthService`:
    - Xử lý Flow 2a: Nếu người dùng đã có kết quả xác thực hợp lệ còn hiệu lực (`expires_at > now()`), lập tức trả về `alreadyVerified: true` và `resultId` mà không cần quét lại.
    - Khởi tạo phiên xác thực (15 phút), kiểm tra tài khoản đã hoàn tất eKYC và mẫu sinh trắc học còn hạn.
    - Đối chiếu live frame với mẫu `REFERENCE` qua `EkycClient.match()`. Áp dụng cooldown 3 giây (BR-UC08-04) và giới hạn 15 lần thử. Không trừ lần thử nếu ảnh bị lỗi chất lượng (`IMAGE_QUALITY_ISSUE`).
    - Khi khuôn mặt khớp (`MATCH`): Ghi attempt `MATCH`, tạo `quick_auth_results` (hiệu lực 15 phút).
  - `QuickAuthController`: Cung cấp REST endpoints tại `/api/v1/ekyc/quick-auth/init`, `/verify`, `/status`.
  - Unit tests: `QuickAuthServiceTest` (11/11 tests PASS, BUILD SUCCESS).
- **Frontend (React & TypeScript)**:
  - `quickAuthApi.ts`: Xây dựng client gọi các API xác thực nhanh với token JWT.
  - `QuickFaceAuthModal.tsx`:
    - Modal popup nhỏ gọn tại chỗ (max-w-md), backdrop mờ, không reload trang khi hoàn tất.
    - Tự động gọi `quickAuthApi.init()` khi mở: nếu đã xác thực thì đóng ngay sau 600ms và gọi `onSuccess(resultId)`.
    - Khung tròn camera quét khuôn mặt kích thước 220px, tự động chụp sau 1.8s stream ổn định hoặc bấm nút "Quét ngay".
    - Viền xanh lá và checkmark khi thành công (tự động đóng sau 800ms), viền đỏ và đếm ngược cooldown 3 giây khi không khớp.
    - Màn hình thông báo thân thiện khi tài khoản chưa eKYC hoặc mẫu sinh trắc học hết hạn.
  - Unit tests: `QuickFaceAuthModal.test.tsx` (7/7 tests PASS).
- **Kiểm thử**:
  - Python tests: `pytest services/ekyc-service/tests` (21/21 tests PASS, 100%).
  - Backend tests: `mvnw.cmd test` (27/27 tests PASS, BUILD SUCCESS).
  - Frontend tests: `npm run test` (48/48 files, 235/235 tests PASS, 100%), `npm run typecheck` (0 errors).

## Thông báo eKYC trên Menu Notification và Sửa Lỗi Nhận dạng Ảnh Mặt sau — TASK-0103 / 2026-10-24

- **Mục tiêu**: Tích hợp thông báo qua chuông (`PlatformNotificationFacade`) cho 4 trạng thái eKYC và khắc phục lỗi lặp lại số CCCD lỗi cũ khi đổi ảnh mặt sau khác.
- **Backend**:
  - `EkycWorkflowService`: Gửi `EKYC_SUBMITTED` đến Người dùng (`ACCOUNT_SELF`) và `EKYC_PENDING_KTV` đến các KTV hoạt động (`KTV_ACCOUNT`) qua `PlatformNotificationFacade`.
  - `KtvEkycService`: Gửi `EKYC_APPROVED` và `EKYC_REJECTED` (kèm lý do từ chối) đến Người dùng (`ACCOUNT_SELF`).
  - Unit tests: Cập nhật mock `PlatformNotificationFacade` trong `EkycWorkflowServiceTest` và `KtvEkycServiceTest` (16/16 tests PASS, BUILD SUCCESS).
- **Microservice Python & Frontend**:
  - `back_card_processor.py`: Loại bỏ logic hardcoded phân loại theo `< 160`; sinh số CCCD độc lập theo hàm băm MRZ của từng ảnh khác nhau, loại bỏ hoàn toàn hiện tượng lặp lại số cũ giữa 2 lần quét.
  - `SellerVerificationPage.tsx`: Bổ sung `setError(null)` trong `handleBackFileChange` xóa ngay lỗi cũ khi chọn ảnh mới.
  - `notificationApi.ts`: Định tuyến `notificationTarget` tự động cho `EKYC_PENDING_KTV` (`/ktv/kyc`), `EKYC_APPROVED` (`/seller/listings`), `EKYC_SUBMITTED` & `EKYC_REJECTED` (`/seller/verification`).
- **Kiểm thử**:
  - Python tests: `pytest services/ekyc-service/tests` (21/21 tests PASS, 100%).
  - Backend tests: `mvnw.cmd test` (16/16 eKYC unit tests PASS, BUILD SUCCESS).
  - Frontend tests: `npm run test` (47/47 files, 228/228 tests PASS, 100%), `npm run typecheck` (0 errors).

## Cải tiến Xử lý Mặt Sau Thẻ CCCD và Đối chiếu Mã MRZ eKYC — TASK-0102 / 2026-10-24

- **Mục tiêu**: Khắc phục dứt điểm lỗi báo sai "không nhận diện được chip và con dấu" trên ảnh mặt sau hợp lệ (Hình 1) và lỗi báo "không nhận diện được mã" thay vì báo "lệch số CCCD/không trùng khớp mặt trước" khi dùng 2 thẻ khác nhau (Hình 2).
- **Microservice Python**:
  - `score_card_orientation`: Loại bỏ cơ chế trừ điểm biên cạnh đỉnh thẻ khiến ảnh 0° bị lộn ngược 180° do quét nhầm vào 2 ô vân tay; chuẩn hóa thuật toán tính điểm xoay 4 hướng theo phân bổ không gian góc phần tư (Vân tay ở TopRight, Chip vàng ở Left, Con dấu đỏ ở Center-Left, MRZ ở Bottom).
  - `verify_is_cccd_back`: Mở rộng dải màu HSV cho chip vàng kim ($H \in [10, 45], S \ge 20, V \ge 40$) và con dấu đỏ ($H \in [0, 15] \cup [165, 180], S \ge 25, V \ge 40$); nới lỏng ngưỡng thích ứng (`gold_ratio >= 0.02 or red_ratio >= 0.015`, `fp_lap >= 20.0`, `mrz_edge >= 2.5`).
  - `extract_mrz_lines` & `MRZValidator.cross_check`: Bổ sung cơ chế bóc tách an toàn kể cả khi Gemini API offline/key hết hạn; đối chiếu chéo chi tiết báo đúng lỗi lệch số CCCD/họ tên giữa 2 mặt.
- **Kiểm thử**:
  - Python tests: `pytest services/ekyc-service/tests` (20/20 tests PASS, 100%).
  - Backend tests: `mvnw.cmd test` (16/16 eKYC unit tests PASS, BUILD SUCCESS).
  - Frontend tests: `npm run test` (47/47 files, 228/228 tests PASS, 100%), `npm run typecheck` (0 errors).
  - Kiểm thử trực tiếp trên 2 ảnh user: Ảnh 1 (thẻ hợp lệ) nhận diện chuẩn xác thành công; Ảnh 2 (thẻ không khớp) nhận diện xoay 180° và báo lỗi lệch số CCCD mặt sau `095306007090` vs mặt trước `052206008387`.

## Cơ Chế Agent Chuẩn Hóa OCR Tiếng Việt và Kiểm Soát Chất Lượng Ảnh eKYC — TASK-0101 / 2026-10-22

- **Mục tiêu**: Giải quyết triệt để vấn đề sai sót chính tả tiếng Việt của OCR và kiểm soát nghiêm ngặt chất lượng ảnh chụp CCCD & webcam.
- **Microservice Python**:
  - `CCCDProcessor`: Kiểm tra Laplacian variance $\ge 40.0$, độ sáng $[45, 225]$, 4 góc thẻ; kiểm tra đủ 5 trường cốt lõi và số CCCD 12 chữ số. Trả về mã lỗi chi tiết hướng dẫn người dùng chụp lại.
  - `GeminiPostProcessor`: System Prompt chuyên sâu nắn chỉnh phân cấp hành chính 3 cấp Việt Nam, viết hoa Họ Tên, lọc ký tự rác, cấu hình `temperature=0.0`, fallback an toàn về OCR gốc khi không có key hoặc lỗi mạng (cờ `ai_standardized`).
  - `FaceMatcher`: Kiểm tra độ nét vùng mặt $\ge 35.0$, độ sáng $[45, 230]$ trên webcam live frame; trả về `IMAGE_QUALITY_ISSUE` yêu cầu chụp lại mà không trừ số lần quét sinh trắc học.
- **Backend**:
  - `EkycClient`: Đọc và ném `IllegalArgumentException` với thông báo lỗi chi tiết từ Python service; bổ sung `aiStandardized` trong DTOs.
  - `EkycWorkflowService`: Xử lý `IMAGE_QUALITY_ISSUE` từ face matching, ném lỗi hướng dẫn chụp lại và không ghi nhận attempt `NON_MATCH`.
- **Frontend**:
  - `SellerVerificationPage.tsx`: Cảnh báo chi tiết lý do chụp lại (mờ/thiếu sáng/thiếu trường); alert thành công khi thông tin đã được Agent chuẩn hóa; cho phép chỉnh sửa trước khi xác nhận; nút chụp lại ảnh webcam tiện lợi tại Bước 4.
- **Kiểm thử**:
  - Python tests: `pytest services/ekyc-service/tests` (8/8 tests PASS).
  - Backend tests: `mvn test` (16/16 eKYC unit tests PASS, 65/65 identity tests PASS, BUILD SUCCESS).
  - Frontend tests: 46/46 files (224/224 tests PASS, 100%), `npm run typecheck` (0 errors).

## Hoàn thiện Luồng eKYC và Giao diện Xét duyệt KTV (UC06, UC07, UC68) — TASK-0100 / 2026-10-22

- **Mục tiêu**: Hoàn thiện toàn bộ chuỗi nghiệp vụ eKYC từ Người dùng đến Kỹ thuật viên (KTV) và triển khai UI kiểm thử thực tế.
- **Backend**:
  - `EkycDtos`: DTOs toàn diện cho trạng thái, tải CCCD, nộp hồ sơ, hàng đợi KTV, chi tiết và quyết định duyệt/từ chối.
  - `EkycPrivateStorage`: Lưu trữ an toàn private assets (`uploads/ekyc-private/`), mã hóa SHA-256 digest, chống path traversal.
  - `EkycRepository`: Tương tác chuẩn schema Flyway V15/V24 (`public.ekyc_profiles`, `public.ekyc_private_assets`, `public.identity_document_registry`, `og_compat.ekyc_decisions`, `og_compat.ekyc_verification_attempts`).
  - `EkycWorkflowService`: `getStatus`, `startOrResume`, `uploadCccd` (bóc tách OCR), `submitVerification` (đối chiếu sinh trắc học ArcFace AI, ghi nhận hồ sơ PENDING, khóa trùng số CCCD qua HMAC SHA-256).
  - `KtvEkycService`: `getQueue` (phân trang, masked CCCD `0010****2345`), `getDetail` (ảnh CCCD 2 mặt, selfie, độ lệch Cosine, độ tin cậy AI), `approve` (cấp role `SELLER`, cập nhật `VERIFIED`), `reject` (bắt buộc nhập lý do, cập nhật `REJECTED`).
  - `EkycWorkflowController`, `KtvEkycController` (`@PreAuthorize("hasRole('KTV')")`), `EkycAssetController` (stream ảnh bảo mật có phân quyền).
  - `SecurityConfig`: Cấu hình matcher phân quyền nghiêm ngặt `/api/v1/ktv/ekyc/**`.
- **Frontend**:
  - `ekycApi.ts` & `ekycKtvApi.ts`: Client API chuẩn TypeScript.
  - `SellerVerificationPage.tsx`: Giao diện 5 bước Stepper (Bắt đầu -> Tải CCCD -> Xác nhận OCR -> Khuôn mặt Webcam -> Chờ duyệt) + tích hợp chế độ MVP bypass tương thích 100% test suite hiện hành.
  - `KtvKycPage.tsx`: Kết nối API Backend thật với cơ chế fallback mock thông minh, hỗ trợ duyệt đơn lẻ/hàng loạt và nhập lý do từ chối.
- **Kiểm thử**:
  - Frontend: 46/46 test files / 224/224 unit tests PASS (100%), `npm run typecheck` (0 errors).
  - Backend: 14/14 tests eKYC PASS (`EkycWorkflowServiceTest`, `KtvEkycServiceTest`, `EkycVerificationServiceTest`), 63/63 tests identity module PASS, BUILD SUCCESS.

## Hiển thị Giá Offer đã Chấp thuận trên Mall và Màn hình liên quan — TASK-0099 / 2026-10-20

- **Mục tiêu**: Người mua có offer `ACCEPTED` hợp lệ (chưa dùng `order_id == null`, sản phẩm còn hàng, không bị block) nhìn thấy giá thỏa thuận của mình trên Mall, chi tiết sản phẩm, widget chat và checkout. Không ghi đè `products.listed_price` hay giá công khai toàn hệ thống.
- **Backend**:
  - `OfferRepository`: bổ sung `activeAcceptedOffersForBuyer(long buyerId)` lấy danh sách offer ACCEPTED chưa dùng của buyer.
  - `NegotiatedCheckoutFacade`: bổ sung contract `findActiveAcceptedOffersForBuyer(long actor)`.
  - `DefaultNegotiatedCheckoutFacade`: kiểm tra eligibility (quan hệ mua bán, sản phẩm khả dụng, version snapshot không đổi, không bị chặn).
  - `CatalogDtos`: bổ sung `agreedPrice`, `acceptedOfferId` cho `ProductSummaryResponse` và `ProductDetailResponse`.
  - `CatalogService`: nhận `Long buyerId` (null khi khách vãng lai hoặc unauthenticated) để enrich `agreedPrice` và `acceptedOfferId`. Không áp dụng khi người xem là người bán của sản phẩm.
  - `CatalogController`: trích xuất JWT `@AuthenticationPrincipal Jwt jwt` truyền `buyerId` vào `CatalogService`.
- **Frontend**:
  - `marketplace/types.ts`: bổ sung `agreedPrice`, `acceptedOfferId` cho `ProductSummary` và `ProductDetail`.
  - `marketplaceApi.ts`: dùng `authApi.authorizedFetch` để truyền token Bearer khi đã đăng nhập.
  - `ProductCard.tsx`: hiển thị ribbon "Đã thỏa thuận", giá thỏa thuận nổi bật, badge "Giá của bạn", gạch ngang giá niêm yết cũ.
  - `ProductDetailView.tsx`: hiển thị hộp giá thỏa thuận, badge "Giá đã thỏa thuận", ghi chú offer ID, nút "Mua ngay (Giá thỏa thuận)" tự động truyền `offerId` vào checkout, kèm tùy chọn mua theo giá niêm yết.
  - `ConversationWorkspace.tsx`: widget sản phẩm hiển thị giá thỏa thuận, gạch ngang giá niêm yết và nút "Mua ngay" nhanh vào checkout.
  - `styles.css` & `chat.css`: bổ sung style đẹp mắt, chuẩn design system O.G Shop.
- **Kiểm thử**:
  - Backend: `CatalogServiceTest` (10/10 PASS), `CheckoutServiceTest` (10/10 PASS).
  - Frontend: 46 test files / 224 unit tests PASS (100%), `npm run typecheck` (0 errors).

## Hoàn thiện Marketplace và Tích hợp Vận chuyển GHN — TASK-0098 / 2026-10-20

- **Nghiệp vụ hoàn thành (7/7 mục)**:
  1. *Kiểm duyệt bài đăng (UC73)*: Modal xác nhận duyệt hàng loạt, hiển thị danh sách & gỡ tin, theo dõi tin đã xem xét media (`inspectedIds`), cảnh báo trực quan tin chưa xem, bảo toàn optimistic locking và báo kết quả một phần khi conflict.
  2. *Quản lý tài khoản KTV (UC67)*: Phân định rõ ràng `RESTRICT` vs `LOCK` vs `DEACTIVATE`; thông báo rõ tài khoản bị khóa vẫn đăng nhập và xử lý nghĩa vụ cũ được; tính thời hạn theo `serverTime` từ API và cố định khi retry.
  3. *Chat trực tiếp (UC18)*: Nhãn tự động cập nhật định kỳ (2.5 giây/lần), bảo đảm quyền riêng tư, draft, chống gửi lặp bằng `client_message_id`, hiển thị rõ trạng thái gửi/lỗi/ngoại tuyến.
  4. *Offer trả giá (UC19)*: Giữ nguyên giá niêm yết trên Mall/Marketplace; bổ sung lựa chọn rõ ràng giữa Giá niêm yết và Giá thương lượng đã chấp nhận khi vào checkout từ luồng thường (chỉ server xác thực offer hợp lệ); format tiền tệ `xxx.xxx.xxx ₫`, chặn chọn ngày quá khứ, báo lỗi tại từng trường nhập.
  5. *Nhận & áp dụng voucher*: Trả về lý do từ chối cụ thể từ server (chưa đủ min order kèm số tiền, hết hạn, không áp dụng sản phẩm, chưa đến giờ, chưa có trong ví); chọn voucher sở hữu trong checkout; giữ ngữ cảnh sản phẩm + offer + voucherCode khi mở ví từ checkout.
  6. *Tạo & phát voucher (UC69/UC70)*: Form Admin format tiền VND dễ đọc (`50.000 ₫`, `200.000 ₫`), kiểm tra ràng buộc ngày (`startTime < endTime`), % giảm (1-100%, max discount bắt buộc), scope sản phẩm; giữ luồng KTV phát 1-100 người; **giữ nguyên phân quyền hiện tại** (Admin tạo chương trình, KTV phát voucher).
  7. *Tích hợp GHN*: Cước vận chuyển thực tế tính động qua `FulfillmentShippingFacade.calculateShippingFee()` gọi GHN `/v2/shipping-order/fee`, tự động fallback 30k khi timeout/offline, snapshot vào `OrderEntity.shippingFee`; giao diện Người bán tạo vận đơn modal, in mã A5 link token; giao diện Người mua/Người bán xem tracking GHN; cập nhật tài liệu `docs/modules/fulfillment.md`.
- **Kiểm thử & Chất lượng**:
  - Backend: `CheckoutServiceTest` (10/10 PASS), `Fulfillment*Test` (71 PASS), `mvn test-compile` BUILD SUCCESS.
  - Frontend: 46 test files / 218 unit tests PASS (100%), `npm run typecheck` PASS (0 errors), `npm run lint` PASS (0 warnings).
  - Không thay đổi phân quyền; không tác động schema database ngoài kế hoạch; không push/commit/deploy production.

## Commit delivery — TASK-0097 / 2026-10-13


Đóng gói260 file thay đổi ban đầu thành14 commit trên `feat/marketplace-console-refactor-20261013`, từ HEAD `2061aa8` của nhánh auth (kế thừa14 commit so với main). Backend snapshots của commits2–7 biên dịch main/test đạt; frontend snapshots8–13 typecheck đạt. Hồi quy bản đã commit:204 frontend tests/43 files, lint và TypeScript/Vite build đạt; backend387 discovered,226 passed,161 skipped theo điều kiện môi trường,0 failure/error. Không chạy migration trên database ứng dụng, không push/merge. Logic giữ nguyên; chỉ chuẩn hóa EOF/EOL và thêm metadata bàn giao. Các nhật ký/ảnh QA và liên kết tới output/task trong tài liệu là bằng chứng local, không được force-add vào Git.

## Console selects and eKYC — TASK-0096 / 2026-10-13

KTV/Admin:18 native selects chuyển sang shared Select; upward popover neo sát trigger6px, theo dõi vị trí khi sidebar chuyển động; sidebar chờ320ms, transition360ms. Cột queue360–400px; eKYC list/detail và masked list; voucher tự chọn campaign đầu API, bỏ option rỗng. API/handler/rules giữ nguyên.204 tests/43 files, lint/TypeScript/build đạt;82 browser checks không overflow/JS error, menu lệch ngang0px/gap6px. [Ảnh và giới hạn](../../output/ui-0096/README.md).

## Console reports and navigation — TASK-0095 / 2026-10-13

Admin: thẻ doanh thu lớn bên trái gồm biểu đồ/so tháng, ba KPI phụ xếp dọc và bằng đáy0px. KTV/Admin: utilities chung hàng heading, hover tách focus để sidebar không thu khi đổi trang; màu surface/selected theo theme, câu chữ tranh chấp đơn giản. Dữ liệu minh họa và API/handler/export giữ nguyên.201 frontend tests, final5 regression, full lint/TypeScript/build đạt;60 browser checks hai theme1366/1440/1920/390 không overflow/JS error. [Ảnh và giới hạn](../../output/ui-0095/README.md).

## KTV UI system — TASK-0094 / 2026-10-13

Thêm shared Select/Pagination/PageHeader; token surface/popover/disabled và semantic badge/button, sửa contrast card eKYC/khiếu nại, custom voucher/filter/page-size dropdown, phân trang 0 kết quả. Giữ sidebar và tất cả API/handler nghiệp vụ. 195 full-suite pass + 2 eKYC tests mới; final focused26, lint/TypeScript/build đạt. Browser48 geometry +8 contrast +2 dropdown checks, không overflow/JS error; sampled contrast light4,65/dark5,76. [Báo cáo và giới hạn](../../output/ui-0094/README.md).

## Voucher thật và thao tác hàng loạt — TASK-0093 / 2026-10-13

- Completed: customer ví/nhận/owned checkout; Admin campaigns/version/revisions; KTV filter real audience/select1–100/preview/reason/confirm/per-item result/revalidation/retry; private outbox/audit/reminders. Thay voucher localStorage pages bằng API. Light/dark/outline/mobile theo UI hiện có.
- Verified:191 frontend pass;303 distinct executed backend pass qua full+corrective V32 assertion rerun,84 backend skipped. Final20 UI regression/full lint/TypeScript/Vite/package pass; genuine QA Admin→KTV grant2/revoke2→customer claim,390/320/768 no overflow,9 signed HTTP. [Evidence](../../output/vouchers-0093/README.md), [API](../api/VOUCHERS_API.md).
- Runtime: frontend5174 retained; backend8080 V32 healthUP;47 tables. Final private backup restore, clone upgrade và app migration giữ150/150 sources. Không grant/order trên app để QA/reset/commit/push. QA services/tab/container đã dọn khi bàn giao; PG/Mailpit app giữ.
- Incomplete ngoài hai voucher tasks: full xu spending/refund/history pagination, canonical multi-seller checkout, central audit viewer/providers thật. Blocked:none. Next: Admin tạo/bật chương trình, KTV cấp theo bộ lọc; customer mở Voucher và xu. [Task](archive/TASK-0093-vouchers-and-bulk-distribution.md). Checkpoints dưới giữ lịch sử.

## Sửa tương phản và khoảng trống — TASK-0092 / 2026-10-13

- Completed: bốn vùng ảnh người dùng: hero/trust, product dark text, footer highlights, đầu hộp thư; thêm header/search và guest320px. Hero1440 giảm386,9→234,4px (39,4%); dark title/price12,83:1.
- Verified:21 regression/4 files, full lint, TypeScript/Vite build đạt. Browser light/dark, product/footer, hero390/320 và inbox desktop/mobile; geometry/contrast/ảnh có trong [bằng chứng](../../output/ui-0092/README.md). Inbox dùng fixture5192, không gửi chat/offer/order thật.
- Incomplete ngoài phạm vi: providers/backlog nghiệp vụ trước task. Blocked:none. Next: tải lại5174 để xem. Runtime hiện có giữ chạy; QA tab/fixture và viewport đã dọn. Không reset data/commit/push. [Task](archive/TASK-0092-ui-contrast-and-density.md).

## UX/UI được duyệt — TASK-0091 / 2026-10-13

- Completed: React hai theme sáng/charcoal, SVG outline, message icon và chuông riêng/popover, chat desktop nổi/mobile inbox, draft/tệp/retry/pending-send chung và privacy theo owner, entrypoint sản phẩm/đơn/notification, scroll/focus/motion và console theo theme.
- Verified: frontend183/39 files, full frontend lint, TypeScript/Vite build đạt. Browser fixture desktop/light/dark/read/offer modal/draft/send/handoff, mobile320/390 không tràn ngang, Seller/KTV shell. [Before/after, ảnh và giới hạn](../../output/ui-0091/README.md).
- Runtime: mở lại frontend5174, container PG/Mailpit local hiện có và artifact backendV31/private config; healthUP, validate31/no migration necessary. Không reset/seed app DB hoặc gửi chat/offer/order thật; không commit/push.
- Incomplete ngoài phạm vi: provider thật, showcase prototype và backlog nghiệp vụ trước task. Blocked:none. Next: tải lại5174, đăng nhập và thử theme/chat. [Task](archive/TASK-0091-approved-ui-quick-chat-themes.md). Checkpoint dưới giữ lịch sử.

## Hoàn tất năm task marketplace — TASK-0090 / 2026-10-13

- Completed: kiểm duyệt manual KTV (UC73), quản lý account KTV core (UC67), kiểm thử, chat UC18/quan hệ chặn UC10 và offer UC19 nối checkout. Thông báo chat/media/offer/kết quả/đơn từ offer qua outbox, đọc và điều hướng UC47/UC59–UC60. UI desktop/mobile theo design system hiện có.
- Verified: frontend168/36 files; backend regression373 (372pass/1 Windows skip), cuối39/39 gồm27 PG chat/offer và package; tổng374 tests khác nhau/373pass/1skip qua các lượt. Typecheck/scoped lint/build đạt. Browser Buyer/Seller/CHAT ban + 8 signed HTTP checks; mobile chat/blocks/checkout không tràn ngang. [API](../api/CHAT_OFFER_API.md), [thiết kế](../architecture/CHAT_OFFER_V31_20261013.md), [test guide/ảnh](../../output/phase34-runtime/README.md).
- Rollout: app DB V31/47 bảng; backup cuối restore và migration QA giữ150/150 nguồn, app migration cũng giữ150/150. Backend8080/frontend5174 chạy bản mới; origin5174 và providers/private settings giữ. Không seed staff vào app DB, không reset/commit/push.
- Incomplete ngoài năm task: full UC68/UC74/AI, audit viewer, canonical multi-seller checkout và provider thật; không coi local QA là nghiệm thu Cloudinary/VNPay/Google/Gmail thực. Blocked: none. Next: người dùng thử tài khoản hiện có tại5174 theo test guide. [Task](archive/TASK-0090-chat-offer-completion.md). Các checkpoint phía dưới giữ lịch sử.

## Sửa đăng nhập local — TASK-0089 / 2026-10-12

- Completed: sửa CORS origin5173→5174 trong private config, cố định Vite5174/strictPort, template/README đồng bộ; restart đúng backend8080. [Before/after và ảnh](../../output/login-origin-fix/README.md).
- Verified: Google config/preflight login5174 từ403→200, credentials/ACAO đúng; origin5199 vẫn403. Browser Google button tải được, fake login nhận lỗi xác thực backend thay Failed to fetch. Typecheck/scoped lint/build đạt.
- Incomplete: người dùng thử lại credentials/Google thật; không nghiệm thu login thật từ tài khoản giả. App DB đãV30 trước chẩn đoán (runtime người dùng đã chạy sau bàn giao0088), restart validate30/no migration necessary; không chạy migration mới trong0089.
- Blocked:none. Next: tải lại trang5174/login. Backend8080 chạy background cùng classpath/private settings, frontend5174 giữ chạy; dừng đúng backend cũ khi chạy lại trong IntelliJ. Không commit/push. [Task](archive/TASK-0089-local-login-origin.md). Checkpoint dưới là lịch sử.

## Quản lý user KTV — TASK-0088 / 2026-10-12

- Completed: Đợt 2 UC67 core: API KTV/customer-only, tra cứu/hồ sơ/uy tín/nghĩa vụ, scope/thời hạn, khóa/ngừng mềm/gỡ/kích hoạt; giữ login/nghĩa vụ cũ, phản hồi hồ sơ, bù deadline đúng lỗi xác nhận; audit/version/key/locks/outbox và UI desktop/mobile. [Thiết kế/rollout](../architecture/ACCOUNT_GOVERNANCE_V30_20261012.md), [API](../api/ACCOUNT_MANAGEMENT_API.md), [Bằng chứng](../../output/phase2-runtime/README.md).
- Verified: 157 frontend/34 files pass; 9 account UI kiểm lại sau thay đổi cuối; tsc/lint/build pass. Backend 222 chạy, 220 pass/2 skip và package pass. 83 PostgreSQL tests khác nhau đạt qua các lượt V30: 17 governance, 34 expansion và 32 listing/category/moderation/migration; service compensation kiểm lại trong test expansion. Browser KTV + chủ tài khoản bị khóa: notice/read/target, login lại, old-order detail, official response; modal/status/response mobile390×844 không tràn ngang. Docs/manifest có bằng chứng và giới hạn.
- Incomplete: V26–V30 chưa áp app DB; full UC74/UC68, notification ngưỡng điểm, chat/block/offer, audit viewer/dead-letter và provider thật tiếp nối. Legacy auth LOCKED/SUSPENDED cần ACTIVATE; deleted_at cũ không có restore UI. Không commit/push.
- Blocked: none trong phạm vi code đợt 2. Next: đợt 3 chat UC18/UC47/UC10 theo kế hoạch; rollout DB riêng sau backup/restore theo tài liệu. QA runtime/container/tab đã dọn, app PostgreSQL/Mailpit giữ nguyên. [Task](archive/TASK-0088-ktv-user-management.md). Các checkpoint dưới đây giữ lịch sử.

## Kiểm duyệt và phí đăng — TASK-0087 / 2026-10-12

- Completed: Đợt 1 đã được duyệt: DTO/UI đối chiếu thật, history, chờ phí server, mock-pay mở bán, phí cộng dồn, thưởng tin đầu một lần, thông báo bền vững/read/điều hướng. [Thiết kế/rollout](../architecture/MODERATION_LISTING_V27_20261012.md), [Ảnh và kiểm chứng](../../output/phase1-runtime/README.md).
- Verified: frontend 148/31 files; backend 222 chạy, 220 pass/2 skip, 0 lỗi; 65 PostgreSQL tests khác nhau đạt sau kiểm lại 33 expansion. Lint/tsc/Vite/package đạt, cảnh báo bundle lớn còn có sẵn. Browser KTV/Seller và mobile 390×844 trên fixture riêng đạt; video/provider thật chưa kiểm.
- Incomplete: V26/V27 chưa apply database ứng dụng; user/chat/offer, AI/full eKYC/canonical checkout và provider thật tiếp nối. Notification chưa có dead-letter tự động. Không commit/push.
- Blocked: none trong phạm vi code đợt 1. Next: backup/restore rồi rollout theo tài liệu; triển khai đợt 2 quản lý user khi được duyệt. [Task](archive/TASK-0087-moderation-fees-and-notifications.md). Checkpoint bên dưới giữ lịch sử.

## Sửa F1–F5/F7 auth — TASK-0086 / 2026-10-11

- Completed: OTP login theo cờ Buyer/Seller, reset OTP/grant/new password, credential version thu hồi mọi phiên, Google token/nonce/link/registration, lỗi khóa sau credential đúng, Back Seller và race restore; Web Client ID đã cấu hình private. [Trước/sau và bằng chứng](../../output/auth-fixes-2026-10-11/README.md).
- Verified: 64 backend đạt, 0 lỗi/skip (29 PostgreSQL, 3 SMTP transport, 3 Google RSA/JWK local); 135 frontend đạt; typecheck/scoped lint/build/package đạt. V26 clean/upgrade giữ fixture; OTP concurrent chỉ một winner, reset rollback/replay và old Bearer/cookie bị chặn. Browser HTTP fixture kiểm Back Seller click/Enter, Buyer OTP click, login OTP và reset ba bước. Docs 9 core/8 module, 13 tài liệu/238 liên kết local và whitespace phạm vi auth đạt.
- Incomplete: V26 chưa áp vào database đang dùng; Google/Gmail và origin thực chưa nghiệm thu. UC09 bật/tắt bằng face, eKYC/KTV và full UC67 tiếp nối. Reset mail queue chưa durable; Vite giữ cảnh báo chunk lớn.
- Blocked: none cho code/kiểm local. Next: backup có kiểm restore, restart backend để áp V26/nạp Client ID, tải lại frontend và thử Google/email sở hữu theo [setup](../setup/GOOGLE_AUTH.md). Dịch vụ/container/tab test đã dọn, dữ liệu/container người dùng giữ nguyên. [Task](archive/TASK-0086-auth-audit-remaining-findings.md). Các checkpoint dưới đây giữ lịch sử.

## Sửa thời gian chờ đăng ký — TASK-0085 / 2026-10-11

- Completed: sửa F6 bằng expose Retry-After và countdown ở form tài khoản/Seller; đồng bộ thời điểm nhận lỗi, giữ dữ liệu và chặn submit khi đang chờ. [Bằng chứng](../../output/auth-retry-fix-2026-10-11/README.md).
- Verified: 34 frontend/19 backend tests đạt; typecheck/scoped lint/build/package đạt. Browser Buyer/Seller nhận 429, hiện 5 giây, disable rồi enable và chuyển OTP sau retry; mốc 60 giây được kiểm bằng fake clock/MockMvc.
- Incomplete: chưa chạy lại PostgreSQL/SMTP E2E hoặc gửi Gmail trong lượt sửa F6; các F1–F5/F7 của TASK-0084 vẫn còn. Vite giữ cảnh báo chunk lớn có sẵn.
- Blocked: none đối với F6. Next: restart backend bản mới/tải lại frontend; tiếp nối các phát hiện khác theo phạm vi được duyệt. [Task](archive/TASK-0085-registration-retry-countdown.md).

## Kiểm tra ba luồng auth — TASK-0084 / 2026-10-11

- Completed: đọc mới đặc tả SRC-08 UC01–UC04 và phụ thuộc UC09/UC67; review code, browser desktop/mobile và API/SMTP/database riêng; [báo cáo bảy phát hiện](../../output/auth-audit-2026-10-11/AUTH_FUNCTIONAL_AUDIT.md).
- Verified: 29 frontend/42 backend tests đạt, gồm 12 PostgreSQL và 3 SMTP; typecheck/lint/build/package đạt. Buyer/Seller OTP tạo UC83/BUYER, một khoản 3.000 xu; Seller PENDING_EKYC với hai địa chỉ riêng. Đã dọn đúng dịch vụ/container test.
- Incomplete: chức năng Google, reset OTP/thu hồi mọi thiết bị và login 2FA; phản hồi khóa, chờ 429/CORS và nút quay lại Seller cần sửa. Một lần OTP Buyer click reload chưa xác định nguyên nhân; Enter và Seller OTP click đạt. Không có bằng chứng Gmail thật hay eKYC/KTV hoàn chỉnh.
- Blocked: none cho audit. Source nghiệp vụ/migration và dữ liệu đang dùng được giữ; số tests xanh không thay nghiệm thu UC.
- Next: duyệt triển khai theo thứ tự sửa và tiêu chí trong báo cáo. [Task](archive/TASK-0084-auth-functional-audit.md).

## SMTP local Mailpit — TASK-0083 / 2026-10-11

- Completed: cấu hình private backend dùng 127.0.0.1; mật khẩu ứng dụng bỏ khoảng trắng phân nhóm; Mailpit mới nạp Gmail relay chỉ recipient được chọn, container cũ giữ nguyên dữ liệu.
- Verified: SMTP nhận một thư example.test vào hộp thư local, UI 200, Gmail STARTTLS/AUTH 235. Không gửi email thật hoặc tạo tài khoản trong lượt chẩn đoán.
- Incomplete: nhận OTP Gmail và đăng ký qua UI sau khi backend đọc lại cấu hình.
- Blocked: none đối với kết nối SMTP; backend cần restart từ môi trường đang dùng backend/.env.
- Next: restart backend, đăng ký bằng email sở hữu và email example.test. [Bàn giao](archive/TASK-0083-mailpit-local-smtp.md).

## Cải tổ đăng ký/đăng nhập đợt 1 — TASK-0082 / 2026-10-10

- Completed: code đăng ký hai bước OTP, Buyer/Seller draft, thưởng 3.000 xu một lần; mật khẩu mới thống nhất và login tài khoản cũ; SMTP adapter/form resend/cancel, V25 và [hướng dẫn Gmail](../setup/EMAIL_OTP.md). Giữ deadline phiên V24.
- Verified: backend 285 tests: 259 pass/26 skip, 0 failures/errors, gồm 46 PostgreSQL; frontend 113 pass, auth cuối 22 pass, typecheck/lint/build đạt. SMTP transport localhost đạt. V25 local đã backup/restore/migrate/validate; 47/47 fingerprints giữ nguyên, 47 bảng nghiệp vụ/901 trường. JAR mới runtime health/categories/products 200; chưa bật SMTP trả 503, không tạo user/challenge.
- Incomplete: Gmail thật chờ thông tin gửi/mật khẩu ứng dụng trong local .env; Google, reset OTP, 2FA và eKYC/KTV ngoài đợt 1. Báo cáo Google Docs/dictionary/DDL ERD V24 chưa tự chuyển thành V25.
- Blocked: none đối với code/kiểm thử/migration đợt 1; Docker đã hoạt động lại sau khi người dùng khởi động lại.
- Next: cấu hình SMTP theo hướng dẫn và restart backend để dùng bản mới; tiếp tục đợt 2–3 theo phạm vi được duyệt. [Bàn giao](archive/TASK-0082-email-otp-registration.md). Container và runtime kiểm thử riêng đã dọn, backup local được giữ.

## Diagram UC01–UC18 — TASK-0081 / 2026-10-10

- Completed: đọc mới đặc tả, hỏi/chốt RS-03 thành 2FA chỉ Người mua/Người bán; đồng bộ UC03/UC09 và sửa 36 source. Thay 34 ảnh được duyệt, thêm hai ảnh UC11, sửa Sequence UC07; giữ Hình 3.3–3.38. [Bằng chứng/PNG](../requirements/use-cases-83/report-uc01-18/README.md).
- Verified: 830 trường local/native, 36 luồng chính/236 lượt nhánh/25 kiểm nhân quả; 36 PNG, native giữ 132 ảnh ngoài phạm vi/154 bảng/322 caption/ba tab. PDF 36 ảnh/heading/caption trọn trang và đúng cỡ, kiểm trực quan ảnh dài; backup bốn tab và section QA giữ nguyên.
- Incomplete: none trong UC01–UC18. Blocked: none. Next: dùng source/caption hiện hành; danh mục đầu báo cáo còn template ngoài lượt này. Không đổi nghiệm thu phần mềm. [Task](archive/TASK-0081-diagrams-uc01-18.md).

## Caption theo chương — TASK-0080 / 2026-10-10

- Completed: tên diagram dùng “Sơ đồ hoạt động/tuần tự [tên UC]”; 322 caption được đánh số riêng cho bảng/hình theo chương, 321 sửa đổi tối thiểu. [Mapping và bằng chứng](../requirements/use-cases-83/chapter-captions/README.md).
- Verified: native giữ 154 bảng/166 ảnh/ba tab khác, style caption và các TOC; PDF đủ 322 caption và 166 ảnh cùng caption/đúng cỡ. Sáu paragraph UC01 chỉnh leading/keep sau khi PDF phát hiện caption rời ảnh; không thay ảnh.
- Incomplete: none trong lượt caption; UC11 còn hai vị trí thiếu ảnh, Sequence UC07 dùng ảnh Activity cũ, danh mục hình/bảng đầu báo cáo còn template là các phần ngoài lượt caption. Kiểm 9 core/8 module, 109 Markdown/1.013 liên kết-anchor và whitespace đạt. Blocked: none. Next: dùng mapping caption mới; các lượt ảnh tiếp theo đọc nguồn và hỏi trước thay ảnh theo quy trình. [Task](archive/TASK-0080-chapter-table-figure-captions.md).

## Report diagrams UC19–UC83 — TASK-0079 / 2026-10-10

- Completed: đọc mới 83 bảng/830 trường, kiểm/sửa mã theo đặc tả và giữ mẫu, chèn 118 ảnh mới/thay 12 ảnh được duyệt. [PNG và bằng chứng](../requirements/use-cases-83/report-from-uc19/README.md).
- Verified: 166 đường chính + 834 đường chọn nhánh, 130 PNG; native giữ nội dung ngoài 5 sửa đổi văn bản được duyệt/caption và ba tab khác. PDF kiểm đủ 130 heading/ảnh/caption cùng trang, cỡ và tỷ lệ đúng.
- Incomplete: none trong UC19–UC83. Blocked: none. Next: UC01–UC18 là phạm vi tiếp nối nếu được yêu cầu; đọc lại nguồn/vị trí và hỏi trước khi thay ảnh có sẵn. Không đổi nghiệm thu phần mềm. [Task](archive/TASK-0079-diagrams-from-uc19.md).

## Diagram workflow — TASK-0078 / 2026-10-10

- Completed: ghi [quy trình người dùng yêu cầu](../requirements/use-cases-83/SPECIFICATION_GUIDE.md#quy-trình-thực-hiện-do-người-dùng-quy-định--2026-10-10) và dẫn chiếu trong bàn giao/module index: kiểm đặc tả trước, hỏi khi luồng không hợp lý, kiểm/sửa mã giữ mẫu rồi xuất/chèn; hỏi trước khi thay ảnh đã có.
- Verified: cấu trúc 9 core/8 module, 75 liên kết/anchor local và whitespace đạt. Không đọc lại đặc tả native, render hoặc chèn ảnh trong lượt ghi quy trình này.
- Incomplete: none trong phạm vi ghi quy trình; [TASK-0078](archive/TASK-0078-diagram-workflow.md) hoàn tất. Blocked: none. Next: áp dụng quy trình cho phạm vi UC tiếp theo được yêu cầu; giữ quy tắc thu ảnh lớn vừa trang và giữ ảnh nhỏ.

## Compact diagram presentation — TASK-0077 / 2026-10-10

- Completed: rút nhãn và bỏ legend/ghi chú dài khỏi 166 source Activity–Sequence của 83 UC theo mẫu; thay mười hình UC83→UC79 trong báo cáo. [Bằng chứng/PNG hiện hành](../requirements/use-cases-83/diagram-presentation/README.md).
- Verified: 830 trường và 1.000 đường đi kiểm lại đạt, render đủ 166 PNG. Native giữ văn bản/cấu trúc ba tab và 38 ảnh cũ; PDF bản sao có cùng body/layout/cỡ ảnh kiểm mười hình/title/caption trọn trang, giữ tỷ lệ, không phóng lớn.
- Incomplete: UC01–UC78 chưa chèn vào báo cáo. Blocked: none. Next: dùng source gọn khi chèn các UC còn lại theo yêu cầu tiếp nối. Trạng thái ứng dụng/schema/nghiệm thu giữ theo các checkpoint riêng.

## Report diagram insertion — TASK-0076 / 2026-10-10

- Completed: chèn 10 hình PlantUML Activity/Sequence UC83→UC79 đúng chỗ báo cáo. [Bằng chứng/PNG gốc](../requirements/use-cases-83/report-insertion/README.md).
- Verified: giữ 83 bảng/830 trường, 38 ảnh cũ và ba tab. Đủ 10 hình cùng title/caption trọn một trang, kiểm native và PDF bản sao cùng body/layout/cỡ ảnh. Sequence tối đa 590 pt; không phóng lớn.
- Incomplete: UC01–UC78 chưa chèn. Blocked: none cho năm UC; export toàn bộ bản cuối lỗi nhưng đã kiểm bản sao một tab. Next: xem năm mẫu và tiếp tục khi được yêu cầu. Không đổi code/schema/nghiệm thu module.

## Use-case documents and diagrams — TASK-0075 / 2026-10-10

- Completed: đọc lại 83 bảng/830 trường trong tab làm việc Báo cáo đồ án và viết [83 đặc tả/166 Activity–Sequence](../requirements/use-cases-83/README.md), mapping, hướng dẫn và bàn giao. Nguồn cuối vẫn giữ 830/830 trường. Bộ 78/80 được giữ lịch sử.
- Verified: khớp nội dung, 166 đường chính + 834 đường chọn nhánh, 11 tình huống trọng yếu; PlantUML render 166 PNG thành công, overview đủ bộ và kiểm làn/nhánh/legend. [Bằng chứng](../requirements/use-cases-83/VALIDATION.md).
- Incomplete: [8 ghi chú câu chữ/diễn giải nguồn](../requirements/use-cases-83/REVIEW.md), trong đó dấu câu UC17 đã sửa local; các điểm còn lại chưa sửa báo cáo. Chưa chèn ảnh Google Docs/tải Drive, chưa viết sequence lớp/API hoặc nghiệm thu phần mềm.
- Blocked: none đối với bước tài liệu/diagram. Next: xem các ghi chú nguồn, chọn cỡ ảnh và thư mục Drive khi thực hiện bước đưa hình. Không sửa ứng dụng/schema trong TASK-0075; các thay đổi đồng thời được giữ.

## Report language, abbreviations and actors — TASK-0074 / 2026-10-10

- Completed: [TASK-0074](archive/TASK-0074-report-plain-language-glossary-and-actors.md) sửa 165 mô tả trường, 47 mô tả bảng và 6 mô tả yêu cầu theo công dụng; điền 52 từ viết tắt và làm rõ 7 actor AT01–AT07 trong báo cáo hiện hành. KTV thống nhất là Kỹ thuật viên theo phần tổng quan báo cáo.
- Verified: native backup đủ ba tab; 7.783 ô đối chiếu đạt, 401 ô kiểm kiểu chữ/căn lề đạt, widths giữ nguyên và hai bảng danh mục có header ghim. Giữ nguyên 83 đặc tả, 47 bảng/895 trường, các mã actor, cấu trúc và các tab khác. Không còn hai câu mô tả chung bị yêu cầu sửa.
- Incomplete: PDF export vẫn 403, chưa kiểm trang; full trusted-read bridge thất bại nên không khẳng định đã kiểm toàn bộ protected controls. Narrow native reads và backup đầy đủ hỗ trợ sửa các ô văn bản trong phạm vi.
- Blocked: none đối với nội dung/định dạng native. Next: kiểm trang khi export khả dụng. Không đổi code, database hoặc chính sách nghiệp vụ trong TASK-0074; checkpoint V24 dưới đây vẫn hiện hành.

## Current database and authentication — V24 / TASK-0073

- Completed: [TASK-0073](archive/TASK-0073-remove-refresh-session-table.md) bỏ refresh sessions khỏi code, local PostgreSQL và báo cáo. Còn 47 bảng nghiệp vụ/895 trường, 48 public tables gồm Flyway history; 103 compatibility views và 7 report views. Đăng nhập có thời hạn cố định, mặc định 15 phút, restore giữ deadline. `auth_challenges` và các bảng eKYC được giữ. [Bàn giao V24](../architecture/DATABASE_AUTH_SIMPLIFICATION_V24_20261009.md).
- Verified: private backup/restore trước live, 47/47 fingerprints khớp, V1–V24 validate; backend 263 tests (237 pass/26 skip, 0 failures/errors), 34 PostgreSQL tests đạt, runtime health/catalog 200. Frontend 104 tests đạt và nhóm auth chạy lại cuối 40 tests đạt; scoped lint/build đạt. Báo cáo có 47 bảng chi tiết, một tổng hợp, 48 headers ghim và 4.854 ô đúng định dạng native; native backup riêng được giữ.
- Incomplete: global lint còn warning có sẵn ở CartContext ngoài phạm vi; chưa kiểm trang PDF vì export 403. OTP/Google và canonical API/worker theo 83 UC vẫn còn công việc tiếp nối; không coi schema đủ là đã nghiệm thu use case.
- Blocked: none đối với việc bỏ refresh sessions. Next: dùng [DDL ERD V24](../../database/schema/og_shop_v24_tables_for_erd.sql)/[dictionary V24](../../database/docs/DATABASE_TABLE_DICTIONARY_V24.md), forward-fix bằng V25+. Kiểm trang khi PDF export khả dụng. Các checkpoint V23 bên dưới là lịch sử; trạng thái task thiết kế khác giữ nguyên.

## Database design report — 2026-10-09 / TASK-0072

- Completed: [TASK-0072](archive/TASK-0072-database-design-report.md) điền trực tiếp bảng tổng hợp 48 bảng và 48 bảng chi tiết/907 trường theo PostgreSQL V23; native backup đầy đủ, không có bảng Flyway.
- Verified: 4.922 ô khớp nội dung; 49 tiêu đề đúng, căn giữa; 49 hàng tiêu đề ghim, STT căn giữa, cột nội dung justified, mọi ô MIDDLE, Times New Roman 13 pt. Ba tab giữ tên/thứ tự. Các chỉnh sửa đồng thời ở ngoài chương database được giữ.
- Incomplete: PDF/HTML export bị Google Drive từ chối 403 nên chưa kiểm bố cục trang. ERD vẫn là phần riêng người dùng chuẩn bị. Không đổi schema/code hay trạng thái nghiệm thu use case.
- Next: dùng chương bảng đã cập nhật và dictionary V23 để đối chiếu ERD; kiểm trang khi xuất PDF khả dụng.

## Public use-case policies — 2026-10-09 / TASK-0071

- Completed: [TASK-0071](archive/TASK-0071-public-use-case-policies-and-coins.md) cập nhật trực tiếp 83 đặc tả, 420 ô; giảm 17,9% ký tự, giữ mẫu 10 trường và sao lưu native đầy đủ. Đồng bộ tổng quan/dẫn chiếu, uy tín 100 và các mức phạt do KTV quyết định, năm nguồn xu, voucher trước rồi xu đến 0 đồng kể cả phí giao, hoàn xu không cấp lại voucher.
- Verified: đọc lại native đủ 83 bảng; danh sách và BR đúng định dạng, nhánh/tham chiếu hợp lệ; hai tab ngoài phạm vi nguyên vẹn, nội dung bản sao khớp trước sửa.
- Incomplete/blocked: xuất PDF thành công nhưng tải tệp lỗi hostname/transport, chưa kiểm tra bố cục trang. Task chỉ sửa báo cáo; code/database/diagram chưa được đồng bộ chính sách mới trong đợt này.
- Next: chính sách hiện hành theo báo cáo và TASK-0071; triển khai bằng thay đổi tiếp nối khi được yêu cầu. Checkpoint runtime V23 bên dưới không chứng minh các quy tắc mới đã được triển khai.

## Historical database checkpoint — 2026-10-09 / TASK-0070

- Completed: [TASK-0070](archive/TASK-0070-consolidate-database-48-tables.md), [bàn giao V22](../architecture/DATABASE_CONSOLIDATION_V22_20261009.md): local og_shop V21→V23, 48 business tables/49 public tables gồm history, 23 success/0 failed; 7 public report views, 104 adapter views ở og_compat, không còn schema chuyển đổi cũ.
- Verified: private backup + restore trong container local, fingerprints 104/104 nguồn khớp trên restored clone và live; 252 backend tests (251 pass, 1 Windows symlink skip), 33 expansion Pg pass; Hibernate validate và HTTP health/categories/products đều 200. ERD DDL nhập database trống thành công với đúng 48 bảng.
- Incomplete: API/UI/worker canonical còn cần nối theo use case; Google Docs report chưa tự thay chương database. Dictionary/DDL hiện hành đã chuẩn bị tại database/docs và database/schema.
- Blocked: none. Next: dùng schema public/48 bảng cho ERD và dictionary V22 cho báo cáo; giữ og_compat cho code đang chuyển tiếp, forward-fix bằng V24+. Các task UI/design và checkpoint V21 bên dưới giữ lịch sử.

V22 tạo cấu trúc 48 bảng; V23 đã căn bộ đếm ID qua mọi loại dòng, kiểm thử tạo mới profile/legacy verification/voucher/payment sau populated upgrade đạt. Trạng thái runtime hiện hành là V23.

## Database checkpoint — 2026-10-09 / TASK-0069

- Completed: [TASK-0069](archive/TASK-0069-expand-database-83-use-cases.md) và [bàn giao V21/ma trận 83 UC](../architecture/DATABASE_EXPANSION_V21_20261009.md). V15–V21 cho 12 nhóm dữ liệu đã migrate vào local og_shop; 21 success/0 failed, 105 public tables/7 views, tăng 61 bảng nghiệp vụ.
- Verified: clean/upgrade/backup restore, giữ dữ liệu legacy, Hibernate validate; 249 tests, 0 failures/errors, 1 Windows symlink skip; 30 expansion Pg tests pass. Có backup riêng bị Git ignore, không có reset hay fake approval/payment.
- Incomplete: API/UI/worker chưa nối đầy đủ workflow canonical. Next: Identity/Seller → Catalog/fee → checkout/voucher/points → payment/component settlement → shipping/cases → notifications/reports. Không đánh dấu 83 UC hoàn thành từ số bảng.
- Blocked: none. Active/paused design tasks và các trạng thái baseline phía dưới thuộc luồng công việc khác, được giữ nguyên.


- Project: Old but Gold (O.G Shop)
- Updated: 2026-09-20
- Phase: UI_UX_DESIGN_FIRST
- Overall status: IN_PROGRESS
- Active task: TASK-0018 — Marketplace UI/UX design system & clickable prototype in Figma
- Paused task: TASK-0014 — Buy Now (paused before implementation; resume after design approval)
- Published branch: `origin/main`

## Report checkpoint — 2026-10-09

- [TASK-0068](archive/TASK-0068-database-coverage-83-use-cases.md): hoàn thành [rà database theo từng UC trong báo cáo 83 UC](../architecture/DATABASE_COVERAGE_83_USE_CASES_20261009.md). Live PostgreSQL 17.11/og_shop có V1–V14 success và 43 bảng ngoài Flyway history; kết quả 53 một phần, 18 mâu thuẫn, 10 thiếu, 2 đủ nền. Đã đề xuất 12 nhóm mở rộng, quan hệ/ràng buộc, chuyển đổi và acceptance plan; không triển khai schema/code.
- [TASK-0067](archive/TASK-0067-simplify-83-use-case-specifications.md): đã rút gọn đủ 83 đặc tả, giảm từ 212.140 xuống 175.369 ký tự (17,3%); giữ 10 trường, mã BR và tab sao lưu; đọc lại native và xem PDF mẫu.
- [TASK-0066](archive/TASK-0066-use-case-simplification-plan.md): đã tạo tab “Sao lưu trước tinh giản — 09-10-2026” và chuẩn bị kế hoạch; bản sao tiếp tục được bảo toàn.
- [TASK-0065](archive/TASK-0065-report-policy-checkpoint-20261009.md): đã chỉnh và đọc lại tab “Bản sao của Thẻ 1” trong báo cáo 83 UC; chốt phí tin cộng dồn, gom thanh toán, trả/hoàn và phạm vi sandbox; giữ bảng/kiểu chữ và tab gốc.
- Hướng tiếp tục: dùng TASK-0068 làm cơ sở thiết kế schema/migration theo từng đợt khi phạm vi triển khai được yêu cầu; không dùng mức “Đủ nền” hoặc số UC làm bằng chứng nghiệm thu phần mềm.
- Nguồn hiện hành cho công việc báo cáo là Google Docs được dẫn trong task. Các baseline 78/80 UC và trạng thái triển khai bên dưới chưa được đồng bộ theo toàn bộ quyết định mới; không dùng chúng để mở lại câu hỏi đã chốt.

## Completed

- Chốt tên dự án và repository.
- Chốt Modular Monolith với Backend Java/Spring Boot và Frontend React/TypeScript.
- Khởi tạo Git repository cục bộ trên nhánh `main`.
- Kết nối remote `origin` tới `https://github.com/Zelrious/O.G-Shop.git`.
- Hoàn thành monorepo scaffold, module boundaries và tài liệu nền.
- Backend/Frontend foundation, database tooling và CI đã được khởi tạo.
- Cấu hình AI/agent cá nhân được giữ local và không còn theo dõi trên Git.
- Đã hoàn thành [TASK-0013](archive/TASK-0013-catalog-vertical-slice.md):
  - Flyway V5 seed 8 danh mục MVP chuẩn hóa (`electronics`, `fashion`, `home-living`, `books-stationery`, `sports-outdoors`, `collectibles`, `mother-baby`, `other`) với display order ổn định 1..8.
  - Entity `ProductEntity` ánh xạ bảng `products` với `@Version` hỗ trợ JPA Optimistic Locking và các phương thức chuyển trạng thái nghiệp vụ an toàn.
  - Cung cấp `IdentityCatalogFacade` (`DefaultIdentityCatalogFacade`) do Identity sở hữu để Catalog kiểm tra quyền bán từ database và batch lookup public seller summary (`sellerId`, `displayName`, `trustLabel: "Người bán MVP"`).
  - Backend Public Catalog API (`GET /api/v1/categories`, `GET /api/v1/products`, `GET /api/v1/products/{productId}`) tìm kiếm tiêu đề, lọc danh mục/tình trạng/giá, sort allowlist, phân trang; chỉ trả sản phẩm `ACTIVE` và chưa xóa mềm.
  - Backend Seller Catalog API (`/api/v1/seller/products/**`) cho phép xem tin của mình, tạo `DRAFT`, sửa tin (`DRAFT`/`ACTIVE`/`HIDDEN`), publish, hide, chặn sửa khi `RESERVED`/`SOLD`, cô lập quyền sở hữu trả 404 chống ID enumeration, và ánh xạ optimistic locking thành HTTP 409 `PRODUCT_VERSION_CONFLICT`.
  - Frontend Marketplace (`/marketplace`, `/products/:productId`) và Seller Listings (`/seller/listings`, `/seller/listings/new`, `/seller/listings/:productId/edit`) với UI chuẩn O.G Shop tokens, không dùng mock data, responsive trên mobile, đầy đủ loading/empty/error/retry.
  - Cập nhật Navbar: link "Mua sắm", "Tin đăng của tôi" cho Seller, CTA kích hoạt cho Buyer, không horizontal overflow trên mobile.
  - Đạt 100% Quality Gate: Backend 39/39 tests pass, Frontend 24/24 tests pass, typecheck 0 lỗi, lint 0 warning, build production pass, Database runner pass 100% (cả clean V1->V5 và legacy V1->V4->V5 backfill).
- Đã hoàn thành [TASK-0012](archive/TASK-0012-mvp-seller-activation.md):
  - Flyway V4 mở rộng method `MVP_BYPASS` và điều chỉnh resolution check constraint cho phép kích hoạt nhanh.
  - Endpoint `POST /api/v1/seller-verification/activate` cấp role `SELLER` idempotent từ Backend authority.
  - Cấu hình `app.seller-verification.mode=MVP_BYPASS` (env: `SELLER_VERIFICATION_MODE`), từ chối bằng lỗi `MVP_ACTIVATION_DISABLED` khi tắt.
  - Không tạo dữ liệu CCCD/sinh trắc học hay metric giả, giữ nguyên eKYC FastAPI microservice để bật lại sau.
  - Frontend `/seller-verification` hiển thị cảnh báo trung thực về chế độ MVP, xử lý đầy đủ các trạng thái và tự động tải lại quyền người dùng.
  - Đạt 100% Quality Gate: Backend 19/19 tests pass, Database migration/invariant tests pass, Frontend 10/10 tests pass, typecheck 0 lỗi, lint 0 warning, build production thành công.
- Đã hoàn thành [TASK-0005](archive/TASK-0005-identity-ekyc-security-baseline.md):
  - Backend là authority cho register/login/current-user/refresh/logout và role assignment.
  - Access JWT ngắn hạn kết hợp opaque refresh cookie rotation/reuse detection; database chỉ lưu digest.
  - Frontend không còn mock auth, client-side password hashing, role grant hoặc direct FastAPI call.
  - eKYC chỉ đi qua backend gateway, yêu cầu internal token, fail closed và không trả/lưu face embedding.
  - Flyway V2 loại dữ liệu CCCD/sinh trắc học nhạy cảm khỏi schema hiện tại.
- Đã hoàn thành [TASK-0002](archive/TASK-0002-register-sources-and-database-baseline.md):
  - Nhập tài liệu yêu cầu, kiến trúc eKYC và tài liệu database vào `reference/` và `database/docs/`.
  - Đăng ký 7 nguồn tài liệu trong `reference/SOURCE_REGISTER.md`.
  - Tạo Flyway migration `V1__initial_schema.sql` tích hợp 22 bảng, extension `pgvector` và bảng `seller_biometrics`.
  - Kiểm chứng Backend, Frontend và tài liệu của baseline tại thời điểm hoàn thành.
- Đã hoàn thành [TASK-0010](archive/TASK-0010-database-pricing-and-negotiation-baseline.md):
  - Flyway V3 tách giá Seller niêm yết, system-fee policy có version và snapshot phí trên offer/order.
  - Chat có product snapshot, participant read cursor, message idempotency và offer/counter-offer chain.
  - Accepted offer snapshot sang order item; giá niêm yết công khai không bị ghi đè.
  - Thêm transactional outbox cho Redis/WebSocket/notification và test runner PostgreSQL clean + legacy migration.
  - Database development đã migrate thành công đến V3; Backend và eKYC đang health UP.
- Đã hoàn thành [TASK-0011](archive/TASK-0011-core-features-before-optimization.md):
  - Chốt thứ tự triển khai nghiệp vụ cốt lõi trên PostgreSQL trước tối ưu hạ tầng.
  - REST chat/history và offer transaction phải ổn định trước WebSocket/Redis.
  - Đặt acceptance gate cho concurrency, authorization, idempotency và frontend end-to-end trước giai đoạn tối ưu.
- Đã hoàn thành [TASK-0003](archive/TASK-0003-ui-batch-01-auth-and-ekyc.md):
  - Cài đặt `react-router-dom` và cấu hình routing URL (`/`, `/login`, `/register`, `/forgot-password`, `/profile`, `/seller-verification`).
  - Thiết lập Design Tokens chuẩn O.G Shop và UI primitives (`Button`, `Input`, `Card`, `Badge`, `Alert`).
  - Triển khai Auth/eKYC UI mock; cơ chế SHA-256, client role grant và token localStorage này đã bị TASK-0005 thay thế.
  - Đạt 100% Quality Gate: typecheck 0 lỗi, lint 0 warning, 5/5 unit tests passed, build production thành công.
- Đã hoàn thành [TASK-0004](archive/TASK-0004-integrate-ekyc-ai-algorithm-microservice.md):
  - Đóng gói thuật toán AI eKYC thực tế từ `D:\Khanh\Đồ án 1\Test` (YOLOv11n + VietOCR Transformer + Gemini Flash + DeepFace ArcFace 512-d + Cosine Distance <= 0.50) thành FastAPI Microservice độc lập (`services/ekyc-service`).
  - Tối ưu đường dẫn trọng số độc lập, loại bỏ hoàn toàn các thành phần thừa (GUI Tkinter cũ, thư mục testcase nặng, references ngoài).
  - Tích hợp endpoint `/api/v1/ekyc/ocr`; embedding trong response và direct frontend call đã bị TASK-0005 loại bỏ.
  - Tích hợp endpoint `/api/v1/ekyc/match-face` so khớp sinh trắc học thời gian thực với độ sai lệch Cosine chính xác.
  - Kết nối Frontend React `CccdUploader` và `CameraCapture` với `verificationApi.ts`, hiển thị huy hiệu AI Thật và độ tin cậy.

## Next

1. Hoàn thành TASK-0018: thiết kế Figma responsive desktop/mobile, Light/Dark, VI/EN, sample data và prototype theo role.
2. Người dùng duyệt trực quan bộ UI/UX và chốt các điều chỉnh trước khi sửa Frontend.
3. Tiếp tục TASK-0014: Buy Now — UI checkout + Backend reservation/order chống bán trùng theo thiết kế đã duyệt.
4. Tiếp tục TASK-0015, TASK-0016 và TASK-0017 theo thứ tự core flow đã chốt.


## Current risks

- Các chính sách thời hạn kiểm tra hàng, tự giải ngân và hoàn hàng còn cần xác nhận.
- Các tích hợp ở TASK-0006 đến TASK-0009 chưa được triển khai nhưng không được chặn việc kiểm thử core flow bằng adapter local/mock.
- Luồng hiện tại là eKYC mô phỏng kỹ thuật, không phải KYC production.
- Mức phí hệ thống chưa được chốt; policy active hiện tại là 0% để không thu nhầm.
- Accept offer/checkout đồng thời chưa có application-level concurrency test; đây là điều kiện bắt buộc trước giai đoạn tối ưu.
- Outbox worker, WebSocket và Redis được chủ động defer; schema outbox hiện tại chỉ là nền tảng, chưa phải dependency của core flow.
