import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  Alert, Badge, Button, ConfirmDialog, DataTable, DateTimePicker, DecisionBar, EmptyState, InfoTooltip, Input, LoadingSkeleton, Money, NumberInput, PageHeader, StatCard, StatRow, Trend,
  type BadgeVariant,
} from '../../shared/components';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import { formatNumber, formatVnd } from '../../shared/utils/currency';
import { adminFeesApi, nextListingPolicyCode, type ListingFeePolicyItem, type SystemFeesOverview } from '../../features/management/adminFeesApi';
import { formatDateTime } from '../../features/management/adminOpsLabels';

const PHASE: Record<ListingFeePolicyItem['phase'], { label: string; variant: BadgeVariant }> = {
  ACTIVE: { label: 'Đang áp dụng', variant: 'success' },
  SCHEDULED: { label: 'Đã lên lịch', variant: 'info' },
  EXPIRED: { label: 'Hết hiệu lực', variant: 'neutral' },
};
const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
const percent = (rate: number) => `${formatNumber(Number((rate * 100).toFixed(4)))}%`;
const untilLabel = (value: string | null) => (value ? `Đến ${formatDateTime(value)}` : 'Vô thời hạn');

const isFuture = (value: string) => new Date(value).getTime() > Date.now();

/** Mức mới của phiên bản đã lên lịch, kèm mũi tên khi khác mức đang áp dụng. */
function ChangedFigure({ current, next, format, children }: { current: number | undefined; next: number; format: (value: number) => string; children: ReactNode }) {
  return (
    <dd>
      <strong className="og-cx-figure">{children}</strong>
      {current !== undefined && current !== next && (
        <Trend direction={next > current ? 'up' : 'down'} tone="neutral" title="So với mức đang áp dụng">từ {format(current)}</Trend>
      )}
    </dd>
  );
}

