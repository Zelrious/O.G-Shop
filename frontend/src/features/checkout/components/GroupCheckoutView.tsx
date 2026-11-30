import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useCart } from '../../../shared/context';
import { CART_CHECKOUT_SELECTION_KEY } from '../../../pages/CartPage';
import {
  checkoutApi,
  createBuyNowCommandKey,
  GroupCheckoutItemIssue,
  GroupCheckoutPreviewItemInput,
  GroupCheckoutPreviewResponse,
  GroupCheckoutResponse,
  PaymentGroupPreview,
} from '../checkoutApi';
import { QuickFaceAuthModal } from '../../verification/components/QuickFaceAuthModal';
import { profileApi } from '../../profile/profileApi';
import { AuthContext } from '../../auth/context';

export interface CartSelectionItem {
  productId: number;
  quantity: number;
  expectedUnitPrice?: number | null;
  expectedReturnAllowed?: boolean | null;
  title?: string;
}

const DELIVERY_LABELS: Record<string, string> = {
  CARRIER: 'Giao hàng qua ĐVVC (GHN)',
  SELF_PICKUP: 'Người mua tự đến lấy',
  SELF_DELIVERY: 'Người bán tự giao',
};

const formatVnd = (value: number) =>
  new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(value || 0);

const COMMAND_KEYS_STORAGE_KEY = 'og_cart_checkout_command_keys';

// The stored selection is newer than the history state, which survives reloads unchanged.
function loadInitialSelection(stateSelection?: CartSelectionItem[]): CartSelectionItem[] {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(CART_CHECKOUT_SELECTION_KEY) ?? 'null') as unknown;
    if (Array.isArray(parsed)) {
      return parsed as CartSelectionItem[];
    }
  } catch {
    // ignore
  }
  return stateSelection ?? [];
}

