import type { ReactNode } from 'react';
import { PriceTag } from '../../../shared/components/PriceTag/PriceTag';
import './RegisterVisualPanel.css';

type TagIcon = 'check' | 'shield' | 'lock' | 'mail';

export interface AuthTag {
  /** Đổi key thì thẻ đung đưa một nhịp; gõ chữ không làm thẻ đung đưa. */
  id: string;
  icon?: TagIcon;
  title: ReactNode;
  rows?: { label: string; value: string; muted?: boolean }[];
  flip?: boolean;
}

/* Nét vẽ lấy nguyên từ Figma v3 (v3/Icon/*, Nền thẻ, Đầu thẻ). */
const ICONS: Record<TagIcon, { x: number; y: number; d: string }> = {
  check: { x: 6.667, y: 9.333, d: 'M0 6.667 6.667 13.333 20 0' },
  shield: { x: 3.994, y: 2.667, d: 'M6.673 13.333 10.673 17.333 17.339 10.667M12.006 26.667 4.006 21.333C2.698 20.165 1.661 18.723.97 17.111.279 15.498-.05 13.754.006 12V4L12.006 0l12 4v8c.056 1.754-.273 3.498-.964 5.111-.691 1.612-1.727 3.054-3.036 4.222l-8 5.334Z' },
  lock: { x: 6.667, y: 2.667, d: 'M4 10.667V5.333C4 3.919 4.562 2.562 5.562 1.562 6.562.562 7.919 0 9.333 0c1.415 0 2.771.562 3.772 1.562 1 1 1.562 2.357 1.562 3.771v5.334M9.333 16v4M0 10.667h18.667v14.666H0V10.667Z' },
  mail: { x: 2.667, y: 5.333, d: 'M0 0h26.667M0 0v21.333h26.667V0M0 0l13.333 10.667L26.667 0' },
};

const TAG_PATH = 'M90 0H270L360 84V440a10 10 0 0 1-10 10H10a10 10 0 0 1-10-10V84L90 0ZM180 34a17 17 0 1 0 0 34 17 17 0 0 0 0-34Z';
const TIP_PATH = 'M17 0H13.6L0 10.88V23.12L13.6 34H17V0ZM8.84 13.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8Z';

function Tag({ tag }: { tag: AuthTag }) {
  const icon = tag.icon && ICONS[tag.icon];
  return (
    <div className="og-tag" key={tag.id} data-flip={tag.flip || undefined}>
      <svg className="og-tag-shape" viewBox="0 0 360 450" fill="currentColor">
        <path fillRule="evenodd" d={TAG_PATH} />
      </svg>
      <div className="og-tag-body">
        {icon && (
          <svg className="og-tag-icon" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.458" strokeLinecap="round" strokeLinejoin="round">
            <path transform={`translate(${icon.x} ${icon.y})`} d={icon.d} />
          </svg>
        )}
        <p className="og-tag-title">{tag.title}</p>
        {tag.rows?.map((row) => (
          <div key={row.label} className="og-tag-row">
            <span>{row.label}</span>
            <strong data-muted={row.muted || undefined}>{row.value}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

const WELCOME = <>Mừng bạn <br />quay lại</>;

function PanelLogo() {
  return (
    <div className="og-tagpanel-logo">
      <svg viewBox="0 0 17 34" fill="currentColor"><path fillRule="evenodd" d={TIP_PATH} /></svg>
      <b>O.G</b>
      <span>Shop</span>
    </div>
  );
}

/** Nửa trái của split panel; màn hẹp hơn 820px thu lại thành dải logo và thẻ ở trên cùng. Không truyền `tag` thì hiện ảnh đồ cũ + "Mừng bạn quay lại". */
export function RegisterVisualPanel({ tag }: { tag?: AuthTag }) {
  return (
    <aside className="og-tagpanel" data-kind={tag ? 'tag' : 'photo'} aria-hidden="true">
      <div className="og-tagpanel-stage">
        {tag ? (
          <>
            <div className="og-tagpanel-string" />
            <Tag tag={tag} />
          </>
        ) : (
          <>
            <img className="og-tagpanel-photo" src="/auth/buyer-visual.jpg" alt="" />
            <Tag tag={{ id: 'welcome', title: WELCOME }} />
          </>
        )}
        <PanelLogo />
      </div>
      <div className="og-tagpanel-strip">
        <PanelLogo />
        <PriceTag className="og-tagpanel-strip-tag">{tag ? tag.title : WELCOME}</PriceTag>
      </div>
    </aside>
  );
}
