import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, ConfirmDialog, Input } from '../../shared/components';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import { formatVnd } from '../../shared/utils/currency';
import { adminFeesApi, SystemFeesOverview } from '../../features/management/adminFeesApi';

function formatDateTime(value: string | null | undefined): string {
  if (!value) return 'Vô thời hạn';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('vi-VN');
}

function defaultFutureDateTimeLocal(): string {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}T${pad(tomorrow.getHours())}:${pad(tomorrow.getMinutes())}`;
}

export const AdminSystemFeesPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'LISTING' | 'TRANSACTION'>('LISTING');
  const [overview, setOverview] = useState<SystemFeesOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'danger'; message: string } | null>(null);

  // Listing Fee Policy form (UC72)
  const [listingCode, setListingCode] = useState('');
  const [thresholdAmount, setThresholdAmount] = useState('100000');
  const [fixedBelow, setFixedBelow] = useState('10000');
  const [ratePercent, setRatePercent] = useState('10');
  const [effectiveFromLocal, setEffectiveFromLocal] = useState(defaultFutureDateTimeLocal);
  const [confirmListingOpen, setConfirmListingOpen] = useState(false);
  const [isSavingListing, setIsSavingListing] = useState(false);

  // UC72 simulator (BR-UC72-01 & BR-UC72-02 incremental top-up)
  const [simUnitPrice, setSimUnitPrice] = useState(80000);
  const [simQuantity, setSimQuantity] = useState(5);
  const [simAlreadyPaid, setSimAlreadyPaid] = useState(0);

  // Transaction Fee Policy form (system_fee_policies)
  const [txCode, setTxCode] = useState('');
  const [txName, setTxName] = useState('');
  const [buyerFeePercent, setBuyerFeePercent] = useState('0');
  const [buyerFixedFee, setBuyerFixedFee] = useState('0');
  const [sellerFeePercent, setSellerFeePercent] = useState('2.5');
  const [sellerFixedFee, setSellerFixedFee] = useState('0');
  const [confirmTxOpen, setConfirmTxOpen] = useState(false);
  const [isSavingTx, setIsSavingTx] = useState(false);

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
      if (data.activeTransactionPolicy) {
        setBuyerFeePercent(String(Number((data.activeTransactionPolicy.buyerFeeRate * 100).toFixed(4))));
        setBuyerFixedFee(String(data.activeTransactionPolicy.buyerFixedFee));
        setSellerFeePercent(String(Number((data.activeTransactionPolicy.sellerFeeRate * 100).toFixed(4))));
        setSellerFixedFee(String(data.activeTransactionPolicy.sellerFixedFee));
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
        message: `Đã ban hành biểu phí đăng tin ${created.policyCode} (hiệu lực từ ${formatDateTime(created.effectiveFrom)}), ghi nhật ký UC77 và gửi thông báo xác nhận UC50.`,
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

  const handleConfirmCreateTxPolicy = async () => {
    if (isSavingTx) return;
    setIsSavingTx(true);
    setFeedback(null);
    try {
      const created = await adminFeesApi.createTransactionFeePolicy({
        policyCode: txCode.trim(),
        policyName: txName.trim(),
        buyerFeeRate: Number(buyerFeePercent) / 100,
        buyerFixedFee: Number(buyerFixedFee),
        sellerFeeRate: Number(sellerFeePercent) / 100,
        sellerFixedFee: Number(sellerFixedFee),
      });
      setFeedback({
        type: 'success',
        message: `Đã kích hoạt biểu phí giao dịch ${created.policyCode} (v${created.version}), ghi nhật ký UC77 và gửi thông báo xác nhận UC50.`,
      });
      setTxCode('');
      setTxName('');
      setConfirmTxOpen(false);
      await loadOverview();
    } catch (err: unknown) {
      setFeedback({
        type: 'danger',
        message: err instanceof Error ? err.message : 'Ban hành biểu phí giao dịch thất bại.',
      });
      setConfirmTxOpen(false);
    } finally {
      setIsSavingTx(false);
    }
  };

  // Simulator calculation based on active listing fee policy (or current inputs)
  const simThreshold = Number(thresholdAmount) || 100000;
  const simFixed = Number(fixedBelow) || 0;
  const simRate = (Number(ratePercent) || 0) / 100;
  const simTotalListed = Math.max(0, simUnitPrice) * Math.max(1, simQuantity);
  const simComputedFee = simTotalListed < simThreshold ? simFixed : Math.round(simTotalListed * simRate);
  const simAmountDue = Math.max(0, simComputedFee - Math.max(0, simAlreadyPaid));

  const listingPolicies = overview?.listingPolicies ?? [];
  const txPolicies = overview?.transactionPolicies ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '1.75rem', margin: '0 0 6px', color: 'var(--og-color-text-primary)', fontWeight: 800 }}>
            Quản lý biểu phí hệ thống (UC72 & UC50)
          </h1>
          <p style={{ margin: 0, color: 'var(--og-color-text-secondary)', fontSize: '0.92rem' }}>
            Quản lý phiên bản biểu phí đăng tin và biểu phí giao dịch đơn hàng. Hệ thống bảo toàn 100% lịch sử và không sửa hồi tố phí của tin/đơn cũ.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadOverview()} disabled={loading}>
          <ConsoleIcons.Refresh size={15} />
          <span style={{ marginLeft: '6px' }}>{loading ? 'Đang tải...' : 'Làm mới'}</span>
        </Button>
      </div>

      {feedback && <Alert type={feedback.type}>{feedback.message}</Alert>}
      {error && <Alert type="danger">{error}</Alert>}

      {/* Tabs */}
      <div style={{ display: 'flex', gap: '8px', borderBottom: '1px solid var(--og-color-border)', paddingBottom: '10px' }}>
        <Button
          variant={activeTab === 'LISTING' ? 'primary' : 'outline'}
          size="sm"
          onClick={() => setActiveTab('LISTING')}
        >
          Biểu phí đăng tin (UC72)
        </Button>
        <Button
          variant={activeTab === 'TRANSACTION' ? 'primary' : 'outline'}
          size="sm"
          onClick={() => setActiveTab('TRANSACTION')}
        >
          Biểu phí giao dịch đơn hàng
        </Button>
      </div>

      {activeTab === 'LISTING' ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '20px', alignItems: 'start' }}>
          {/* Left: Form + History */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <Card title="Ban hành phiên bản biểu phí đăng tin kế tiếp (BR-UC72-03)">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!listingCode.trim()) {
                    setFeedback({ type: 'danger', message: 'Vui lòng nhập mã biểu phí đăng tin (VD: LISTING_V2_2027).' });
                    return;
                  }
                  setConfirmListingOpen(true);
                }}
                style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
              >
                <div>
                  <label htmlFor="listing-policy-code" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                    Mã phiên bản biểu phí *
                  </label>
                  <Input
                    id="listing-policy-code"
                    value={listingCode}
                    onChange={(e) => setListingCode(e.target.value)}
                    required
                    placeholder="VD: LISTING_V2_2027"
                  />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                  <div>
                    <label htmlFor="listing-threshold" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                      Ngưỡng tổng giá niêm yết (VNĐ) *
                    </label>
                    <Input
                      id="listing-threshold"
                      type="number"
                      min={1}
                      value={thresholdAmount}
                      onChange={(e) => setThresholdAmount(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="listing-fixed-below" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                      Phí cố định dưới ngưỡng (VNĐ) *
                    </label>
                    <Input
                      id="listing-fixed-below"
                      type="number"
                      min={0}
                      value={fixedBelow}
                      onChange={(e) => setFixedBelow(e.target.value)}
                      required
                    />
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                  <div>
                    <label htmlFor="listing-rate-pct" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                      Tỷ lệ phí từ ngưỡng trở lên (%) *
                    </label>
                    <Input
                      id="listing-rate-pct"
                      type="number"
                      step="0.1"
                      min={0}
                      max={100}
                      value={ratePercent}
                      onChange={(e) => setRatePercent(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="listing-effective-from" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                      Ngày giờ bắt đầu hiệu lực (tương lai) *
                    </label>
                    <Input
                      id="listing-effective-from"
                      type="datetime-local"
                      value={effectiveFromLocal}
                      onChange={(e) => setEffectiveFromLocal(e.target.value)}
                      required
                    />
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <Button variant="primary" size="md" type="submit">
                    Lên lịch phiên bản biểu phí mới
                  </Button>
                </div>
              </form>
            </Card>

            <Card title="Lịch sử các phiên bản biểu phí đăng tin">
              {loading && !overview ? (
                <div style={{ color: 'var(--og-color-text-secondary)' }}>Đang tải biểu phí...</div>
              ) : listingPolicies.length === 0 ? (
                <div style={{ color: 'var(--og-color-text-secondary)' }}>Chưa có phiên bản biểu phí đăng tin nào.</div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem', textAlign: 'left' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--og-color-border)', color: 'var(--og-color-text-secondary)' }}>
                        <th style={{ padding: '10px 8px' }}>Mã chính sách</th>
                        <th style={{ padding: '10px 8px' }}>Ngưỡng / Dưới ngưỡng / Từ ngưỡng</th>
                        <th style={{ padding: '10px 8px' }}>Hiệu lực</th>
                        <th style={{ padding: '10px 8px' }}>Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody>
                      {listingPolicies.map((p) => (
                        <tr key={p.policyId} style={{ borderBottom: '1px solid var(--og-color-surface-subtle)' }}>
                          <td style={{ padding: '10px 8px', fontWeight: 700 }}>{p.policyCode}</td>
                          <td style={{ padding: '10px 8px' }}>
                            &lt; {formatVnd(p.thresholdAmount)}: {formatVnd(p.fixedBelow)} • ≥ ngưỡng:{' '}
                            <strong>{Number((p.rateAtOrAbove * 100).toFixed(2))}%</strong>
                          </td>
                          <td style={{ padding: '10px 8px', fontSize: '0.78rem', color: 'var(--og-color-text-secondary)' }}>
                            Từ: {formatDateTime(p.effectiveFrom)}
                            <br />
                            Đến: {formatDateTime(p.effectiveUntil)}
                          </td>
                          <td style={{ padding: '10px 8px', fontWeight: 700 }}>
                            {p.phase === 'ACTIVE' ? 'ĐANG ÁP DỤNG' : p.phase === 'SCHEDULED' ? 'ĐÃ LÊN LỊCH' : 'HẾT HIỆU LỰC'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>

          {/* Right: UC72 Fee Simulator */}
          <Card title="Công cụ mô phỏng phí đăng tin & phí bổ sung (BR-UC72-02)">
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label htmlFor="sim-unit-price" style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '4px' }}>
                  Đơn giá niêm yết (VNĐ)
                </label>
                <Input
                  id="sim-unit-price"
                  type="number"
                  min={0}
                  value={simUnitPrice}
                  onChange={(e) => setSimUnitPrice(Number(e.target.value) || 0)}
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label htmlFor="sim-quantity" style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '4px' }}>
                    Số lượng duyệt
                  </label>
                  <Input
                    id="sim-quantity"
                    type="number"
                    min={1}
                    value={simQuantity}
                    onChange={(e) => setSimQuantity(Math.max(1, Number(e.target.value) || 1))}
                  />
                </div>
                <div>
                  <label htmlFor="sim-already-paid" style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '4px' }}>
                    Tổng phí đã đóng trước (VNĐ)
                  </label>
                  <Input
                    id="sim-already-paid"
                    type="number"
                    min={0}
                    value={simAlreadyPaid}
                    onChange={(e) => setSimAlreadyPaid(Math.max(0, Number(e.target.value) || 0))}
                  />
                </div>
              </div>
              <div
                style={{
                  padding: '14px',
                  borderRadius: '10px',
                  background: 'var(--og-color-bg)',
                  border: '1px solid var(--og-color-border)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  fontSize: '0.86rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Tổng giá niêm yết (đơn giá × SL):</span>
                  <strong>{formatVnd(simTotalListed)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Phí tính theo biểu hiện tại:</span>
                  <strong>{formatVnd(simComputedFee)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: '8px', borderTop: '1px solid var(--og-color-border)' }}>
                  <span>Phí cần thu thêm (chỉ thu phần thiếu):</span>
                  <strong style={{ color: 'var(--og-color-primary)', fontSize: '1rem' }}>{formatVnd(simAmountDue)}</strong>
                </div>
              </div>
            </div>
          </Card>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <Card title="Ban hành phiên bản biểu phí giao dịch đơn hàng mới (system_fee_policies)">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!txCode.trim() || !txName.trim()) {
                  setFeedback({ type: 'danger', message: 'Vui lòng nhập đầy đủ mã và tên biểu phí giao dịch.' });
                  return;
                }
                setConfirmTxOpen(true);
              }}
              style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
                <div>
                  <label htmlFor="tx-policy-code" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                    Mã biểu phí giao dịch *
                  </label>
                  <Input
                    id="tx-policy-code"
                    value={txCode}
                    onChange={(e) => setTxCode(e.target.value)}
                    required
                    placeholder="VD: SYS_FEE_2026_Q4"
                  />
                </div>
                <div>
                  <label htmlFor="tx-policy-name" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                    Tên chính sách *
                  </label>
                  <Input
                    id="tx-policy-name"
                    value={txName}
                    onChange={(e) => setTxName(e.target.value)}
                    required
                    placeholder="VD: Biểu phí giao dịch chuẩn Q4/2026"
                  />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
                <div>
                  <label htmlFor="tx-buyer-rate" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                    Phí người mua (%)
                  </label>
                  <Input id="tx-buyer-rate" type="number" step="0.1" min={0} max={100} value={buyerFeePercent} onChange={(e) => setBuyerFeePercent(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="tx-buyer-fixed" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                    Phí cố định người mua (VNĐ)
                  </label>
                  <Input id="tx-buyer-fixed" type="number" min={0} value={buyerFixedFee} onChange={(e) => setBuyerFixedFee(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="tx-seller-rate" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                    Phí người bán (%)
                  </label>
                  <Input id="tx-seller-rate" type="number" step="0.1" min={0} max={100} value={sellerFeePercent} onChange={(e) => setSellerFeePercent(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="tx-seller-fixed" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                    Phí cố định người bán (VNĐ)
                  </label>
                  <Input id="tx-seller-fixed" type="number" min={0} value={sellerFixedFee} onChange={(e) => setSellerFixedFee(e.target.value)} />
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button variant="primary" size="md" type="submit">
                  Kích hoạt phiên bản mới
                </Button>
              </div>
            </form>
          </Card>

          <Card title="Lịch sử phiên bản biểu phí giao dịch">
            {txPolicies.length === 0 ? (
              <div style={{ color: 'var(--og-color-text-secondary)' }}>Chưa có biểu phí giao dịch nào.</div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--og-color-border)', color: 'var(--og-color-text-secondary)' }}>
                      <th style={{ padding: '10px 8px' }}>Phiên bản / Mã</th>
                      <th style={{ padding: '10px 8px' }}>Phí người mua</th>
                      <th style={{ padding: '10px 8px' }}>Phí người bán</th>
                      <th style={{ padding: '10px 8px' }}>Hiệu lực</th>
                      <th style={{ padding: '10px 8px' }}>Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody>
                    {txPolicies.map((p) => (
                      <tr key={p.feePolicyId} style={{ borderBottom: '1px solid var(--og-color-surface-subtle)' }}>
                        <td style={{ padding: '10px 8px' }}>
                          <strong>v{p.version} • {p.policyCode}</strong>
                          <div style={{ fontSize: '0.76rem', color: 'var(--og-color-text-secondary)' }}>{p.policyName}</div>
                        </td>
                        <td style={{ padding: '10px 8px' }}>
                          {Number((p.buyerFeeRate * 100).toFixed(2))}% + {formatVnd(p.buyerFixedFee)}
                        </td>
                        <td style={{ padding: '10px 8px' }}>
                          {Number((p.sellerFeeRate * 100).toFixed(2))}% + {formatVnd(p.sellerFixedFee)}
                        </td>
                        <td style={{ padding: '10px 8px', fontSize: '0.78rem', color: 'var(--og-color-text-secondary)' }}>
                          {formatDateTime(p.effectiveFrom)}
                        </td>
                        <td style={{ padding: '10px 8px', fontWeight: 700 }}>{p.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      <ConfirmDialog
        isOpen={confirmListingOpen}
        title="Xác nhận ban hành biểu phí đăng tin (UC72)"
        message={`Ban hành mã ${listingCode.trim().toUpperCase()} áp dụng từ ${effectiveFromLocal}? Phiên bản cũ sẽ tự động kết thúc đúng mốc này và toàn bộ lịch sử phí đã thu được giữ nguyên.`}
        confirmText="Xác nhận ban hành"
        cancelText="Hủy bỏ"
        isLoading={isSavingListing}
        onConfirm={() => void handleConfirmCreateListingPolicy()}
        onCancel={() => {
          if (!isSavingListing) setConfirmListingOpen(false);
        }}
      />

      <ConfirmDialog
        isOpen={confirmTxOpen}
        title="Xác nhận kích hoạt biểu phí giao dịch mới"
        message={`Kích hoạt chính sách ${txCode.trim().toUpperCase()} (${txName.trim()})? Các đơn hàng đã tạo trước đó vẫn giữ nguyên biểu phí đã snapshot.`}
        confirmText="Xác nhận kích hoạt"
        cancelText="Hủy bỏ"
        isLoading={isSavingTx}
        onConfirm={() => void handleConfirmCreateTxPolicy()}
        onCancel={() => {
          if (!isSavingTx) setConfirmTxOpen(false);
        }}
      />
    </div>
  );
};
