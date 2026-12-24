import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Badge, Button, ConfirmDialog, DecisionBar, DetailPanel, DetailSection, EmptyState, InfoList, PageHeader,
  QueueItem, QueueLayout, QueuePanel, ReasonField,
} from '../../shared/components';
import { ConsoleIcons } from '../../shared/layout/ConsoleIcons';
import { BulkActionBar, TableCheckbox } from '../../shared/layout/ConsoleTableActions';
import { formatWaiting } from '../../shared/utils/elapsed';
import { ekycKtvApi, SecureAssetImage, type KtvEkycDetail } from '../../features/verification';

type QueueRow = Awaited<ReturnType<typeof ekycKtvApi.getQueue>>['items'][number];

const PAGE_SIZE = 50;
const APPROVE_NOTE = 'Đã đối chiếu thông tin hợp lệ';
const STATES: Record<QueueRow['state'], { label: string; variant: 'warning' | 'success' | 'danger' }> = {
  PENDING: { label: 'Chờ duyệt', variant: 'warning' },
  VERIFIED: { label: 'Đã phê duyệt', variant: 'success' },
  REJECTED: { label: 'Bị từ chối', variant: 'danger' },
};

/** Danh sách chỉ được hiện số CCCD đã che, kể cả khi máy chủ trả số đầy đủ. */
function maskCccd(value: string): string {
  if (value.includes('••••')) return value;
  return value.length > 8 ? `${value.slice(0, 4)}••••${value.slice(-4)}` : '••••';
}

const formatTime = (value?: string) => (value ? new Date(value).toLocaleString('vi-VN') : 'chưa rõ');

function StateBadge({ state }: { state: QueueRow['state'] }) {
  return <Badge variant={STATES[state].variant}>{STATES[state].label}</Badge>;
}

function DocumentImage({ assetId, label, missing }: { assetId?: number; label: string; missing: string }) {
  return (
    <figure>
      <SecureAssetImage assetId={assetId} alt={label} style={{ width: '100%', height: '140px', objectFit: 'contain' }} fallbackIcon={<ConsoleIcons.IdCard size={28} />} fallbackText={missing} />
      <figcaption>{label}</figcaption>
    </figure>
  );
}

