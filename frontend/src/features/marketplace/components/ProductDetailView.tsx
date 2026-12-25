import { useContext, useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button, Modal, PriceSlider, PriceTag, QuantityStepper, Rating } from '../../../shared/components';
import { Icon } from '../../../shared/components/Icon/Icon';
import { useCart } from '../../../shared/context';
import { formatNumber, formatVnd } from '../../../shared/utils/currency';
import { AuthContext } from '../../auth/context';
import { ChatContext, chatQuery, type ChatRequest } from '../../chat-offer/chatContext';
import { resolveReturnMediaUrl } from '../../disputes/mediaUrl';
import { publicSellerApi, type PublicSellerProfile, type PublicSellerReviewItem } from '../../seller/publicSellerApi';
import { CONDITION_LABELS, type ProductDetail } from '../types';
import './ProductDetailView.css';

const REVIEW_COUNT = 3;
const date = (iso: string) => new Date(iso).toLocaleDateString('vi-VN');

/** Nấc kéo tròn số theo độ lớn của giá: 12,900,000 đi từng 100,000; 250,000 đi từng 1,000. */
function offerRange(price: number) {
  const step = Math.max(1, 10 ** (Math.floor(Math.log10(Math.max(1, price))) - 2));
  const max = Math.floor(price / step) * step;
  return { step, max, min: Math.min(max, Math.ceil((price * 0.5) / step) * step) };
}

function OfferPanel({ price, disabled, onSend }: { price: number; disabled: boolean; onSend: (price: number) => void }) {
  const { step, min, max } = offerRange(price);
  const [value, setValue] = useState(() => Math.max(min, Math.round((price * 0.9) / step) * step));
  return (
    <section className="og-panel og-offer" aria-labelledby="offer-title">
      <h2 id="offer-title">Muốn giá khác? Kéo thẻ rồi gửi</h2>
      <PriceSlider label="Giá bạn đề nghị" min={min} max={max} step={step} value={value} valueText={formatVnd(value)} disabled={disabled} onChange={setValue} />
      <div><span>Cao nhất bằng giá niêm yết</span><Button variant="gold" size="sm" disabled={disabled} onClick={() => onSend(value)}>Gửi đề nghị</Button></div>
    </section>
  );
}

/** Mở hộp thoại chia sẻ của máy; không có thì chép liên kết. */
function ShareButton({ title }: { title: string }) {
  const [shareNote, setShareNote] = useState('');

  useEffect(() => {
    if (!shareNote) return;
    const timer = setTimeout(() => setShareNote(''), 2500);
    return () => clearTimeout(timer);
  }, [shareNote]);

  const share = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: title, url });
      } else {
        await navigator.clipboard.writeText(url);
        setShareNote('Đã chép liên kết');
      }
    } catch (reason: unknown) {
      if (!(reason instanceof DOMException && reason.name === 'AbortError')) setShareNote('Chưa chép được liên kết');
    }
  };

  return (
    <span className="og-detail__share">
      <Button variant="outline" className="og-detail__icon" aria-label="Chia sẻ" title="Chia sẻ" onClick={() => void share()}><Icon name="share" /></Button>
      <span role="log">{shareNote}</span>
    </span>
  );
}

function Gallery({ product }: { product: ProductDetail }) {
  const [active, setActive] = useState(0);
  const current = product.media[active];
  const image = current?.mediaUrl ?? product.thumbnailUrl;

  return (
    <section className="og-detail__gallery" aria-label="Hình ảnh món đồ">
      <div className="og-detail__photo">
        {current?.mediaType === 'VIDEO' ? <video key={current.mediaId} src={current.mediaUrl} controls />
          : image ? <img src={image} alt={product.title} />
            : <span><Icon name="image" size={32} />Chưa có ảnh</span>}
      </div>
      {product.media.length > 1 && <div className="og-detail__thumbs">
        {product.media.map((media, index) => (
          <button key={media.mediaId} type="button" aria-label={media.mediaType === 'VIDEO' ? 'Xem video' : `Xem ảnh ${index + 1}`} aria-pressed={index === active} onClick={() => setActive(index)}>
            {media.mediaType === 'VIDEO' ? <span><Icon name="video" /></span> : <img src={media.mediaUrl} alt="" />}
          </button>
        ))}
      </div>}
    </section>
  );
}

