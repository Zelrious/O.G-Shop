import { Alert, Badge, Button } from '../../../shared/components';
import { Icon } from '../../../shared/components/Icon/Icon';

interface IdentityMethodStepProps {
  canUseFace: boolean;
  onFace: () => void;
  onEmail: () => void;
  onEnterCode: () => void;
  resendCooldown: number;
  isRequesting: boolean;
  error?: string | null;
}

/** Bước chọn cách xác nhận chính chủ trước khi đổi số điện thoại hoặc tài khoản ngân hàng. */
export function IdentityMethodStep({ canUseFace, onFace, onEmail, onEnterCode, resendCooldown, isRequesting, error }: IdentityMethodStepProps) {
  return (
    <div className="og-form">
      <p>Xác nhận đây là bạn trước khi đổi.</p>
      {canUseFace && (
        <button type="button" className="og-pick" onClick={onFace}>
          <Icon name="user" size={22} />
          <span><strong>Quét khuôn mặt</strong>So với ảnh bạn đã xác minh, mất khoảng 2 giây</span>
          <Icon name="chevron" size={18} />
        </button>
      )}
      <button type="button" className="og-pick" disabled={isRequesting} onClick={onEmail}>
        <Icon name="message" size={22} />
        <span><strong>Nhận mã qua email</strong>Gửi mã 6 số tới email của tài khoản</span>
        {resendCooldown > 0 ? <Badge variant="warning">Đã gửi mã ({resendCooldown}s)</Badge> : <Icon name="chevron" size={18} />}
      </button>
      {resendCooldown > 0 && <div className="og-flow__actions"><Button size="sm" variant="outline" type="button" onClick={onEnterCode}>Nhập mã đã gửi</Button></div>}
      {error && <Alert type="danger">{error}</Alert>}
    </div>
  );
}

interface IdentityOtpStepProps {
  email?: string | null;
  code: string;
  onCode: (code: string) => void;
  onVerify: () => void;
  onResend: () => void;
  onBack: () => void;
  resendCooldown: number;
  isRequesting: boolean;
  isVerifying?: boolean;
  error?: string | null;
}

/** Bước nhập mã đã gửi qua email. */
export function IdentityOtpStep({ email, code, onCode, onVerify, onResend, onBack, resendCooldown, isRequesting, isVerifying = false, error }: IdentityOtpStepProps) {
  return (
    <form className="og-form" onSubmit={(event) => { event.preventDefault(); if (code.length === 6 && !isVerifying) onVerify(); }}>
      <p>Mã 6 số đã gửi tới <strong>{email}</strong>.</p>
      {error && <Alert type="danger">{error}</Alert>}
      <label>Mã xác thực
        <input className="og-input" type="text" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => onCode(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="000000" maxLength={6} />
      </label>
      <div className="og-flow__actions">
        <Button type="submit" disabled={code.length !== 6} isLoading={isVerifying}>Xác nhận mã</Button>
        <Button variant="outline" type="button" onClick={onResend} disabled={resendCooldown > 0 || isRequesting || isVerifying}>{resendCooldown > 0 ? `Gửi lại sau (${resendCooldown}s)` : 'Gửi lại mã'}</Button>
        <Button variant="ghost" type="button" onClick={onBack} disabled={isVerifying}>Quay lại</Button>
      </div>
    </form>
  );
}
