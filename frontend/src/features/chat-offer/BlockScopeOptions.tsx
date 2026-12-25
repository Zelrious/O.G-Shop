import { blockScopeLabels, type BlockScope } from './chatApi';

const hints: Record<BlockScope, string> = {
  CHAT: 'Hai bên không nhắn tin mới, vẫn xem và mua hàng được.',
  PURCHASE: 'Hai bên không thấy món đồ của nhau, không trả giá hay đặt mua.',
  ALL: 'Dừng mọi trao đổi mới giữa hai bên. Đơn đang có vẫn tiếp tục.',
};
export function BlockScopeOptions({ value, disabled, onChange }: { value: BlockScope; disabled?: boolean; onChange: (scope: BlockScope) => void }) {
  return <div className="og-block-scope-options" role="radiogroup" aria-label="Chọn mức chặn">
    {(['CHAT', 'PURCHASE', 'ALL'] as BlockScope[]).map(scope => <label key={scope} className={'og-block-scope-option' + (value === scope ? ' og-block-scope-option--active' : '')}>
      <input type="radio" name="quick-block-scope" value={scope} checked={value === scope} disabled={disabled} onChange={() => onChange(scope)} />
      <span><strong>{blockScopeLabels[scope]}</strong><small>{hints[scope]}</small></span>
    </label>)}
  </div>;
}
