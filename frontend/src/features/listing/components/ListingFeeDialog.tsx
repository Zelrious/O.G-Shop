import { useEffect, useRef, useState } from 'react';
import { listingApi } from '../listingApi';
import { LISTING_STATUS_LABELS, type ListingFeeSummary } from '../types';
import { Alert, Badge, Button, Modal } from '../../../shared/components';
import { formatNumber, formatVnd } from '../../../shared/utils/currency';

interface Props { productId: number; onClose: () => void; onPaid: () => void }
export function ListingFeeDialog({ productId, onClose, onPaid }: Props) {
  const [fee, setFee] = useState<ListingFeeSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const command = useRef<{ chargeId: string; version: number; key: string } | null>(null);
  const inFlight = useRef(false);
  useEffect(() => {
    let ignore = false;
    setLoading(true); setError(null);
    listingApi.getListingFee(productId).then(value => { if (!ignore) setFee(value); })
      .catch((e: unknown) => { if (!ignore) setError(e instanceof Error ? e.message : 'Không tải được khoản phí.'); })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [productId, refresh]);
  const pay = async () => {
    if (!fee?.chargeId || inFlight.current) return;
    inFlight.current = true;
    if (command.current?.chargeId !== fee.chargeId || command.current?.version !== fee.version)
      command.current = { chargeId: fee.chargeId, version: fee.version, key: crypto.randomUUID() };
    setBusy(true); setError(null);
    try {
      const result = await listingApi.payListingFee(productId, { chargeId: command.current.chargeId, expectedVersion: command.current.version, commandKey: command.current.key });
      if (result.status !== 'ACTIVE') { setFee(result); setError('Phí đã ghi nhận. Tin hiện chưa ở trạng thái mở bán; hãy tải lại kết quả.'); }
      else onPaid();
    } catch (e: unknown) { setError(e instanceof Error ? e.message : 'Chưa xác nhận được thanh toán. Thử lại với cùng mã.'); }
    finally { inFlight.current = false; setBusy(false); }
  };
  const canPay = Boolean(fee?.chargeId) && fee!.amountDue > 0 && fee!.status === 'APPROVED_AWAITING_FEE';
  return (
    <Modal
      title="Phí đăng tin"
      closeLabel="Đóng khoản phí"
      busy={busy}
      onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={() => setRefresh(n => n + 1)} disabled={busy || loading}>Tải lại khoản phí</Button>
        <Button disabled={busy || loading || !canPay} onClick={pay}>{busy ? 'Đang xác nhận...' : 'Xác nhận thanh toán mô phỏng'}</Button>
      </>}
    >
      <div className="og-return">
        {loading ? <p aria-busy="true" role="status">Đang tải khoản phí…</p> : fee && <>
          <div className="og-panel__head">
            <strong>{fee.title}</strong>
            <Badge variant={fee.status === 'ACTIVE' ? 'success' : 'warning'}>{LISTING_STATUS_LABELS[fee.status] ?? 'Đã đổi trạng thái'}</Badge>
          </div>
          <dl className="og-facts">
            <div><dt>Tổng giá trị món</dt><dd>{fee.listedTotal === null ? 'Chưa xác định' : formatVnd(fee.listedTotal)}</dd></div>
            <div><dt>Số lượng</dt><dd>{formatNumber(fee.quantity)}</dd></div>
            <div><dt>Phí đăng</dt><dd>{formatVnd(fee.computedFee)}</dd></div>
            <div><dt>Đã trả</dt><dd>{formatVnd(fee.totalPaid)}</dd></div>
            <div className="is-total"><dt>Còn phải trả</dt><dd>{formatVnd(fee.amountDue)}</dd></div>
          </dl>
          <p className="og-muted">Đây là thanh toán mô phỏng, không trừ tiền thật.</p>
        </>}
        {error && <div role="alert"><Alert type="danger">{error}</Alert></div>}
      </div>
    </Modal>
  );
}
