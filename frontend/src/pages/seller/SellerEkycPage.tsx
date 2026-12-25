import React, { useEffect, useState } from 'react';
import { useAuth } from '../../features/auth';
import { ekycApi, EkycStatus, EkycProfileDetailsCard } from '../../features/verification';

export const SellerEkycPage: React.FC = () => {
  const { user } = useAuth();
  const [status, setStatus] = useState<EkycStatus | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let ignore = false;
    setIsLoading(true);
    ekycApi
      .getStatus()
      .then((data) => {
        if (!ignore) setStatus(data);
      })
      .catch(() => {
        // Fallback
      })
      .finally(() => {
        if (!ignore) setIsLoading(false);
      });

    return () => {
      ignore = true;
    };
  }, []);

  return (
    <>
      <div className="og-page-head"><h1 className="og-title-l">Xác minh</h1></div>
      {isLoading && !status ? (
        <div className="og-loading" role="status"><div className="og-spinner" /><p>Đang tải hồ sơ xác minh…</p></div>
      ) : (
        <EkycProfileDetailsCard
          user={user}
          ekycStatus={status}
          onStatusUpdated={() => {
            void ekycApi.getStatus().then((data) => setStatus(data)).catch(() => {});
          }}
        />
      )}
    </>
  );
};

export default SellerEkycPage;
