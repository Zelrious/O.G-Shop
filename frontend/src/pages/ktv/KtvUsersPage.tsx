import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Badge, Button, DetailPanel, EmptyState, PageHeader, Pagination, QueueItem, QueueLayout, QueuePanel, Select,
} from '../../shared/components';
import { accountApi, accountStatusLabels, type AccountAction, type AccountDetail, type AccountPage } from '../../features/account-management/accountApi';
import { AccountDetailView } from '../../features/account-management/AccountDetailView';
import { AccountHistoryView } from '../../features/account-management/AccountHistoryView';
import { AccountCommandDialog } from '../../features/account-management/AccountCommandDialog';

const NO_FILTER = { query: '', status: 'ALL', role: 'ALL' };

export function KtvUsersPage() {
  const [params, setParams] = useSearchParams();
  const requestedId = Number(params.get('userId')) || null;
  const [draft, setDraft] = useState(NO_FILTER);
  const [filter, setFilter] = useState(NO_FILTER);
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<AccountPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<AccountDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [action, setAction] = useState<AccountAction | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const targetId = requestedId ?? data?.items[0]?.userId;
  const shownDetail = detail?.user.userId === targetId ? detail : null;

  useEffect(() => {
    let ignore = false;
    setLoading(true);
    setError(null);
    accountApi.list(filter.query, filter.status, filter.role, page)
      .then((value) => { if (!ignore) setData(value); })
      .catch((e: unknown) => {
        if (ignore) return;
        setData(null);
        setError(e instanceof Error ? e.message : 'Chưa tải được danh sách.');
      })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [filter, page, refresh]);

  useEffect(() => {
    setAction(null);
    setDetailError(null);
    if (!targetId) return;
    let ignore = false;
    setDetailLoading(true);
    accountApi.detail(targetId)
      .then((value) => { if (!ignore) setDetail(value); })
      .catch((e: unknown) => {
        if (ignore) return;
        setDetail(null);
        setDetailError(e instanceof Error ? e.message : 'Chưa tải được hồ sơ.');
      })
      .finally(() => { if (!ignore) setDetailLoading(false); });
    return () => { ignore = true; };
  }, [targetId, refresh]);

  const reload = () => setRefresh((n) => n + 1);
  const user = shownDetail?.user;

  return (
    <section className="og-cx-page" aria-label="Quản lý người dùng">
      <PageHeader title="Quản lý người dùng" description="Đối chiếu lịch sử, điểm uy tín và nghĩa vụ đang mở trước khi quyết định biện pháp." actions={<Button variant="outline" onClick={reload} disabled={loading}>Làm mới dữ liệu</Button>} />
      {success && <div role="status"><Alert type="success">{success}</Alert></div>}
      <form
        className="og-cx-filters"
        onSubmit={(event) => {
          event.preventDefault();
          setFilter(draft);
          setPage(0);
          setParams({});
          setSuccess(null);
        }}
      >
        <input type="search" className="og-input" aria-label="Tìm tài khoản" maxLength={100} placeholder="Tên, email hoặc số điện thoại" value={draft.query} onChange={(event) => setDraft({ ...draft, query: event.target.value })} />
        <Select hideLabel label="Trạng thái" value={draft.status} onChange={(status) => setDraft({ ...draft, status })} options={[{ value: 'ALL', label: 'Tất cả trạng thái' }, ...Object.entries(accountStatusLabels).map(([value, label]) => ({ value, label }))]} />
        <Select hideLabel label="Vai trò" value={draft.role} onChange={(role) => setDraft({ ...draft, role })} options={[{ value: 'ALL', label: 'Người mua và Người bán' }, { value: 'BUYER', label: 'Người mua' }, { value: 'SELLER', label: 'Người bán' }]} />
        <Button type="submit" disabled={loading}>Áp dụng bộ lọc</Button>
      </form>
      {error && <Alert type="danger">{error} <Button variant="outline" size="sm" onClick={reload}>Thử lại danh sách</Button></Alert>}

      <QueueLayout
        queue={
          <QueuePanel
            label="Danh sách tài khoản"
            title={`${data?.totalElements ?? 0} tài khoản`}
            meta="Điểm uy tín"
            footer={data && data.totalElements > data.size && <Pagination total={data.totalElements} page={page} totalPages={Math.ceil(data.totalElements / data.size)} disabled={loading} onPage={setPage} />}
          >
            {data?.items.length ? (
              <ul aria-busy={loading}>
                {data.items.map((item) => (
                  <QueueItem
                    key={item.userId}
                    label={`Xem tài khoản ${item.fullName} #${item.userId}, uy tín ${item.reputation} trên 100`}
                    title={item.fullName}
                    time={String(item.reputation)}
                    description={item.email}
                    extra={`${accountStatusLabels[item.status] || item.status}${item.activeRestrictions ? ` · ${item.activeRestrictions} hạn chế` : ''}`}
                    icon={item.fullName.slice(0, 1).toUpperCase()}
                    selected={item.userId === targetId}
                    onSelect={() => { setParams({ userId: String(item.userId) }); setSuccess(null); }}
                  />
                ))}
              </ul>
            ) : loading ? <p className="og-cx-empty" role="status">Đang tải tài khoản…</p>
              : !error && <EmptyState title="Không có tài khoản phù hợp" description="Thử thay bộ lọc hoặc từ khóa." />}
          </QueuePanel>
        }
        detail={
          <DetailPanel
            label="Hồ sơ tài khoản được chọn"
            busy={detailLoading}
            title={user?.fullName ?? (detailLoading ? 'Đang tải hồ sơ…' : 'Chọn tài khoản để xem hồ sơ')}
            badges={user && <><Badge variant={user.status === 'ACTIVE' ? 'success' : 'danger'}>{accountStatusLabels[user.status] || user.status}</Badge>{user.activeRestrictions > 0 && <Badge variant="warning">{user.activeRestrictions} hạn chế</Badge>}</>}
            meta={user ? [`#${user.userId}`, user.roles.includes('SELLER') ? 'Người bán' : 'Người mua', user.email, user.phoneNumber].filter(Boolean).join(' · ') : 'Hạn chế, uy tín và nghĩa vụ sẽ hiển thị ở đây.'}
            aside={shownDetail && <Button onClick={() => setAction(shownDetail.allowedActions[0])} disabled={detailLoading || !shownDetail.allowedActions.length}>Quyết định biện pháp</Button>}
          >
            {detailError && <div className="og-cx-detail__body"><Alert type="danger">{detailError} <Button variant="outline" size="sm" onClick={reload}>Thử lại hồ sơ</Button></Alert></div>}
            {shownDetail && (
              <>
                <AccountDetailView detail={shownDetail} hideIdentity />
                <AccountHistoryView key={`${shownDetail.user.userId}:${shownDetail.user.version}`} userId={shownDetail.user.userId} />
              </>
            )}
          </DetailPanel>
        }
      />
      {shownDetail && action && <AccountCommandDialog detail={shownDetail} initialAction={action} onClose={() => setAction(null)} onDone={(message) => { setAction(null); setSuccess(message); reload(); }} />}
    </section>
  );
}
