import React from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { PaymentView, GroupPaymentView } from '../features/payment';

export const PaymentPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const groupId = searchParams.get('groupId');
  if (groupId && groupId.trim()) {
    return <GroupPaymentView groupId={groupId.trim()} />;
  }

  const orderIdStr = searchParams.get('orderId');
  const orderId = orderIdStr ? parseInt(orderIdStr, 10) : null;

  if (!orderId) {
    return (
      <section className="og-store og-store--center">
        <h1 className="og-title-l">Không tìm thấy đơn cần trả</h1>
        <p>Mở lại đơn trong Đơn mua để thanh toán.</p>
        <div className="og-store__actions"><Link className="og-button og-button--primary" to="/orders">Về đơn mua</Link></div>
      </section>
    );
  }

  return <PaymentView orderId={orderId} />;
};
