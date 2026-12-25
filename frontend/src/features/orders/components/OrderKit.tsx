import { useEffect, useState, type ReactNode } from 'react';
import { Badge } from '../../../shared/components/Badge/Badge';
import { Button } from '../../../shared/components/Button/Button';
import { ConfirmDialog } from '../../../shared/components/Dialog/ConfirmDialog';
import { Icon } from '../../../shared/components/Icon/Icon';
import { PriceTag } from '../../../shared/components/PriceTag/PriceTag';
import { Rating } from '../../../shared/components/Rating/Rating';
import { Select } from '../../../shared/components/Select/Select';
import { formatVnd } from '../../../shared/utils/currency';
import type { OrderReview } from '../../disputes/types';
import { orderStatusLabel, orderStatusVariant } from '../orderStatus';
import type { OrderTimelineStep } from '../orderTimeline';
import type { OrderSummary } from '../types';
import '../../../pages/storefront.css';
import '../../../shared/layout/side-shell.css';
import './orders.css';

/** "24/12, 10:20" – kèm năm khi khác năm nay. */
export function shortTime(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  const two = (value: number) => String(value).padStart(2, '0');
  const year = date.getFullYear() === new Date().getFullYear() ? '' : `/${date.getFullYear()}`;
  return `${two(date.getDate())}/${two(date.getMonth() + 1)}${year}, ${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** Thời gian còn lại tới hạn, ví dụ "2 ngày 21 giờ"; null khi đã qua hạn. */
export function timeLeft(iso: string | null | undefined, now: number): string | null {
  const minutes = iso ? Math.floor((new Date(iso).getTime() - now) / 60000) : -1;
  if (minutes < 0) return null;
  const days = Math.floor(minutes / 1440), hours = Math.floor((minutes % 1440) / 60);
  if (days) return hours ? `${days} ngày ${hours} giờ` : `${days} ngày`;
  if (hours) return minutes % 60 ? `${hours} giờ ${minutes % 60} phút` : `${hours} giờ`;
  return `${Math.max(1, minutes)} phút`;
}

/** Đồng hồ cập nhật mỗi nửa phút cho các dòng đếm ngược. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

export function OrderTabs({ label, tabs, value, onChange }: { label: string; tabs: { id: string; label: string }[]; value: string; onChange: (id: string) => void }) {
  return (
    <div className="og-tabs" role="group" aria-label={label}>
      {tabs.map((tab) => <button key={tab.id} type="button" aria-pressed={tab.id === value} onClick={() => onChange(tab.id)}>{tab.label}</button>)}
    </div>
  );
}

export function OrderItem({ title, photo, meta, amount }: { title: ReactNode; photo?: string | null; meta: ReactNode; amount: number }) {
  return (
    <div className="og-order-item">
      {photo ? <img className="og-order-item__photo" src={photo} alt="" /> : <span className="og-order-item__photo"><Icon name="image" size={24} /></span>}
      <div className="og-order-item__text"><strong>{title}</strong><span>{meta}</span></div>
      <span className="og-money">{formatVnd(amount)}</span>
    </div>
  );
}

export function OrderCard({ order, partnerIcon, hint, actions }: { order: OrderSummary; partnerIcon: 'store' | 'user'; hint?: ReactNode; actions: ReactNode }) {
  return (
    <article className="og-panel og-order-card" aria-label={`Đơn #${order.orderId}`}>
      <div className="og-order-card__head">
        <span className="og-order-card__who"><Icon name={partnerIcon} size={18} />{order.partnerName}</span>
        <Badge variant={orderStatusVariant(order.status)}>{orderStatusLabel(order.status)}</Badge>
      </div>
      <OrderItem title={order.productTitle} photo={order.productThumbnail} meta={`#${order.orderId}, ${order.quantity} món, đặt ${shortTime(order.createdAt)}`} amount={order.totalAmount} />
      <div className="og-order-card__foot">{hint && <span>{hint}</span>}<div className="og-order-card__actions">{actions}</div></div>
    </article>
  );
}

export function OrderPager({ page, totalPages, total, unit, loading, onPage }: { page: number; totalPages: number; total: number; unit: string; loading: boolean; onPage: (page: number) => void }) {
  if (totalPages <= 0) return null;
  return (
    <nav className="og-order-pager" aria-label="Phân trang">
      <span>Trang {page + 1} / {totalPages} (Tổng {total} {unit})</span>
      <div>
        <Button type="button" variant="outline" size="sm" disabled={page <= 0 || loading} onClick={() => onPage(page - 1)}>Trước</Button>
        <Button type="button" variant="outline" size="sm" disabled={page >= totalPages - 1 || loading} onClick={() => onPage(page + 1)}>Sau</Button>
      </div>
    </nav>
  );
}

const CANCEL_REASONS = ['Tôi đổi ý, không muốn mua nữa', 'Tôi muốn thay đổi địa chỉ nhận hàng', 'Tôi tìm thấy sản phẩm khác giá tốt hơn', 'Người bán không phản hồi trao đổi', 'Lý do khác'];

