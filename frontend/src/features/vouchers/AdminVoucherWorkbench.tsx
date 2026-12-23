import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Alert, Badge, Button, DataTable, DateTimePicker, DecisionBar, DetailPanel, EmptyState, Input, LoadingSkeleton, NumberInput, PageHeader, ReasonField, Select, type BadgeVariant,
} from '../../shared/components';
import { formatNumber, formatVnd } from '../../shared/utils/currency';
import { voucherApi, benefit, dateTime, type Campaign, type Save } from './voucherApi';
import { useVoucherClock, useVoucherData } from './useVoucherData';

type Phase = 'ACTIVE' | 'UPCOMING' | 'PAUSED' | 'EXPIRED';
const PHASES: Record<Phase, { label: string; variant: BadgeVariant }> = {
  ACTIVE: { label: 'Đang bật', variant: 'success' },
  UPCOMING: { label: 'Sắp diễn ra', variant: 'info' },
  PAUSED: { label: 'Dừng phát', variant: 'warning' },
  EXPIRED: { label: 'Hết hạn', variant: 'neutral' },
};
const phaseOf = (campaign: Campaign, now: number): Phase => {
  if (new Date(campaign.endTime).getTime() <= now) return 'EXPIRED';
  if (!campaign.active) return 'PAUSED';
  return new Date(campaign.startTime).getTime() > now ? 'UPCOMING' : 'ACTIVE';
};

