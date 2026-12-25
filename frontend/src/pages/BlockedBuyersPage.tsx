import { useEffect, useState, useLayoutEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../features/auth';
import { Alert, Button } from '../shared/components';
import { Icon } from '../shared/components/Icon/Icon';
import { ConfirmDialog } from '../shared/components/Dialog/ConfirmDialog';
import { blockScopeLabels, chatApi, type BlockScope, type BlockedBuyer } from '../features/chat-offer/chatApi';
import '../features/chat-offer/chat.css';

const SCOPE_OPTIONS: { value: BlockScope; title: string; description: string }[] = [
  { value: 'CHAT', title: 'Chặn tin nhắn', description: 'Hai bên không nhắn tin mới, vẫn xem và mua hàng được.' },
  { value: 'PURCHASE', title: 'Chặn mua hàng', description: 'Hai bên không thấy món đồ của nhau, không trả giá hay đặt mua.' },
  { value: 'ALL', title: 'Chặn cả hai', description: 'Dừng mọi trao đổi mới giữa hai bên.' },
];

export function BlockedBuyersPage() {
  const { user } = useAuth();
  const owner = user?.userId ?? 0;
  const isCustomer = Boolean(
    user &&
      (user.roles.includes('BUYER') || user.roles.includes('SELLER')) &&
      !user.roles.includes('KTV') &&
      !user.roles.includes('ADMIN')
  );
  const [data, setData] = useState<{ owner: number; items: BlockedBuyer[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{ userId: number; name: string }[]>([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const actor = useRef(owner);
  useLayoutEffect(() => { actor.current = owner; }, [owner]);
  const [searched, setSearched] = useState(false);
  const [decision, setDecision] = useState<{ id: number; name: string; blocked: boolean; editing?: boolean } | null>(null);
  const [scope, setScope] = useState<BlockScope>('ALL');
  const [reason, setReason] = useState('');

  useEffect(() => {
    let ignore = false;
    setData(null);
    setResults([]);
    setError(null);
    setDecision(null);
    setSearched(false);
    setSearching(false);
    setBusy(false);
    setNotice(null);
    setQuery('');
    if (!isCustomer) {
      setLoading(false);
      return () => { ignore = true; };
    }
    setLoading(true);
    chatApi.blocks()
      .then(items => { if (!ignore) setData({ owner, items }); })
      .catch((e: unknown) => { if (!ignore) setError(e instanceof Error ? e.message : 'Chưa tải được danh sách chặn.'); })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [owner, isCustomer]);

  const search = async () => {
    if (searching || query.trim().length < 2) return;
    setSearching(true);
    setError(null);
    try {
      const found = await chatApi.searchBuyers(query.trim());
      if (actor.current !== owner) return;
      setResults(found);
      setSearched(true);
    } catch (e: unknown) {
      if (actor.current !== owner) return;
      setError(e instanceof Error ? e.message : 'Chưa tìm được người dùng.');
    } finally {
      if (actor.current === owner) setSearching(false);
    }
  };

  const commit = async () => {
    if (!decision || busy) return;
    setBusy(true);
    setError(null);
    try {
      const items = await chatApi.block(decision.id, decision.blocked, reason.trim() || undefined, scope);
      if (actor.current !== owner) return;
      setData({ owner, items });
      setNotice(
        decision.blocked
          ? `Đã cập nhật mức chặn (${blockScopeLabels[scope]}). Đơn đang có vẫn tiếp tục như bình thường.`
          : 'Đã bỏ chặn tài khoản này.'
      );
      setDecision(null);
      setReason('');
    } catch (e: unknown) {
      if (actor.current !== owner) return;
      setError(e instanceof Error ? e.message : 'Chưa cập nhật được quan hệ chặn.');
    } finally {
      if (actor.current === owner) setBusy(false);
    }
  };

  const items = data?.owner === owner ? data.items : [];
  if (!isCustomer) {
    return (
      <section className="og-blocks-page">
        <Alert type="warning">Chỉ tài khoản Người mua hoặc Người bán có quyền quản lý danh sách chặn cá nhân.</Alert>
        <Link to="/messages">Về tin nhắn</Link>
      </section>
    );
  }

  return (
    <>
      <div className="og-page-head"><h1 className="og-title-l">Danh sách chặn</h1></div>
      {notice && <div role="status"><Alert type="success">{notice}</Alert></div>}
      {error && <div role="alert"><Alert type="danger">{error}</Alert></div>}

      <section className="og-panel og-return">
        <form className="og-find" onSubmit={e => { e.preventDefault(); void search(); }}>
          <input
            className="og-input"
            aria-label="Tìm người dùng theo tên hoặc mã"
            placeholder="Tên hoặc mã người dùng"
            value={query}
            maxLength={100}
            onChange={e => setQuery(e.target.value)}
          />
          <Button type="submit" variant="outline" disabled={query.trim().length < 2} isLoading={searching}>Tìm người dùng</Button>
        </form>
        {searched && !searching && !results.length && <p role="status" className="og-muted">Không có người dùng phù hợp.</p>}
        {results.length > 0 && (
          <ul className="og-rows">
            {results.map(person => {
              const existing = items.find(item => item.buyerId === person.userId);
              return (
                <li key={person.userId}>
                  <div className="og-rows__text"><strong>{person.name}</strong><small>#{person.userId}</small></div>
                  <Button
                    type="button" variant="outline" size="sm" disabled={busy}
                    onClick={() => {
                      setDecision({ id: person.userId, name: person.name, blocked: true, editing: Boolean(existing) });
                      setScope(existing?.blockScope ?? 'ALL');
                      setReason(existing?.reason ?? '');
                    }}
                  >
                    {existing ? 'Đổi mức chặn' : 'Chặn'}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {loading ? (
        <div className="og-loading" role="status"><div className="og-spinner" /><p>Đang tải danh sách…</p></div>
      ) : !items.length ? (
        <div className="og-empty"><Icon name="ban" size={32} /><h2 className="og-title-s">Bạn chưa chặn ai</h2></div>
      ) : (
        <section className="og-panel og-return">
          <h2 className="og-title-s">{items.length} tài khoản đang bị chặn</h2>
          <ul className="og-rows">
            {items.map(item => {
              const currentScope: BlockScope = item.blockScope ?? 'ALL';
              return (
                <li key={item.buyerId}>
                  <div className="og-rows__text">
                    <strong>{item.name}</strong>
                    {item.reason && <span>{item.reason}</span>}
                    <small>{blockScopeLabels[currentScope]}, từ {new Date(item.blockedAt).toLocaleDateString('vi-VN')}</small>
                  </div>
                  <div className="og-rows__actions">
                    <Button
                      type="button" variant="outline" size="sm" disabled={busy}
                      onClick={() => {
                        setDecision({ id: item.buyerId, name: item.name, blocked: true, editing: true });
                        setScope(currentScope);
                        setReason(item.reason ?? '');
                      }}
                    >
                      Đổi mức chặn
                    </Button>
                    <Button
                      type="button" variant="ghost" size="sm" disabled={busy}
                      onClick={() => {
                        setDecision({ id: item.buyerId, name: item.name, blocked: false });
                        setReason('');
                      }}
                    >
                      Bỏ chặn
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <ConfirmDialog
        isOpen={decision !== null}
        title={decision?.blocked ? (decision.editing ? 'Cập nhật mức chặn tài khoản' : 'Xác nhận chặn tài khoản') : 'Xác nhận bỏ chặn'}
        message={
          <>
            <p><strong>{decision?.name}</strong></p>
            {decision?.blocked ? (
              <>
                <div className="og-block-scope-options" role="radiogroup" aria-label="Chọn mức chặn">
                  {SCOPE_OPTIONS.map(opt => (
                    <label key={opt.value} className={'og-block-scope-option' + (scope === opt.value ? ' og-block-scope-option--active' : '')}>
                      <input
                        type="radio"
                        name="block-scope"
                        value={opt.value}
                        checked={scope === opt.value}
                        disabled={busy}
                        onChange={() => setScope(opt.value)}
                      />
                      <span>
                        <strong>{opt.title}</strong>
                        <small>{opt.description}</small>
                      </span>
                    </label>
                  ))}
                </div>
                <label className="og-block-reason-label">
                  Ghi chú cho riêng bạn
                  <textarea
                    className="og-input"
                    maxLength={500}
                    rows={2}
                    value={reason}
                    onChange={e => setReason(e.target.value)}
                    disabled={busy}
                  />
                </label>
              </>
            ) : (
              <p>Cho phép tương tác mới trở lại nếu bên kia không còn chặn bạn.</p>
            )}
            {error && <Alert type="danger">{error}</Alert>}
          </>
        }
        isLoading={busy}
        confirmText={decision?.blocked ? (decision.editing ? 'Lưu mức chặn' : 'Xác nhận chặn') : 'Bỏ chặn'}
        onConfirm={() => void commit()}
        onCancel={() => { if (!busy) setDecision(null); }}
      />
    </>
  );
}