function tomorrowMidnight(): string {
  const date = new Date(Date.now() + 86_400_000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T00:00`;
}

export function AdminSystemFeesPage() {
  const [overview, setOverview] = useState<SystemFeesOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);
  const [threshold, setThreshold] = useState('100000');
  const [fixed, setFixed] = useState('10000');
  const [rate, setRate] = useState('10');
  const [effectiveFrom, setEffectiveFrom] = useState(tomorrowMidnight);
  const [dateError, setDateError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [unitPrice, setUnitPrice] = useState('80000');
  const [quantity, setQuantity] = useState('5');
  const [alreadyPaid, setAlreadyPaid] = useState('0');
  const prefilled = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await adminFeesApi.getOverview();
      setOverview(data);
      // Chỉ điền sẵn lần đầu, để bấm Làm mới không xóa mức phí đang soạn.
      if (data.activeListingPolicy && !prefilled.current) {
        prefilled.current = true;
        setThreshold(String(data.activeListingPolicy.thresholdAmount));
        setFixed(String(data.activeListingPolicy.fixedBelow));
        setRate(String(Number((data.activeListingPolicy.rateAtOrAbove * 100).toFixed(4))));
      }
    } catch (err) {
      setError(errorText(err, 'Không thể tải biểu phí hệ thống.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const policies = overview?.listingPolicies ?? [];
  const active = overview?.activeListingPolicy ?? null;
  const code = nextListingPolicyCode(policies, effectiveFrom);
  const scheduled = policies.filter((policy) => policy.phase === 'SCHEDULED').sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));

  function review(event: FormEvent) {
    event.preventDefault();
    setFeedback(null);
    const start = new Date(effectiveFrom).getTime();
    if (!isFuture(effectiveFrom)) {
      setDateError('Thời điểm bắt đầu phải ở tương lai.');
      return;
    }
    const blocking = scheduled.find((policy) => new Date(policy.effectiveFrom).getTime() >= start);
    if (blocking) {
      setDateError(`${blocking.policyCode} đã được lên lịch từ ${formatDateTime(blocking.effectiveFrom)}. Chọn thời điểm sau mốc này.`);
      return;
    }
    setConfirming(true);
  }

  async function publish() {
    setSaving(true);
    try {
      const created = await adminFeesApi.createListingFeePolicy({
        policyCode: code,
        thresholdAmount: Number(threshold),
        fixedBelow: Number(fixed),
        rateAtOrAbove: Number(rate) / 100,
        effectiveFrom: new Date(effectiveFrom).toISOString(),
      });
      setFeedback({ type: 'success', text: `Đã lên lịch biểu phí ${created.policyCode}, áp dụng từ ${formatDateTime(created.effectiveFrom)}.` });
      await load();
    } catch (err) {
      setFeedback({ type: 'danger', text: errorText(err, 'Chưa lên lịch được biểu phí.') });
      // Có thể Admin khác vừa lên lịch: tải lại để mã phiên bản và mốc hiệu lực được tính theo dữ liệu mới.
      await load();
    } finally {
      setSaving(false);
      setConfirming(false);
    }
  }

  const listed = Number(unitPrice) * Math.max(1, Number(quantity));
  const computed = listed < Number(threshold) ? Number(fixed) : Math.round((listed * Number(rate)) / 100);
  const due = Math.max(0, computed - Number(alreadyPaid));

  return (
    <section className="og-cx-page" aria-label="Phí hệ thống">
      <PageHeader
        title="Phí hệ thống"
        description="Quản lý phiên bản biểu phí đăng tin theo ngày hiệu lực. Lịch sử phí đã áp dụng luôn được giữ nguyên."
        actions={<Button variant="outline" disabled={loading} onClick={() => void load()}>Làm mới</Button>}
      />
      {feedback && <Alert type={feedback.type} role="status">{feedback.text}</Alert>}
      {error && <Alert type="danger">{error}</Alert>}
      {!overview ? loading && <LoadingSkeleton height={320} /> : (
        <>
          <div className="og-cx-wide">
            <div className="og-cx-stack">
              <section className="og-cx-panel" aria-label="Biểu phí đang áp dụng">
                <div className="og-cx-panel__head">
                  <div><h2>Biểu phí đang áp dụng</h2>{active && <p>{active.policyCode} · từ {formatDateTime(active.effectiveFrom)} · {untilLabel(active.effectiveUntil).toLowerCase()}</p>}</div>
                  {active && <Badge variant="success">Đang áp dụng</Badge>}
                </div>
                <div className="og-cx-detail__body">
                  {active ? (
                    <StatRow>
                      <StatCard tone="info" label={<>Ngưỡng tổng giá<InfoTooltip ariaLabel="Cách tính tổng giá" content="Đơn giá nhân số lượng của tin đăng." /></>} value={<Money value={active.thresholdAmount} />} icon={<ConsoleIcons.Sliders size={18} />} />
                      <StatCard tone="gold" label="Phí dưới ngưỡng" value={<Money value={active.fixedBelow} />} icon={<ConsoleIcons.CreditCard size={18} />} />
                      <StatCard label="Phí từ ngưỡng" value={percent(active.rateAtOrAbove)} icon={<ConsoleIcons.Percent size={18} />} />
                    </StatRow>
                  ) : <p className="og-cx-text">Chưa có biểu phí nào đang áp dụng.</p>}
                </div>
              </section>
              <section className="og-cx-panel" aria-label="Lên lịch biểu phí mới">
                <div className="og-cx-panel__head">
                  <h2>Lên lịch phiên bản mới</h2>
                  <span className="og-cx-code" title="Mã phiên bản do hệ thống đặt">{code}</span>
                </div>
                <form onSubmit={review}>
                  <div className="og-cx-detail__body">
                    <div className="og-cx-form">
                      <DateTimePicker id="fee-effective-from" label="Ngày giờ bắt đầu hiệu lực" mode="datetime" futureOnly required value={effectiveFrom} error={dateError || undefined} onChange={(value) => { setEffectiveFrom(value); setDateError(''); }} />
                      <NumberInput id="fee-threshold" label="Ngưỡng tổng giá (VNĐ)" required min={1} value={threshold} onChange={setThreshold} />
                      <NumberInput id="fee-fixed" label="Phí dưới ngưỡng (VNĐ)" required value={fixed} onChange={setFixed} />
                      <Input id="fee-rate" label="Phí từ ngưỡng (%)" type="number" required min={0} max={100} step="any" value={rate} onChange={(event) => setRate(event.target.value)} />
                    </div>
                  </div>
                  <DecisionBar><Button type="submit">Lên lịch phiên bản</Button></DecisionBar>
                </form>
              </section>
            </div>
            <div className="og-cx-stack">
              <section className="og-cx-panel" aria-label="Phiên bản đã lên lịch">
                <div className="og-cx-panel__head"><h2>Phiên bản đã lên lịch</h2></div>
                <div className="og-cx-detail__body">
                  {scheduled.length === 0 ? <p className="og-cx-text">Chưa có phiên bản chờ áp dụng.</p> : scheduled.map((policy) => (
                    <dl key={policy.policyId} className="og-cx-figures">
                      <div><dt>{policy.policyCode}</dt><dd><strong>{formatDateTime(policy.effectiveFrom)}</strong></dd></div>
                      <div><dt>Ngưỡng tổng giá</dt><ChangedFigure current={active?.thresholdAmount} next={policy.thresholdAmount} format={formatNumber}><Money value={policy.thresholdAmount} /></ChangedFigure></div>
                      <div><dt>Phí dưới ngưỡng</dt><ChangedFigure current={active?.fixedBelow} next={policy.fixedBelow} format={formatNumber}><Money value={policy.fixedBelow} /></ChangedFigure></div>
                      <div><dt>Phí từ ngưỡng</dt><ChangedFigure current={active?.rateAtOrAbove} next={policy.rateAtOrAbove} format={percent}>{percent(policy.rateAtOrAbove)}</ChangedFigure></div>
                    </dl>
                  ))}
                </div>
              </section>
              <section className="og-cx-panel" aria-label="Mô phỏng phí đăng tin">
                <div className="og-cx-panel__head"><h2>Mô phỏng phí đăng tin</h2><InfoTooltip ariaLabel="Mô phỏng theo mức phí nào" content="Tính theo mức phí đang soạn ở khung bên cạnh, không phải mức đang áp dụng." /></div>
                <div className="og-cx-detail__body">
                  <div className="og-cx-form">
                    <NumberInput id="sim-price" label="Đơn giá (VNĐ)" value={unitPrice} onChange={setUnitPrice} />
                    <NumberInput id="sim-quantity" label="Số lượng" value={quantity} onChange={setQuantity} />
                    <div className="og-cx-form__full"><NumberInput id="sim-paid" label="Phí đã đóng trước (VNĐ)" value={alreadyPaid} onChange={setAlreadyPaid} /></div>
                  </div>
                  <div className="og-cx-box og-cx-box--accent">
                    <dl className="og-cx-figures">
                      <div><dt>Cần thu thêm</dt><dd><strong className="og-cx-figure og-cx-figure--lg"><Money value={due} /></strong></dd></div>
                      <div><dt>Tổng giá niêm yết</dt><dd><strong className="og-cx-figure"><Money value={listed} /></strong></dd></div>
                      <div><dt>Phí theo biểu</dt><dd><strong className="og-cx-figure"><Money value={computed} /></strong></dd></div>
                    </dl>
                  </div>
                </div>
              </section>
            </div>
          </div>

          <section className="og-cx-panel" aria-label="Lịch sử biểu phí" aria-busy={loading}>
            <div className="og-cx-panel__head"><h2>Lịch sử phiên bản biểu phí đăng tin</h2></div>
            {policies.length === 0 ? <EmptyState title="Chưa có phiên bản biểu phí" description="Phiên bản đầu tiên bạn lên lịch sẽ xuất hiện tại đây." /> : (
              <DataTable
                caption="Lịch sử phiên bản biểu phí đăng tin"
                rows={policies}
                rowKey={(policy) => policy.policyId}
                columns={[
                  { key: 'code', header: 'Mã phiên bản', render: (policy) => <><strong>{policy.policyCode}</strong>{policy.createdByName && <small>{policy.createdByName}</small>}</> },
                  { key: 'fee', header: 'Mức phí', render: (policy) => <>{formatVnd(policy.fixedBelow)} dưới ngưỡng<small>{percent(policy.rateAtOrAbove)} từ {formatVnd(policy.thresholdAmount)}</small></> },
                  { key: 'time', header: 'Thời gian hiệu lực', render: (policy) => <>Từ {formatDateTime(policy.effectiveFrom)}<small>{untilLabel(policy.effectiveUntil)}</small></> },
                  { key: 'phase', header: 'Trạng thái', render: (policy) => <Badge variant={PHASE[policy.phase].variant}>{PHASE[policy.phase].label}</Badge> },
                ]}
              />
            )}
          </section>
        </>
      )}
      <ConfirmDialog
        isOpen={confirming}
        title={`Lên lịch biểu phí ${code}`}
        message={`Từ ${formatDateTime(effectiveFrom)}: thu ${formatVnd(Number(fixed))} cho tin dưới ${formatVnd(Number(threshold))}, từ ngưỡng này trở lên thu ${percent(Number(rate) / 100)}. Phiên bản trước đó tự kết thúc tại mốc này.`}
        confirmText="Xác nhận ban hành"
        cancelText="Quay lại"
        isLoading={saving}
        onConfirm={() => void publish()}
        onCancel={() => setConfirming(false)}
      />
    </section>
  );
}
