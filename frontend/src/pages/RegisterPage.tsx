import { useLocation, useNavigate } from 'react-router-dom';
import { RegisterForm } from '../features/auth';
import type { GoogleRegistration } from '../features/auth/types';
import './register.css';

export const RegisterPage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const googleRegistration = (location.state as { googleRegistration?: GoogleRegistration } | null)?.googleRegistration;

  return (
    <RegisterForm
      googleRegistration={googleRegistration}
      onSuccess={(result) =>
        navigate(
          result.nextStep === 'SELLER_VERIFICATION' ? '/seller-verification' : '/profile',
          { state: { registrationCoins: result.awardedCoins } }
        )
      }
      onNavigateToLogin={() => navigate('/login')}
      onNavigateHome={() => navigate('/')}
    />
  );
};
