import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Select } from '../../shared/components';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import {
  adminAuditApi,
  AuditLogItem,
  AuditLogPageResponse,
  AuditRoleFilter,
} from '../../features/management/adminAuditApi';

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '---';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('vi-VN');
}

function getRoleLabel(role: string): string {
  switch (role) {
    case 'ADMIN':
      return 'Quản trị viên';
    case 'KTV':
      return 'Kỹ thuật viên';
    case 'SYSTEM':
      return 'Hệ thống';
    default:
      return 'Người dùng';
  }
}

export const AdminAuditLogsPage: React.FC = () => {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<AuditRoleFilter>('ALL');
  const [entityFilter, setEntityFilter] = useState('ALL');
  const [page, setPage] = useState(0);
  const pageSize = 25;

  const [data, setData] = useState<AuditLogPageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const [selectedDetailLog, setSelectedDetailLog] = useState<AuditLogItem | null>(null);
  const [copiedMessage, setCopiedMessage] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput);
      setPage(0);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await adminAuditApi.list({
        actorRole: roleFilter,
        entityType: entityFilter,
        query: debouncedQuery,
        page,
        size: pageSize,
      });
      setData(response);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể tải lịch sử thao tác hệ thống.');
    } finally {
      setLoading(false);
    }
  }, [roleFilter, entityFilter, debouncedQuery, page]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const handleExportCsv = async () => {
    if (isExporting) return;
    setIsExporting(true);
    setError(null);
    try {
      const blob = await adminAuditApi.exportCsv({
        actorRole: roleFilter,
        entityType: entityFilter,
        query: debouncedQuery,
      });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'audit-logs.csv';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Xuất CSV lịch sử thao tác thất bại.');
    } finally {
      setIsExporting(false);
    }
  };

  const items = data?.items ?? [];
  const totalPages = data?.totalPages ?? 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '1.75rem', margin: '0 0 6px', color: 'var(--og-color-text-primary)', fontWeight: 800 }}>
            Lịch sử thao tác hệ thống (UC77 - Audit Logs)
          </h1>
          <p style={{ margin: 0, color: 'var(--og-color-text-secondary)', fontSize: '0.92rem' }}>
            Tra cứu nhật ký bất biến các quyết định quản trị, kiểm duyệt, tài khoản, biểu phí và thông báo. Các trường nhạy cảm được tự động ẩn theo chuẩn BR-UC77-03.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <Button variant="outline" size="sm" onClick={() => void loadLogs()} disabled={loading}>
            <ConsoleIcons.Refresh size={15} />
            <span style={{ marginLeft: '6px' }}>{loading ? 'Đang tải...' : 'Làm mới'}</span>
          </Button>
          <Button variant="primary" size="sm" isLoading={isExporting} onClick={() => void handleExportCsv()}>
            <ConsoleIcons.Download size={15} />
            <span style={{ marginLeft: '6px' }}>Xuất CSV (tối đa 500 dòng)</span>
          </Button>
        </div>
      </div>

      {error && <Alert type="danger">{error}</Alert>}

      {/* Filter Bar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
          background: 'var(--og-color-surface)',
          padding: '16px',
          borderRadius: '12px',
          border: '1px solid var(--og-color-border)',
        }}
      >
        <div style={{ position: 'relative', flex: '1 1 280px', maxWidth: '400px' }}>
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
            aria-label="Tìm kiếm nhật ký hệ thống"
            placeholder="Tìm theo người tác động, hành động, mã đối tượng..."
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

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <Select
            hideLabel
            label="Chủ thể thao tác"
            value={roleFilter}
            onChange={(value) => {
              setRoleFilter(value as AuditRoleFilter);
              setPage(0);
            }}
            options={[
              { value: 'ALL', label: 'Tất cả vai trò' },
              { value: 'ADMIN', label: 'Quản trị viên (ADMIN)' },
              { value: 'KTV', label: 'Kỹ thuật viên (KTV)' },
              { value: 'SYSTEM', label: 'Hệ thống (SYSTEM)' },
              { value: 'USER', label: 'Người dùng (USER)' },
            ]}
          />
          <Select
            hideLabel
            label="Loại đối tượng"
            value={entityFilter}
            onChange={(value) => {
              setEntityFilter(value);
              setPage(0);
            }}
            options={[
              { value: 'ALL', label: 'Tất cả đối tượng' },
              { value: 'KTV_ACCOUNT', label: 'Tài khoản KTV' },
              { value: 'ACCOUNT_GOVERNANCE', label: 'Quản trị người dùng' },
              { value: 'LISTING_FEE_POLICY', label: 'Biểu phí đăng tin' },
              { value: 'SYSTEM_FEE_POLICY', label: 'Biểu phí giao dịch' },
              { value: 'NOTIFICATION_DISPATCH', label: 'Phát thông báo' },
              { value: 'PAYMENT_RECONCILIATION_CASE', label: 'Đối soát thanh toán' },
              { value: 'VOUCHER', label: 'Voucher' },
              { value: 'PRODUCT', label: 'Tin đăng sản phẩm' },
            ]}
          />
        </div>
      </div>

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
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.86rem' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--og-color-border)', color: 'var(--og-color-text-secondary)', background: 'var(--og-color-bg)' }}>
                <th style={{ padding: '14px 16px' }}>Log ID / Thời gian</th>
                <th style={{ padding: '14px 16px' }}>Người tác động</th>
                <th style={{ padding: '14px 16px' }}>Vai trò</th>
                <th style={{ padding: '14px 16px' }}>Hành động</th>
                <th style={{ padding: '14px 16px' }}>Đối tượng</th>
                <th style={{ padding: '14px 16px', textAlign: 'right' }}>Chi tiết</th>
              </tr>
            </thead>
            <tbody>
              {loading && !data ? (
                <tr>
                  <td colSpan={6} style={{ padding: '36px', textAlign: 'center', color: 'var(--og-color-text-secondary)' }}>
                    Đang tải lịch sử thao tác hệ thống...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: '36px', textAlign: 'center', color: 'var(--og-color-text-secondary)' }}>
                    Không tìm thấy bản ghi nhật ký nào khớp điều kiện tra cứu.
                  </td>
                </tr>
              ) : (
                items.map((log) => (
                  <tr
                    key={log.logId}
                    onClick={() => setSelectedDetailLog(log)}
                    style={{
                      borderBottom: '1px solid var(--og-color-surface-subtle)',
                      cursor: 'pointer',
                    }}
                  >
                    <td style={{ padding: '14px 16px', whiteSpace: 'nowrap' }}>
                      <div style={{ fontWeight: 700, fontFamily: 'monospace', color: 'var(--og-color-text-primary)' }}>
                        #{log.logId}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--og-color-text-secondary)' }}>
                        {formatDateTime(log.createdAt)}
                      </div>
                    </td>
                    <td style={{ padding: '14px 16px' }}>
                      <div style={{ fontWeight: 600, color: 'var(--og-color-text-primary)' }}>{log.actorName}</div>
                      {log.actorId !== null && (
                        <div style={{ fontSize: '0.74rem', color: 'var(--og-color-text-muted)' }}>UID #{log.actorId}</div>
                      )}
                    </td>
                    <td style={{ padding: '14px 16px', whiteSpace: 'nowrap' }}>
                      <span
                        style={{
                          padding: '2px 8px',
                          borderRadius: '8px',
                          fontSize: '0.73rem',
                          fontWeight: 700,
                          background: 'var(--og-color-bg)',
                          border: '1px solid var(--og-color-border)',
                          color: 'var(--og-color-text-primary)',
                        }}
                      >
                        {getRoleLabel(log.actorRole)}
                      </span>
                    </td>
                    <td style={{ padding: '14px 16px', fontWeight: 600, color: 'var(--og-color-text-primary)' }}>
                      {log.action}
                    </td>
                    <td style={{ padding: '14px 16px', color: 'var(--og-color-primary)', fontWeight: 600 }}>
                      {log.targetLabel}
                    </td>
                    <td style={{ padding: '14px 16px', textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                      <Button variant="outline" size="sm" onClick={() => setSelectedDetailLog(log)}>
                        Xem chi tiết
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '12px 16px',
              borderTop: '1px solid var(--og-color-border)',
              fontSize: '0.85rem',
              color: 'var(--og-color-text-secondary)',
            }}
          >
            <span>
              Trang {page + 1} / {totalPages} (Tổng {data?.totalElements ?? 0} bản ghi)
            </span>
            <div style={{ display: 'flex', gap: '8px' }}>
              <Button variant="outline" size="sm" disabled={page <= 0 || loading} onClick={() => setPage((p) => Math.max(0, p - 1))}>
                Trước
              </Button>
              <Button variant="outline" size="sm" disabled={page + 1 >= totalPages || loading} onClick={() => setPage((p) => p + 1)}>
                Sau
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Detail Modal */}
      {selectedDetailLog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Chi tiết nhật ký #${selectedDetailLog.logId}`}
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
          onClick={() => setSelectedDetailLog(null)}
        >
          <div
            style={{
              background: 'var(--og-color-surface)',
              borderRadius: '14px',
              border: '1px solid var(--og-color-border)',
              width: '100%',
              maxWidth: '640px',
              maxHeight: '85vh',
              overflowY: 'auto',
              padding: '24px',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <div>
                <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 700, color: 'var(--og-color-text-primary)' }}>
                  Chi tiết nhật ký thao tác #{selectedDetailLog.logId}
                </h2>
                <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-secondary)', marginTop: '2px' }}>
                  {formatDateTime(selectedDetailLog.createdAt)} • {selectedDetailLog.actorName} ({selectedDetailLog.actorRole})
                </div>
              </div>
              <button
                type="button"
                aria-label="Đóng chi tiết nhật ký"
                onClick={() => setSelectedDetailLog(null)}
                style={{ background: 'transparent', border: 'none', fontSize: '1.2rem', color: 'var(--og-color-text-muted)', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '0.86rem' }}>
              <div style={{ padding: '12px', borderRadius: '8px', background: 'var(--og-color-bg)', border: '1px solid var(--og-color-border)' }}>
                <div><strong>Hành động:</strong> {selectedDetailLog.action}</div>
                <div style={{ marginTop: '4px' }}><strong>Đối tượng:</strong> {selectedDetailLog.targetLabel}</div>
                {selectedDetailLog.requestId && (
                  <div style={{ marginTop: '4px' }}><strong>Request / Command Key:</strong> <code>{selectedDetailLog.requestId}</code></div>
                )}
              </div>

              <div>
                <div style={{ fontWeight: 700, marginBottom: '6px', color: 'var(--og-color-text-secondary)' }}>Giá trị trước (old_values)</div>
                <pre
                  style={{
                    margin: 0,
                    padding: '12px',
                    borderRadius: '8px',
                    background: 'var(--og-color-bg)',
                    border: '1px solid var(--og-color-border)',
                    overflowX: 'auto',
                    fontSize: '0.8rem',
                    color: 'var(--og-color-text-primary)',
                  }}
                >
                  {JSON.stringify(selectedDetailLog.oldValues ?? {}, null, 2)}
                </pre>
              </div>

              <div>
                <div style={{ fontWeight: 700, marginBottom: '6px', color: 'var(--og-color-text-secondary)' }}>Giá trị sau (new_values)</div>
                <pre
                  style={{
                    margin: 0,
                    padding: '12px',
                    borderRadius: '8px',
                    background: 'var(--og-color-bg)',
                    border: '1px solid var(--og-color-border)',
                    overflowX: 'auto',
                    fontSize: '0.8rem',
                    color: 'var(--og-color-text-primary)',
                  }}
                >
                  {JSON.stringify(selectedDetailLog.newValues ?? {}, null, 2)}
                </pre>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '18px' }}>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const summary = `[Audit #${selectedDetailLog.logId}] ${selectedDetailLog.action} -> ${selectedDetailLog.targetLabel}\nActor: ${selectedDetailLog.actorName} (${selectedDetailLog.actorRole})\nNew: ${JSON.stringify(selectedDetailLog.newValues ?? {})}`;
                  void navigator.clipboard?.writeText(summary);
                  setCopiedMessage(true);
                  window.setTimeout(() => setCopiedMessage(false), 2000);
                }}
              >
                {copiedMessage ? 'Đã sao chép!' : 'Sao chép tóm tắt'}
              </Button>
              <Button variant="primary" size="sm" onClick={() => setSelectedDetailLog(null)}>
                Đóng
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