/** Hộp thoại hủy đơn của người mua. */
export function CancelOrderDialog({ orderId, status, busy, error, onConfirm, onClose }: { orderId: number; status: string; busy: boolean; error: string | null; onConfirm: (reason: string) => void; onClose: () => void }) {
  const [reason, setReason] = useState(CANCEL_REASONS[0]);
  return (
    <ConfirmDialog
      isOpen
      variant="danger"
      title={`Hủy đơn #${orderId}?`}
      message={(
        <div className="og-form">
          <p>
            {status === 'PAYMENT_PENDING' && 'Món sẽ được mở lại cho người mua khác.'}
            {status === 'PAID_HELD' && 'Toàn bộ tiền đã trả được hoàn lại, xu đã dùng về ví.'}
            {status === 'SELLER_CONFIRMED' && 'Người bán đã nhận đơn nhưng chưa giao cho đơn vị vận chuyển. Toàn bộ tiền đã trả được hoàn lại, xu đã dùng về ví.'}
          </p>
          <Select label="Lý do hủy" value={reason} options={CANCEL_REASONS.map((value) => ({ value, label: value }))} onChange={setReason} disabled={busy} />
          <div className="og-notice og-notice--warning"><Icon name="alert" size={18} /><p>Voucher đã dùng cho đơn này không được hoàn lại.</p></div>
          {error && <div className="og-notice og-notice--danger" role="alert"><Icon name="alert" size={18} /><p>{error}</p></div>}
        </div>
      )}
      confirmText="Hủy đơn"
      cancelText="Giữ đơn"
      isLoading={busy}
      onConfirm={() => onConfirm(reason)}
      onCancel={onClose}
    />
  );
}

const MONEY_STEPS = [
  { title: 'Bạn thanh toán', sellerTitle: 'Người mua thanh toán', hint: 'Qua VNPay, trong 1 giờ.' },
  { title: 'O.G Shop giữ tiền', hint: 'Người bán chuẩn bị và gửi hàng.' },
  { title: 'Bạn kiểm tra hàng', sellerTitle: 'Người mua kiểm tra hàng', hint: '3 ngày kể từ khi nhận.' },
  { title: 'Người bán nhận tiền', sellerTitle: 'Bạn nhận tiền', hint: 'Đơn hoàn tất.' },
];
const MONEY_AT: Record<string, number> = { PAYMENT_PENDING: 0, PAID_HELD: 1, SELLER_CONFIRMED: 1, SHIPPED: 1, DELIVERED: 2, DISPUTED: 2, UNDER_REVIEW: 2, COMPLETED: 3 };

/** Tiền của đơn đang ở chặng nào. Đơn đã hủy hoặc đã hoàn tiền không có chặng nên không hiển thị. */
export function MoneySteps({ status, isSeller = false }: { status: string; isSeller?: boolean }) {
  const now = MONEY_AT[status];
  if (now === undefined) return null;
  return (
    <ol className="og-flow__steps" aria-label="Tiền của đơn đang ở đâu">
      {MONEY_STEPS.map((step, index) => {
        const isNow = index === now;
        return (
          <li key={step.title} className={index < now || status === 'COMPLETED' ? 'is-done' : isNow ? 'is-now' : undefined} aria-current={isNow ? 'step' : undefined}>
            {isNow && status !== 'PAYMENT_PENDING' && <PriceTag size="sm" tone={status === 'COMPLETED' ? 'agreed' : 'default'}>Tiền ở đây</PriceTag>}
            <strong>{(isSeller && step.sellerTitle) || step.title}</strong>
            <span className="og-flow__hint">{step.hint}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Các mốc đã qua của đơn, mới nhất ở trên. */
export function OrderHistory({ steps }: { steps: OrderTimelineStep[] }) {
  const done = steps.filter((step) => step.done).reverse();
  return <ol className="og-track">{done.map((step) => <li key={step.key}>{step.label}{step.time && <time dateTime={step.time}>{shortTime(step.time)}</time>}</li>)}</ol>;
}

export function MoneyRow({ label, amount, minus }: { label: string; amount: number; minus?: boolean }) {
  return <div><dt>{label}</dt><dd>{minus && '-'}{formatVnd(amount)}</dd></div>;
}

/** Đánh giá hai chiều của đơn; người xem luôn thấy đánh giá của mình trước. */
export function OrderReviews({ mine, theirs, partner, isTarget, onWrite }: { mine?: OrderReview | null; theirs?: OrderReview | null; partner: string; isTarget: boolean; onWrite: () => void }) {
  return (
    <section id="order-reviews" data-testid="order-reviews-section" className={`og-panel og-order-reviews${isTarget ? ' is-target' : ''}`}>
      <div className="og-panel__head">
        <h2 className="og-title-s">Đánh giá</h2>
        {mine ? <Button type="button" variant="outline" size="sm" onClick={onWrite}>Sửa đánh giá</Button> : <Button type="button" variant="gold" size="sm" onClick={onWrite}><Icon name="star" size={16} />Viết đánh giá, nhận 500 xu</Button>}
      </div>
      {mine && <div className="og-order-review"><div><strong>Bạn đánh giá {partner}</strong><Rating value={mine.rating} /></div>{mine.comment && <p>{mine.comment}</p>}</div>}
      {theirs && <div className="og-order-review"><div><strong>{partner} đánh giá bạn</strong><Rating value={theirs.rating} /></div>{theirs.comment && <p>{theirs.comment}</p>}</div>}
      {!mine && !theirs && <p>Chưa có đánh giá nào cho đơn này.</p>}
    </section>
  );
}