export function ProductDetailView({ product }: { product: ProductDetail }) {
  const auth = useContext(AuthContext);
  const chat = useContext(ChatContext);
  const navigate = useNavigate();
  const location = useLocation();
  const { addToCart, mutationError, canRetryMutation, retryLastMutation } = useCart();
  const { sellerId } = product.seller;

  const [seller, setSeller] = useState<PublicSellerProfile | null>(null);
  const [reviews, setReviews] = useState<PublicSellerReviewItem[]>([]);
  const [chosenQuantity, setQuantity] = useState(1);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const [loginFor, setLoginFor] = useState<string | null>(null);

  useEffect(() => {
    let ignore = false;
    setSeller(null);
    setReviews([]);
    publicSellerApi.getPublicProfile(sellerId)
      .then((data) => { if (!ignore) setSeller(data); })
      .catch(() => { /* Vẫn còn tên người bán từ tin đăng. */ });
    publicSellerApi.getPublicReviews(sellerId, 0, REVIEW_COUNT, null)
      .then((data) => { if (!ignore) setReviews(data.content ?? []); })
      .catch(() => { /* Không có đánh giá thì ẩn khối này. */ });
    return () => { ignore = true; };
  }, [sellerId]);

  const agreedPrice = product.agreedPrice && product.agreedPrice > 0 ? product.agreedPrice : null;
  const soldOut = product.soldOut === true;
  const cannotBuy = soldOut || product.sellerSuspended === true;
  const available = Math.max(0, product.quantityAvailable ?? 1);
  // Số còn lại giảm sau khi tải lại thì số đã chọn cũng giảm theo.
  const quantity = Math.min(chosenQuantity, Math.max(1, available));
  const verified = seller?.ekycVerified ?? product.seller.trustLabel === 'Đã xác minh eKYC';
  const sellerName = seller?.displayName || product.seller.displayName;
  const categories = product.categories?.length ? product.categories : [product.category];

  const withLogin = (action: string, run: () => void) => (auth?.isAuthenticated ? run() : setLoginFor(action));
  const goTo = (path: '/login' | '/register') => navigate(path, { state: { from: location } });
  const openChat = (request: ChatRequest) => (chat?.enabled ? chat.open(request) : navigate(`/messages?${chatQuery(request)}`));

  const buyNow = () => withLogin('mua món này', () => {
    if (agreedPrice && product.acceptedOfferId) navigate(`/checkout?productId=${product.productId}&offerId=${product.acceptedOfferId}`);
    else navigate(`/checkout?productId=${product.productId}${quantity > 1 ? `&quantity=${quantity}` : ''}`);
  });

  const runCart = async (command: () => Promise<{ success: boolean; message: string }>) => {
    setAdded(null);
    setAdding(true);
    try {
      const result = await command();
      if (result.success) setAdded(result.message);
    } finally {
      setAdding(false);
    }
  };
  const addItem = () => withLogin('thêm vào giỏ', () => void runCart(() => addToCart({
    productId: product.productId,
    title: product.title,
    price: product.listedPrice,
    thumbnailUrl: product.thumbnailUrl || (product.media[0]?.mediaUrl ?? null),
    condition: product.condition,
    sellerId,
    sellerName: product.seller.displayName,
    location: product.location,
    returnAllowed: product.returnAllowed ?? undefined,
    quantity,
    maxQuantity: product.quantityAvailable ?? undefined,
  })));

  const facts: [string, ReactNode][] = [
    ['Tình trạng', CONDITION_LABELS[product.condition] ?? product.condition],
    ['Đã dùng', product.usageDuration],
    ['Khuyết điểm', product.defects],
    ['Sửa chữa', product.repairHistory],
    ['Phụ kiện', product.includedAccessories],
    ['Trả hàng', product.returnAllowed == null ? null : product.returnAllowed ? 'Người bán nhận trả trong 3 ngày' : 'Người bán không nhận trả'],
    ['Danh mục', categories.map((category, index) => <span key={category.categoryId}>{index > 0 && ', '}<Link to={`/marketplace?categoryId=${category.categoryId}`}>{category.categoryName}</Link></span>)],
    ['Khu vực', product.location],
    ['Ngày đăng', date(product.createdAt)],
  ];

  return (
    <article className="og-detail">
      <div className="og-detail__col">
        <Gallery key={product.productId} product={product} />
        <section className="og-panel og-detail__facts" aria-labelledby="facts-title">
          <h2 id="facts-title" className="og-title-s">Tình trạng thật</h2>
          <dl>{facts.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        </section>
        <section className="og-panel og-detail__story" aria-labelledby="story-title">
          <h2 id="story-title" className="og-title-s">Người bán kể</h2>
          <p>{product.description}</p>
        </section>
        {reviews.length > 0 && (
          <section className="og-panel og-detail__reviews" aria-labelledby="reviews-title">
            <div className="og-detail__reviews-head">
              <h2 id="reviews-title" className="og-title-s">Người mua nói gì</h2>
              <Link to={`/sellers/${sellerId}?tab=reviews`}>Xem tất cả</Link>
            </div>
            <ul className="og-reviews">
              {reviews.map((review) => (
                <li key={review.reviewId}>
                  <div className="og-reviews__who"><strong>{review.reviewerDisplayName}</strong><Rating value={review.rating} /><time dateTime={review.createdAt}>{date(review.createdAt)}</time></div>
                  {review.comment && <p>{review.comment}</p>}
                  {review.productTitle && review.productId !== product.productId && <span className="og-reviews__item">Đã mua: {review.productTitle}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <div className="og-detail__col">
        <header className="og-detail__head">
          <h1 className="og-title-m">{product.title}</h1>
          <div className="og-detail__chips">
            {soldOut && <span className="og-chip-static og-item__chip--sold" data-testid="product-detail-sold-out">Hết hàng</span>}
            <span className="og-chip-static">{CONDITION_LABELS[product.condition] ?? product.condition}</span>
            {product.requiresBuyerEkyc && <span className="og-chip-static og-detail__chip--info">Cần xác minh danh tính để mua</span>}
          </div>
          <PriceTag size="lg" tone={soldOut ? 'muted' : agreedPrice ? 'agreed' : 'default'}>{formatVnd(agreedPrice ?? product.listedPrice)}</PriceTag>
          {agreedPrice && (
            <p className="og-detail__agreed"><strong>Giá đã thỏa thuận</strong> riêng cho bạn, áp dụng cho 1 món. Giá niêm yết <del>{formatVnd(product.listedPrice)}</del></p>
          )}
        </header>

        {soldOut && <p role="status" className="og-notice og-detail__state"><Icon name="info" /><span>Món này đã hết hàng. Bạn vẫn xem được thông tin và nhắn người bán.</span></p>}
        {product.sellerSuspended && <p role="status" className="og-notice og-notice--warning og-detail__state"><Icon name="info" /><span>Người bán đang tạm ngưng bán để xác thực lại danh tính. Bạn chưa thể mua hoặc thêm món này vào giỏ lúc này.</span></p>}

        {!agreedPrice && (
          <OfferPanel key={product.productId} price={product.listedPrice} disabled={cannotBuy} onSend={(offerPrice) => withLogin('gửi đề nghị giá', () => openChat({ productId: product.productId, offer: true, offerPrice }))} />
        )}

        {!cannotBuy && (
          <div className="og-detail__quantity">
            {!agreedPrice && available > 1 && <QuantityStepper itemLabel={product.title} value={quantity} max={available} onChange={setQuantity} />}
            <span>{available > 1 ? `Còn ${formatNumber(available)} món` : 'Chỉ còn 1 món'}</span>
          </div>
        )}

        <div className="og-detail__buy">
          <Button variant="gold" className="og-detail__add" title="Thêm vào giỏ" disabled={cannotBuy} isLoading={adding} onClick={addItem}>{!adding && <Icon name="cart" />}<b>Thêm vào giỏ</b></Button>
          <Button variant="outline" className="og-detail__icon og-detail__icon--chat" aria-label="Nhắn người bán" title="Nhắn người bán" onClick={() => withLogin('nhắn người bán', () => openChat({ productId: product.productId }))}><Icon name="message" /></Button>
          <ShareButton title={product.title} />
          <Button className="og-detail__now" disabled={cannotBuy} onClick={buyNow}>Mua ngay</Button>
        </div>

        {mutationError && (
          <div role="alert" data-testid="add-to-cart-error" className="og-notice og-notice--danger og-detail__cart">
            <Icon name="alert" /><p>{mutationError}</p>
            {canRetryMutation && <Button variant="outline" size="sm" disabled={adding} onClick={() => void runCart(retryLastMutation)}>Thử lại thao tác thêm giỏ</Button>}
            <Link to="/marketplace" className="og-button og-button--outline og-button--sm">Tìm mặt hàng khác</Link>
          </div>
        )}
        {added && !mutationError && (
          <div role="status" data-testid="add-to-cart-success" className="og-notice og-notice--success og-detail__cart">
            <Icon name="check" /><p>{added}</p><Link to="/cart" className="og-button og-button--outline og-button--sm">Xem giỏ hàng</Link>
          </div>
        )}

        <p className="og-notice og-notice--success og-detail__safe"><Icon name="tick" size={18} /><span>Tiền được giữ tại O.G Shop đến khi bạn kiểm tra hàng xong, tối đa 3 ngày.</span></p>

        <section className="og-panel og-detail__seller" aria-label="Người bán">
          <Link to={`/sellers/${sellerId}`} className="og-detail__seller-name" aria-label={`Cửa hàng của ${sellerName}`}>
            {seller?.avatarUrl ? <img src={resolveReturnMediaUrl(seller.avatarUrl)} alt="" /> : <span aria-hidden="true">{sellerName.trim().charAt(0).toUpperCase()}</span>}
            <div><strong>{sellerName}</strong>{verified && <small><Icon name="shield" size={16} />Đã xác minh danh tính</small>}</div>
          </Link>
          {seller && (
            <dl>
              <div><dt>{seller.stats.averageRating === null ? 'chưa có đánh giá' : `điểm, ${formatNumber(seller.stats.totalReviews)} đánh giá`}</dt><dd>{seller.stats.averageRating?.toFixed(1) ?? '0'}</dd></div>
              <div><dt>giao dịch xong</dt><dd>{formatNumber(seller.stats.completedTransactionsCount)}</dd></div>
              <div><dt>món đang bán</dt><dd>{formatNumber(seller.stats.activeProductsCount)}</dd></div>
            </dl>
          )}
          <Link to={`/sellers/${sellerId}`} className="og-button og-button--outline">Xem cửa hàng</Link>
        </section>
      </div>

      {loginFor && (
        <Modal
          title="Đăng nhập để tiếp tục"
          onClose={() => setLoginFor(null)}
          footer={<><Button variant="outline" onClick={() => goTo('/register')}>Đăng ký</Button><Button onClick={() => goTo('/login')}>Đăng nhập</Button></>}
        >
          <p>Bạn cần tài khoản để {loginFor}. Đăng nhập xong, bạn sẽ quay lại đúng món này.</p>
        </Modal>
      )}
    </article>
  );
}
