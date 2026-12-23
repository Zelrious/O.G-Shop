import { useEffect, useRef, useState } from 'react';
import { listingApi } from '../listingApi';
import type { ModerationProduct } from '../types';
import {
  Alert, Badge, Button, ConfirmDialog, DecisionBar, DetailPanel, DetailSection, EmptyState, InfoList, PageHeader,
  Pagination, QueueItem, QueueLayout, QueuePanel, ReasonField, Timeline,
} from '../../../shared/components';
import { BulkActionBar, TableCheckbox } from '../../../shared/layout/ConsoleTableActions';
import { ConsoleIcons } from '../../../shared/layout/ConsoleIcons';
import { formatWaiting } from '../../../shared/utils/elapsed';
import { CONDITION_LABELS } from '../../marketplace/types';

interface Props {
  items: ModerationProduct[]; isLoading: boolean; busy: boolean; total: number;
  page: number; size: number; totalPages: number; error: string | null; success: string | null;
  conflict: boolean; selectedIds: Set<number>; rejectId: number | null; reason: string;
  onRefresh: () => void; onPage: (page: number) => void; onSize: (size: number) => void;
  onToggleAll: () => void; onToggle: (id: number) => void; onClear: () => void; onBulk: () => void;
  /** Trả true khi máy chủ đã ghi nhận, để chuyển sang tin kế tiếp. */
  onApprove: (item: ModerationProduct) => Promise<boolean>; onReject: (item: ModerationProduct) => Promise<boolean>;
  onBeginReject: (id: number) => void; onReason: (reason: string) => void; onCancelReject: () => void;
}
const money = (price: number) => new Intl.NumberFormat('vi-VN').format(price) + ' ₫';
const statusLabels: Record<string, string> = { PENDING: 'Chờ duyệt', ACTIVE: 'Đang bán', APPROVED_AWAITING_FEE: 'Đã duyệt, chờ phí', REJECTED: 'Bị từ chối', HIDDEN: 'Đã ẩn', SOLD: 'Đã bán', RESERVED: 'Đang giữ hàng' };

