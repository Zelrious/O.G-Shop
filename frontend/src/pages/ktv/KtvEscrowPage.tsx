import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Select } from '../../shared/components/Select/Select';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import { formatVnd } from '../../shared/utils/currency';
import {
  buildKtvCaseTargetUrl,
  buildKtvOrderDetailUrl,
  EscrowListResponse,
  EscrowMonitorStatus,
  EscrowOrderDetailResponse,
  EscrowOrderItemSummary,
  ktvEscrowApi,
} from '../../features/management/ktvEscrowApi';

const PAGE_SIZE = 20;

const STATUS_OPTIONS = [
  { value: 'ALL', label: 'Tất cả trạng thái ký quỹ' },
  { value: 'HELD', label: 'Đang tạm giữ (HELD)' },
  { value: 'BLOCKED_BY_CASE', label: 'Đang giữ do hồ sơ mở' },
  { value: 'PENDING_CONFIRMATION', label: 'Chờ xác nhận xử lý' },
  { value: 'SETTLEMENT_FAILED', label: 'Xử lý lỗi' },
  { value: 'RELEASED', label: 'Đã giải ngân mô phỏng' },
  { value: 'REFUNDED', label: 'Đã hoàn tiền' },
];

const formatDateTime = (iso: string | null | undefined): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const renderStatusBadge = (status: EscrowMonitorStatus) => {
  const styles: Record<EscrowMonitorStatus, { bg: string; color: string; border: string; label: string }> = {
    HELD: { bg: '#dcfce7', color: '#15803d', border: '#bbf7d0', label: 'ĐANG TẠM GIỮ' },
    BLOCKED_BY_CASE: { bg: '#fee2e2', color: '#b91c1c', border: '#fecaca', label: 'GIỮ TIỀN · HỒ SƠ MỞ' },
    PENDING_CONFIRMATION: { bg: '#fef9c3', color: '#854d0e', border: '#fde047', label: 'CHỜ XÁC NHẬN XỬ LÝ' },
    SETTLEMENT_FAILED: { bg: '#ffedd5', color: '#9a3412', border: '#fdba74', label: 'XỬ LÝ LỖI' },
    RELEASED: { bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe', label: 'ĐÃ GIẢI NGÂN MÔ PHỎNG' },
    REFUNDED: { bg: '#f3e8ff', color: '#7e22ce', border: '#d8b4fe', label: 'ĐÃ HOÀN TIỀN' },
  };
  const s = styles[status];
  return (
    <span
      data-testid={`escrow-status-badge-${status}`}
      style={{
        padding: '3px 8px',
        borderRadius: '12px',
        fontSize: '0.72rem',
        fontWeight: 700,
        background: s.bg,
        color: s.color,
        border: `1px solid ${s.border}`,
        whiteSpace: 'nowrap',
      }}
    >
      {s.label}
    </span>
  );
};

export const KtvEscrowPage: React.FC = () => {
  const navigate = useNavigate();

  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [page, setPage] = useState<number>(0);

  const [listData, setListData] = useState<EscrowListResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [detailOrderId, setDetailOrderId] = useState<number | null>(null);
  const [detailData, setDetailData] = useState<EscrowOrderDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const listSeq = useRef(0);
  const detailSeq = useRef(0);

  const loadList = useCallback(async () => {
    const seq = ++listSeq.current;
    setLoading(true);
    setError(null);
    try {
      const res = await ktvEscrowApi.listEscrowOrders({
        query: appliedQuery,
        status: statusFilter,
        page,
        size: PAGE_SIZE,
      });
      if (seq !== listSeq.current) return;
      setListData(res);
    } catch (err) {
      if (seq !== listSeq.current) return;
      setListData(null);
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Không thể tải danh sách giám sát tiền giữ (Escrow). Vui lòng thử lại.'
      );
    } finally {
      if (seq === listSeq.current) setLoading(false);
    }
  }, [appliedQuery, statusFilter, page]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const openDetail = useCallback(async (orderId: number) => {
    const seq = ++detailSeq.current;
    setDetailOrderId(orderId);
    setDetailLoading(true);
    setDetailError(null);
    setDetailData(null);
    try {
      const res = await ktvEscrowApi.getEscrowOrderDetail(orderId);
      if (seq !== detailSeq.current) return;
      setDetailData(res);
    } catch (err) {
      if (seq !== detailSeq.current) return;
      setDetailError(
        err instanceof Error && err.message
          ? err.message
          : `Không thể tải chi tiết đối soát cho đơn #${orderId}.`
      );
    } finally {
      if (seq === detailSeq.current) setDetailLoading(false);
    }
  }, []);

  const closeDetail = () => {
    setDetailOrderId(null);
    setDetailData(null);
    setDetailError(null);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(0);
    setAppliedQuery(searchInput.trim());
  };

  const handleStatusChange = (val: string) => {
    setPage(0);
    setStatusFilter(val);
  };

  const navigateToCase = (
    caseId: number,
    caseType: string | null | undefined,
    source?: string | null
  ) => {
    navigate(buildKtvCaseTargetUrl(caseId, caseType, source));
  };

  const summary = listData?.summary;
  const items: EscrowOrderItemSummary[] = listData?.items ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--og-color-primary)', letterSpacing: '0.06em' }}>
            UC71 · GIÁM SÁT TIỀN GIỮ &amp; ĐỐI SOÁT KTV
          </span>
          <h1 style={{ fontSize: '1.65rem', margin: '4px 0 6px', color: 'var(--og-color-text-primary)', fontWeight: 800 }}>
            Giám sát tiền giữ (Escrow) theo từng đơn hàng
          </h1>
          <p style={{ margin: 0, color: 'var(--og-color-text-secondary)', fontSize: '0.9rem' }}>
            Tra cứu số tiền đang giữ, đã hoàn, đã giải ngân mô phỏng và lý do giữ tiền theo hạn 72 giờ kể từ giao hàng hợp lệ hoặc hồ sơ đang mở.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadList()}
          disabled={loading}
          className="og-button og-button--outline og-button--sm"
        >
          Tải lại dữ liệu
        </button>
      </div>

      {/* Summary KPI Cards */}
      <div
        data-testid="ktv-escrow-summary"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}
      >
        <div data-testid="summary-held" style={{ background: 'var(--og-color-surface)', padding: '16px', borderRadius: '12px', border: '1px solid var(--og-color-border)' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-secondary)', fontWeight: 600 }}>Tổng tiền đang giữ (Escrow)</div>
          <div style={{ fontSize: '1.4rem', fontWeight: 800, color: 'var(--og-color-primary)', margin: '6px 0 2px' }}>
            {summary ? formatVnd(summary.totalHeldAmountVnd) : '—'}
          </div>
          <div style={{ fontSize: '0.74rem', color: 'var(--og-color-text-muted)' }}>
            Trên {summary?.totalOrdersCount ?? 0} đơn (mỗi khoản cộng 1 lần)
          </div>
        </div>

        <div data-testid="summary-blocked" style={{ background: 'var(--og-color-surface)', padding: '16px', borderRadius: '12px', border: '1px solid var(--og-color-border)' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-secondary)', fontWeight: 600 }}>Giữ tiền do hồ sơ mở</div>
          <div style={{ fontSize: '1.4rem', fontWeight: 800, color: '#dc2626', margin: '6px 0 2px' }}>
            {summary ? formatVnd(summary.totalBlockedByCaseAmountVnd) : '—'}
          </div>
          <div style={{ fontSize: '0.74rem', color: '#dc2626' }}>Bị chặn giải ngân cho đến khi đóng hồ sơ</div>
        </div>

        <div data-testid="summary-pending" style={{ background: 'var(--og-color-surface)', padding: '16px', borderRadius: '12px', border: '1px solid var(--og-color-border)' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-secondary)', fontWeight: 600 }}>Chờ xác nhận / Xử lý lỗi</div>
          <div style={{ fontSize: '1.4rem', fontWeight: 800, color: '#b45309', margin: '6px 0 2px' }}>
            {summary ? formatVnd(summary.totalPendingConfirmationAmountVnd + summary.totalFailedAmountVnd) : '—'}
          </div>
          <div style={{ fontSize: '0.74rem', color: 'var(--og-color-text-muted)' }}>
            Chờ xác nhận: {summary ? formatVnd(summary.totalPendingConfirmationAmountVnd) : '—'} · Lỗi: {summary ? formatVnd(summary.totalFailedAmountVnd) : '—'}
          </div>
        </div>

        <div data-testid="summary-released" style={{ background: 'var(--og-color-surface)', padding: '16px', borderRadius: '12px', border: '1px solid var(--og-color-border)' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-secondary)', fontWeight: 600 }}>Đã giải ngân mô phỏng (CONFIRMED)</div>
          <div style={{ fontSize: '1.4rem', fontWeight: 800, color: '#2563eb', margin: '6px 0 2px' }}>
            {summary ? formatVnd(summary.totalReleasedSimulatedAmountVnd) : '—'}
          </div>
          <div style={{ fontSize: '0.74rem', color: 'var(--og-color-text-muted)' }}>
            Đã hoàn tiền: {summary ? formatVnd(summary.totalRefundedAmountVnd) : '—'}
          </div>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <form
        onSubmit={handleSearchSubmit}
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
          background: 'var(--og-color-surface)',
          padding: '14px 16px',
          borderRadius: '12px',
          border: '1px solid var(--og-color-border)',
        }}
      >
        <div style={{ display: 'flex', gap: '8px', flex: '1 1 320px', maxWidth: '480px' }}>
          <div style={{ position: 'relative', flex: 1 }}>
            <span
              style={{
                position: 'absolute',
                left: '12px',
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--og-color-text-muted)',
                display: 'flex',
              }}
            >
              <ConsoleIcons.Search size={16} />
            </span>
            <input
              type="text"
              aria-label="Tìm theo mã đơn"
              placeholder="Tìm theo mã đơn (vd: ORD-123 hoặc 123), người mua, người bán..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              style={{
                width: '100%',
                padding: '9px 12px 9px 36px',
                background: 'var(--og-color-surface)',
                border: '1px solid var(--og-color-border-strong)',
                borderRadius: '8px',
                color: 'var(--og-color-text-primary)',
                fontSize: '0.88rem',
                boxSizing: 'border-box',
              }}
            />
          </div>
          <button type="submit" className="og-button og-button--primary og-button--sm">
            Tìm kiếm
          </button>
          {appliedQuery && (
            <button
              type="button"
              className="og-button og-button--outline og-button--sm"
              onClick={() => {
                setSearchInput('');
                setAppliedQuery('');
                setPage(0);
              }}
            >
              Xóa lọc
            </button>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ fontSize: '0.84rem', color: 'var(--og-color-text-secondary)', fontWeight: 600 }}>Trạng thái:</span>
          <Select
            hideLabel
            label="Trạng thái ký quỹ"
            value={statusFilter}
            onChange={handleStatusChange}
            options={STATUS_OPTIONS}
          />
        </div>
      </form>

      {/* Error State */}
      {error && (
        <div
          role="alert"
          data-testid="ktv-escrow-error"
          style={{
            padding: '14px 16px',
            borderRadius: '10px',
            background: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#991b1b',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          <span>{error}</span>
          <button type="button" onClick={() => void loadList()} className="og-button og-button--outline og-button--sm">
            Thử lại
          </button>
        </div>
      )}

      {/* Table */}
      <div
        style={{
          background: 'var(--og-color-surface)',
          borderRadius: '12px',
          border: '1px solid var(--og-color-border)',
          overflow: 'hidden',
        }}
      >
        <div style={{ overflowX: 'auto' }}>
          <table data-testid="ktv-escrow-table" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.86rem' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--og-color-border)', color: 'var(--og-color-text-secondary)', background: 'var(--og-color-bg)' }}>
                <th style={{ padding: '12px 14px', whiteSpace: 'nowrap' }}>Đơn hàng / Nhóm</th>
                <th style={{ padding: '12px 14px', whiteSpace: 'nowrap' }}>Sản phẩm &amp; Các bên</th>
                <th style={{ padding: '12px 14px', whiteSpace: 'nowrap' }}>Cơ cấu khoản tiền</th>
                <th style={{ padding: '12px 14px', whiteSpace: 'nowrap' }}>Đang giữ / Đã xử lý</th>
                <th style={{ padding: '12px 14px', whiteSpace: 'nowrap' }}>Trạng thái &amp; Lý do giữ tiền</th>
                <th style={{ padding: '12px 14px', whiteSpace: 'nowrap' }}>Mốc 72 giờ</th>
                <th style={{ padding: '12px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}>Tra cứu</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} data-testid="ktv-escrow-loading" style={{ padding: '36px', textAlign: 'center', color: 'var(--og-color-text-muted)' }}>
                    Đang tải dữ liệu giám sát tiền giữ...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} data-testid="ktv-escrow-empty" style={{ padding: '36px', textAlign: 'center', color: 'var(--og-color-text-secondary)' }}>
                    Không tìm thấy đơn hàng ký quỹ nào phù hợp với điều kiện lọc hiện tại.
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr
                    key={item.orderId}
                    data-testid={`escrow-row-${item.orderId}`}
                    style={{ borderBottom: '1px solid var(--og-color-surface-subtle, #f1f5f9)' }}
                  >
                    <td style={{ padding: '12px 14px', verticalAlign: 'top' }}>
                      <div style={{ fontWeight: 700, fontFamily: 'monospace', color: 'var(--og-color-text-primary)' }}>
                        {item.orderCode}
                      </div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--og-color-text-muted)' }}>
                        Đơn: {item.orderStatus}
                      </div>
                      {item.checkoutGroupId && (
                        <div style={{ fontSize: '0.72rem', color: 'var(--og-color-text-muted)' }}>
                          Nhóm: {item.checkoutGroupId.slice(0, 8)}… ({item.groupOrderCount} đơn)
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '12px 14px', maxWidth: '220px', verticalAlign: 'top' }}>
                      <div style={{ fontWeight: 600, color: 'var(--og-color-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.primaryProductTitle} {item.itemCount > 1 ? `(+${item.itemCount - 1})` : ''}
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-secondary)' }}>Mua: {item.buyerName}</div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-secondary)' }}>Bán: {item.sellerName}</div>
                    </td>
                    <td style={{ padding: '12px 14px', verticalAlign: 'top', whiteSpace: 'nowrap', fontSize: '0.8rem' }}>
                      <div>Buyer trả hàng: <strong>{formatVnd(item.buyerPaidGoodsVnd)}</strong></div>
                      <div>Phí giao: {formatVnd(item.shippingFeeVnd)}</div>
                      <div>
                        Tài trợ sàn: Voucher {formatVnd(item.voucherSubsidyVnd)} · Xu {formatVnd(item.pointsSubsidyVnd)}
                      </div>
                    </td>
                    <td style={{ padding: '12px 14px', verticalAlign: 'top', whiteSpace: 'nowrap', fontSize: '0.82rem' }}>
                      <div>
                        Đang giữ: <strong style={{ color: 'var(--og-color-primary)' }}>{formatVnd(item.heldAmountVnd)}</strong>
                      </div>
                      <div>
                        Giải ngân mô phỏng: <strong style={{ color: '#2563eb' }}>{formatVnd(item.releasedSimulatedAmountVnd)}</strong>
                      </div>
                      {item.refundedAmountVnd > 0 && (
                        <div>
                          Đã hoàn: <strong style={{ color: '#7e22ce' }}>{formatVnd(item.refundedAmountVnd)}</strong>
                        </div>
                      )}
                      {item.pendingConfirmationAmountVnd > 0 && (
                        <div style={{ color: '#854d0e' }}>
                          Chờ xác nhận: <strong>{formatVnd(item.pendingConfirmationAmountVnd)}</strong>
                        </div>
                      )}
                      {item.failedOperationAmountVnd > 0 && (
                        <div style={{ color: '#9a3412' }}>
                          Xử lý lỗi: <strong>{formatVnd(item.failedOperationAmountVnd)}</strong>
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '12px 14px', maxWidth: '260px', verticalAlign: 'top' }}>
                      <div style={{ marginBottom: 4 }}>{renderStatusBadge(item.escrowStatus)}</div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--og-color-text-secondary)' }}>
                        {item.holdReasonLabel}
                      </div>
                      {item.hasReleaseDecision && !item.releaseConfirmed && (
                        <div style={{ fontSize: '0.74rem', color: '#b45309', marginTop: 2, fontWeight: 600 }}>
                          Có quyết định giải ngân · Chưa xác nhận thành công
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '12px 14px', verticalAlign: 'top', fontSize: '0.78rem', color: 'var(--og-color-text-secondary)', whiteSpace: 'nowrap' }}>
                      <div>Giao hợp lệ: {formatDateTime(item.validDeliveredAt)}</div>
                      <div>Hạn 72h: <strong>{formatDateTime(item.releaseDeadlineAt)}</strong></div>
                    </td>
                    <td style={{ padding: '12px 14px', textAlign: 'right', verticalAlign: 'top', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end' }}>
                        <button
                          type="button"
                          onClick={() => void openDetail(item.orderId)}
                          className="og-button og-button--outline og-button--sm"
                        >
                          Chi tiết đối soát
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate(buildKtvOrderDetailUrl(item.orderId))}
                          className="og-button og-button--outline og-button--sm"
                        >
                          Mở đơn
                        </button>
                        {item.hasOpenBlockingCase && item.openCaseId && (
                          <button
                            type="button"
                            onClick={() => navigateToCase(item.openCaseId!, item.openCaseType, item.openCaseSource)}
                            className="og-button og-button--sm"
                            style={{ background: '#fee2e2', color: '#991b1b', border: '1px solid #fecaca' }}
                          >
                            Mở hồ sơ #{item.openCaseId}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {listData && listData.totalPages > 1 && (
          <div
            data-testid="ktv-escrow-pagination"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '12px 16px',
              borderTop: '1px solid var(--og-color-border)',
              fontSize: '0.84rem',
            }}
          >
            <span style={{ color: 'var(--og-color-text-secondary)' }}>
              Trang {listData.page + 1} / {listData.totalPages} ({listData.totalElements} đơn)
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="og-button og-button--outline og-button--sm"
                disabled={page === 0 || loading}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
              >
                Trang trước
              </button>
              <button
                type="button"
                className="og-button og-button--outline og-button--sm"
                disabled={!listData.hasNext || loading}
                onClick={() => setPage((p) => p + 1)}
              >
                Trang sau
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Detail Reconciliation Modal (Read-only + Navigation) */}
      {detailOrderId !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Chi tiết đối soát đơn #${detailOrderId}`}
          data-testid="ktv-escrow-detail-modal"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '16px',
          }}
        >
          <div
            style={{
              background: 'var(--og-color-surface)',
              borderRadius: '14px',
              border: '1px solid var(--og-color-border)',
              padding: '22px',
              width: '100%',
              maxWidth: '780px',
              maxHeight: '90vh',
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 800 }}>
                Chi tiết đối soát tiền giữ: ORD-{detailOrderId}
              </h2>
              <button
                type="button"
                aria-label="Đóng chi tiết đối soát"
                onClick={closeDetail}
                style={{ background: 'transparent', border: 'none', fontSize: '1.2rem', cursor: 'pointer', color: 'var(--og-color-text-muted)' }}
              >
                ✕
              </button>
            </div>

            {detailLoading && <p style={{ color: 'var(--og-color-text-muted)' }}>Đang tải chi tiết sổ bút toán...</p>}
            {detailError && (
              <div role="alert" style={{ padding: '10px 14px', borderRadius: 8, background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b' }}>
                {detailError}
              </div>
            )}

            {detailData && (
              <>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    {renderStatusBadge(detailData.order.escrowStatus)}
                    <span style={{ fontSize: '0.84rem', color: 'var(--og-color-text-secondary)' }}>
                      {detailData.order.holdReasonLabel}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="og-button og-button--outline og-button--sm"
                      onClick={() => navigate(buildKtvOrderDetailUrl(detailData.order.orderId))}
                    >
                      Mở đơn hàng
                    </button>
                    {detailData.relatedCases.length > 0 && (
                      <button
                        type="button"
                        className="og-button og-button--primary og-button--sm"
                        onClick={() =>
                          navigateToCase(
                            detailData.relatedCases[0].caseId,
                            detailData.relatedCases[0].caseType,
                            detailData.relatedCases[0].source
                          )
                        }
                      >
                        Mở hồ sơ #{detailData.relatedCases[0].caseId}
                      </button>
                    )}
                  </div>
                </div>

                {/* Financial Breakdown */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
                  <div style={{ padding: 10, borderRadius: 8, background: 'var(--og-color-bg)' }}>
                    <div style={{ fontSize: '0.74rem', color: 'var(--og-color-text-muted)' }}>Tiền hàng Buyer thực trả</div>
                    <strong>{formatVnd(detailData.order.buyerPaidGoodsVnd)}</strong>
                  </div>
                  <div style={{ padding: 10, borderRadius: 8, background: 'var(--og-color-bg)' }}>
                    <div style={{ fontSize: '0.74rem', color: 'var(--og-color-text-muted)' }}>Phí giao hàng</div>
                    <strong>{formatVnd(detailData.order.shippingFeeVnd)}</strong>
                  </div>
                  <div style={{ padding: 10, borderRadius: 8, background: 'var(--og-color-bg)' }}>
                    <div style={{ fontSize: '0.74rem', color: 'var(--og-color-text-muted)' }}>Tài trợ Voucher / Xu</div>
                    <strong>
                      {formatVnd(detailData.order.voucherSubsidyVnd)} / {formatVnd(detailData.order.pointsSubsidyVnd)}
                    </strong>
                  </div>
                  <div style={{ padding: 10, borderRadius: 8, background: 'var(--og-color-bg)' }}>
                    <div style={{ fontSize: '0.74rem', color: 'var(--og-color-text-muted)' }}>Đang giữ (Escrow)</div>
                    <strong style={{ color: 'var(--og-color-primary)' }}>{formatVnd(detailData.order.heldAmountVnd)}</strong>
                  </div>
                  <div style={{ padding: 10, borderRadius: 8, background: 'var(--og-color-bg)' }}>
                    <div style={{ fontSize: '0.74rem', color: 'var(--og-color-text-muted)' }}>Đã giải ngân mô phỏng</div>
                    <strong style={{ color: '#2563eb' }}>{formatVnd(detailData.order.releasedSimulatedAmountVnd)}</strong>
                  </div>
                  <div style={{ padding: 10, borderRadius: 8, background: 'var(--og-color-bg)' }}>
                    <div style={{ fontSize: '0.74rem', color: 'var(--og-color-text-muted)' }}>Đã hoàn tiền</div>
                    <strong style={{ color: '#7e22ce' }}>{formatVnd(detailData.order.refundedAmountVnd)}</strong>
                  </div>
                </div>

                {/* Sibling orders in checkout group */}
                {detailData.siblingOrderIds.length > 0 && (
                  <div style={{ fontSize: '0.84rem', padding: '10px 12px', borderRadius: 8, background: 'var(--og-color-bg)', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span>Các đơn khác cùng nhóm thanh toán:</span>
                    {detailData.siblingOrderIds.map((sibId) => (
                      <button
                        key={sibId}
                        type="button"
                        className="og-button og-button--outline og-button--sm"
                        onClick={() => void openDetail(sibId)}
                      >
                        ORD-{sibId}
                      </button>
                    ))}
                  </div>
                )}

                {/* Fund Components */}
                <div>
                  <h3 style={{ margin: '0 0 6px', fontSize: '0.95rem' }}>Thành phần tiền ký quỹ (order_fund_components)</h3>
                  {detailData.fundComponents.length === 0 ? (
                    <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--og-color-text-muted)' }}>Chưa có thành phần tiền.</p>
                  ) : (
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                      <thead>
                        <tr style={{ borderBottom: '1px solid var(--og-color-border)', textAlign: 'left' }}>
                          <th style={{ padding: '6px' }}>Loại khoản</th>
                          <th style={{ padding: '6px', textAlign: 'right' }}>Đã xác nhận</th>
                          <th style={{ padding: '6px', textAlign: 'right' }}>Đang giữ lệnh</th>
                          <th style={{ padding: '6px', textAlign: 'right' }}>Đã hoàn</th>
                          <th style={{ padding: '6px', textAlign: 'right' }}>Đã giải ngân</th>
                          <th style={{ padding: '6px', textAlign: 'right' }}>Còn đang giữ</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detailData.fundComponents.map((c) => (
                          <tr key={c.componentId} style={{ borderBottom: '1px solid var(--og-color-surface-subtle, #f1f5f9)' }}>
                            <td style={{ padding: '6px', fontWeight: 600 }}>{c.componentType}</td>
                            <td style={{ padding: '6px', textAlign: 'right' }}>{formatVnd(c.confirmedAmountVnd)}</td>
                            <td style={{ padding: '6px', textAlign: 'right' }}>{formatVnd(c.reservedAmountVnd)}</td>
                            <td style={{ padding: '6px', textAlign: 'right' }}>{formatVnd(c.refundedAmountVnd)}</td>
                            <td style={{ padding: '6px', textAlign: 'right' }}>{formatVnd(c.releasedAmountVnd)}</td>
                            <td style={{ padding: '6px', textAlign: 'right', fontWeight: 700 }}>{formatVnd(c.remainingHeldVnd)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Settlement Operations Ledger */}
                <div>
                  <h3 style={{ margin: '0 0 6px', fontSize: '0.95rem' }}>Sổ bút toán giải ngân &amp; hoàn tiền (settlement_operations)</h3>
                  {detailData.settlementOperations.length === 0 ? (
                    <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--og-color-text-muted)' }}>Chưa phát sinh bút toán giải ngân hoặc hoàn tiền.</p>
                  ) : (
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                      <thead>
                        <tr style={{ borderBottom: '1px solid var(--og-color-border)', textAlign: 'left' }}>
                          <th style={{ padding: '6px' }}>Nghiệp vụ</th>
                          <th style={{ padding: '6px' }}>Khoản</th>
                          <th style={{ padding: '6px' }}>Căn cứ</th>
                          <th style={{ padding: '6px' }}>Trạng thái</th>
                          <th style={{ padding: '6px', textAlign: 'right' }}>Số tiền</th>
                          <th style={{ padding: '6px' }}>Xác nhận lúc / Lý do lỗi</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detailData.settlementOperations.map((op) => (
                          <tr key={op.operationId} style={{ borderBottom: '1px solid var(--og-color-surface-subtle, #f1f5f9)' }}>
                            <td style={{ padding: '6px', fontWeight: 600 }}>{op.operationType}</td>
                            <td style={{ padding: '6px' }}>{op.componentType}</td>
                            <td style={{ padding: '6px' }}>{op.causeType}</td>
                            <td style={{ padding: '6px', fontWeight: 700 }}>{op.state}</td>
                            <td style={{ padding: '6px', textAlign: 'right' }}>{formatVnd(op.amountVnd)}</td>
                            <td style={{ padding: '6px' }}>
                              {op.state === 'CONFIRMED'
                                ? `${formatDateTime(op.confirmedAt)} (${op.provider ?? 'SIMULATED'})`
                                : op.failureReason || 'Chưa xác nhận'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Related Cases */}
                {detailData.relatedCases.length > 0 && (
                  <div>
                    <h3 style={{ margin: '0 0 6px', fontSize: '0.95rem' }}>Hồ sơ trả hàng / tranh chấp liên quan</h3>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {detailData.relatedCases.map((rc) => (
                        <div
                          key={`${rc.source}-${rc.caseId}`}
                          style={{
                            padding: '8px 10px',
                            borderRadius: 8,
                            background: 'var(--og-color-bg)',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 8,
                            fontSize: '0.82rem',
                          }}
                        >
                          <div>
                            <strong>#{rc.caseId} ({rc.caseType})</strong> · Trạng thái: <strong>{rc.state}</strong>
                            {rc.latestDecisionOutcome && ` · Quyết định: ${rc.latestDecisionOutcome}`}
                          </div>
                          <button
                            type="button"
                            className="og-button og-button--outline og-button--sm"
                            onClick={() => navigateToCase(rc.caseId, rc.caseType, rc.source)}
                          >
                            Mở hồ sơ #{rc.caseId}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--og-color-text-muted)' }}>
                  {detailData.reconciliationNote}
                </p>
              </>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" onClick={closeDetail} className="og-button og-button--primary og-button--sm">
                Đóng lại
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
