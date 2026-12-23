import { useState } from 'react';
import { Alert, Badge, Button } from '../../shared/components';
import { formatVnd } from '../../shared/utils/currency';
import { OPERATION_STATE, operationLabel } from '../management/escrowLabels';
import { returnCaseApi, type SettlementOperationSummary } from './returnCaseApi';

/** Kiểm tra và xác nhận các lệnh hoàn tiền, giải ngân của một đơn. */
export function Uc83SettlementConfirmPanel({ orderId }: { orderId: number }) {
  const [operations, setOperations] = useState<SettlementOperationSummary[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);

  const loadSettlements = async (preserveMessage = false) => {
    setLoading(true);
    if (!preserveMessage) setMessage(null);
    try {
      setOperations(await returnCaseApi.listOrderSettlements(orderId));
    } catch (err) {
      setMessage({ type: 'danger', text: err instanceof Error ? err.message : 'Không thể tải danh sách lệnh hoàn tiền.' });
    } finally {
      setLoading(false);
    }
  };

  const handleConfirm = async (operation: SettlementOperationSummary) => {
    setConfirmingId(operation.operationId);
    setMessage(null);
    try {
      const res = await returnCaseApi.confirmSettlementOperation(operation.operationId);
      setMessage({
        type: 'success',
        text: `Đã xác nhận lệnh "${operationLabel(operation.operationType)}" ${formatVnd(operation.amount)}. Hoàn ${res.coinsCredited.toLocaleString('vi-VN')} xu.`,
      });
      await loadSettlements(true);
    } catch (err) {
      setMessage({ type: 'danger', text: err instanceof Error ? err.message : 'Xác nhận lệnh hoàn tiền thất bại.' });
    } finally {
      setConfirmingId(null);
    }
  };

  return (
    <section className="og-cx-section" data-testid="uc83-settlement-confirm-panel">
      <h3>Lệnh hoàn tiền và giải ngân</h3>
      <div className="og-cx-stack">
        {message && <Alert type={message.type} role={message.type === 'success' ? 'status' : 'alert'}>{message.text}</Alert>}
        {operations?.length === 0 && <p className="og-cx-text">Đơn ORD-{orderId} chưa có lệnh hoàn tiền hoặc giải ngân.</p>}
        {operations && operations.length > 0 && (
          <ul className="og-cx-links">
            {operations.map((operation) => {
              const state = OPERATION_STATE[operation.state] ?? { label: operation.state, variant: 'neutral' as const };
              return (
                <li key={operation.operationId}>
                  <div>
                    <strong>{operationLabel(operation.operationType)}: {formatVnd(operation.amount)}</strong>{' '}
                    <Badge variant={state.variant}>{state.label}</Badge>
                  </div>
                  {operation.state === 'REQUESTED' && (
                    <Button size="sm" isLoading={confirmingId === operation.operationId} disabled={confirmingId !== null} onClick={() => void handleConfirm(operation)}>Xác nhận hoàn tiền</Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div><Button variant="outline" size="sm" disabled={loading} onClick={() => void loadSettlements()}>{loading ? 'Đang tải…' : 'Kiểm tra lệnh hoàn tiền'}</Button></div>
      </div>
    </section>
  );
}