export function ModerationWorkbench(p: Props) {
  const [selectedId, setSelectedId] = useState<number | null>(() => {
    const value = Number(new URLSearchParams(window.location.search).get('productId'));
    return value > 0 ? value : null;
  });
  const queueItem = p.items.find(item => item.productId === selectedId) ?? (selectedId === null ? p.items[0] : undefined);
  const targetId = selectedId ?? queueItem?.productId;
  const [detail, setDetail] = useState<ModerationProduct | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailRefresh, setDetailRefresh] = useState(0);
  const mediaFocus = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!targetId) return;
    let ignore = false;
    setDetail(null); setDetailError(null); setDetailLoading(true);
    listingApi.getModerationDetail(targetId).then(value => {
      if (!ignore) setDetail(value);
    }).catch((error: unknown) => {
      if (!ignore) setDetailError(error instanceof Error ? error.message : 'Không tải được chi tiết tin.');
    }).finally(() => { if (!ignore) setDetailLoading(false); });
    return () => { ignore = true; };
  }, [targetId, queueItem?.version, detailRefresh]);

  const item = detail?.productId === targetId ? detail : queueItem;
  const canDecide = item?.status === 'PENDING' && !p.busy && !detailLoading && !detailError;
  const images = item?.media.filter(m => m.mediaType === 'IMAGE') ?? [];
  const videos = item?.media.filter(m => m.mediaType === 'VIDEO') ?? [];
  const hasMedia = images.length > 0 && videos.length > 0;
  const choose = (id: number) => { setSelectedId(id); p.onCancelReject(); mediaFocus.current?.focus(); };

  const advance = async (decision: Promise<boolean>) => { if (await decision) setSelectedId(null); };

  const [inspectedIds, setInspectedIds] = useState<Set<number>>(() => new Set(targetId ? [targetId] : []));
  const [showBulkConfirm, setShowBulkConfirm] = useState(false);

  useEffect(() => {
    if (targetId) {
      setInspectedIds(prev => new Set([...prev, targetId]));
    }
  }, [targetId]);

  const selectedItems = p.items.filter(i => p.selectedIds.has(i.productId));
  const uninspectedCount = selectedItems.filter(i => !inspectedIds.has(i.productId)).length;

  return (
    <section className="og-cx-page" aria-label="Kiểm duyệt tin đăng">
      <PageHeader title="Kiểm duyệt tin đăng" description="Đối chiếu nội dung và media. Tin được duyệt chỉ mở bán khi đủ phí và quyền bán." actions={<Button variant="outline" onClick={p.onRefresh} disabled={p.isLoading || p.busy}>Làm mới danh sách</Button>} />
      {p.success && <div role="status"><Alert type="success">{p.success}</Alert></div>}
      {p.error && <Alert type="danger">{p.error}{p.conflict && <> <Button variant="outline" size="sm" onClick={() => { p.onRefresh(); setDetailRefresh(n => n + 1); }}>Tải lại dữ liệu mới nhất</Button></>}</Alert>}
      <QueueLayout
        queue={
          <QueuePanel
            label="Danh sách tin chờ duyệt"
            title={`Tổng ${p.total} tin chờ duyệt`}
            meta={<TableCheckbox checked={p.items.length > 0 && p.items.every(i => p.selectedIds.has(i.productId))}
              indeterminate={p.items.some(i => p.selectedIds.has(i.productId)) && !p.items.every(i => p.selectedIds.has(i.productId))}
              onChange={p.onToggleAll} ariaLabel="Chọn tất cả tin" />}
            footer={<Pagination total={p.total} page={p.page} totalPages={p.totalPages} size={p.size} onSize={p.onSize} onPage={p.onPage} disabled={p.busy || p.isLoading} />}
          >
            <BulkActionBar selectedCount={p.selectedIds.size} totalCount={p.items.length} onClearSelection={p.onClear}
              actions={[{ label: 'Duyệt nhanh các tin đã chọn', variant: 'primary', onClick: () => setShowBulkConfirm(true), disabled: p.busy || p.isLoading || p.selectedIds.size === 0 }]} />
            {p.isLoading && p.items.length === 0 ? <p className="og-cx-empty" role="status">Đang tải danh sách tin chờ duyệt...</p> : p.items.length === 0
              ? !p.error && <EmptyState title="Không có tin nào đang chờ duyệt" description="Bạn đã xử lý tất cả tin hiện tại." actionText="Làm mới" onAction={p.onRefresh} />
              : <ul aria-busy={p.isLoading}>{p.items.map(row => {
                const cover = row.media.find(m => m.mediaType === 'IMAGE');
                return <QueueItem
                  key={row.productId}
                  title={row.title}
                  time={formatWaiting(row.updatedAt ?? row.createdAt) ?? undefined}
                  description={`${money(row.listedPrice)} · ${row.sellerName || `Người bán #${row.sellerId}`}`}
                  extra={`#${row.productId} · ${inspectedIds.has(row.productId) ? 'Đã xem' : 'Chưa xem'}`}
                  icon={cover ? <ReviewImage src={cover.mediaUrl} alt="" /> : <ConsoleIcons.FileCheck size={18} />}
                  selected={targetId === row.productId}
                  onSelect={() => choose(row.productId)}
                  checkbox={<TableCheckbox checked={p.selectedIds.has(row.productId)} onChange={() => p.onToggle(row.productId)} ariaLabel={`Chọn tin #${row.productId}`} />}
                />;
              })}</ul>}
          </QueuePanel>
        }
        detail={
          <DetailPanel
            label="Chi tiết tin được chọn"
            panelRef={mediaFocus}
            busy={detailLoading}
            title={item?.title ?? 'Chọn một tin để kiểm duyệt'}
            badges={item && <Badge variant={item.status === 'PENDING' ? 'warning' : 'neutral'}>{statusLabels[item.status] || item.status}</Badge>}
            meta={item ? <>{[`#${item.productId}`, item.sellerName || `Người bán #${item.sellerId}`].join(' · ')} · <span>{item.categories?.map(c => c.categoryName).join(' · ') || item.category?.categoryName}</span> · <span>phiên bản {item.version}</span></> : 'Ảnh, video và thông tin đối chiếu sẽ xuất hiện ở đây.'}
            aside={item && <div className="og-cx-detail__price"><strong>{money(item.listedPrice)}</strong><span>Giá mỗi sản phẩm · số lượng {item.quantity ?? 1}</span></div>}
          >
            {(item || detailError) && <div className="og-cx-detail__body">
              {detailError && <Alert type="danger">{detailError} <Button variant="outline" size="sm" onClick={() => setDetailRefresh(n => n + 1)}>Thử lại chi tiết</Button></Alert>}
              {item && <>
                <DetailSection title="Ảnh và video cận cảnh" note={`${images.length} ảnh · ${videos.length} video`}>
                  <div className="og-cx-media">
                    {images.map(m => <a key={m.mediaId} href={m.mediaUrl} target="_blank" rel="noopener noreferrer" aria-label={`Xem ảnh sản phẩm ${m.displayOrder + 1}`}><ReviewImage key={m.mediaUrl} src={m.mediaUrl} alt={`Ảnh kiểm duyệt ${item.title}`} /></a>)}
                    {videos.map(m => <video key={m.mediaId} controls preload="metadata" aria-label="Video quay cận cảnh" src={m.mediaUrl} />)}
                  </div>
                </DetailSection>
                {!hasMedia && <Alert type="warning">Thiếu ảnh hoặc video bắt buộc. Chỉ rõ phần cần bổ sung khi từ chối.</Alert>}
                <div className="og-cx-columns">
                  <DetailSection title="Mô tả của người bán"><p className="og-cx-text">{item.description}</p></DetailSection>
                  <DetailSection title="Thông tin đối chiếu">
                    <InfoList items={[
                      ...([['Tình trạng', CONDITION_LABELS[item.condition] || item.condition], ['Thời gian sử dụng', item.usageDuration], ['Khuyết điểm', item.defects], ['Lịch sử sửa chữa', item.repairHistory], ['Phụ kiện kèm theo', item.includedAccessories], ['Khu vực', item.location]] as const).map(([label, value]) => ({ label, value: value?.trim() || 'Chưa cung cấp' })),
                      { label: 'Điều kiện mua', value: item.requiresBuyerEkyc ? 'Yêu cầu eKYC Người mua' : 'Không yêu cầu eKYC Người mua' },
                    ]} />
                  </DetailSection>
                </div>
                <Alert type="info" role="note"><strong>Chưa kiểm tra AI</strong><br />KTV đối chiếu thủ công trên nội dung hiện tại. Phí đăng tin được tính sau duyệt; phí đã đóng của cùng tin được bảo toàn.</Alert>
                <DetailSection title="Lịch sử kiểm duyệt">
                  {detailLoading ? <p className="og-cx-text" role="status">Đang tải lịch sử...</p> : detailError ? <p className="og-cx-text">Lịch sử chưa tải được.</p> : item.history?.length
                    ? <Timeline items={item.history.map(entry => ({
                      key: entry.decisionId,
                      title: entry.decision === 'APPROVED' ? 'Đã phê duyệt' : 'Đã từ chối',
                      meta: `Người duyệt #${entry.reviewerId} · ${new Date(entry.reviewedAt).toLocaleString('vi-VN')} · ${entry.contentRevision == null ? 'bản cũ' : `bản ${entry.contentRevision}`}`,
                      note: entry.reason,
                    }))} />
                    : <p className="og-cx-text">Chưa có quyết định được ghi nhận.</p>}
                </DetailSection>
                {p.rejectId === item.productId && <form id="review-rejection" onSubmit={e => { e.preventDefault(); void advance(p.onReject(item)); }}>
                  <ReasonField id="review-reason" label="Lý do từ chối" required autoFocus maxLength={500} value={p.reason} onChange={p.onReason} disabled={p.busy} placeholder="Chỉ rõ nội dung, ảnh hoặc video cần sửa..." hint="Người bán sẽ thấy nội dung này." />
                </form>}
              </>}
            </div>}
            {item && (p.rejectId === item.productId
              ? <DecisionBar note="Người bán sửa theo lý do rồi gửi duyệt lại.">
                <Button type="button" variant="outline" onClick={p.onCancelReject} disabled={p.busy}>Hủy</Button>
                <Button type="submit" form="review-rejection" variant="danger" disabled={!canDecide || !p.reason.trim()}>Xác nhận từ chối</Button>
              </DecisionBar>
              : <DecisionBar note="Phê duyệt xác nhận nội dung. Hệ thống kiểm tra phí và quyền bán trước khi mở bán.">
                <Button variant="danger-outline" disabled={!canDecide} onClick={() => p.onBeginReject(item.productId)}>Từ chối tin</Button>
                <Button variant="primary" disabled={!canDecide || !hasMedia} onClick={() => void advance(p.onApprove(item))}>Phê duyệt</Button>
              </DecisionBar>)}
          </DetailPanel>
        }
      />

      <ConfirmDialog
        isOpen={showBulkConfirm}
        title="Xác nhận duyệt hàng loạt"
        confirmText={`Xác nhận duyệt ${selectedItems.length} tin`}
        cancelText="Hủy"
        isLoading={p.busy}
        confirmDisabled={selectedItems.length === 0}
        onCancel={() => setShowBulkConfirm(false)}
        onConfirm={() => { setShowBulkConfirm(false); p.onBulk(); }}
        message={<>
          {uninspectedCount > 0 && <Alert type="warning">Có {uninspectedCount} tin bạn chưa mở xem nội dung và ảnh.</Alert>}
          {selectedItems.length === 0 ? <p>Không còn tin nào trong danh sách duyệt.</p> : <ul className="og-cx-bulk" aria-label="Danh sách tin duyệt hàng loạt">
            {selectedItems.map(row => <li key={row.productId}>
              <div>
                <strong>#{row.productId} · {row.title}</strong>
                <span>{money(row.listedPrice)} · {row.sellerName || `Người bán #${row.sellerId}`}</span>
                <Badge variant={inspectedIds.has(row.productId) ? 'success' : 'warning'}>{inspectedIds.has(row.productId) ? 'Đã xem chi tiết/media' : 'Chưa xem chi tiết/media'}</Badge>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={() => p.onToggle(row.productId)} aria-label={`Gỡ tin #${row.productId} khỏi danh sách`}>Gỡ</Button>
            </li>)}
          </ul>}
        </>}
      />
    </section>
  );
}

function ReviewImage({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  return failed ? <span className="og-cx-media__error" role="img" aria-label={alt || 'Ảnh chưa tải được'}>Ảnh chưa tải được</span>
    : <img src={src} alt={alt} onError={() => setFailed(true)} />;
}
