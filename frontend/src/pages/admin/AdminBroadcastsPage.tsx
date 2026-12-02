import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Input, Select } from '../../shared/components';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import {
  adminBroadcastApi,
  BroadcastAudience,
  BroadcastPageResponse,
  BroadcastPriority,
} from '../../features/management/adminBroadcastApi';

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '---';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('vi-VN');
}

function createBroadcastCommandKey(): string {
  const suffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}`;
  return `ADMIN-BROADCAST:${suffix}`;
}

const AUDIENCE_LABELS: Record<string, string> = {
  ALL_USERS: 'Toàn bộ thành viên & KTV',
  ALL_CUSTOMERS: 'Tất cả Người mua & Người bán',
  BUYER_ONLY: 'Chỉ Người mua',
  SELLER_ONLY: 'Chỉ Người bán',
  KTV_ONLY: 'Chỉ đội ngũ KTV',
};

export const AdminBroadcastsPage: React.FC = () => {
  const [page, setPage] = useState(0);
  const pageSize = 20;
  const [data, setData] = useState<BroadcastPageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'danger'; message: string } | null>(null);

  // Compose & Preview modal state (UC58 steps 3-8)
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [targetAudience, setTargetAudience] = useState<BroadcastAudience>('ALL_USERS');
  const [priority, setPriority] = useState<BroadcastPriority>('HIGH');
  const [commandKey, setCommandKey] = useState('');
  const [previewCount, setPreviewCount] = useState<number | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [confirmStep, setConfirmStep] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);

  const loadDispatches = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await adminBroadcastApi.list(page, pageSize);
      setData(response);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể tải danh sách thông báo đã phát.');
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    void loadDispatches();
  }, [loadDispatches]);

  const fetchPreview = useCallback(async (audience: BroadcastAudience) => {
    setIsPreviewLoading(true);
    try {
      const res = await adminBroadcastApi.preview(audience);
      setPreviewCount(res.recipientCount);
    } catch {
      setPreviewCount(null);
    } finally {
      setIsPreviewLoading(false);
    }
  }, []);

  const openComposeModal = () => {
    setTitle('');
    setContent('');
    setTargetAudience('ALL_USERS');
    setPriority('HIGH');
    setCommandKey(createBroadcastCommandKey());
    setConfirmStep(false);
    setFormError(null);
    setIsModalOpen(true);
    void fetchPreview('ALL_USERS');
  };

  const handleProceedPreview = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) {
      setFormError('Vui lòng nhập đầy đủ tiêu đề và nội dung thông báo (BR-UC58-02).');
      return;
    }
    setFormError(null);
    setConfirmStep(true);
  };

  const handleConfirmSend = async () => {
    if (isSending) return;
    setIsSending(true);
    setFormError(null);
    setFeedback(null);
    try {
      const res = await adminBroadcastApi.send({
        title: title.trim(),
        content: content.trim(),
        targetAudience,
        priority,
        commandKey,
      });
      setFeedback({ type: 'success', message: res.message });
      setIsModalOpen(false);
      setConfirmStep(false);
      await loadDispatches();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Gửi thông báo thất bại.');
      setConfirmStep(false);
    } finally {
      setIsSending(false);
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
            Điều hướng & Phát thông báo quản trị (UC57 & UC58)
          </h1>
          <p style={{ margin: 0, color: 'var(--og-color-text-secondary)', fontSize: '0.92rem' }}>
            Soạn, xem trước số người nhận và phát thông báo thật tới hộp thư thông báo (NotificationBell) của Người mua, Người bán hoặc đội ngũ KTV.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <Button variant="outline" size="md" onClick={() => void loadDispatches()} disabled={loading}>
            <ConsoleIcons.Refresh size={15} />
            <span style={{ marginLeft: '6px' }}>{loading ? 'Đang tải...' : 'Làm mới'}</span>
          </Button>
          <Button variant="primary" size="md" onClick={openComposeModal}>
            <ConsoleIcons.Plus size={16} />
            <span style={{ marginLeft: '6px' }}>Soạn thông báo mới</span>
          </Button>
        </div>
      </div>

      {feedback && <Alert type={feedback.type}>{feedback.message}</Alert>}
      {error && <Alert type="danger">{error}</Alert>}

      {/* Broadcast History */}
      {loading && !data ? (
        <Card>
          <div style={{ padding: '24px', textAlign: 'center', color: 'var(--og-color-text-secondary)' }}>
            Đang tải lịch sử phát thông báo...
          </div>
        </Card>
      ) : items.length === 0 ? (
        <Card>
          <div style={{ padding: '32px', textAlign: 'center', color: 'var(--og-color-text-secondary)' }}>
            Chưa có đợt phát thông báo quản trị nào được ghi nhận.
          </div>
        </Card>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {items.map((item) => (
            <Card key={item.dispatchId}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span
                      style={{
                        padding: '3px 8px',
                        borderRadius: '6px',
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        background:
                          item.priority === 'URGENT'
                            ? 'var(--og-color-danger-bg, rgba(220, 38, 38, 0.14))'
                            : item.priority === 'HIGH'
                              ? 'rgba(217, 119, 6, 0.14)'
                              : 'rgba(37, 99, 235, 0.14)',
                        color:
                          item.priority === 'URGENT'
                            ? 'var(--og-color-danger, #dc2626)'
                            : item.priority === 'HIGH'
                              ? 'var(--og-color-warning, #d97706)'
                              : 'var(--og-color-info, #2563eb)',
                      }}
                    >
                      {item.priority}
                    </span>
                    <span
                      style={{
                        padding: '3px 8px',
                        borderRadius: '6px',
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        background: 'var(--og-color-bg)',
                        border: '1px solid var(--og-color-border)',
                        color: 'var(--og-color-text-secondary)',
                      }}
                    >
                      {AUDIENCE_LABELS[item.targetAudience] || item.targetAudience}
                    </span>
                    <span style={{ fontSize: '0.8rem', color: 'var(--og-color-text-secondary)' }}>
                      Gửi lúc {formatDateTime(item.createdAt)} • Người gửi: <strong>{item.senderName}</strong>
                    </span>
                  </div>

                  <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-secondary)', fontWeight: 600 }}>
                    Đã gửi: <strong style={{ color: 'var(--og-color-primary)' }}>{item.recipientCount}</strong> • Đã đọc:{' '}
                    <strong>{item.readCount}</strong>
                  </div>
                </div>

                <h3 style={{ margin: 0, fontSize: '1.08rem', color: 'var(--og-color-text-primary)', fontWeight: 700 }}>
                  {item.title}
                </h3>

                <div
                  style={{
                    background: 'var(--og-color-bg)',
                    border: '1px solid var(--og-color-border)',
                    borderRadius: '8px',
                    padding: '12px 14px',
                    fontSize: '0.9rem',
                    color: 'var(--og-color-text-secondary)',
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {item.content}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.85rem' }}>
          <span>
            Trang {page + 1} / {totalPages} (Tổng {data?.totalElements ?? 0} bản tin)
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

      {/* Compose & Preview Modal (UC58) */}
      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Soạn thảo thông báo điều hướng hệ thống"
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
              maxWidth: '580px',
            }}
          >
            <h2 style={{ margin: '0 0 14px', fontSize: '1.2rem', color: 'var(--og-color-text-primary)', fontWeight: 700 }}>
              {confirmStep ? 'Xem trước & Xác nhận phát thông báo (UC58)' : 'Soạn thông báo điều hướng hệ thống'}
            </h2>

            {formError && <div style={{ marginBottom: '12px' }}><Alert type="danger">{formError}</Alert></div>}

            {!confirmStep ? (
              <form onSubmit={handleProceedPreview} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div>
                  <label htmlFor="broadcast-title" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                    Tiêu đề thông báo *
                  </label>
                  <Input
                    id="broadcast-title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    required
                    placeholder="VD: Thông báo cập nhật chính sách giao nhận mới"
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                      Đối tượng nhận thông báo
                    </label>
                    <Select
                      hideLabel
                      label="Đối tượng nhận"
                      value={targetAudience}
                      onChange={(val) => {
                        const next = val as BroadcastAudience;
                        setTargetAudience(next);
                        void fetchPreview(next);
                      }}
                      options={[
                        { value: 'ALL_USERS', label: 'Toàn bộ thành viên & KTV' },
                        { value: 'ALL_CUSTOMERS', label: 'Tất cả Người mua & Người bán' },
                        { value: 'SELLER_ONLY', label: 'Chỉ Người bán' },
                        { value: 'BUYER_ONLY', label: 'Chỉ Người mua' },
                        { value: 'KTV_ONLY', label: 'Chỉ đội ngũ KTV' },
                      ]}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                      Mức độ ưu tiên
                    </label>
                    <Select
                      hideLabel
                      label="Mức độ ưu tiên"
                      value={priority}
                      onChange={(val) => setPriority(val as BroadcastPriority)}
                      options={[
                        { value: 'NORMAL', label: 'Tiêu chuẩn (NORMAL)' },
                        { value: 'HIGH', label: 'Ưu tiên cao (HIGH)' },
                        { value: 'URGENT', label: 'Khẩn cấp (URGENT)' },
                      ]}
                    />
                  </div>
                </div>

                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: '8px',
                    background: 'var(--og-color-bg)',
                    border: '1px solid var(--og-color-border)',
                    fontSize: '0.84rem',
                    color: 'var(--og-color-text-secondary)',
                  }}
                >
                  Phạm vi người nhận hợp lệ ước tính:{' '}
                  <strong style={{ color: 'var(--og-color-primary)' }}>
                    {isPreviewLoading ? 'Đang kiểm tra...' : previewCount !== null ? `${previewCount} tài khoản đang hoạt động` : '---'}
                  </strong>
                </div>

                <div>
                  <label htmlFor="broadcast-content" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                    Nội dung thông báo *
                  </label>
                  <textarea
                    id="broadcast-content"
                    rows={4}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    required
                    placeholder="Nhập nội dung thông báo chi tiết..."
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: '1px solid var(--og-color-border-strong)',
                      background: 'var(--og-color-surface)',
                      color: 'var(--og-color-text-primary)',
                      fontSize: '0.88rem',
                      fontFamily: 'inherit',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                  <Button variant="outline" size="sm" type="button" onClick={() => setIsModalOpen(false)}>
                    Hủy bỏ
                  </Button>
                  <Button variant="primary" size="sm" type="submit">
                    Xem trước trước khi gửi
                  </Button>
                </div>
              </form>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div
                  style={{
                    padding: '14px',
                    borderRadius: '10px',
                    background: 'var(--og-color-bg)',
                    border: '1px solid var(--og-color-border)',
                    fontSize: '0.88rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                  }}
                >
                  <div><strong>Tiêu đề:</strong> {title.trim()}</div>
                  <div>
                    <strong>Đối tượng:</strong> {AUDIENCE_LABELS[targetAudience]} (
                    {previewCount !== null ? `${previewCount} người nhận` : 'đang tính'}) • <strong>Ưu tiên:</strong> {priority}
                  </div>
                  <div style={{ marginTop: '6px', whiteSpace: 'pre-wrap', color: 'var(--og-color-text-secondary)' }}>
                    {content.trim()}
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                  <Button variant="outline" size="sm" disabled={isSending} onClick={() => setConfirmStep(false)}>
                    Quay lại sửa
                  </Button>
                  <Button variant="primary" size="sm" isLoading={isSending} onClick={() => void handleConfirmSend()}>
                    Xác nhận phát thông báo ngay
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