// Only a hash of the confirmed content is stored, never the address or phone number itself.
async function hashFingerprint(content: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(content)));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Command keys survive a reload so that a repeated confirmation replays the same order.
function loadCommandKeys(): Record<string, string> {
  try {
    return JSON.parse(sessionStorage.getItem(COMMAND_KEYS_STORAGE_KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

function saveCommandKeys(keys: Record<string, string>) {
  try {
    sessionStorage.setItem(COMMAND_KEYS_STORAGE_KEY, JSON.stringify(keys));
  } catch {
    // ignore
  }
}

export const GroupCheckoutView: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { items: cartItems, removeItems } = useCart();
  const accountId = useContext(AuthContext)?.user?.userId ?? 'guest';

  const routeState = (location.state as { cartSelection?: CartSelectionItem[] } | null) ?? null;
  // Only items still in the cart: ordered ones were removed from it and must not come back.
  const [selectedItems, setSelectedItems] = useState<CartSelectionItem[]>(() =>
    loadInitialSelection(routeState?.cartSelection).filter((s) => cartItems.some((c) => c.productId === s.productId))
  );

  const [deliveryMethod, setDeliveryMethod] = useState<'CARRIER' | 'SELF_PICKUP' | 'SELF_DELIVERY'>('CARRIER');
  const [paymentMethod, setPaymentMethod] = useState<'VNPAY' | 'E_WALLET_MOCK' | 'BANK_TRANSFER_MOCK'>('VNPAY');
  const [voucherInput, setVoucherInput] = useState('');
  const [appliedVoucherCode, setAppliedVoucherCode] = useState<string>('');
  const [coinsRequested, setCoinsRequested] = useState<number>(0);

  const [recipientName, setRecipientName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [province, setProvince] = useState('');
  const [district, setDistrict] = useState('');
  const [ward, setWard] = useState('');
  const [detailAddress, setDetailAddress] = useState('');

  const [preview, setPreview] = useState<GroupCheckoutPreviewResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [reconfirmed, setReconfirmed] = useState<boolean>(false);

  const [submittingGroupIndex, setSubmittingGroupIndex] = useState<number | null>(null);
  const [completedGroups, setCompletedGroups] = useState<GroupCheckoutResponse[]>([]);
  const [quickAuthModalOpen, setQuickAuthModalOpen] = useState(false);
  const [quickAuthResultId, setQuickAuthResultId] = useState<string | null>(null);

  useEffect(() => {
    profileApi
      .getAddresses()
      .then((addresses) => {
        const saved = addresses.find((a) => a.isDefault) ?? addresses[0];
        if (!saved) return;
        // Never overwrite what the Buyer already typed.
        setRecipientName((v) => v || saved.recipientName);
        setPhoneNumber((v) => v || saved.phoneNumber);
        setProvince((v) => v || saved.province);
        setDistrict((v) => v || saved.district);
        setWard((v) => v || saved.ward);
        setDetailAddress((v) => v || saved.detailAddress);
      })
      .catch(() => {
        // The Buyer can still type the address.
      });
  }, []);

  const fetchPreview = useCallback(async () => {
    if (selectedItems.length === 0) {
      setPreview(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const payloadItems: GroupCheckoutPreviewItemInput[] = selectedItems.map((i) => ({
        productId: i.productId,
        quantity: Math.max(1, i.quantity),
        expectedUnitPrice: i.expectedUnitPrice ?? null,
        expectedReturnAllowed: i.expectedReturnAllowed ?? null,
      }));
      const res = await checkoutApi.previewGroupCheckout({
        deliveryMethod,
        carrier: deliveryMethod === 'CARRIER' ? 'GHN' : null,
        voucherCode: appliedVoucherCode || null,
        coinsRequested: coinsRequested > 0 ? coinsRequested : 0,
        items: payloadItems,
      });
      setPreview(res);
      setReconfirmed(false);
    } catch (err) {
      setError((err as Error).message || 'Không thể tải xem trước đơn hàng nhóm.');
    } finally {
      setLoading(false);
    }
  }, [selectedItems, deliveryMethod, appliedVoucherCode, coinsRequested]);

  useEffect(() => {
    void fetchPreview();
  }, [fetchPreview]);

  const blockingIssues = useMemo(
    () => (preview?.issues ?? []).filter((i) => i.severity === 'BLOCKING'),
    [preview]
  );
  const reconfirmIssues = useMemo(
    () => (preview?.issues ?? []).filter((i) => i.severity === 'RECONFIRM_REQUIRED'),
    [preview]
  );
  const infoIssues = useMemo(
    () => (preview?.issues ?? []).filter((i) => i.severity === 'INFO'),
    [preview]
  );

  const handleRemoveItemFromSelection = (productId: number) => {
    setSelectedItems((prev) => {
      const next = prev.filter((i) => i.productId !== productId);
      try {
        sessionStorage.setItem(CART_CHECKOUT_SELECTION_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleAcceptIssueChange = (issue: GroupCheckoutItemIssue) => {
    setSelectedItems((prev) => {
      const next = prev.map((item) => {
        if (item.productId !== issue.productId) return item;
        return {
          ...item,
          quantity:
            issue.code === 'QUANTITY_REDUCED' && issue.availableQuantity && issue.availableQuantity > 0
              ? issue.availableQuantity
              : item.quantity,
          expectedUnitPrice:
            issue.code === 'PRICE_CHANGED' && issue.currentUnitPrice != null
              ? issue.currentUnitPrice
              : item.expectedUnitPrice,
          expectedReturnAllowed:
            issue.code === 'RETURN_POLICY_CHANGED' && issue.currentReturnAllowed != null
              ? issue.currentReturnAllowed
              : item.expectedReturnAllowed,
        };
      });
      try {
        sessionStorage.setItem(CART_CHECKOUT_SELECTION_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleSubmitGroup = async (group: PaymentGroupPreview) => {
    if (submittingGroupIndex !== null) return;
    if (preview?.requiresReconfirmation && !reconfirmed) {
      setError('Có thay đổi về giá, tồn kho hoặc chính sách trả. Vui lòng tích xác nhận lại trước khi đặt hàng.');
      return;
    }
    if (group.requiresQuickAuth && !quickAuthResultId) {
      setQuickAuthModalOpen(true);
      return;
    }

    const groupItems = group.orders.flatMap((o) =>
      o.items.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        expectedReturnAllowed: item.returnAllowed,
        expectedUnitPrice: item.agreedPrice,
      }))
    );
    if (groupItems.length === 0) return;

    const shippingAddress = {
      recipientName: recipientName.trim(),
      phoneNumber: phoneNumber.trim(),
      province: province.trim(),
      district: district.trim(),
      ward: ward.trim(),
      detailAddress: detailAddress.trim(),
    };
    if (Object.values(shippingAddress).some((v) => !v)) {
      setError('Vui lòng nhập đầy đủ địa chỉ nhận hàng.');
      return;
    }

    const voucherCode = group.groupIndex === 1 && appliedVoucherCode && !preview?.voucherError ? appliedVoucherCode : null;
    const coins = group.groupIndex === 1 ? group.coinsUsed : 0;
    // One key per account and per confirmed content: a lost response is retried with the same key,
    // while a re-confirmed (changed) checkout gets a new one.
    const fingerprint = await hashFingerprint([accountId, group.deliveryMethod, paymentMethod, shippingAddress, groupItems, voucherCode, coins, group.expectedTotal]);
    const commandKeys = loadCommandKeys();
    const commandKey = commandKeys[fingerprint] ?? createBuyNowCommandKey(groupItems[0].productId);
    saveCommandKeys({ ...commandKeys, [fingerprint]: commandKey });

    setSubmittingGroupIndex(group.groupIndex);
    setError(null);
    try {
      const response = await checkoutApi.groupCheckout({
        commandKey,
        shippingAddress,
        deliveryMethod: group.deliveryMethod,
        carrier: group.deliveryMethod === 'CARRIER' ? group.carrier || 'GHN' : null,
        paymentMethod,
        voucherCode,
        expectedTotal: group.expectedTotal,
        coinsRequested: coins,
        items: groupItems,
        quickAuthResultId: group.requiresQuickAuth ? quickAuthResultId : null,
      });

      const usedKeys = loadCommandKeys();
      delete usedKeys[fingerprint];
      saveCommandKeys(usedKeys);
      // A voucher, coin choice and face check belong to the group just created.
      setVoucherInput('');
      setAppliedVoucherCode('');
      setCoinsRequested(0);
      setQuickAuthResultId(null);

      // Only remove products that were actually created in orders
      const orderedProductIds = response.orders.flatMap((o) =>
        (o.items ?? []).map((it) => it.productId)
      );
      const idsToRemove = orderedProductIds.length > 0 ? orderedProductIds : groupItems.map((i) => i.productId);
      removeItems(idsToRemove);

      const remaining = selectedItems.filter((i) => !idsToRemove.includes(i.productId));
      setSelectedItems(remaining);
      try {
        sessionStorage.setItem(CART_CHECKOUT_SELECTION_KEY, JSON.stringify(remaining));
      } catch {
        // ignore
      }

      if (response.expectedTotal === 0 || response.state === 'PAID') {
        setCompletedGroups((prev) => [...prev, response]);
      } else {
        navigate(`/checkout/payment?groupId=${response.groupId}`, {
          state: { groupCheckout: response },
        });
      }
    } catch (err) {
      // Show the current price, stock and offers so the Buyer can confirm again.
      await fetchPreview();
      setError((err as Error).message || 'Không thể tạo nhóm đơn hàng. Vui lòng kiểm tra lại.');
    } finally {
      setSubmittingGroupIndex(null);
    }
  };

  const completedCards = completedGroups.map((grp) => (
          <div
            key={grp.groupId}
            data-testid="zero-amount-group-success"
            style={{
              background: 'var(--og-color-surface)',
              borderRadius: 16,
              border: '1px solid #86efac',
              padding: 28,
              marginBottom: 20,
              boxShadow: '0 6px 24px rgba(22,163,74,0.08)',
            }}
          >
            <h1 style={{ margin: '0 0 8px', fontSize: '1.45rem', color: '#15803d' }}>
              Đặt hàng 0 đồng thành công — Đã bỏ qua cổng thanh toán
            </h1>
            <p style={{ margin: '0 0 16px', color: 'var(--og-color-text-secondary)' }}>
              Nhóm thanh toán <strong>{grp.groupId}</strong> đã được xác nhận thanh toán bằng ưu đãi/xu và chuyển sang trạng thái chờ người bán tiếp nhận.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, marginBottom: 16 }}>
              <div style={{ padding: 12, borderRadius: 10, background: 'var(--og-color-surface-subtle)' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-muted)' }}>Tiền hàng</div>
                <strong>{formatVnd(grp.groupSubtotal)}</strong>
              </div>
              <div style={{ padding: 12, borderRadius: 10, background: 'var(--og-color-surface-subtle)' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-muted)' }}>Phí giao</div>
                <strong>{formatVnd(grp.groupShippingFee)}</strong>
              </div>
              <div style={{ padding: 12, borderRadius: 10, background: 'var(--og-color-surface-subtle)' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-muted)' }}>Giảm Voucher</div>
                <strong>-{formatVnd(grp.groupVoucherDiscount)}</strong>
              </div>
              <div style={{ padding: 12, borderRadius: 10, background: 'var(--og-color-surface-subtle)' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-muted)' }}>Giảm Xu ({grp.coinsUsed} xu)</div>
                <strong>-{formatVnd(grp.groupPointsDiscount)}</strong>
              </div>
              <div style={{ padding: 12, borderRadius: 10, background: 'rgba(22,163,74,0.1)' }}>
                <div style={{ fontSize: '0.8rem', color: '#15803d' }}>Phải trả</div>
                <strong style={{ color: '#15803d' }}>{formatVnd(grp.expectedTotal)}</strong>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 20 }}>
              {grp.orders.map((order) => (
                <div
                  key={order.orderId}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '10px 14px',
                    borderRadius: 10,
                    border: '1px solid var(--og-color-border)',
                  }}
                >
                  <div>
                    <strong>Đơn #{order.orderId}</strong> · Trạng thái: <strong>{order.status}</strong>
                  </div>
                  <Link to={`/orders/${order.orderId}`} className="og-button og-button--outline og-button--sm">
                    Xem đơn hàng
                  </Link>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 12 }}>
              <Link to="/orders" className="og-button og-button--primary">
                Xem danh sách đơn mua
              </Link>
              <Link to="/cart" className="og-button og-button--outline">
                Quay lại giỏ hàng
              </Link>
            </div>
          </div>
  ));

  if (completedGroups.length > 0 && selectedItems.length === 0) {
    return <div style={{ maxWidth: 820, margin: '36px auto', padding: '0 16px 60px' }}>{completedCards}</div>;
  }

  if (selectedItems.length === 0) {
    return (
      <div style={{ maxWidth: 640, margin: '60px auto', padding: 32, textAlign: 'center', background: 'var(--og-color-surface)', borderRadius: 16 }}>
        <h2>Chưa có sản phẩm nào được chọn từ giỏ hàng</h2>
        <p style={{ color: 'var(--og-color-text-secondary)', marginBottom: 20 }}>
          Vui lòng quay lại giỏ hàng để chọn các món cần thanh toán.
        </p>
        <Link to="/cart" className="og-button og-button--primary">
          Quay lại Giỏ hàng
        </Link>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 1120, margin: '24px auto 64px', padding: '0 16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ margin: '0 0 4px', fontSize: '1.6rem', fontWeight: 800 }}>Thanh toán nhiều món từ giỏ hàng</h1>
          <p style={{ margin: 0, color: 'var(--og-color-text-secondary)', fontSize: '0.92rem' }}>
            Kiểm tra cách chia đơn, nhóm thanh toán, ưu đãi voucher/xu trước khi xác nhận đặt hàng.
          </p>
        </div>
        <Link to="/cart" className="og-button og-button--outline og-button--sm">
          ← Quay lại giỏ hàng
        </Link>
      </div>

      {completedCards}

      {error && (
        <div role="alert" style={{ padding: '12px 16px', marginBottom: 16, borderRadius: 10, background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b' }}>
          {error}
        </div>
      )}

      {/* Blocking or Reconfirmation Issues */}
      {(blockingIssues.length > 0 || reconfirmIssues.length > 0 || infoIssues.length > 0) && (
        <div data-testid="checkout-issues-panel" style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 20 }}>
          {blockingIssues.map((issue, idx) => (
            <div key={`block-${issue.productId}-${idx}`} style={{ padding: '12px 16px', borderRadius: 10, background: '#fef2f2', border: '1px solid #fca5a5', color: '#991b1b', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <strong>[{issue.productTitle}]</strong> {issue.message}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                {issue.code === 'EKYC_REQUIRED' && (
                  <Link to="/verification/ekyc" className="og-button og-button--primary og-button--sm">
                    Xác thực eKYC ngay
                  </Link>
                )}
                <button type="button" className="og-button og-button--outline og-button--sm" onClick={() => handleRemoveItemFromSelection(issue.productId)}>
                  Bỏ món này
                </button>
              </div>
            </div>
          ))}

          {reconfirmIssues.map((issue, idx) => (
            <div key={`reconf-${issue.productId}-${idx}`} style={{ padding: '12px 16px', borderRadius: 10, background: '#fffbeb', border: '1px solid #fcd34d', color: '#92400e', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <strong>[{issue.productTitle}]</strong> {issue.message}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="og-button og-button--primary og-button--sm" onClick={() => handleAcceptIssueChange(issue)}>
                  Cập nhật theo thông tin mới
                </button>
                <button type="button" className="og-button og-button--outline og-button--sm" onClick={() => handleRemoveItemFromSelection(issue.productId)}>
                  Bỏ món này
                </button>
              </div>
            </div>
          ))}

          {infoIssues.map((issue, idx) => (
            <div key={`info-${issue.productId}-${idx}`} style={{ padding: '10px 14px', borderRadius: 10, background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e40af', fontSize: '0.9rem' }}>
              <strong>[{issue.productTitle}]</strong> {issue.message}
            </div>
          ))}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.45fr) minmax(300px, 1fr)', gap: 24, alignItems: 'start' }}>
        {/* Left: Shipping Address + Delivery/Payment + Payment Groups */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div style={{ background: 'var(--og-color-surface)', borderRadius: 14, border: '1px solid var(--og-color-border)', padding: 18 }}>
            <h2 style={{ margin: '0 0 12px', fontSize: '1.08rem' }}>1. Địa chỉ nhận hàng &amp; Phương thức chung</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
              <input value={recipientName} onChange={(e) => setRecipientName(e.target.value)} placeholder="Tên người nhận" aria-label="Tên người nhận" style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }} />
              <input value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value)} placeholder="Số điện thoại" aria-label="Số điện thoại" style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }} />
              <input value={province} onChange={(e) => setProvince(e.target.value)} placeholder="Tỉnh/Thành phố" aria-label="Tỉnh/Thành phố" style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }} />
              <input value={district} onChange={(e) => setDistrict(e.target.value)} placeholder="Quận/Huyện" aria-label="Quận/Huyện" style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }} />
              <input value={ward} onChange={(e) => setWard(e.target.value)} placeholder="Phường/Xã" aria-label="Phường/Xã" style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }} />
              <input value={detailAddress} onChange={(e) => setDetailAddress(e.target.value)} placeholder="Địa chỉ chi tiết" aria-label="Địa chỉ chi tiết" style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }} />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.88rem' }}>
                <span>Phương thức giao hàng</span>
                <select value={deliveryMethod} onChange={(e) => setDeliveryMethod(e.target.value as 'CARRIER' | 'SELF_PICKUP' | 'SELF_DELIVERY')} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }}>
                  <option value="CARRIER">Giao hàng qua ĐVVC (GHN)</option>
                  <option value="SELF_PICKUP">Tự đến lấy (0đ phí giao)</option>
                  <option value="SELF_DELIVERY">Người bán tự giao (0đ phí giao)</option>
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.88rem' }}>
                <span>Phương thức thanh toán</span>
                <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as 'VNPAY' | 'E_WALLET_MOCK' | 'BANK_TRANSFER_MOCK')} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }}>
                  <option value="VNPAY">VNPay (Sandbox / Mô phỏng)</option>
                  <option value="E_WALLET_MOCK">Ví điện tử (Mô phỏng)</option>
                  <option value="BANK_TRANSFER_MOCK">Chuyển khoản ngân hàng (Mô phỏng)</option>
                </select>
              </label>
            </div>
          </div>

          {loading ? (
            <div style={{ padding: 32, textAlign: 'center', background: 'var(--og-color-surface)', borderRadius: 14, border: '1px solid var(--og-color-border)' }}>
              Đang kiểm tra tồn kho, giá và chia nhóm thanh toán...
            </div>
          ) : (
            (preview?.paymentGroups ?? []).map((group) => (
              <div
                key={group.groupIndex}
                data-testid={`payment-group-${group.groupIndex}`}
                style={{
                  background: 'var(--og-color-surface)',
                  borderRadius: 14,
                  border: group.compatibleWithSelectedDelivery ? '1px solid var(--og-color-border)' : '2px dashed #f59e0b',
                  padding: 18,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '1.05rem' }}>
                      Nhóm thanh toán #{group.groupIndex} — {DELIVERY_LABELS[group.deliveryMethod] || group.deliveryMethod}
                    </h3>
                    <span style={{ fontSize: '0.82rem', color: 'var(--og-color-text-secondary)' }}>
                      {group.orders.length} đơn hàng độc lập trong nhóm này
                    </span>
                  </div>
                  <div style={{ fontWeight: 800, fontSize: '1.1rem', color: group.zeroAmount ? '#15803d' : 'var(--og-color-primary)' }}>
                    {group.zeroAmount ? '0 ₫ (Bỏ qua cổng thanh toán)' : formatVnd(group.expectedTotal)}
                  </div>
                </div>

                {group.orders.map((order, oIdx) => (
                  <div
                    key={`${order.sellerId}-${order.returnAllowed}-${oIdx}`}
                    data-testid={`preview-order-${group.groupIndex}-${oIdx}`}
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      background: 'var(--og-color-surface-subtle)',
                      border: '1px solid var(--og-color-border)',
                      marginBottom: 10,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                        Đơn #{oIdx + 1} · {order.sellerName} ({order.items.length} dòng hàng)
                      </div>
                      <span style={{ fontSize: '0.78rem', fontWeight: 600, padding: '2px 8px', borderRadius: 999, background: order.returnAllowed ? 'rgba(22,163,74,0.12)' : 'rgba(234,88,12,0.12)', color: order.returnAllowed ? '#15803d' : '#c2410c' }}>
                        {order.returnAllowed ? 'Cho phép trả hàng (72h)' : 'Không cho trả hàng'}
                      </span>
                    </div>

                    {order.items.map((item) => (
                      <div key={item.productId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', borderTop: '1px dashed var(--og-color-border)', fontSize: '0.88rem' }}>
                        <div>
                          <div style={{ fontWeight: 600 }}>{item.productTitle}</div>
                          <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-muted)' }}>
                            SL: {item.quantity} × {formatVnd(item.agreedPrice)}
                            {item.requiresBuyerEkyc ? ' · Yêu cầu eKYC' : ''}
                          </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontWeight: 700 }}>{formatVnd(item.buyerLineTotal)}</div>
                          {(item.voucherAllocation > 0 || item.pointsAllocation > 0) && (
                            <div style={{ fontSize: '0.75rem', color: '#15803d' }}>
                              Voucher -{formatVnd(item.voucherAllocation)} · Xu -{formatVnd(item.pointsAllocation)}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}

                    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--og-color-border)', fontSize: '0.84rem', color: 'var(--og-color-text-secondary)', flexWrap: 'wrap', gap: 8 }}>
                      <span>Tiền hàng: {formatVnd(order.subtotal)}</span>
                      <span>Phí giao: {formatVnd(order.shippingFee)}</span>
                      <span>Voucher: -{formatVnd(order.voucherDiscountAmount + order.shippingDiscountAmount)}</span>
                      <span>Xu: -{formatVnd(order.pointsDiscountAmount + order.pointsShippingDiscountAmount)}</span>
                      <strong style={{ color: 'var(--og-color-text-primary)' }}>Tổng đơn: {formatVnd(order.totalAmount)}</strong>
                    </div>
                  </div>
                ))}

                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
                  <button
                    type="button"
                    className="og-button og-button--primary"
                    disabled={
                      submittingGroupIndex !== null ||
                      blockingIssues.length > 0 ||
                      (preview?.requiresReconfirmation && !reconfirmed)
                    }
                    onClick={() => handleSubmitGroup(group)}
                    data-testid={`submit-group-${group.groupIndex}`}
                  >
                    {submittingGroupIndex === group.groupIndex
                      ? 'Đang tạo đơn...'
                      : group.zeroAmount
                        ? `Xác nhận đặt nhóm #${group.groupIndex} (0 ₫)`
                        : `Xác nhận & Thanh toán nhóm #${group.groupIndex} (${formatVnd(group.expectedTotal)})`}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Right: Voucher + Coins + Grand Summary */}
        <div style={{ background: 'var(--og-color-surface)', borderRadius: 14, border: '1px solid var(--og-color-border)', padding: 18, position: 'sticky', top: 90 }}>
          <h2 style={{ margin: '0 0 14px', fontSize: '1.08rem' }}>2. Ưu đãi (Voucher trước, Xu sau)</h2>

          <div style={{ marginBottom: 14 }}>
            <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: 6, fontWeight: 600 }}>Mã Voucher (áp dụng trước)</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                value={voucherInput}
                onChange={(e) => setVoucherInput(e.target.value)}
                placeholder="Nhập mã voucher..."
                aria-label="Mã voucher"
                style={{ flex: 1, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }}
              />
              <button
                type="button"
                className="og-button og-button--outline og-button--sm"
                onClick={() => setAppliedVoucherCode(voucherInput.trim())}
              >
                Áp dụng
              </button>
            </div>
            {preview?.voucherError && (
              <div style={{ color: '#dc2626', fontSize: '0.82rem', marginTop: 6 }}>{preview.voucherError}</div>
            )}
          </div>

          <div style={{ marginBottom: 16 }}>
            <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: 4, fontWeight: 600 }}>
              Dùng Xu O.G (trừ sau voucher)
            </label>
            <div style={{ fontSize: '0.8rem', color: 'var(--og-color-text-secondary)', marginBottom: 6 }}>
              Số dư: <strong>{(preview?.buyerCoinBalance ?? 0).toLocaleString('vi-VN')} xu</strong>
              {preview?.coinRedemptionEnabled
                ? ` · Tối đa dùng được: ${preview.maxRedeemableCoins.toLocaleString('vi-VN')} xu`
                : ' · Chính sách trừ xu đang đóng'}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="number"
                min={0}
                max={preview?.maxRedeemableCoins ?? 0}
                disabled={!preview?.coinRedemptionEnabled}
                value={coinsRequested}
                onChange={(e) => setCoinsRequested(Math.max(0, Number(e.target.value) || 0))}
                aria-label="Số xu muốn dùng"
                style={{ flex: 1, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--og-color-border)' }}
              />
              {preview?.coinRedemptionEnabled && preview.maxRedeemableCoins > 0 && (
                <button
                  type="button"
                  className="og-button og-button--outline og-button--sm"
                  onClick={() => setCoinsRequested(preview.maxRedeemableCoins)}
                >
                  Dùng tối đa
                </button>
              )}
            </div>
            {preview?.coinsAdjusted && (
              <div style={{ color: '#b45309', fontSize: '0.8rem', marginTop: 6 }}>
                Số xu đã được tự động điều chỉnh sau khi áp dụng voucher để không trừ dư xu.
              </div>
            )}
          </div>

          {preview?.requiresReconfirmation && (
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: 10, borderRadius: 8, background: '#fffbeb', border: '1px solid #fcd34d', marginBottom: 14, fontSize: '0.84rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={reconfirmed}
                onChange={(e) => setReconfirmed(e.target.checked)}
                style={{ marginTop: 2 }}
              />
              <span>Tôi đã xem và đồng ý với giá/tồn kho/chính sách mới trước khi đặt hàng.</span>
            </label>
          )}

          {preview && (
            <div style={{ borderTop: '1px solid var(--og-color-border)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8, fontSize: '0.9rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Số nhóm thanh toán:</span>
                <strong>{preview.paymentGroups.length}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.08rem', fontWeight: 800, color: 'var(--og-color-primary)' }}>
                <span>Tổng cần thanh toán:</span>
                <span data-testid="grand-total-payable">{formatVnd(preview.grandTotalPayable)}</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {quickAuthModalOpen && (
        <QuickFaceAuthModal
          isOpen={quickAuthModalOpen}
          onClose={() => setQuickAuthModalOpen(false)}
          onSuccess={(resultId) => {
            setQuickAuthResultId(resultId);
            setQuickAuthModalOpen(false);
          }}
        />
      )}
    </div>
  );
};

export default GroupCheckoutView;
