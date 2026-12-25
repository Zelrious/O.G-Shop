import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ForgotPasswordForm, RegisterVisualPanel } from '../features/auth';
import './register.css';

export const ForgotPasswordPage: React.FC = () => {
  const navigate = useNavigate();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const screen = step === 2 ? 'forgot-otp' : step === 3 ? 'forgot-reset' : 'forgot-email';

  return (
    <div className="og-lawful-register" data-screen={screen}>
      <div className="og-lawful-card">
        <RegisterVisualPanel tag={{ id: screen, icon: step === 2 ? 'mail' : 'lock', title: <>Quên thì <br />làm mới</> }} />
        <div className="og-lawful-panel">
          <header className="og-lawful-nav">
            <button
              type="button"
              className="og-lawful-back"
              onClick={() => navigate('/login')}
              aria-label="Quay lại"
            >
              <img src="/auth/lawful-back.svg" alt="" />
            </button>
            <button
              type="button"
              className="og-lawful-brand"
              onClick={() => navigate('/')}
              title="Old but Gold (O.G Shop) — Về trang chủ"
            >
              <span className="og-lawful-mark" aria-hidden="true">OG</span>
              O.G Shop
            </button>
            <button
              type="button"
              className="og-lawful-close"
              onClick={() => navigate('/')}
              aria-label="Đóng khôi phục mật khẩu"
            >
              <img src="/auth/lawful-close.svg" alt="" />
            </button>
          </header>

          <div className="og-lawful-content og-lawful-content--no-footer">
            <ForgotPasswordForm
              onStepChange={setStep}
              onSuccess={() =>
                navigate('/login', {
                  state: { notice: 'Đặt lại mật khẩu thành công. Hãy đăng nhập bằng mật khẩu mới.' },
                })
              }
              onNavigateToLogin={() => navigate('/login')}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
