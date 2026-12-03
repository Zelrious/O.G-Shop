import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, PageHeader, Select } from '../../shared/components';
import {
  AdminAssigneeOption,
  AdminEscalatedCaseSummary,
  ReturnCaseDetail,
  returnCaseApi,
} from '../../features/disputes/returnCaseApi';
import { Uc83SettlementConfirmPanel } from '../../features/disputes/Uc83SettlementConfirmPanel';
import './admin-escalated-cases.css';

export const AdminEscalatedCasesPage: React.FC = () => {
  const [items, setItems] = useState<AdminEscalatedCaseSummary[]>([]);
  const [adminOptions, setAdminOptions] = useState<AdminAssigneeOption[]>([]);
  const [systemIssues, setSystemIssues] = useState<ReturnCaseDetail[]>([]);
  const [handoverAdminId, setHandoverAdminId] = useState('');
  const [handoverReason, setHandoverReason] = useState('');
  const [selectedSysIssue, setSelectedSysIssue] = useState<ReturnCaseDetail | null>(null);
  const [sysResolution, setSysResolution] = useState<'CONFIRM_ISSUE' | 'REJECT_ISSUE'>('CONFIRM_ISSUE');
  const [sysDecisionReason, setSysDecisionReason] = useState('');
  const [compVoucherId, setCompVoucherId] = useState('');
  const [compRecipientId, setCompRecipientId] = useState('');
  const [compReason, setCompReason] = useState('');
  const [page, setPage] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [totalElements, setTotalElements] = useState(0);
  const [ktvIdFilter, setKtvIdFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  const [selected, setSelected] = useState<AdminEscalatedCaseSummary | null>(null);
  const [outcome, setOutcome] = useState<'FULL_GOODS_REFUND' | 'EXEMPT_GOODS_REFUND'>('FULL_GOODS_REFUND');
  const [reason, setReason] = useState('');
  const [confirmStep, setConfirmStep] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const loadEscalated = useCallback(async (targetPage = page) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const parsedKtvId = ktvIdFilter.trim() ? Number(ktvIdFilter.trim()) : undefined;
      const res = await returnCaseApi.getAdminEscalatedCases({
        page: targetPage,
        size: 20,
        ktvId: Number.isFinite(parsedKtvId) ? parsedKtvId : undefined,
      });
      setItems(res.content || []);
      setPage(res.page ?? targetPage);
      setTotalPages(res.totalPages ?? 0);
      setTotalElements(res.totalElements ?? 0);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tải danh sách hồ sơ leo thang SLA.');
    } finally {
      setLoading(false);
    }
  }, [ktvIdFilter, page]);

  useEffect(() => {
    void loadEscalated(0);
    if (typeof returnCaseApi.getAdminAssignees === 'function') {
      returnCaseApi.getAdminAssignees().then((rows) => setAdminOptions(rows || [])).catch(() => setAdminOptions([]));
    }
    if (typeof returnCaseApi.getAdminSystemIssues === 'function') {
      returnCaseApi.getAdminSystemIssues().then((rows) => setSystemIssues(rows || [])).catch(() => setSystemIssues([]));
    }
  }, [loadEscalated]);

  const handleOpenDrawer = (item: AdminEscalatedCaseSummary) => {
    setSelected(item);
    setOutcome('FULL_GOODS_REFUND');
    setReason('');
    setConfirmStep(false);
    setDrawerError(null);
  };

  const handleSubmitDecision = async () => {
    if (!selected) return;
    if (reason.trim().length < 10) {
      setDrawerError('Lý do quyết định của Admin cần tối thiểu 10 ký tự.');
      return;
    }
    setSubmitting(true);
    setDrawerError(null);
    try {
      await returnCaseApi.adminDecideRound2(selected.caseId, {
        outcome,
        reason: reason.trim(),
      });
      setBannerSuccess(`Đã ban hành quyết định cuối cùng (${outcome}) cho hồ sơ #${selected.caseId}.`);
      setSelected(null);
      await loadEscalated(page);
    } catch (err) {
      setDrawerError(err instanceof Error ? err.message : 'Không thể gửi quyết định Vòng 2.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleHandover = async () => {
    if (!selected || !handoverAdminId || handoverReason.trim().length < 5) {
      setDrawerError('Vui lòng chọn Admin mới và nhập lý do bàn giao tối thiểu 5 ký tự.');
      return;
    }
    setSubmitting(true);
    setDrawerError(null);
    try {
      await returnCaseApi.adminHandoverCase(selected.caseId, Number(handoverAdminId), handoverReason.trim());
      setBannerSuccess(`Đã bàn giao hồ sơ #${selected.caseId} sang Admin #${handoverAdminId}.`);
      setHandoverReason('');
      setSelected(null);
      await loadEscalated(page);
    } catch (err) {
      setDrawerError(err instanceof Error ? err.message : 'Không thể bàn giao hồ sơ.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecideSysIssue = async () => {
    if (!selectedSysIssue || sysDecisionReason.trim().length < 5) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await returnCaseApi.adminDecideSystemIssue(selectedSysIssue.caseId, sysResolution, sysDecisionReason.trim());
      setBannerSuccess(`Đã xử lý SYSTEM_ISSUE #${selectedSysIssue.caseId} (${sysResolution}).`);
      setSelectedSysIssue(null);
      setSysDecisionReason('');
      const refreshed = await returnCaseApi.getAdminSystemIssues();
      setSystemIssues(refreshed || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể quyết định SYSTEM_ISSUE.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGrantVoucherComp = async () => {
    if (!selectedSysIssue || !compVoucherId || !compRecipientId || compReason.trim().length < 5) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await returnCaseApi.grantAdminCompensation(selectedSysIssue.caseId, {
        compensationType: 'VOUCHER',
        recipientId: Number(compRecipientId),
        voucherId: Number(compVoucherId),
        reason: compReason.trim(),
      });
      setBannerSuccess(res.message);
      setCompReason('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể cấp voucher bồi thường.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="og-esc-page">
      <PageHeader
        title="Hồ sơ Trả hàng Leo thang SLA (Admin)"
        description="Danh sách các hồ sơ Vòng 2 quá hạn SLA 48 giờ của KTV và khiếu nại hệ thống cần Quản trị viên ra phán quyết cuối cùng."
      />

      {bannerSuccess && (
        <Alert type="success" role="status">
          {bannerSuccess}
        </Alert>
      )}

      {errorMsg && <Alert type="danger">{errorMsg}</Alert>}

      <section className="og-esc-toolbar" aria-label="Bộ lọc hồ sơ leo thang">
        <div className="og-esc-toolbar__group">
          <input
            type="text"
            className="og-esc-input"
            aria-label="Lọc theo KTV ID"
            placeholder="Lọc theo KTV ID..."
            value={ktvIdFilter}
            onChange={(e) => setKtvIdFilter(e.target.value)}
            style={{ minWidth: 190 }}
          />
          <button
            type="button"
            className="og-button og-button--secondary og-button--sm"
            onClick={() => void loadEscalated(0)}
            disabled={loading}
          >
            {loading ? 'Đang tải...' : 'Làm mới danh sách'}
          </button>
        </div>
        <span className="og-esc-toolbar__count">
          Tổng số hồ sơ leo thang: <strong>{totalElements}</strong>
        </span>
      </section>

      {items.length === 0 && !loading ? (
        <div className="og-esc-empty">
          Hiện chưa có hồ sơ trả hàng nào bị leo thang quá hạn SLA.
        </div>
      ) : (
        <div className="og-esc-card">
          <div className="og-esc-table-wrap">
            <table className="og-esc-table">
              <thead>
                <tr>
                  <th>Case #</th>
                  <th>Đơn hàng #</th>
                  <th>Trạng thái</th>
                  <th>KTV phụ trách</th>
                  <th>Hạn SLA</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.caseId}>
                    <td><strong>#{item.caseId}</strong></td>
                    <td>#{item.orderId}</td>
                    <td><Badge variant="warning">{item.state}</Badge></td>
                    <td>{item.assignedKtvId ? `KTV #${item.assignedKtvId}` : 'Chưa gán'}</td>
                    <td>
                      {item.slaDeadline ? new Date(item.slaDeadline).toLocaleString('vi-VN') : '—'}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="og-button og-button--primary og-button--sm"
                        onClick={() => handleOpenDrawer(item)}
                      >
                        Xét duyệt Vòng 2
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {totalPages > 1 && (
        <div className="og-esc-pagination">
          <button
            type="button"
            disabled={page <= 0 || loading}
            onClick={() => void loadEscalated(page - 1)}
            className="og-button og-button--secondary og-button--sm"
          >
            Trang trước
          </button>
          <span>
            Trang {page + 1} / {totalPages}
          </span>
          <button
            type="button"
            disabled={page + 1 >= totalPages || loading}
            onClick={() => void loadEscalated(page + 1)}
            className="og-button og-button--secondary og-button--sm"
          >
            Trang sau
          </button>
        </div>
      )}

      {selected && (
        <div className="og-esc-drawer-backdrop" onClick={() => setSelected(null)}>
          <div className="og-esc-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="og-esc-drawer__head">
              <h3 className="og-esc-drawer__title">Phán quyết Admin Vòng 2 — Case #{selected.caseId}</h3>
              <button type="button" onClick={() => setSelected(null)} className="og-button og-button--secondary og-button--sm">
                Đóng
              </button>
            </div>

            <div className="og-esc-drawer__meta">
              Đơn hàng: <strong>#{selected.orderId}</strong> · Trạng thái: <strong>{selected.state}</strong>
            </div>

            {drawerError && <Alert type="danger">{drawerError}</Alert>}

            <Select
              label="Kết quả phán quyết cuối cùng"
              value={outcome}
              onChange={(val) => {
                setOutcome(val as 'FULL_GOODS_REFUND' | 'EXEMPT_GOODS_REFUND');
                setConfirmStep(false);
              }}
              options={[
                { value: 'FULL_GOODS_REFUND', label: 'Hoàn tiền hàng 100% cho Người mua' },
                { value: 'EXEMPT_GOODS_REFUND', label: 'Miễn hoàn tiền hàng, giải ngân cho Người bán' },
              ]}
            />

            <div className="og-esc-field">
              <label className="og-esc-field__label">Lý do phán quyết (tối thiểu 10 ký tự):</label>
              <textarea
                className="og-esc-textarea"
                rows={4}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Nhập căn cứ bằng chứng và quyết định của Quản trị viên..."
              />
            </div>

            {!confirmStep ? (
              <button
                type="button"
                className="og-button og-button--primary"
                onClick={() => setConfirmStep(true)}
                disabled={submitting || reason.trim().length < 10}
              >
                Tiếp tục xác nhận phán quyết
              </button>
            ) : (
              <div className="og-esc-actions-row">
                <button
                  type="button"
                  className="og-button og-button--secondary"
                  onClick={() => setConfirmStep(false)}
                  disabled={submitting}
                >
                  Quay lại
                </button>
                <button
                  type="button"
                  className="og-button og-button--danger"
                  onClick={() => void handleSubmitDecision()}
                  disabled={submitting}
                >
                  {submitting ? 'Đang xử lý...' : 'Xác nhận ban hành phán quyết cuối cùng'}
                </button>
              </div>
            )}

            <div className="og-esc-divider-section">
              <Uc83SettlementConfirmPanel orderId={selected.orderId} />
            </div>

            {adminOptions.length > 0 && (
              <div className="og-esc-divider-section">
                <strong style={{ fontSize: '0.88rem' }}>Bàn giao Admin khác</strong>
                <Select
                  label="Admin nhận bàn giao"
                  hideLabel
                  placeholder="-- Chọn Admin nhận bàn giao --"
                  value={handoverAdminId}
                  onChange={(val) => setHandoverAdminId(val)}
                  options={adminOptions.map((a) => ({
                    value: String(a.userId),
                    label: `${a.fullName} (#${a.userId})`,
                  }))}
                />
                <input
                  type="text"
                  className="og-esc-input"
                  placeholder="Lý do bàn giao (bắt buộc)..."
                  value={handoverReason}
                  onChange={(e) => setHandoverReason(e.target.value)}
                />
                <button type="button" onClick={() => void handleHandover()} disabled={submitting} className="og-button og-button--secondary">
                  Bàn giao kèm lịch sử
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {systemIssues.length > 0 && (
        <section className="og-esc-panel">
          <h3 className="og-esc-panel__title">Khiếu nại lỗi hệ thống chuyển Admin</h3>
          <div className="og-esc-issue-list">
            {systemIssues.map((s) => (
              <div key={s.caseId} className="og-esc-issue-row">
                <div>
                  <strong>SYS #{s.caseId}</strong> · <Badge variant="info">{s.state}</Badge>
                  <div className="og-esc-issue-row__desc">{s.description}</div>
                </div>
                <button
                  type="button"
                  className="og-button og-button--primary og-button--sm"
                  onClick={() => {
                    setSelectedSysIssue(s);
                    setCompRecipientId(String(s.createdBy || ''));
                  }}
                >
                  Xét duyệt / Bồi thường
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {selectedSysIssue && (
        <section className="og-esc-panel">
          <strong>Xét duyệt hồ sơ hệ thống #{selectedSysIssue.caseId} ({selectedSysIssue.state})</strong>
          {selectedSysIssue.state === 'OPEN' || selectedSysIssue.state === 'REVIEWING' ? (
            <>
              <Select
                label="Kết quả xử lý khiếu nại hệ thống"
                hideLabel
                value={sysResolution}
                onChange={(val) => setSysResolution(val as 'CONFIRM_ISSUE' | 'REJECT_ISSUE')}
                options={[
                  { value: 'CONFIRM_ISSUE', label: 'Chấp nhận lỗi hệ thống' },
                  { value: 'REJECT_ISSUE', label: 'Bác khiếu nại (không tính sự cố)' },
                ]}
              />
              <textarea
                className="og-esc-textarea"
                rows={2}
                placeholder="Lý do quyết định..."
                value={sysDecisionReason}
                onChange={(e) => setSysDecisionReason(e.target.value)}
              />
              <div className="og-esc-actions-row">
                <button type="button" className="og-button og-button--primary og-button--sm" disabled={submitting} onClick={() => void handleDecideSysIssue()}>Lưu quyết định</button>
                <button type="button" className="og-button og-button--secondary og-button--sm" onClick={() => setSelectedSysIssue(null)}>Đóng</button>
              </div>
            </>
          ) : selectedSysIssue.state === 'CLOSED' ? (
            <>
              <div className="og-esc-actions-row">
                <input type="number" className="og-esc-input" placeholder="Voucher ID" value={compVoucherId} onChange={(e) => setCompVoucherId(e.target.value)} />
                <input type="number" className="og-esc-input" placeholder="Recipient ID" value={compRecipientId} onChange={(e) => setCompRecipientId(e.target.value)} />
                <input type="text" className="og-esc-input" placeholder="Lý do cấp voucher bồi thường..." value={compReason} onChange={(e) => setCompReason(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
              </div>
              <div className="og-esc-actions-row">
                <button type="button" className="og-button og-button--primary og-button--sm" disabled={submitting} onClick={() => void handleGrantVoucherComp()}>Cấp Voucher bồi thường</button>
                <button type="button" className="og-button og-button--secondary og-button--sm" onClick={() => setSelectedSysIssue(null)}>Đóng</button>
              </div>
            </>
          ) : (
            <div className="og-esc-actions-row" style={{ alignItems: 'center' }}>
              <span>Hồ sơ đã bị bác ({selectedSysIssue.state}) — không được phép bồi thường.</span>
              <button type="button" className="og-button og-button--secondary og-button--sm" onClick={() => setSelectedSysIssue(null)}>Đóng</button>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