const toLocal = (iso: string) => {
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const initial = (): Save => ({
  commandId: crypto.randomUUID(), version: 0, code: '', title: '', description: '', voucherType: 'ORDER_DISCOUNT', discountType: 'FIXED_AMOUNT', discountValue: 50000,
  maxDiscountAmount: null, minOrderAmount: 0, scope: 'CHECKOUT', productIds: [], quantity: 100, startTime: new Date(Date.now() - 60_000).toISOString(),
  endTime: new Date(Date.now() + 30 * 86_400_000).toISOString(), active: true, selfClaim: true,
});

function validate(body: Save): string {
  const end = new Date(body.endTime).getTime();
  if (end <= new Date(body.startTime).getTime()) return 'Ngày kết thúc phải sau ngày bắt đầu.';
  if (body.active && end <= Date.now()) return 'Ngày kết thúc phải ở tương lai khi bật chương trình.';
  if (body.discountType === 'PERCENTAGE') {
    if (body.discountValue < 1 || body.discountValue > 100) return 'Giảm theo phần trăm cần giá trị từ 1% đến 100%.';
    if (!body.maxDiscountAmount || body.maxDiscountAmount <= 0) return 'Giảm theo phần trăm cần có mức giảm tối đa lớn hơn 0.';
  } else if (body.discountValue <= 0) return 'Số tiền giảm phải lớn hơn 0.';
  if (body.minOrderAmount < 0) return 'Giá trị đơn tối thiểu không thể âm.';
  if (body.scope === 'PRODUCTS' && body.productIds.length === 0) return 'Nhập ít nhất một mã sản phẩm.';
  if (body.scope === 'PRODUCTS' && body.voucherType === 'SHIPPING_DISCOUNT') return 'Voucher giảm phí vận chuyển chỉ áp dụng cho toàn đơn.';
  return '';
}

function Editor({ campaign, onSaved, onClose }: { campaign: Campaign | null; onSaved: (campaign: Campaign) => void; onClose: () => void }) {
  const [body, setBody] = useState<Save>(() => (campaign ? { ...campaign, commandId: crypto.randomUUID() } : initial()));
  const [products, setProducts] = useState(() => campaign?.productIds.join(', ') ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const panel = useRef<HTMLElement>(null);

  useEffect(() => panel.current?.focus(), []);

  // Mã lệnh đổi theo nội dung: gửi lại y nguyên sau lỗi mạng không tạo trùng.
  const change = (patch: Partial<Save>) => setBody((current) => ({ ...current, ...patch, commandId: crypto.randomUUID() }));
  const changeDate = (key: 'startTime' | 'endTime') => (value: string) => { if (value) change({ [key]: new Date(value).toISOString() }); };

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const problem = validate(body);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      onSaved(await voucherApi.save(campaign?.id ?? null, body));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chưa lưu được chương trình.');
      setBusy(false);
    }
  }

  const percentage = body.discountType === 'PERCENTAGE';
  return (
    <DetailPanel label="Soạn chương trình voucher" title={campaign ? `Chỉnh sửa ${campaign.code}` : 'Tạo chương trình'} meta="Thay đổi chỉ áp dụng cho lần nhận mới" panelRef={panel}>
      <form onSubmit={(event) => void save(event)}>
        <div className="og-cx-detail__body">
          <fieldset className="og-cx-fieldset" disabled={busy}>
            <div className="og-cx-form">
              <Input id="voucher-code" label="Mã voucher" required pattern="[A-Za-z0-9_\-]{3,50}" title="3 đến 50 ký tự: chữ không dấu, số, gạch ngang, gạch dưới" maxLength={50} readOnly={campaign !== null} value={body.code} onChange={(event) => change({ code: event.target.value.toUpperCase() })} />
              <Select label="Loại ưu đãi" disabled={busy} value={body.voucherType} onChange={(value) => change(value === 'SHIPPING_DISCOUNT' ? { voucherType: value, scope: 'CHECKOUT', productIds: [] } : { voucherType: 'ORDER_DISCOUNT' })} options={[{ value: 'ORDER_DISCOUNT', label: 'Giảm tiền hàng' }, { value: 'SHIPPING_DISCOUNT', label: 'Giảm phí vận chuyển' }]} />
              <div className="og-cx-form__full"><Input id="voucher-title" label="Tên chương trình" required maxLength={200} value={body.title} onChange={(event) => change({ title: event.target.value })} /></div>
              <div className="og-cx-form__full"><ReasonField id="voucher-description" label="Mô tả" maxLength={2000} value={body.description || ''} onChange={(description) => change({ description })} /></div>
              <Select label="Cách giảm" disabled={busy} value={body.discountType} onChange={(value) => change({ discountType: value as Save['discountType'] })} options={[{ value: 'FIXED_AMOUNT', label: 'Số tiền cố định' }, { value: 'PERCENTAGE', label: 'Phần trăm' }]} />
              <NumberInput id="voucher-value" label={percentage ? 'Giá trị giảm (%)' : 'Giá trị giảm (VNĐ)'} required min={1} max={percentage ? 100 : undefined} value={String(body.discountValue)} onChange={(value) => change({ discountValue: Number(value) })} />
              <NumberInput id="voucher-max" label="Giảm tối đa (VNĐ)" required={percentage} min={1} value={String(body.maxDiscountAmount ?? '')} onChange={(value) => change({ maxDiscountAmount: value ? Number(value) : null })} />
              <NumberInput id="voucher-min" label="Đơn tối thiểu (VNĐ)" required value={String(body.minOrderAmount)} onChange={(value) => change({ minOrderAmount: Number(value) })} />
              <NumberInput id="voucher-quantity" label="Số lượt phát" required min={1} max={1_000_000} value={String(body.quantity)} onChange={(value) => change({ quantity: Number(value) })} />
              <Select label="Phạm vi" disabled={busy || body.voucherType === 'SHIPPING_DISCOUNT'} value={body.scope} onChange={(value) => change(value === 'CHECKOUT' ? { scope: value, productIds: [] } : { scope: 'PRODUCTS' })} options={[{ value: 'CHECKOUT', label: 'Toàn đơn' }, { value: 'PRODUCTS', label: 'Sản phẩm cụ thể' }]} />
              {body.scope === 'PRODUCTS' && (
                <div className="og-cx-form__full">
                  <Input id="voucher-products" label="Mã sản phẩm, cách nhau bằng dấu phẩy" required pattern="\d+(\s*,\s*\d+)*" title="Ví dụ: 21, 35" helperText="Chỉ nhận sản phẩm đang mở bán" value={products} onChange={(event) => { setProducts(event.target.value); change({ productIds: event.target.value.split(',').map((item) => Number(item.trim())).filter((item) => item > 0) }); }} />
                </div>
              )}
              <div className="og-cx-form__full"><DateTimePicker id="voucher-start" label="Bắt đầu" mode="datetime" required disabled={busy} value={toLocal(body.startTime)} onChange={changeDate('startTime')} /></div>
              <div className="og-cx-form__full"><DateTimePicker id="voucher-end" label="Kết thúc" mode="datetime" required disabled={busy} value={toLocal(body.endTime)} onChange={changeDate('endTime')} /></div>
              <label className="og-cx-check og-cx-form__full"><input type="checkbox" checked={body.active} onChange={(event) => change({ active: event.target.checked })} />Bật nhận và cấp mới</label>
              <label className="og-cx-check og-cx-form__full"><input type="checkbox" checked={body.selfClaim} onChange={(event) => change({ selfClaim: event.target.checked })} />Cho phép khách tự nhận</label>
            </div>
          </fieldset>
          <Alert type="info" role="note">Dừng phát không thu hồi voucher đã cấp. Khách đã nhận vẫn dùng được đến hết hạn.</Alert>
          {error && <Alert type="danger">{error}</Alert>}
        </div>
        <DecisionBar>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Đóng</Button>
          <Button type="submit" isLoading={busy}>Lưu chương trình</Button>
        </DecisionBar>
      </form>
    </DetailPanel>
  );
}

