import { useCallback, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Icon } from '../../shared/components/Icon/Icon';
import { Alert } from '../../shared/components/Alert/Alert';
import { Button } from '../../shared/components/Button/Button';
import { PriceTag } from '../../shared/components/PriceTag/PriceTag';
import { formatNumber, formatVnd } from '../../shared/utils/currency';
import { benefit, dateTime, voucherApi, type Campaign, type Grant } from './voucherApi';
import { useVoucherData, useVoucherClock } from './useVoucherData';
import './wallet.css';

const TABS = [['AVAILABLE', 'Dùng được'], ['REDEEMED', 'Đã dùng'], ['EXPIRED', 'Hết hạn'], ['REVOKED', 'Đã thu hồi']];

export function VoucherWallet() {
  const now = useVoucherClock();
  const data = useVoucherData(useCallback(() => voucherApi.wallet(), []));
  const [tab, setTab] = useState('AVAILABLE');
  const [busy, setBusy] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);
  const commands = useRef(new Map<number, string>());
  const [params] = useSearchParams();
  const product = params.get('productId'), offer = params.get('offerId'), initialCode = params.get('voucherCode');
  const returnTo = params.get('returnTo');
  const buildBack = (code?: string) => {
    if (returnTo) {
      if (!code) return returnTo;
      const sep = returnTo.includes('?') ? '&' : '?';
      return `${returnTo}${sep}voucherCode=${encodeURIComponent(code)}`;
    }
    if (product && /^\d+$/.test(product)) {
      const base = `/checkout?productId=${product}${offer && /^\d+$/.test(offer) ? `&offerId=${offer}` : ''}`;
      const effectiveCode = code || initialCode;
      return effectiveCode ? `${base}&voucherCode=${encodeURIComponent(effectiveCode)}` : base;
    }
    return '/marketplace';
  };
  const back = buildBack(initialCode || undefined);
  async function claim(c: Campaign) {
    const key = commands.current.get(c.id) ?? crypto.randomUUID(); commands.current.set(c.id, key);
    setBusy(c.id); setFeedback(null);
    try { await voucherApi.claim(c, key); setFeedback({ type: 'success', text: `Đã nhận ${c.code}. Voucher đã có trong ví.` }); data.reload(); }
    catch (e) { setFeedback({ type: 'danger', text: e instanceof Error ? e.message : 'Chưa nhận được voucher.' }); }
    finally { setBusy(null); }
  }

  const stateOf = (g: Grant) => g.state === 'AVAILABLE' && new Date(g.expiresAt).getTime() <= now ? 'EXPIRED' : g.state;
  const grants = data.data?.grants.filter(g => stateOf(g) === tab) ?? [];

  return <>
    <div className="og-page-head">
      <h1 className="og-title-l">Voucher và xu</h1>
      {(product || returnTo) && <Link className="og-button og-button--outline" to={back}>Trở lại thanh toán</Link>}
    </div>
    {data.loading && !data.data && <div className="og-loading" role="status"><div className="og-spinner" /><p>Đang tải ví voucher…</p></div>}
    {data.error && <Alert type="danger">{data.error} <Button type="button" variant="outline" size="sm" onClick={data.reload}>Thử lại</Button></Alert>}
    {feedback && <Alert type={feedback.type} role={feedback.type === 'success' ? 'status' : 'alert'}>{feedback.text}</Alert>}
    {data.data && <>
      <section className="og-wallet-banner" aria-label="Số xu đang có">
        <PriceTag size="lg">{formatNumber(data.data.points)} xu</PriceTag>
        <p>1 xu bằng 1 VNĐ khi đặt hàng. Mỗi đánh giá sau khi mua được 500 xu.</p>
      </section>

      <section className="og-return">
        <h2 className="og-title-s">Voucher nhận được</h2>
        {data.data.receivable.length ? <div className="og-tickets">
          {data.data.receivable.map(c => <Ticket key={c.id} campaign={c} until={`Nhận tới ${dateTime(c.endTime)}, còn ${formatNumber(c.quantity - c.issued)} lượt`}>
            <Button type="button" size="sm" disabled={busy !== null} isLoading={busy === c.id} onClick={() => void claim(c)}>Nhận voucher</Button>
          </Ticket>)}
        </div> : <p className="og-muted">Hiện chưa có chương trình mới để nhận.</p>}
      </section>

      <section className="og-return">
        <h2 className="og-title-s">Voucher của bạn</h2>
        <div className="og-tabs" role="group" aria-label="Lọc voucher trong ví">{TABS.map(([id, label]) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}</div>
        {grants.length ? <div className="og-tickets">
          {grants.map(g => <Ticket key={g.id} campaign={g.campaign} until={`Hạn dùng ${dateTime(g.expiresAt)}`} off={tab !== 'AVAILABLE'}>
            {tab === 'AVAILABLE' && <Link className="og-button og-button--outline og-button--sm" to={buildBack(g.campaign.code)}>Dùng ngay</Link>}
          </Ticket>)}
        </div> : <div className="og-empty"><Icon name="tag" size={32} /><p>Chưa có voucher trong mục này.</p></div>}
      </section>

      <section className="og-panel og-return">
        <h2 className="og-title-s">Lịch sử xu</h2>
        {data.data.pointsHistory.length ? <ul className="og-rows">{data.data.pointsHistory.map((p, i) => <li key={i}>
          <div className="og-rows__text"><strong>{p.reason || (p.delta > 0 ? 'Cộng xu' : 'Dùng xu')}</strong><small>{dateTime(p.createdAt)}</small></div>
          <span className={`og-money${p.delta > 0 ? ' is-plus' : ''}`}>{p.delta > 0 ? '+' : ''}{formatNumber(p.delta)} xu</span>
        </li>)}</ul> : <p className="og-muted">Chưa có giao dịch xu.</p>}
      </section>
    </>}
  </>;
}

function Ticket({ campaign, until, off, children }: { campaign: Campaign; until: string; off?: boolean; children?: React.ReactNode }) {
  return <article className={`og-ticket${off ? ' is-off' : ''}`}>
    <h3 className="og-ticket__value">{benefit(campaign, formatVnd)}</h3>
    <div className="og-ticket__body">
      <strong>{campaign.title}</strong>
      <span className="og-ticket__code">{campaign.code}</span>
      <p>Đơn từ {formatVnd(campaign.minOrderAmount)}{campaign.scope === 'PRODUCTS' && `, cho món ${campaign.productIds.map(id => `#${id}`).join(', ')}`}</p>
      <p>{until}</p>
      {children}
    </div>
  </article>;
}
