import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  DateTimePicker,
  InfoTooltip,
  LoadingSkeleton,
  PageHeader,
} from '../../shared/components';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import { formatVnd } from '../../shared/utils/currency';
import { adminFeesApi, SystemFeesOverview } from '../../features/management/adminFeesApi';
import './admin-system-fees.css';

function formatDateTime(value: string | null | undefined): string {
  if (!value) return 'Vô thời hạn';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function defaultFutureDateTimeLocal(): string {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}T00:00`;
}

export const AdminSystemFeesPage: React.FC = () => {
  const [overview, setOverview] = useState<SystemFeesOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'danger'; message: string } | null>(null);

  // Listing Fee Policy form
  const [listingCode, setListingCode] = useState('');
  const [thresholdAmount, setThresholdAmount] = useState('100000');
  const [fixedBelow, setFixedBelow] = useState('10000');
  const [ratePercent, setRatePercent] = useState('10');
  const [effectiveFromLocal, setEffectiveFromLocal] = useState(defaultFutureDateTimeLocal);
  const [effectiveDateError, setEffectiveDateError] = useState<string | null>(null);
  const [confirmListingOpen, setConfirmListingOpen] = useState(false);
  const [isSavingListing, setIsSavingListing] = useState(false);

  // Listing Fee & Top-up Simulator
  const [simUnitPrice, setSimUnitPrice] = useState(80000);
  const [simQuantity, setSimQuantity] = useState(5);
  const [simAlreadyPaid, setSimAlreadyPaid] = useState(0);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await adminFeesApi.getOverview();
      setOverview(data);
      if (data.activeListingPolicy) {
        setThresholdAmount(String(data.activeListingPolicy.thresholdAmount));
        setFixedBelow(String(data.activeListingPolicy.fixedBelow));
        setRatePercent(String(Number((data.activeListingPolicy.rateAtOrAbove * 100).toFixed(4))));
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể tải cấu hình biểu phí hệ thống.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleSubmitListingForm = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setEffectiveDateError(null);

    if (!listingCode.trim()) {
      setFeedback({ type: 'danger', message: 'Vui lòng nhập mã phiên bản biểu phí (VD: LISTING_V2_2027).' });
      return;
    }

    const parsedEffective = new Date(effectiveFromLocal);
    if (!effectiveFromLocal || Number.isNaN(parsedEffective.getTime()) || parsedEffective.getTime() <= Date.now()) {
      setEffectiveDateError('Thời điểm bắt đầu hiệu lực phải nằm trong tương lai.');
      return;
    }

    setConfirmListingOpen(true);
  };

  const handleConfirmCreateListingPolicy = async () => {
    if (isSavingListing) return;
    setIsSavingListing(true);
    setFeedback(null);
    try {
      const effectiveIso = new Date(effectiveFromLocal).toISOString();
      const created = await adminFeesApi.createListingFeePolicy({
        policyCode: listingCode.trim(),
        thresholdAmount: Number(thresholdAmount),
        fixedBelow: Number(fixedBelow),
        rateAtOrAbove: Number(ratePercent) / 100,
        effectiveFrom: effectiveIso,
      });
      setFeedback({
        type: 'success',
        message: `Đã ban hành biểu phí đăng tin ${created.policyCode} (hiệu lực từ ${formatDateTime(created.effectiveFrom)}). Hệ thống đã lưu lịch sử và gửi thông báo xác nhận.`,
      });
      setListingCode('');
      setConfirmListingOpen(false);
      await loadOverview();
    } catch (err: unknown) {
      setFeedback({
        type: 'danger',
        message: err instanceof Error ? err.message : 'Ban hành biểu phí đăng tin thất bại.',
      });
      setConfirmListingOpen(false);
    } finally {
      setIsSavingListing(false);
    }
  };

  // Simulator calculation
  const simThreshold = Number(thresholdAmount) || 100000;
  const simFixed = Number(fixedBelow) || 0;
  const simRate = (Number(ratePercent) || 0) / 100;
  const simTotalListed = Math.max(0, simUnitPrice) * Math.max(1, simQuantity);
  const simComputedFee = simTotalListed < simThreshold ? simFixed : Math.round(simTotalListed * simRate);
  const simAmountDue = Math.max(0, simComputedFee - Math.max(0, simAlreadyPaid));

  const listingPolicies = overview?.listingPolicies ?? [];
  const activePolicy = overview?.activeListingPolicy ?? null;
  const scheduledCount = listingPolicies.filter((p) => p.phase === 'SCHEDULED').length;

  return (
    <div className="og-fees-page">
      <PageHeader
        title="Quản lý phí hệ thống"
        description="Quản lý các phiên bản biểu phí đăng tin theo ngày hiệu lực. Toàn bộ lịch sử phí đã áp dụng luôn được bảo toàn."
        actions={
          <Button variant="outline" size="sm" onClick={() => void loadOverview()} disabled={loading}>
            <ConsoleIcons.Refresh size={14} />
            <span>{loading && !overview ? 'Đang tải...' : 'Làm mới'}</span>
          </Button>
        }
      />

      {feedback && <Alert type={feedback.type}>{feedback.message}</Alert>}
      {error && <Alert type="danger">{error}</Alert>}

      {/* Active Policy Summary Strip */}
      <section className="og-fees-summary" aria-label="Tóm tắt biểu phí hiện hành">
        <article className="og-fees-stat">
          <span className="og-fees-stat__label">Biểu phí đang áp dụng</span>
          {loading && !overview ? (
            <LoadingSkeleton type="text" height={22} width="60%" />
          ) : activePolicy ? (
            <>
              <div className="og-fees-stat__val">
                <span>{activePolicy.policyCode}</span>
                <Badge variant="success">Đang áp dụng</Badge>
              </div>
              <span className="og-fees-stat__sub">Từ {formatDateTime(activePolicy.effectiveFrom)}</span>
            </>
          ) : (
            <span className="og-fees-stat__sub">Chưa thiết lập</span>
          )}
        </article>

        <article className="og-fees-stat">
          <span className="og-fees-stat__label">Cơ cấu mức phí hiện tại</span>
          {loading && !overview ? (
            <LoadingSkeleton type="text" height={22} width="75%" />
          ) : activePolicy ? (
            <>
              <div className="og-fees-stat__val">
                {formatVnd(activePolicy.fixedBelow)} / {Number((activePolicy.rateAtOrAbove * 100).toFixed(2))}%
              </div>
              <span className="og-fees-stat__sub">
                Dưới {formatVnd(activePolicy.thresholdAmount)} thu cố định · Từ ngưỡng tính theo %
              </span>
            </>
          ) : (
            <span className="og-fees-stat__sub">—</span>
          )}
        </article>

        <article className="og-fees-stat">
          <span className="og-fees-stat__label">Phiên bản đã lên lịch</span>
          {loading && !overview ? (
            <LoadingSkeleton type="text" height={22} width="40%" />
          ) : (
            <>
              <div className="og-fees-stat__val">{scheduledCount}</div>
              <span className="og-fees-stat__sub">
                {scheduledCount > 0 ? 'Sẽ tự động chuyển tiếp đúng mốc hiệu lực' : 'Chưa có biểu phí chờ áp dụng'}
              </span>
            </>
          )}
        </article>
      </section>

      <div className="og-fees-grid">
        {/* Left: Schedule Form + Version History */}
        <div className="og-fees-col">
          <section className="og-fees-panel" aria-labelledby="fees-form-heading">
            <div className="og-fees-panel__head">
              <h2 id="fees-form-heading" className="og-fees-panel__title">
                <span>Ban hành phiên bản biểu phí mới</span>
                <InfoTooltip
                  ariaLabel="Quy tắc ban hành biểu phí"
                  content="Biểu phí mới chỉ có hiệu lực từ mốc thời gian trong tương lai và không sửa hồi tố các tin đăng đã duyệt trước đó. Sàn chỉ thu phí đăng tin, không thu phí trên từng đơn mua."
                />
              </h2>
            </div>

            <form className="og-fees-form" onSubmit={handleSubmitListingForm}>
              <div className="og-fees-field">
                <label htmlFor="listing-policy-code" className="og-fees-field__label">
                  Mã phiên bản biểu phí<span className="og-fees-field__req">*</span>
                </label>
                <input
                  id="listing-policy-code"
                  className="og-fees-input"
                  value={listingCode}
                  onChange={(e) => setListingCode(e.target.value)}
                  required
                  placeholder="VD: LISTING_V2_2027"
                />
              </div>

              <div className="og-fees-row-2">
                <div className="og-fees-field">
                  <label htmlFor="listing-threshold" className="og-fees-field__label">
                    Ngưỡng tổng giá niêm yết (VNĐ)<span className="og-fees-field__req">*</span>
                  </label>
                  <input
                    id="listing-threshold"
                    className="og-fees-input"
                    type="number"
                    min={1}
                    value={thresholdAmount}
                    onChange={(e) => setThresholdAmount(e.target.value)}
                    required
                  />
                </div>
                <div className="og-fees-field">
                  <label htmlFor="listing-fixed-below" className="og-fees-field__label">
                    Phí cố định dưới ngưỡng (VNĐ)<span className="og-fees-field__req">*</span>
                  </label>
                  <input
                    id="listing-fixed-below"
                    className="og-fees-input"
                    type="number"
                    min={0}
                    value={fixedBelow}
                    onChange={(e) => setFixedBelow(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="og-fees-row-2">
                <div className="og-fees-field">
                  <label htmlFor="listing-rate-pct" className="og-fees-field__label">
                    Tỷ lệ phí từ ngưỡng trở lên (%)<span className="og-fees-field__req">*</span>
                  </label>
                  <input
                    id="listing-rate-pct"
                    className="og-fees-input"
                    type="number"
                    step="0.1"
                    min={0}
                    max={100}
                    value={ratePercent}
                    onChange={(e) => setRatePercent(e.target.value)}
                    required
                  />
                </div>
                <DateTimePicker
                  id="listing-effective-from"
                  label="Ngày giờ bắt đầu hiệu lực"
                  mode="datetime"
                  futureOnly
                  required
                  value={effectiveFromLocal}
                  error={effectiveDateError ?? undefined}
                  onChange={(next) => {
                    setEffectiveFromLocal(next);
                    setEffectiveDateError(null);
                  }}
                />
              </div>

              <div className="og-fees-form__actions">
                <Button variant="primary" size="md" type="submit">
                  Lên lịch phiên bản biểu phí mới
                </Button>
              </div>
            </form>
          </section>

          <section className="og-fees-panel" aria-labelledby="fees-history-heading">
            <div className="og-fees-panel__head">
              <h2 id="fees-history-heading" className="og-fees-panel__title">
                Lịch sử phiên bản biểu phí đăng tin
              </h2>
            </div>

            {loading && !overview ? (
              <LoadingSkeleton type="text" count={3} height={36} />
            ) : listingPolicies.length === 0 ? (
              <div className="og-fees-empty">Chưa có phiên bản biểu phí đăng tin nào.</div>
            ) : (
              <div className={`og-fees-table-wrap ${loading ? 'is-refreshing' : ''}`}>
                <table className="og-fees-table">
                  <thead>
                    <tr>
                      <th>Mã phiên bản</th>
                      <th>Mức phí áp dụng</th>
                      <th>Thời gian hiệu lực</th>
                      <th>Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody>
                    {listingPolicies.map((p) => (
                      <tr key={p.policyId}>
                        <td><strong>{p.policyCode}</strong></td>
                        <td>
                          &lt; {formatVnd(p.thresholdAmount)}: {formatVnd(p.fixedBelow)}
                          <div className="og-fees-table__meta">
                            ≥ ngưỡng: <strong>{Number((p.rateAtOrAbove * 100).toFixed(2))}%</strong>
                          </div>
                        </td>
                        <td className="og-fees-table__meta">
                          Từ: {formatDateTime(p.effectiveFrom)}
                          <br />
                          Đến: {formatDateTime(p.effectiveUntil)}
                        </td>
                        <td>
                          <Badge
                            variant={
                              p.phase === 'ACTIVE'
                                ? 'success'
                                : p.phase === 'SCHEDULED'
                                  ? 'info'
                                  : 'neutral'
                            }
                          >
                            {p.phase === 'ACTIVE'
                              ? 'Đang áp dụng'
                              : p.phase === 'SCHEDULED'
                                ? 'Đã lên lịch'
                                : 'Hết hiệu lực'}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* Right: Listing Fee & Top-up Simulator */}
        <section className="og-fees-panel" aria-labelledby="fees-sim-heading">
          <div className="og-fees-panel__head">
            <h2 id="fees-sim-heading" className="og-fees-panel__title">
              <span>Mô phỏng phí đăng tin &amp; phí bổ sung</span>
              <InfoTooltip
                ariaLabel="Cách tính phí bổ sung"
                content="Tổng giá niêm yết bằng đơn giá nhân số lượng duyệt. Khi người bán tăng tổng giá niêm yết ở lần duyệt sau, hệ thống chỉ thu thêm phần chênh lệch còn thiếu so với tổng phí đã đóng."
              />
            </h2>
          </div>

          <div className="og-fees-form">
            <div className="og-fees-field">
              <label htmlFor="sim-unit-price" className="og-fees-field__label">
                Đơn giá niêm yết (VNĐ)
              </label>
              <input
                id="sim-unit-price"
                className="og-fees-input"
                type="number"
                min={0}
                value={simUnitPrice}
                onChange={(e) => setSimUnitPrice(Number(e.target.value) || 0)}
              />
            </div>

            <div className="og-fees-row-2">
              <div className="og-fees-field">
                <label htmlFor="sim-quantity" className="og-fees-field__label">
                  Số lượng duyệt
                </label>
                <input
                  id="sim-quantity"
                  className="og-fees-input"
                  type="number"
                  min={1}
                  value={simQuantity}
                  onChange={(e) => setSimQuantity(Math.max(1, Number(e.target.value) || 1))}
                />
              </div>
              <div className="og-fees-field">
                <label htmlFor="sim-already-paid" className="og-fees-field__label">
                  Tổng phí đã đóng trước (VNĐ)
                </label>
                <input
                  id="sim-already-paid"
                  className="og-fees-input"
                  type="number"
                  min={0}
                  value={simAlreadyPaid}
                  onChange={(e) => setSimAlreadyPaid(Math.max(0, Number(e.target.value) || 0))}
                />
              </div>
            </div>

            <div className="og-fees-sim-box">
              <div className="og-fees-sim-row">
                <span>Tổng giá niêm yết (đơn giá × SL)</span>
                <strong>{formatVnd(simTotalListed)}</strong>
              </div>
              <div className="og-fees-sim-row">
                <span>Phí tính theo biểu đang cấu hình</span>
                <strong>{formatVnd(simComputedFee)}</strong>
              </div>
              <div className="og-fees-sim-row og-fees-sim-row--total">
                <span>Phí cần thu thêm (chỉ thu phần thiếu)</span>
                <strong>{formatVnd(simAmountDue)}</strong>
              </div>
            </div>
          </div>
        </section>
      </div>

      <ConfirmDialog
        isOpen={confirmListingOpen}
        title="Xác nhận ban hành biểu phí đăng tin"
        message={`Ban hành phiên bản ${listingCode.trim().toUpperCase()} áp dụng từ ${formatDateTime(effectiveFromLocal)}? Phiên bản đang áp dụng sẽ tự động kết thúc đúng mốc này và toàn bộ lịch sử phí đã thu được giữ nguyên.`}
        confirmText="Xác nhận ban hành"
        cancelText="Hủy bỏ"
        isLoading={isSavingListing}
        onConfirm={() => void handleConfirmCreateListingPolicy()}
        onCancel={() => {
          if (!isSavingListing) setConfirmListingOpen(false);
        }}
      />
    </div>
  );
};