export function AdminVoucherWorkbench() {
  const now = useVoucherClock();
  const data = useVoucherData(useCallback(() => voucherApi.campaigns('admin'), []), true);
  const [query, setQuery] = useState('');
  const [phase, setPhase] = useState<Phase | 'ALL'>('ALL');
  const [editing, setEditing] = useState<Campaign | 'new' | null>(null);
  const [success, setSuccess] = useState('');

  const campaigns = data.data ?? [];
  const rows = campaigns.filter((item) => `${item.code} ${item.title}`.toLowerCase().includes(query.trim().toLowerCase()) && (phase === 'ALL' || phaseOf(item, now) === phase));
  const tabs: [Phase | 'ALL', string, number][] = [
    ['ALL', 'Tất cả', campaigns.length],
    ...(Object.keys(PHASES) as Phase[]).map((key): [Phase, string, number] => [key, PHASES[key].label, campaigns.filter((item) => phaseOf(item, now) === key).length]),
  ];
  const edit = (target: Campaign | 'new') => { setSuccess(''); setEditing(target); };

  const list = !data.data ? (data.loading ? <LoadingSkeleton height={260} /> : null) : rows.length === 0 ? (
    <EmptyState title="Không có chương trình phù hợp" description="Thử đổi từ khóa, trạng thái hoặc tạo chương trình mới." />
  ) : (
    <section className="og-cx-panel" aria-label="Danh sách chương trình">
      <DataTable
        caption="Chương trình voucher"
        rows={rows}
        rowKey={(item) => item.id}
        isSelected={(item) => editing !== 'new' && editing?.id === item.id}
        columns={[
          { key: 'code', header: 'Chương trình', render: (item) => <><strong>{item.code}</strong><small>{item.title}</small></> },
          { key: 'benefit', header: 'Ưu đãi', render: (item) => <>{benefit(item, formatVnd)}<small>{item.minOrderAmount > 0 ? `Đơn từ ${formatVnd(item.minOrderAmount)}` : 'Mọi giá trị đơn'}{item.scope === 'PRODUCTS' && ` · ${item.productIds.length} sản phẩm`}</small></> },
          { key: 'issued', header: 'Đã phát', render: (item) => <>{formatNumber(item.issued)}/{formatNumber(item.quantity)}<small>Đã dùng {formatNumber(item.used)}</small></> },
          { key: 'time', header: 'Thời gian', render: (item) => <>{dateTime(item.startTime)}<small>đến {dateTime(item.endTime)}</small></> },
          { key: 'phase', header: 'Trạng thái', render: (item) => <><Badge variant={PHASES[phaseOf(item, now)].variant}>{PHASES[phaseOf(item, now)].label}</Badge><small>{item.selfClaim ? 'Khách tự nhận' : 'KTV cấp'}</small></> },
          { key: 'edit', header: <span className="og-sr-only">Thao tác</span>, align: 'end', render: (item) => <Button variant="outline" size="sm" aria-label={`Chỉnh sửa ${item.code}`} onClick={() => edit(item)}>Sửa</Button> },
        ]}
      />
    </section>
  );

  return (
    <section className="og-cx-page" aria-label="Chương trình voucher">
      <PageHeader title="Chương trình voucher" description="Tạo chính sách ưu đãi. KTV cấp và thu hồi voucher trong ví khách hàng theo chương trình đang bật." actions={<Button onClick={() => edit('new')}>Tạo chương trình</Button>} />
      {success && <Alert type="success" role="status">{success}</Alert>}
      {data.error && <Alert type="danger">{data.error} <Button variant="outline" size="sm" onClick={data.reload}>Thử lại</Button></Alert>}
      <div className="og-cx-tabs" role="group" aria-label="Trạng thái chương trình">
        {tabs.map(([key, label, total]) => <button key={key} type="button" aria-pressed={phase === key} onClick={() => setPhase(key)}>{label}{data.data && ` (${total})`}</button>)}
      </div>
      <div className="og-cx-filters"><input type="search" className="og-input" aria-label="Tìm chương trình" placeholder="Mã hoặc tên chương trình…" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
      {editing ? (
        <div className="og-cx-wide">
          <div className="og-cx-stack">{list}</div>
          <Editor
            key={editing === 'new' ? 'new' : editing.id}
            campaign={editing === 'new' ? null : editing}
            onClose={() => setEditing(null)}
            onSaved={(saved) => {
              setEditing(null);
              setSuccess(`Đã lưu ${saved.code}. Chương trình ${saved.active ? 'đang được bật' : 'đang dừng phát'}.`);
              data.reload();
            }}
          />
        </div>
      ) : list}
    </section>
  );
}