export const KtvKycPage: React.FC = () => {
  const [items, setItems] = useState<QueueRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedProfileId, setSelectedProfileId] = useState<number | null>(() => Number(new URLSearchParams(window.location.search).get('profileId')) || null);
  const selectedRef = useRef(selectedProfileId);
  const [detail, setDetail] = useState<KtvEkycDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailRefresh, setDetailRefresh] = useState(0);
  const [isRejecting, setIsRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<number>>(new Set());
  const [openedIds, setOpenedIds] = useState<Set<number>>(new Set());
  const [showBulkConfirm, setShowBulkConfirm] = useState(false);

  const choose = useCallback((id: number | null) => {
    selectedRef.current = id;
    setSelectedProfileId(id);
  }, []);
  const closeRejection = useCallback(() => { setIsRejecting(false); setRejectReason(''); }, []);

  const fetchQueue = useCallback(async (signal?: { cancelled: boolean }) => {
    setLoading(true);
    try {
      const page = await ekycKtvApi.getQueue(0, PAGE_SIZE);
      if (signal?.cancelled) return;
      let next = Array.isArray(page?.items) ? page.items : [];
      const totalElements = page?.totalElements ?? next.length;
      const wanted = selectedRef.current;
      if (wanted !== null && totalElements > next.length && !next.some((item) => item.profileId === wanted)) {
        // Danh sách chỉ hiện trang đầu: hỏi lại máy chủ xem hồ sơ đang chọn còn chờ duyệt hay không.
        const outside = await ekycKtvApi.getDetail(wanted).catch(() => null);
        if (signal?.cancelled) return;
        if (outside?.state === 'PENDING') next = [...next, { ...outside, maskedCccdNumber: maskCccd(outside.submittedData?.cccdNumber ?? '') }];
      }
      // Giữ cố định hồ sơ đang xem. Khi nó rời hàng chờ, KTV phải tự chọn hồ sơ khác.
      if (selectedRef.current === null) choose(next[0]?.profileId ?? null);
      else if (!next.some((item) => item.profileId === selectedRef.current)) closeRejection();
      setItems(next);
      setTotal(totalElements);
      setLoaded(true);
      setLoadError(null);
    } catch (err: unknown) {
      if (signal?.cancelled) return;
      setLoadError(err instanceof Error ? err.message : 'Không thể tải danh sách hồ sơ eKYC từ máy chủ. Vui lòng thử lại.');
    } finally {
      if (!signal?.cancelled) setLoading(false);
    }
  }, [choose, closeRejection]);

  useEffect(() => {
    const signal = { cancelled: false };
    void fetchQueue(signal);
    return () => { signal.cancelled = true; };
  }, [fetchQueue]);

  const selected = items.find((item) => item.profileId === selectedProfileId) ?? null;
  const missing = loaded && selectedProfileId !== null && !selected;
  const selectedId = selected?.profileId;

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    setDetailError(null);
    ekycKtvApi
      .getDetail(selectedId)
      .then((value) => {
        if (!active) return;
        setDetail(value);
        setOpenedIds((prev) => new Set(prev).add(selectedId));
      })
      .catch((err: unknown) => {
        if (!active) return;
        setDetail(null);
        setDetailError(err instanceof Error ? err.message : 'Không tải được chi tiết hồ sơ.');
      });
    return () => { active = false; };
  }, [selectedId, detailRefresh]);

  const current = selected && detail?.profileId === selected.profileId ? detail : null;
  const checkable = items.filter((item) => item.state === 'PENDING');
  const checkedItems = checkable.filter((item) => checkedIds.has(item.profileId));
  const unopenedCount = checkedItems.filter((item) => !openedIds.has(item.profileId)).length;

  const toggle = (id: number) =>
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const select = (id: number) => { choose(id); closeRejection(); };

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      await action();
    } finally {
      await fetchQueue();
      setBusy(false);
    }
  };

  const approve = (row: QueueRow) => run(async () => {
    try {
      await ekycKtvApi.approve(row.profileId, APPROVE_NOTE);
      setSuccessMessage(`Đã phê duyệt eKYC cho người bán ${row.fullName} thành công.`);
      choose(null);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Phê duyệt thất bại.');
    }
  });

  const reject = (row: QueueRow) => run(async () => {
    try {
      await ekycKtvApi.reject(row.profileId, rejectReason.trim());
      setSuccessMessage(`Đã từ chối eKYC của ${row.fullName}.`);
      choose(null);
      closeRejection();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Từ chối thất bại.');
    }
  });

  const approveChecked = () => run(async () => {
    setShowBulkConfirm(false);
    let approved = 0;
    for (const row of checkedItems) {
      try {
        await ekycKtvApi.approve(row.profileId, APPROVE_NOTE);
        approved++;
        if (row.profileId === selectedRef.current) { choose(null); closeRejection(); }
      } catch {
        // Hồ sơ lỗi được báo gộp bên dưới; các hồ sơ khác vẫn tiếp tục.
      }
    }
    if (approved > 0) setSuccessMessage(`Đã phê duyệt định danh cho ${approved} hồ sơ.`);
    if (approved < checkedItems.length) setErrorMessage(`Có ${checkedItems.length - approved} hồ sơ không thể phê duyệt (đã được xử lý hoặc lỗi hệ thống).`);
    setCheckedIds(new Set());
  });

  const withOcr = (value?: string, ocr?: string) => (
    <>
      {value || 'Chưa có'}
      {ocr && ocr.trim() !== (value ?? '').trim() && <small>Đọc từ ảnh: {ocr}</small>}
    </>
  );

  return (
    <section className="og-cx-page" aria-label="Duyệt eKYC người bán">
      <PageHeader
        title="Duyệt định danh người bán (eKYC)"
        description="Đối chiếu thông tin định danh và tài liệu trước khi cấp quyền bán hàng."
        actions={!loadError && <Button variant="outline" disabled={loading || busy} onClick={() => void fetchQueue()}>Làm mới danh sách</Button>}
      />
      {successMessage && <div role="status"><Alert type="success">{successMessage}</Alert></div>}
      {errorMessage && <Alert type="danger">{errorMessage}</Alert>}
      {loadError && <Alert type="danger">{loadError} <Button variant="outline" size="sm" disabled={loading} onClick={() => void fetchQueue()}>Tải lại</Button></Alert>}

      <QueueLayout
        queue={
          <QueuePanel
            label="Danh sách hồ sơ eKYC"
            title={total > items.length ? `${items.length}/${total} hồ sơ, cũ nhất trước` : `${items.length} hồ sơ định danh`}
            meta={
              <TableCheckbox
                checked={checkable.length > 0 && checkedItems.length === checkable.length}
                indeterminate={checkedItems.length > 0 && checkedItems.length < checkable.length}
                onChange={() => setCheckedIds(checkedItems.length === checkable.length ? new Set() : new Set(checkable.map((item) => item.profileId)))}
                ariaLabel="Chọn tất cả hồ sơ"
              />
            }
          >
            <BulkActionBar
              selectedCount={checkedItems.length}
              totalCount={checkable.length}
              onClearSelection={() => setCheckedIds(new Set())}
              actions={[{ label: 'Duyệt eKYC đã chọn', variant: 'primary', onClick: () => setShowBulkConfirm(true), disabled: busy }]}
            />
            {items.length > 0 ? (
              <ul aria-busy={loading}>
                {items.map((item) => (
                  <QueueItem
                    key={item.profileId}
                    label={`Xem hồ sơ ${item.fullName}`}
                    title={item.fullName}
                    time={formatWaiting(item.submittedAt) ?? undefined}
                    description={`CCCD: ${maskCccd(item.maskedCccdNumber || '')}`}
                    extra={`${STATES[item.state].label} · Nộp ${formatTime(item.submittedAt)}`}
                    icon={<ConsoleIcons.IdCard size={18} />}
                    selected={item.profileId === selectedId}
                    onSelect={() => select(item.profileId)}
                    checkbox={item.state === 'PENDING' && <TableCheckbox checked={checkedIds.has(item.profileId)} onChange={() => toggle(item.profileId)} ariaLabel={`Chọn hồ sơ ${item.fullName}`} />}
                  />
                ))}
              </ul>
            ) : loading ? (
              <p className="og-cx-empty" role="status">Đang tải danh sách hồ sơ eKYC…</p>
            ) : !loadError && (
              <EmptyState title="Hiện không có hồ sơ eKYC nào đang chờ duyệt." description="Hồ sơ gửi mới sẽ xuất hiện tại đây." />
            )}
          </QueuePanel>
        }
        detail={
          selected ? (
            <DetailPanel
              label="Hồ sơ eKYC được chọn"
              title={selected.fullName}
              badges={<StateBadge state={selected.state} />}
              meta={`Hồ sơ #${selected.profileId} · Người dùng #${selected.userId} · Nộp ${formatTime(selected.submittedAt)} · Lần nộp ${selected.revisionNo}`}
              busy={!current && !detailError}
            >
              <div className="og-cx-detail__body">
                {detailError && <Alert type="danger">{detailError} <Button variant="outline" size="sm" onClick={() => setDetailRefresh((n) => n + 1)}>Thử lại chi tiết</Button></Alert>}
                {!current && !detailError && <p className="og-cx-text" role="status">Đang tải hồ sơ…</p>}
                {current && (
                  <>
                    <DetailSection title="Tài liệu đối chiếu" note="Bấm vào ảnh để phóng to.">
                      <div className="og-cx-media">
                        <DocumentImage assetId={current.frontAssetId} label="CCCD mặt trước" missing="Chưa có ảnh mặt trước" />
                        <DocumentImage assetId={current.backAssetId} label="CCCD mặt sau" missing="Chưa có ảnh mặt sau" />
                        <DocumentImage assetId={current.portraitAssetId} label="Ảnh thẻ chân dung 3x4" missing="Chưa có ảnh thẻ" />
                        <DocumentImage assetId={current.liveAssetId} label="Chân dung chụp trực tiếp" missing="Chưa có ảnh chân dung" />
                        {current.referenceAssetId && current.referenceAssetUrl && (
                          <DocumentImage assetId={current.referenceAssetId} label={`Chân dung hồ sơ đã duyệt (lần ${current.revisionNo - 1})`} missing="Không tải được hồ sơ cũ" />
                        )}
                      </div>
                    </DetailSection>
                    <div className="og-cx-columns">
                      <DetailSection title="Thông tin định danh">
                        <InfoList
                          items={[
                            { label: 'Họ và tên', value: withOcr(current.submittedData?.fullName, current.ocrData?.fullName) },
                            { label: 'Số CCCD', value: withOcr(current.submittedData?.cccdNumber || maskCccd(selected.maskedCccdNumber || ''), current.ocrData?.cccdNumber) },
                            { label: 'Ngày sinh', value: withOcr(current.submittedData?.dob, current.ocrData?.dob) },
                            { label: 'Địa chỉ', value: withOcr(current.submittedData?.address, current.ocrData?.address) },
                          ]}
                        />
                      </DetailSection>
                      <DetailSection title="Sinh trắc học">
                        {current.matchDistance == null && current.confidenceScore == null ? (
                          <p className="og-cx-text">Chưa có kết quả so khớp khuôn mặt.</p>
                        ) : (
                          <InfoList
                            items={[
                              ...(current.matchDistance != null ? [{ label: 'Độ lệch khuôn mặt', value: `${current.matchDistance}${current.thresholdUsed ? ` (đạt khi ≤ ${current.thresholdUsed.toFixed(2)})` : ''}` }] : []),
                              ...(current.confidenceScore != null ? [{ label: 'Độ tin cậy', value: `${(current.confidenceScore * 100).toFixed(1)}%` }] : []),
                            ]}
                          />
                        )}
                      </DetailSection>
                    </div>
                    {current.rejectionReason && <Alert type="danger">Lý do từ chối: {current.rejectionReason}</Alert>}
                  </>
                )}
                {isRejecting && selected.state === 'PENDING' && (
                  <ReasonField id="kyc-reject-reason" label="Lý do từ chối hồ sơ" required autoFocus maxLength={1000} value={rejectReason} onChange={setRejectReason} disabled={busy} placeholder="Nêu rõ thông tin hoặc tài liệu cần bổ sung…" hint="Người bán sẽ thấy nội dung này." />
                )}
              </div>
              {selected.state === 'PENDING' && (isRejecting ? (
                <DecisionBar note="Người bán có thể nộp lại hồ sơ sau khi bị từ chối.">
                  <Button variant="outline" disabled={busy} onClick={closeRejection}>Quay lại</Button>
                  <Button variant="danger" disabled={busy || !rejectReason.trim()} onClick={() => void reject(selected)}>Xác nhận từ chối</Button>
                </DecisionBar>
              ) : (
                <DecisionBar note="Phê duyệt cấp quyền bán hàng cho người dùng này.">
                  <Button variant="danger-outline" disabled={busy} onClick={() => setIsRejecting(true)}>Từ chối hồ sơ</Button>
                  <Button variant="primary" disabled={busy || !current} onClick={() => void approve(selected)}>Phê duyệt eKYC</Button>
                </DecisionBar>
              ))}
            </DetailPanel>
          ) : missing ? (
            <DetailPanel label="Hồ sơ eKYC được chọn" title="Hồ sơ này không còn trong hàng chờ">
              <div className="og-cx-detail__body">
                <Alert type="warning">Hồ sơ #{selectedProfileId} có thể đã được người khác xử lý.{items.length > 0 && ' Chọn hồ sơ khác trong danh sách để tiếp tục.'}</Alert>
              </div>
            </DetailPanel>
          ) : (
            <DetailPanel label="Hồ sơ eKYC được chọn" title="Chọn hồ sơ để kiểm duyệt" meta="Thông tin và tài liệu đối chiếu sẽ xuất hiện tại đây.">{null}</DetailPanel>
          )
        }
      />

      <ConfirmDialog
        isOpen={showBulkConfirm}
        title="Xác nhận duyệt eKYC hàng loạt"
        confirmText={`Duyệt ${checkedItems.length} hồ sơ`}
        cancelText="Hủy"
        isLoading={busy}
        confirmDisabled={checkedItems.length === 0}
        onCancel={() => setShowBulkConfirm(false)}
        onConfirm={() => void approveChecked()}
        message={
          <>
            {unopenedCount > 0 && <Alert type="warning">Có {unopenedCount} hồ sơ bạn chưa mở xem giấy tờ.</Alert>}
            <ul className="og-cx-bulk" aria-label="Danh sách hồ sơ duyệt hàng loạt">
              {checkedItems.map((item) => (
                <li key={item.profileId}>
                  <div>
                    <strong>{item.fullName}</strong>
                    <Badge variant={openedIds.has(item.profileId) ? 'success' : 'warning'}>{openedIds.has(item.profileId) ? 'Đã xem hồ sơ' : 'Chưa xem hồ sơ'}</Badge>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => toggle(item.profileId)} aria-label={`Gỡ hồ sơ ${item.fullName}`}>Gỡ</Button>
                </li>
              ))}
            </ul>
          </>
        }
      />
    </section>
  );
};
