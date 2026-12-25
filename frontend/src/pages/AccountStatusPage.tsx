import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../features/auth';
import { Alert, Badge, Button, PriceTag } from '../shared/components';
import { formatVnd } from '../shared/utils/currency';
import { caseStateLabel, orderStatusLabel } from '../features/management/escrowLabels';
import { accountApi, accountStatusLabels, scopeLabels, type AccountDetail } from '../features/account-management/accountApi';
import { AccountHistoryView } from '../features/account-management/AccountHistoryView';
import { CaseResponsePanel } from '../features/account-management/CaseResponsePanel';
import '../features/account-management/accounts.css';
const when = (value: string) => new Date(value).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

export function AccountStatusPage() {
  const { user } = useAuth();
  const [data, setData] = useState<AccountDetail | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState<string | null>(null), [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let ignore = false; setLoading(true); setError(null); setData(null);
    accountApi.self().then(value => { if (!ignore) setData(value); }).catch((e: unknown) => { if (!ignore) setError(e instanceof Error ? e.message : 'Chưa tải được tình trạng tài khoản.'); }).finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [user?.userId, refresh]);
  const openOrders = data?.orders.filter(o => o.open) ?? [];
  const u = data?.user;
  return <>
    <div className="og-page-head">
      <h1 className="og-title-l">Uy tín và tài khoản</h1>
      <div className="og-page-head__actions"><Button type="button" variant="ghost" disabled={loading} onClick={() => setRefresh(n => n + 1)}>Làm mới</Button></div>
    </div>
    {loading && <div className="og-loading" role="status"><div className="og-spinner" /><p>Đang tải tình trạng tài khoản…</p></div>}
    {error && <div role="alert"><Alert type="danger">{error}</Alert></div>}
    {!loading && !error && data && u && <>
      <section className="og-wallet-banner" aria-label="Điểm uy tín">
        <PriceTag size="lg">{u.reputation}/100 điểm</PriceTag>
        <p>{u.reputation < 80 ? 'Uy tín dưới 80, kỹ thuật viên sẽ xem xét tài khoản.' : u.reputation < 90 ? 'Uy tín dưới 90, giao dịch cẩn thận để điểm tăng lại.' : 'Giao dịch đúng hẹn và nhận đánh giá tốt để giữ điểm.'}</p>
        <Badge variant={u.status === 'ACTIVE' ? 'success' : 'warning'}>{accountStatusLabels[u.status] || u.status}</Badge>
      </section>
      {data.reason && u.status !== 'ACTIVE' && <Alert type="warning">{data.reason}{data.expiresAt && ` Áp dụng tới ${when(data.expiresAt)}.`}</Alert>}

      <section className="og-panel og-return">
        <h2 className="og-title-s">Thay đổi điểm</h2>
        {data.reputation.events.length ? <ul className="og-rows">{data.reputation.events.map(e => <li key={e.id}>
          <div className="og-rows__text"><strong>{e.reason}</strong><small>{e.source === 'REVIEW' ? 'Đánh giá' : 'Quyết định của kỹ thuật viên'}, {when(e.createdAt)}</small></div>
          <span className={`og-money${e.pointsDelta > 0 ? ' is-plus' : ''}`}>{e.pointsDelta > 0 ? '+' : ''}{e.pointsDelta} điểm</span>
        </li>)}</ul> : <p className="og-muted">Chưa có thay đổi, bạn bắt đầu với 100 điểm.</p>}
      </section>

      <section className="og-panel og-return">
        <h2 className="og-title-s">Hạn chế đang có</h2>
        {data.restrictions.length ? <ul className="og-rows">{data.restrictions.map(r => {
          const active = !r.closedAt && (!r.expiresAt || Date.parse(r.expiresAt) > Date.parse(data.serverTime));
          return <li key={r.id}>
            <div className="og-rows__text"><strong>{scopeLabels[r.scope] || r.scope}</strong><span>{r.reason}</span><small>Từ {when(r.openedAt)}{r.expiresAt ? ` tới ${when(r.expiresAt)}` : ', không thời hạn'}</small></div>
            <Badge variant={active ? 'warning' : 'neutral'}>{r.closedAt ? 'Đã gỡ' : active ? 'Đang áp dụng' : 'Đã hết hạn'}</Badge>
          </li>;
        })}</ul> : <p className="og-muted">Tài khoản không bị hạn chế chức năng nào.</p>}
      </section>

      {openOrders.length > 0 && <section className="og-panel og-return">
        <h2 className="og-title-s">Đơn đang mở</h2>
        <ul className="og-rows">{openOrders.map(o => <li key={o.orderId}>
          <div className="og-rows__text"><strong><Link className="og-link-button" to={`${o.role === 'SELLER' ? '/seller/orders' : '/orders'}/${o.orderId}`}>Đơn #{o.orderId}</Link></strong><small>{o.role === 'SELLER' ? 'Bạn bán' : 'Bạn mua'}, {orderStatusLabel(o.status)}</small></div>
          <span className="og-money">{formatVnd(o.total)}</span>
        </li>)}</ul>
      </section>}

      {data.cases.length > 0 && <section className="og-panel og-return">
        <h2 className="og-title-s">Hồ sơ</h2>
        <ul className="og-rows">{data.cases.map(c => <li key={c.caseId}><div className="og-rows__text"><strong>Hồ sơ #{c.caseId}</strong><span>{c.summary}</span>{c.responseDeadline && <small>Trả lời trước {when(c.responseDeadline)}</small>}</div><Badge variant="neutral">{caseStateLabel(c.state)}</Badge></li>)}</ul>
      </section>}
      {data.cases.map(c => <article className="og-panel" key={c.caseId}><CaseResponsePanel caseInfo={c} userId={u.userId} /></article>)}
      <article className="og-panel"><AccountHistoryView key={`${u.userId}:${u.version}`} userId={null} /></article>
    </>}
  </>;
}
