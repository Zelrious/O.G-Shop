import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Input, Select } from '../../shared/components';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import { TableActionDropdown } from '../../shared/layout/ConsoleTableActions';
import {
  adminKtvApi,
  KtvAccountItem,
  KtvAccountPageResponse,
  KtvStatusFilter,
} from '../../features/management/adminKtvApi';

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '---';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('vi-VN');
}

export const AdminKtvAccountsPage: React.FC = () => {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<KtvStatusFilter>('ALL');
  const [page, setPage] = useState(0);
  const pageSize = 20;

  const [data, setData] = useState<KtvAccountPageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'danger'; message: string } | null>(null);

  // Create / Edit modal state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [editingKtv, setEditingKtv] = useState<KtvAccountItem | null>(null);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Status toggle modal state (BR-UC66-02 requires reason on deactivation)
  const [statusTarget, setStatusTarget] = useState<KtvAccountItem | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [statusError, setStatusError] = useState<string | null>(null);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);

  // Reset password modal state (BR-UC66-04)
  const [resetTarget, setResetTarget] = useState<KtvAccountItem | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [resetError, setResetError] = useState<string | null>(null);
  const [isResettingPassword, setIsResettingPassword] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput);
      setPage(0);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadKtvList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await adminKtvApi.list(statusFilter, debouncedQuery, page, pageSize);
      setData(response);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể tải danh sách tài khoản KTV.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, debouncedQuery, page]);

  useEffect(() => {
    void loadKtvList();
  }, [loadKtvList]);

  const openCreateModal = () => {
    setEditingKtv(null);
    setFullName('');
    setEmail('');
    setPhoneNumber('');
    setPassword('');
    setFormError(null);
    setIsCreateModalOpen(true);
  };

  const openEditModal = (ktv: KtvAccountItem) => {
    setIsCreateModalOpen(false);
    setEditingKtv(ktv);
    setFullName(ktv.fullName);
    setEmail(ktv.email);
    setPhoneNumber(ktv.phoneNumber ?? '');
    setPassword('');
    setFormError(null);
  };

  const handleSaveKtv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setFormError(null);

    if (!fullName.trim()) {
      setFormError('Vui lòng nhập họ và tên KTV.');
      return;
    }

    if (!editingKtv) {
      if (!email.trim()) {
        setFormError('Vui lòng nhập địa chỉ email làm việc của KTV.');
        return;
      }
      if (password.length < 8) {
        setFormError('Mật khẩu khởi tạo phải có ít nhất 8 ký tự.');
        return;
      }
    }

    setIsSaving(true);
    setFeedback(null);
    try {
      if (editingKtv) {
        const updated = await adminKtvApi.update(editingKtv.userId, {
          fullName: fullName.trim(),
          phoneNumber: phoneNumber.trim() || undefined,
        });
        setFeedback({
          type: 'success',
          message: `Đã cập nhật thông tin tài khoản KTV ${updated.fullName} (#${updated.userId}).`,
        });
        setEditingKtv(null);
      } else {
        const created = await adminKtvApi.create({
          fullName: fullName.trim(),
          email: email.trim(),
          phoneNumber: phoneNumber.trim() || undefined,
          password,
        });
        setFeedback({
          type: 'success',
          message: `Đã tạo tài khoản KTV ${created.fullName} (${created.email}) thành công.`,
        });
        setIsCreateModalOpen(false);
      }
      await loadKtvList();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Lưu tài khoản KTV thất bại.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmStatusChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusTarget || isUpdatingStatus) return;

    const nextStatus = statusTarget.status === 'ACTIVE' ? 'DEACTIVATED' : 'ACTIVE';
    if (nextStatus === 'DEACTIVATED' && !statusReason.trim()) {
      setStatusError('Vui lòng nhập lý do vô hiệu hóa tài khoản KTV (BR-UC66-02).');
      return;
    }

    setIsUpdatingStatus(true);
    setStatusError(null);
    setFeedback(null);
    try {
      const res = await adminKtvApi.changeStatus(statusTarget.userId, {
        status: nextStatus,
        reason: statusReason.trim() || undefined,
      });
      setFeedback({ type: 'success', message: res.message });
      setStatusTarget(null);
      setStatusReason('');
      await loadKtvList();
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : 'Cập nhật trạng thái KTV thất bại.');
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const handleConfirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || isResettingPassword) return;
    if (newPassword.length < 8) {
      setResetError('Mật khẩu mới phải có ít nhất 8 ký tự.');
      return;
    }

    setIsResettingPassword(true);
    setResetError(null);
    setFeedback(null);
    try {
      const res = await adminKtvApi.resetPassword(resetTarget.userId, newPassword);
      setFeedback({ type: 'success', message: res.message });
      setResetTarget(null);
      setNewPassword('');
    } catch (err: unknown) {
      setResetError(err instanceof Error ? err.message : 'Đặt lại mật khẩu KTV thất bại.');
    } finally {
      setIsResettingPassword(false);
    }
  };

  const items = data?.items ?? [];
  const totalPages = data?.totalPages ?? 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1 style={{ fontSize: '1.75rem', margin: '0 0 6px', color: 'var(--og-color-text-primary)', fontWeight: 800 }}>
            Quản lý tài khoản Kỹ Thuật Viên (UC66)
          </h1>
          <p style={{ margin: 0, color: 'var(--og-color-text-secondary)', fontSize: '0.92rem' }}>
            Tạo mới, cập nhật, đặt lại mật khẩu hoặc kích hoạt / vô hiệu hóa tài khoản KTV. Mọi lịch sử duyệt và quyết định trước đó đều được bảo toàn.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <Button variant="outline" size="md" onClick={() => void loadKtvList()} disabled={loading}>
            <ConsoleIcons.Refresh size={15} />
            <span style={{ marginLeft: '6px' }}>{loading ? 'Đang tải...' : 'Làm mới'}</span>
          </Button>
          <Button variant="primary" size="md" onClick={openCreateModal}>
            <ConsoleIcons.Plus size={16} />
            <span style={{ marginLeft: '6px' }}>Tạo tài khoản KTV mới</span>
          </Button>
        </div>
      </div>

      {feedback && <Alert type={feedback.type}>{feedback.message}</Alert>}
      {error && <Alert type="danger">{error}</Alert>}

      {/* KPI Summary */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px' }}>
        <Card>
          <div style={{ fontSize: '0.82rem', color: 'var(--og-color-text-secondary)', fontWeight: 600 }}>Tổng nhân sự KTV</div>
          <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--og-color-text-primary)', marginTop: '4px' }}>
            {loading && !data ? '...' : (data?.activeCount ?? 0) + (data?.inactiveCount ?? 0)}
          </div>
        </Card>
        <Card>
          <div style={{ fontSize: '0.82rem', color: 'var(--og-color-text-secondary)', fontWeight: 600 }}>Đang hoạt động (ACTIVE)</div>
          <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--og-color-success, #16a34a)', marginTop: '4px' }}>
            {loading && !data ? '...' : data?.activeCount ?? 0}
          </div>
        </Card>
        <Card>
          <div style={{ fontSize: '0.82rem', color: 'var(--og-color-text-secondary)', fontWeight: 600 }}>Đã vô hiệu hóa</div>
          <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--og-color-danger, #dc2626)', marginTop: '4px' }}>
            {loading && !data ? '...' : data?.inactiveCount ?? 0}
          </div>
        </Card>
      </div>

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
        <div style={{ position: 'relative', minWidth: '280px', flex: 1, maxWidth: '420px' }}>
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
            aria-label="Tìm kiếm tài khoản KTV"
            placeholder="Tìm theo tên KTV, email, số điện thoại..."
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

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ fontSize: '0.84rem', color: 'var(--og-color-text-secondary)', fontWeight: 600 }}>Trạng thái:</span>
          <Select
            hideLabel
            label="Trạng thái KTV"
            value={statusFilter}
            onChange={(val) => {
              setStatusFilter(val as KtvStatusFilter);
              setPage(0);
            }}
            options={[
              { value: 'ALL', label: 'Tất cả KTV' },
              { value: 'ACTIVE', label: 'Đang hoạt động (ACTIVE)' },
              { value: 'INACTIVE', label: 'Đã vô hiệu hóa' },
            ]}
          />
        </div>
      </div>

      {/* KTV Table */}
      <div
        style={{
          background: 'var(--og-color-surface)',
          borderRadius: '12px',
          border: '1px solid var(--og-color-border)',
          overflow: 'hidden',
        }}
      >
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.88rem' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--og-color-border)', color: 'var(--og-color-text-secondary)', background: 'var(--og-color-bg)' }}>
                <th style={{ padding: '14px 16px' }}>ID / Họ và tên</th>
                <th style={{ padding: '14px 16px' }}>Email</th>
                <th style={{ padding: '14px 16px' }}>Điện thoại</th>
                <th style={{ padding: '14px 16px' }}>Hồ sơ đã xử lý</th>
                <th style={{ padding: '14px 16px' }}>Ngày tạo</th>
                <th style={{ padding: '14px 16px' }}>Trạng thái</th>
                <th style={{ padding: '14px 16px', textAlign: 'right' }}>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {loading && !data ? (
                <tr>
                  <td colSpan={7} style={{ padding: '36px', textAlign: 'center', color: 'var(--og-color-text-secondary)' }}>
                    Đang tải danh sách nhân sự KTV...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ padding: '36px', textAlign: 'center', color: 'var(--og-color-text-secondary)' }}>
                    Không tìm thấy tài khoản KTV nào phù hợp.
                  </td>
                </tr>
              ) : (
                items.map((item) => {
                  const isActive = item.status === 'ACTIVE';
                  return (
                    <tr key={item.userId} style={{ borderBottom: '1px solid var(--og-color-surface-subtle)' }}>
                      <td style={{ padding: '14px 16px' }}>
                        <div style={{ fontWeight: 700, color: 'var(--og-color-text-primary)' }}>{item.fullName}</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--og-color-text-muted)' }}>ID #{item.userId}</div>
                      </td>
                      <td style={{ padding: '14px 16px', color: 'var(--og-color-text-secondary)' }}>{item.email}</td>
                      <td style={{ padding: '14px 16px', color: 'var(--og-color-text-secondary)' }}>
                        {item.phoneNumber || 'Chưa cập nhật'}
                      </td>
                      <td style={{ padding: '14px 16px', fontWeight: 700, color: 'var(--og-color-primary)' }}>
                        {item.casesResolvedCount} vụ
                      </td>
                      <td style={{ padding: '14px 16px', fontSize: '0.82rem', color: 'var(--og-color-text-secondary)' }}>
                        {formatDateTime(item.createdAt)}
                      </td>
                      <td style={{ padding: '14px 16px' }}>
                        <span
                          style={{
                            padding: '3px 9px',
                            borderRadius: '12px',
                            fontSize: '0.73rem',
                            fontWeight: 700,
                            background: isActive ? 'rgba(22, 163, 74, 0.14)' : 'var(--og-color-danger-bg, rgba(220, 38, 38, 0.14))',
                            color: isActive ? 'var(--og-color-success, #16a34a)' : 'var(--og-color-danger, #dc2626)',
                            border: `1px solid ${isActive ? 'rgba(22, 163, 74, 0.35)' : 'var(--og-color-danger-border, rgba(220, 38, 38, 0.35))'}`,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {isActive ? 'ĐANG HOẠT ĐỘNG' : 'VÔ HIỆU HÓA'}
                        </span>
                      </td>
                      <td style={{ padding: '14px 16px', textAlign: 'right' }}>
                        <TableActionDropdown
                          ariaLabel={`Thao tác cho ${item.fullName}`}
                          items={[
                            {
                              label: 'Chỉnh sửa thông tin',
                              icon: <ConsoleIcons.Edit size={16} />,
                              onClick: () => openEditModal(item),
                            },
                            {
                              label: 'Đặt lại mật khẩu',
                              icon: <ConsoleIcons.Shield size={16} />,
                              onClick: () => {
                                setResetTarget(item);
                                setNewPassword('');
                                setResetError(null);
                              },
                            },
                            {
                              label: isActive ? 'Vô hiệu hóa tài khoản' : 'Kích hoạt lại tài khoản',
                              icon: isActive ? <ConsoleIcons.Lock size={16} /> : <ConsoleIcons.Unlock size={16} />,
                              variant: isActive ? 'danger' : 'normal',
                              onClick: () => {
                                setStatusTarget(item);
                                setStatusReason('');
                                setStatusError(null);
                              },
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })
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
              Trang {page + 1} / {totalPages} (Tổng {data?.totalElements ?? 0} KTV)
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

      {/* Modal Create / Edit KTV */}
      {(isCreateModalOpen || editingKtv) && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={editingKtv ? 'Chỉnh sửa thông tin KTV' : 'Tạo tài khoản KTV mới'}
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
              padding: '24px',
              width: '100%',
              maxWidth: '500px',
            }}
          >
            <h2 style={{ margin: '0 0 16px', fontSize: '1.2rem', color: 'var(--og-color-text-primary)', fontWeight: 700 }}>
              {editingKtv ? `Chỉnh sửa KTV #${editingKtv.userId}` : 'Tạo tài khoản KTV mới'}
            </h2>
            {formError && <div style={{ marginBottom: '12px' }}><Alert type="danger">{formError}</Alert></div>}
            <form onSubmit={handleSaveKtv} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label htmlFor="ktv-full-name" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                  Họ và tên KTV *
                </label>
                <Input
                  id="ktv-full-name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                  disabled={isSaving}
                  placeholder="VD: Nguyễn Văn Tuấn"
                />
              </div>

              <div>
                <label htmlFor="ktv-email" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                  Email làm việc *
                </label>
                <Input
                  id="ktv-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  disabled={Boolean(editingKtv) || isSaving}
                  placeholder="ktv.name@ogshop.vn"
                />
              </div>

              <div>
                <label htmlFor="ktv-phone" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                  Số điện thoại nội bộ
                </label>
                <Input
                  id="ktv-phone"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  disabled={isSaving}
                  placeholder="091xxxxxxx"
                />
              </div>

              {!editingKtv && (
                <div>
                  <label htmlFor="ktv-password" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                    Mật khẩu khởi tạo (tối thiểu 8 ký tự) *
                  </label>
                  <Input
                    id="ktv-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    disabled={isSaving}
                    placeholder="Nhập mật khẩu khởi tạo..."
                  />
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '8px' }}>
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  disabled={isSaving}
                  onClick={() => {
                    setIsCreateModalOpen(false);
                    setEditingKtv(null);
                  }}
                >
                  Hủy bỏ
                </Button>
                <Button variant="primary" size="sm" type="submit" isLoading={isSaving}>
                  {editingKtv ? 'Lưu thay đổi' : 'Tạo tài khoản'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Change KTV Status */}
      {statusTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Thay đổi trạng thái tài khoản KTV"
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
              padding: '24px',
              width: '100%',
              maxWidth: '480px',
            }}
          >
            <h2 style={{ margin: '0 0 8px', fontSize: '1.15rem', color: 'var(--og-color-text-primary)', fontWeight: 700 }}>
              {statusTarget.status === 'ACTIVE' ? 'Vô hiệu hóa tài khoản KTV' : 'Kích hoạt lại tài khoản KTV'}
            </h2>
            <p style={{ margin: '0 0 14px', fontSize: '0.86rem', color: 'var(--og-color-text-secondary)' }}>
              {statusTarget.status === 'ACTIVE'
                ? `Vô hiệu hóa ${statusTarget.fullName} sẽ thu hồi ngay phiên đăng nhập hiện tại nhưng vẫn giữ toàn bộ lịch sử công việc.`
                : `Kích hoạt lại tài khoản ${statusTarget.fullName} để tiếp tục tiếp nhận công việc kiểm duyệt.`}
            </p>
            {statusError && <div style={{ marginBottom: '12px' }}><Alert type="danger">{statusError}</Alert></div>}
            <form onSubmit={handleConfirmStatusChange} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label htmlFor="ktv-status-reason" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                  Lý do {statusTarget.status === 'ACTIVE' ? '*' : '(không bắt buộc)'}
                </label>
                <Input
                  id="ktv-status-reason"
                  value={statusReason}
                  onChange={(e) => setStatusReason(e.target.value)}
                  required={statusTarget.status === 'ACTIVE'}
                  disabled={isUpdatingStatus}
                  placeholder="Nhập lý do thay đổi trạng thái..."
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <Button variant="outline" size="sm" type="button" disabled={isUpdatingStatus} onClick={() => setStatusTarget(null)}>
                  Hủy bỏ
                </Button>
                <Button
                  variant={statusTarget.status === 'ACTIVE' ? 'danger' : 'primary'}
                  size="sm"
                  type="submit"
                  isLoading={isUpdatingStatus}
                >
                  {statusTarget.status === 'ACTIVE' ? 'Xác nhận vô hiệu hóa' : 'Xác nhận kích hoạt'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Reset Password */}
      {resetTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Đặt lại mật khẩu KTV"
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
              padding: '24px',
              width: '100%',
              maxWidth: '460px',
            }}
          >
            <h2 style={{ margin: '0 0 8px', fontSize: '1.15rem', color: 'var(--og-color-text-primary)', fontWeight: 700 }}>
              Đặt lại mật khẩu cho {resetTarget.fullName}
            </h2>
            <p style={{ margin: '0 0 14px', fontSize: '0.85rem', color: 'var(--og-color-text-secondary)' }}>
              Mọi phiên đăng nhập hiện tại của KTV sẽ bị đăng xuất để đảm bảo an toàn tài khoản.
            </p>
            {resetError && <div style={{ marginBottom: '12px' }}><Alert type="danger">{resetError}</Alert></div>}
            <form onSubmit={handleConfirmResetPassword} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label htmlFor="ktv-reset-password" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                  Mật khẩu mới (tối thiểu 8 ký tự) *
                </label>
                <Input
                  id="ktv-reset-password"
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  disabled={isResettingPassword}
                  placeholder="Nhập mật khẩu mới..."
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <Button variant="outline" size="sm" type="button" disabled={isResettingPassword} onClick={() => setResetTarget(null)}>
                  Hủy bỏ
                </Button>
                <Button variant="primary" size="sm" type="submit" isLoading={isResettingPassword}>
                  Cập nhật mật khẩu
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
