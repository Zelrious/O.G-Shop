import { Badge } from '../../../shared/components/Badge/Badge';
import { Button } from '../../../shared/components/Button/Button';
import { Icon } from '../../../shared/components/Icon/Icon';
import { Select } from '../../../shared/components/Select/Select';
import { formatNumber, formatVnd } from '../../../shared/utils/currency';
import { MoneyRow, OrderItem } from '../../orders/components/OrderKit';
import { benefit } from '../../vouchers/voucherApi';
import React, { useState, useEffect, useCallback, useContext, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { checkoutApi, CheckoutApiError } from '../checkoutApi';
import { CheckoutPreview, CreateAddressInput } from '../types';
import { profileApi, GhnProvince, GhnDistrict, GhnWard } from '../../profile';
import { AuthContext } from '../../auth/context';
import { QuickFaceAuthModal } from '../../verification/components/QuickFaceAuthModal';
import '../checkout.css';

function buildBuyNowCommandKey(productId: number): string {
  const randomPart =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `BUY-NOW-${productId}-${randomPart}`;
}

interface CheckoutViewProps {
  productId: number;
  offerId?: number;
  initialVoucherCode?: string;
  /** Số món mua theo giá niêm yết (tin bán nhiều món). */
  quantity?: number;
}

const STALE_OFFER_CODES = ['OFFER_SUPERSEDED', 'OFFER_VOIDED', 'OFFER_LISTING_CHANGED', 'OFFER_ALREADY_USED', 'OFFER_NOT_ACCEPTED'];

export const CheckoutView: React.FC<CheckoutViewProps> = ({ productId, offerId, initialVoucherCode, quantity }) => {
  const navigate = useNavigate();
  const authContext = useContext(AuthContext);
  const user = authContext?.user;
  const isUserVerified = Boolean(user?.verifiedSeller || user?.roles?.includes('SELLER'));

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [showHighValueQuickAuth, setShowHighValueQuickAuth] = useState(false);
  const [highValueQuickAuthResultId, setHighValueQuickAuthResultId] = useState<string | null>(null);
  const [preview, setPreview] = useState<CheckoutPreview | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // Order placement failures are shown next to the confirm button, where the Buyer is looking.
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isConflict, setIsConflict] = useState(false);

  // Pricing Mode: 'LISTED' or 'OFFER'
  const [pricingMode, setPricingMode] = useState<'LISTED' | 'OFFER'>(offerId ? 'OFFER' : 'LISTED');
  const [activeOfferId, setActiveOfferId] = useState<number | undefined>(offerId);

  // Address State
  const [selectedAddressId, setSelectedAddressId] = useState<number | null>(null);
  const [isAddingNewAddress, setIsAddingNewAddress] = useState(false);
  const [newAddress, setNewAddress] = useState<CreateAddressInput>({
    recipientName: '',
    phoneNumber: '',
    province: '',
    district: '',
    ward: '',
    detailAddress: '',
    ghnProvinceId: null,
    ghnDistrictId: null,
    ghnWardCode: null,
    isDefault: true,
  });

  // GHN Cascading Select State for Checkout New Address
  const [provinces, setProvinces] = useState<GhnProvince[]>([]);
  const [districts, setDistricts] = useState<GhnDistrict[]>([]);
  const [wards, setWards] = useState<GhnWard[]>([]);
  const [selectedProvinceId, setSelectedProvinceId] = useState<number | ''>('');
  const [selectedDistrictId, setSelectedDistrictId] = useState<number | ''>('');
  const [selectedWardCode, setSelectedWardCode] = useState<string>('');
  const [isLoadingProvinces, setIsLoadingProvinces] = useState(false);
  const [isLoadingDistricts, setIsLoadingDistricts] = useState(false);
  const [isLoadingWards, setIsLoadingWards] = useState(false);

  // Voucher State
  const [voucherInput, setVoucherInput] = useState(initialVoucherCode || '');
  const [appliedVoucherCode, setAppliedVoucherCode] = useState<string | null>(initialVoucherCode || null);
  const [voucherError, setVoucherError] = useState<string | null>(null);

  // UC22 Coin Redemption State
  const [coinsToRedeem, setCoinsToRedeem] = useState<number>(0);
  const [coinsClampedNotice, setCoinsClampedNotice] = useState<string | null>(null);
  // TASK-0149: offerId trên URL đã được thay hoặc hết hiệu lực -> bỏ qua và dùng giá hiện hành (giá chấp nhận mới nhất hoặc giá niêm yết).
  const [staleOfferNotice, setStaleOfferNotice] = useState<string | null>(null);

  // Idempotency commandKey kept stable for identical checkout payloads on retry
  const commandAttemptRef = useRef<{ signature: string; commandKey: string } | null>(null);

  // Load preview data
  const loadPreview = async (codeToApply?: string, targetOfferId?: number | null) => {
    try {
      setLoading(true);
      setErrorMsg(null);
      setIsConflict(false);
      const effOffer = targetOfferId === null ? undefined : (targetOfferId !== undefined ? targetOfferId : activeOfferId);
      const data = await checkoutApi.getCheckoutPreview(productId, codeToApply, effOffer, effOffer ? undefined : quantity);
      setPreview(data);
      const nextMaxCoins = Math.max(0, Math.floor(data.maxRedeemableCoins ?? 0));
      setCoinsToRedeem((prevCoins) => {
        if (prevCoins > nextMaxCoins) {
          setCoinsClampedNotice(
            `Số xu sử dụng đã được tự động điều chỉnh từ ${formatNumber(prevCoins)} xu xuống ${formatNumber(nextMaxCoins)} xu theo giới hạn sau khi áp dụng ưu đãi.`,
          );
          return nextMaxCoins;
        }
        return prevCoins;
      });
      if (data.acceptedOfferId) {
        setPricingMode('OFFER');
        setActiveOfferId(data.acceptedOfferId);
      }
      if (data.selectedAddress && !selectedAddressId) {
        setSelectedAddressId(data.selectedAddress.addressId);
      } else if (data.addresses.length === 0) {
        setIsAddingNewAddress(true);
      }
      if (data.appliedVoucher) {
        setAppliedVoucherCode(data.appliedVoucher.code);
        setVoucherInput(data.appliedVoucher.code);
        setVoucherError(null);
      } else if (codeToApply) {
        setAppliedVoucherCode('');
        setVoucherError(data.voucherRejectionReason || 'Voucher chưa có trong ví hoặc không đủ điều kiện cho đơn này.');
      } else {
        setAppliedVoucherCode('');
      }
    } catch (err: unknown) {
      const error = err as CheckoutApiError;
      const effOffer = targetOfferId === null ? undefined : (targetOfferId !== undefined ? targetOfferId : activeOfferId);
      if (effOffer !== undefined && error.code && STALE_OFFER_CODES.includes(error.code)) {
        setStaleOfferNotice(`${error.message} Đang hiển thị giá hiện hành của sản phẩm.`);
        setActiveOfferId(undefined);
        setPricingMode('LISTED');
        await loadPreview(codeToApply, null);
        return;
      }
      if (error.code === 'PRODUCT_STATE_CONFLICT' || error.code === 'PRODUCT_UNAVAILABLE') {
        setIsConflict(true);
        setErrorMsg('Món đồ này hiện đang được người khác giữ chỗ hoặc đã bán.');
      } else {
        setErrorMsg(error.message || 'Không thể tải thông tin đặt hàng.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (productId) {
      loadPreview(initialVoucherCode || appliedVoucherCode || undefined, offerId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId, offerId, initialVoucherCode]);

  const handleApplyVoucher = (code: string) => {
    if (!code.trim()) return;
    setVoucherError(null);
    loadPreview(code.trim());
  };

  const handleRemoveVoucher = () => {
    setAppliedVoucherCode(null);
    setVoucherInput('');
    setVoucherError(null);
    loadPreview();
  };

  const loadProvinces = useCallback(async () => {
    if (provinces.length > 0) return provinces;
    setIsLoadingProvinces(true);
    try {
      const list = await profileApi.getProvinces();
      setProvinces(list);
      return list;
    } catch {
      setErrorMsg('Không thể tải danh mục Tỉnh/Thành phố từ GHN. Vui lòng thử lại.');
      return [];
    } finally {
      setIsLoadingProvinces(false);
    }
  }, [provinces]);

  useEffect(() => {
    if (isAddingNewAddress && provinces.length === 0) {
      loadProvinces();
    }
  }, [isAddingNewAddress, provinces.length, loadProvinces]);

  const handleProvinceChange = async (provId: number | '') => {
    setSelectedProvinceId(provId);
    setSelectedDistrictId('');
    setSelectedWardCode('');
    setDistricts([]);
    setWards([]);

    if (provId === '') {
      setNewAddress((prev) => ({
        ...prev,
        province: '',
        district: '',
        ward: '',
        ghnProvinceId: null,
        ghnDistrictId: null,
        ghnWardCode: null,
      }));
      return;
    }

    const p = provinces.find((item) => item.provinceId === provId);
    setNewAddress((prev) => ({
      ...prev,
      province: p ? p.provinceName : '',
      district: '',
      ward: '',
      ghnProvinceId: Number(provId),
      ghnDistrictId: null,
      ghnWardCode: null,
    }));

    setIsLoadingDistricts(true);
    try {
      const distList = await profileApi.getDistricts(provId);
      setDistricts(distList);
    } catch {
      setErrorMsg('Không thể tải danh mục Quận/Huyện từ GHN.');
    } finally {
      setIsLoadingDistricts(false);
    }
  };

  const handleDistrictChange = async (distId: number | '') => {
    setSelectedDistrictId(distId);
    setSelectedWardCode('');
    setWards([]);

    if (distId === '') {
      setNewAddress((prev) => ({
        ...prev,
        district: '',
        ward: '',
        ghnDistrictId: null,
        ghnWardCode: null,
      }));
      return;
    }

    const d = districts.find((item) => item.districtId === distId);
    setNewAddress((prev) => ({
      ...prev,
      district: d ? d.districtName : '',
      ward: '',
      ghnDistrictId: Number(distId),
      ghnWardCode: null,
    }));

    setIsLoadingWards(true);
    try {
      const wardList = await profileApi.getWards(distId);
      setWards(wardList);
    } catch {
      setErrorMsg('Không thể tải danh mục Phường/Xã từ GHN.');
    } finally {
      setIsLoadingWards(false);
    }
  };

  const handleWardChange = (wardCode: string) => {
    setSelectedWardCode(wardCode);
    if (!wardCode) {
      setNewAddress((prev) => ({
        ...prev,
        ward: '',
        ghnWardCode: null,
      }));
      return;
    }

    const w = wards.find((item) => item.wardCode === wardCode);
    setNewAddress((prev) => ({
      ...prev,
      ward: w ? w.wardName : '',
      ghnWardCode: wardCode,
    }));
  };

  const selectedAddress = !isAddingNewAddress
    ? preview?.addresses.find((a) => a.addressId === selectedAddressId) || preview?.selectedAddress || null
    : null;

  const isSelectedAddressGhnValid = Boolean(
    selectedAddress &&
    selectedAddress.ghnDistrictId &&
    selectedAddress.ghnWardCode &&
    selectedAddress.ghnWardCode.trim() !== ''
  );

  const isNewAddressGhnValid = Boolean(
    isAddingNewAddress &&
    newAddress.ghnDistrictId &&
    newAddress.ghnWardCode &&
    newAddress.ghnWardCode.trim() !== ''
  );

  const isCheckoutAddressValid = isAddingNewAddress
    ? isNewAddressGhnValid
    : isSelectedAddressGhnValid;

  const buyerCoinBalance = Math.max(0, Math.floor(preview?.buyerCoinBalance ?? 0));
  const maxRedeemableCoins = Math.max(0, Math.floor(preview?.maxRedeemableCoins ?? 0));
  const effectiveCoins = Math.min(Math.max(0, Math.floor(coinsToRedeem)), maxRedeemableCoins);
  const finalPayableTotal = preview ? Math.max(0, preview.totalAmount - effectiveCoins) : 0;

  const handleCoinsInputChange = (rawValue: string) => {
    setCoinsClampedNotice(null);
    if (rawValue.trim() === '') {
      setCoinsToRedeem(0);
      return;
    }
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setCoinsToRedeem(0);
      return;
    }
    const floored = Math.floor(parsed);
    if (floored > maxRedeemableCoins) {
      setCoinsToRedeem(maxRedeemableCoins);
      setCoinsClampedNotice(
        `Tối đa có thể dùng ${formatNumber(maxRedeemableCoins)} xu cho đơn hàng này.`,
      );
      return;
    }
    setCoinsToRedeem(floored);
  };

  const executeOrderPlacement = async (overrideQuickAuthResultId?: string) => {
    try {
      setSubmitting(true);
      setErrorMsg(null);
      setSubmitError(null);

      const finalOfferId = pricingMode === 'OFFER' ? ((staleOfferNotice ? undefined : offerId) ?? activeOfferId ?? preview?.eligibleOfferId ?? undefined) : undefined;
      const targetAddressId = !isAddingNewAddress ? selectedAddressId! : undefined;
      const targetNewAddress = isAddingNewAddress ? newAddress : undefined;
      const targetVoucherCode = appliedVoucherCode || undefined;
      const targetCoinsToRedeem = effectiveCoins > 0 ? effectiveCoins : undefined;
      // Giá thỏa thuận chỉ áp cho 1 món; mua theo giá niêm yết thì theo số món đã chọn.
      const targetQuantity = finalOfferId ? 1 : (preview?.quantity ?? 1);
      const payloadSignature = JSON.stringify({
        productId,
        quantity: targetQuantity,
        offerId: finalOfferId ?? null,
        addressId: targetAddressId ?? null,
        newAddress: targetNewAddress ?? null,
        voucherCode: targetVoucherCode ?? null,
        coinsToRedeem: effectiveCoins,
      });
      if (!commandAttemptRef.current || commandAttemptRef.current.signature !== payloadSignature) {
        commandAttemptRef.current = {
          signature: payloadSignature,
          commandKey: buildBuyNowCommandKey(productId),
        };
      }

      const order = await checkoutApi.buyNow({
        productId,
        quantity: targetQuantity > 1 ? targetQuantity : undefined,
        offerId: finalOfferId,
        addressId: targetAddressId,
        newAddress: targetNewAddress,
        voucherCode: targetVoucherCode,
        coinsToRedeem: targetCoinsToRedeem,
        commandKey: commandAttemptRef.current.commandKey,
        quickAuthResultId: overrideQuickAuthResultId || highValueQuickAuthResultId || undefined,
      });

      // Cách trả tiền được chọn ở màn thanh toán.
      navigate(`/checkout/payment?orderId=${order.orderId}`);
    } catch (err: unknown) {
      const error = err as CheckoutApiError;
      if (error.code === 'PRODUCT_STATE_CONFLICT' || error.code === 'PRODUCT_UNAVAILABLE') {
        setIsConflict(true);
        setErrorMsg('Rất tiếc! Món đồ này vừa được người mua khác giữ chỗ thanh toán.');
      } else {
        setSubmitError(error.message || 'Đặt hàng không thành công. Vui lòng thử lại.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmOrder = async () => {
    if (!preview) return;
    setSubmitError(null);

    if (preview.requiresBuyerEkyc && !isUserVerified) {
      setSubmitError('Món đồ này yêu cầu người mua phải hoàn tất định danh eKYC trước khi đặt hàng.');
      return;
    }

    if (!isAddingNewAddress && !selectedAddressId) {
      setSubmitError('Vui lòng chọn hoặc thêm địa chỉ nhận hàng.');
      return;
    }

    if (isAddingNewAddress) {
      if (
        !newAddress.recipientName.trim() ||
        !newAddress.phoneNumber.trim() ||
        !newAddress.detailAddress.trim() ||
        !newAddress.province.trim() ||
        !newAddress.district.trim() ||
        !newAddress.ward.trim()
      ) {
        setSubmitError('Vui lòng điền đầy đủ họ tên, số điện thoại và địa chỉ nhận hàng.');
        return;
      }

      if (!newAddress.ghnDistrictId || !newAddress.ghnWardCode) {
        setSubmitError('Vui lòng chọn đầy đủ Tỉnh/Thành, Quận/Huyện, Phường/Xã theo chuẩn GHN.');
        return;
      }
    } else {
      if (!selectedAddress) {
        setSubmitError('Vui lòng chọn hoặc thêm địa chỉ nhận hàng.');
        return;
      }
      if (!isSelectedAddressGhnValid) {
        setSubmitError('Địa chỉ đang chọn chưa chuẩn hóa theo mã bưu chính GHN. Vui lòng thêm địa chỉ mới hoặc cập nhật tại Sổ địa chỉ.');
        return;
      }
    }

    // Nếu sản phẩm yêu cầu eKYC người mua và chưa có quickAuthResultId, yêu cầu Quick Face Auth xác nhận đơn hàng giá trị cao
    if (preview.requiresBuyerEkyc && !highValueQuickAuthResultId) {
      setShowHighValueQuickAuth(true);
      return;
    }

    await executeOrderPlacement();
  };

  const handleHighValueQuickAuthSuccess = async (resultId: string) => {
    setHighValueQuickAuthResultId(resultId);
    setShowHighValueQuickAuth(false);
    await executeOrderPlacement(resultId);
  };

  if (loading && !preview) {
    return <section className="og-store og-store--center" role="status"><div className="og-spinner" /><p>Đang chuẩn bị đơn của bạn…</p></section>;
  }

  if (isConflict) {
    return (
      <section className="og-store og-store--center">
        <h1 className="og-title-l">Món đồ không còn khả dụng</h1>
        <p>{errorMsg || 'Người khác đang giữ món này hoặc món đã bán.'}</p>
        <div className="og-store__actions"><Link className="og-button og-button--primary" to="/marketplace">Xem món khác</Link></div>
      </section>
    );
  }

  if (!preview) {
    return (
      <section className="og-store og-store--center">
        <h1 className="og-title-l">Chưa mở được đơn</h1>
        <p role="alert">{errorMsg || 'Chưa tải được thông tin đặt hàng.'}</p>
        <div className="og-store__actions">
          <Button type="button" onClick={() => void loadPreview(appliedVoucherCode || undefined)}>Thử lại</Button>
          <Link className="og-button og-button--outline" to={offerId ? '/messages?productId=' + productId : '/products/' + productId}>{offerId ? 'Về hội thoại để thương lượng lại' : 'Về món đồ'}</Link>
        </div>
      </section>
    );
  }

  const count = preview.quantity ?? 1;
  const agreedPrice = preview.agreedPrice ?? preview.eligibleOfferPrice ?? preview.listedPrice;
  const usesOffer = pricingMode === 'OFFER';
  const voucherOfferId = usesOffer ? (activeOfferId ?? preview.eligibleOfferId ?? offerId) : undefined;
  const needsEkyc = Boolean(preview.requiresBuyerEkyc && !isUserVerified);
  const setAddress = (patch: Partial<CreateAddressInput>) => setNewAddress((prev) => ({ ...prev, ...patch }));

  return (
    <section className="og-store og-buy">
      <div>
        <Link to={`/products/${preview.productId}`} className="og-back"><Icon name="back" size={18} />Về món đồ</Link>
        <h1 className="og-title-l">Đặt hàng</h1>
      </div>

      {staleOfferNotice && <div className="og-notice og-notice--warning" role="status"><Icon name="alert" size={18} /><p>{staleOfferNotice}</p></div>}
      {errorMsg && <div className="og-notice og-notice--danger" role="alert"><Icon name="alert" size={18} /><p>{errorMsg}</p></div>}

      <div className="og-buy__cols">
        <div className="og-buy__main">
          <section className="og-panel">
            <div className="og-panel__head">
              <h2 className="og-title-s">Nhận tại</h2>
              {preview.addresses.length > 0 && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setIsAddingNewAddress(!isAddingNewAddress)}>
                  {isAddingNewAddress ? 'Chọn địa chỉ có sẵn' : 'Thêm địa chỉ mới'}
                </Button>
              )}
            </div>

            {!isAddingNewAddress && preview.addresses.length > 0 ? (
              <div className="og-buy__stack">
                {preview.addresses.map((addr) => {
                  const usable = Boolean(addr.ghnDistrictId && addr.ghnWardCode && addr.ghnWardCode.trim() !== '');
                  return (
                    <label key={addr.addressId} className="og-choice">
                      <input type="radio" name="shippingAddress" checked={selectedAddressId === addr.addressId} onChange={() => setSelectedAddressId(addr.addressId)} />
                      <span>
                        <strong>{addr.recipientName}, {addr.phoneNumber}</strong>
                        <span>{addr.detailAddress}, {addr.ward}, {addr.district}, {addr.province}</span>
                        {!usable && <em>Chưa chuẩn GHN</em>}
                      </span>
                      {addr.isDefault && <Badge variant="neutral">Mặc định</Badge>}
                    </label>
                  );
                })}
                {selectedAddress && !isSelectedAddressGhnValid && (
                  <div className="og-notice og-notice--warning">
                    <Icon name="alert" size={18} />
                    <p>Địa chỉ này thiếu quận, phường theo GHN nên chưa giao được. Thêm lại địa chỉ hoặc sửa trong Sổ địa chỉ.</p>
                    <Button type="button" variant="outline" size="sm" onClick={() => { setIsAddingNewAddress(true); loadProvinces(); }}>Thêm lại</Button>
                  </div>
                )}
              </div>
            ) : (
              <div className="og-form">
                <div className="og-form__row og-form__row--2">
                  <label>Tên người nhận<input className="og-input" type="text" autoComplete="name" value={newAddress.recipientName} onChange={(e) => setAddress({ recipientName: e.target.value })} /></label>
                  <label>Số điện thoại<input className="og-input" type="tel" autoComplete="tel" value={newAddress.phoneNumber} onChange={(e) => setAddress({ phoneNumber: e.target.value })} /></label>
                </div>
                <div className="og-form__row">
                  <Select label="Tỉnh, thành phố" searchable value={String(selectedProvinceId)} disabled={isLoadingProvinces} placeholder={isLoadingProvinces ? 'Đang tải…' : 'Chọn tỉnh, thành'} options={provinces.map((p) => ({ value: String(p.provinceId), label: p.provinceName }))} onChange={(value) => void handleProvinceChange(value ? Number(value) : '')} />
                  <Select label="Quận, huyện" searchable value={String(selectedDistrictId)} disabled={!selectedProvinceId || isLoadingDistricts} placeholder={isLoadingDistricts ? 'Đang tải…' : 'Chọn quận, huyện'} options={districts.map((d) => ({ value: String(d.districtId), label: d.districtName }))} onChange={(value) => void handleDistrictChange(value ? Number(value) : '')} />
                  <Select label="Phường, xã" searchable value={selectedWardCode} disabled={!selectedDistrictId || isLoadingWards} placeholder={isLoadingWards ? 'Đang tải…' : 'Chọn phường, xã'} options={wards.map((w) => ({ value: w.wardCode, label: w.wardName }))} onChange={handleWardChange} />
                </div>
                <label>Số nhà, tên đường<input className="og-input" type="text" autoComplete="street-address" value={newAddress.detailAddress} onChange={(e) => setAddress({ detailAddress: e.target.value })} /></label>
              </div>
            )}
          </section>

          <section className="og-panel og-buy__stack">
            <h2 className="og-title-s">{preview.sellerName}</h2>
            <OrderItem
              title={<Link to={`/products/${preview.productId}`}>{preview.productTitle}</Link>}
              photo={preview.thumbnailUrl}
              meta={usesOffer && (preview.acceptedOfferId || preview.eligibleOfferId)
                ? `Giá đã thương lượng cho 1 món, giá niêm yết ${formatVnd(preview.listedPrice)}`
                : count > 1 ? `Giá mỗi món, mua ${count} món` : 'Giao tận nơi qua GHN, được kiểm tra khi nhận'}
              amount={usesOffer ? agreedPrice : preview.listedPrice}
            />
            {(preview.eligibleOfferId || (offerId && preview.acceptedOfferId)) && (
              <div className="og-form__row og-form__row--2" role="radiogroup" aria-label="Mức giá áp dụng">
                <label className="og-choice">
                  <input type="radio" name="checkoutPricingOption" checked={pricingMode === 'LISTED'} onChange={() => {
                    setPricingMode('LISTED');
                    setActiveOfferId(undefined);
                    void loadPreview(appliedVoucherCode || undefined, null);
                  }} />
                  <span>Giá niêm yết<strong>{formatVnd(preview.listedPrice)}</strong></span>
                </label>
                <label className="og-choice">
                  <input type="radio" name="checkoutPricingOption" checked={usesOffer} onChange={() => {
                    setPricingMode('OFFER');
                    const optId = preview.eligibleOfferId ?? preview.acceptedOfferId ?? offerId;
                    setActiveOfferId(optId ?? undefined);
                    void loadPreview(appliedVoucherCode || undefined, optId);
                  }} />
                  <span>Giá đã thương lượng<strong>{formatVnd(agreedPrice)}</strong></span>
                </label>
              </div>
            )}
          </section>

          <section className="og-panel og-buy__stack" data-testid="checkout-coins-card">
            <div className="og-panel__head">
              <h2 className="og-title-s">Giảm giá</h2>
              <Link className="og-button og-button--ghost og-button--sm" to={`/vouchers?productId=${productId}${voucherOfferId ? `&offerId=${voucherOfferId}` : ''}`}>Mở ví voucher</Link>
            </div>
            <div className="og-buy__code">
              <input className="og-input" type="text" aria-label="Mã voucher" placeholder="Nhập mã voucher" value={voucherInput} onChange={(e) => setVoucherInput(e.target.value.toUpperCase())} />
              {appliedVoucherCode
                ? <Button type="button" variant="outline" onClick={handleRemoveVoucher}>Gỡ bỏ</Button>
                : <Button type="button" variant="outline" onClick={() => handleApplyVoucher(voucherInput)}>Áp dụng</Button>}
            </div>
            {voucherError && <p className="og-buy__error" role="alert">{voucherError}</p>}
            {preview.availableVouchers.map((v) => (
              <label key={v.voucherId} className="og-choice">
                <input type="radio" name="checkoutVoucher" checked={appliedVoucherCode === v.code} onChange={() => handleApplyVoucher(v.code)} />
                <span><strong>{benefit({ ...v, maxDiscountAmount: v.maxDiscountAmount ?? null, voucherType: v.voucherType === 'SHIPPING_DISCOUNT' ? 'SHIPPING_DISCOUNT' : 'ORDER_DISCOUNT', discountType: v.discountType === 'PERCENTAGE' ? 'PERCENTAGE' : 'FIXED_AMOUNT' })}</strong>{v.code}</span>
              </label>
            ))}

            <div className="og-field">
              <span>Dùng xu ({formatNumber(buyerCoinBalance)} xu đang có)</span>
              <div className="og-buy__code">
                <input className="og-input" type="number" aria-label="Số xu muốn sử dụng" min={0} max={maxRedeemableCoins} step={1000} disabled={maxRedeemableCoins === 0 || submitting} value={effectiveCoins} onChange={(e) => handleCoinsInputChange(e.target.value)} />
                {maxRedeemableCoins > 0 && effectiveCoins < maxRedeemableCoins && <Button type="button" variant="outline" disabled={submitting} onClick={() => { setCoinsClampedNotice(null); setCoinsToRedeem(maxRedeemableCoins); }}>Dùng tối đa</Button>}
                {effectiveCoins > 0 && <Button type="button" variant="ghost" disabled={submitting} onClick={() => { setCoinsClampedNotice(null); setCoinsToRedeem(0); }}>Bỏ dùng xu</Button>}
              </div>
            </div>
            {coinsClampedNotice && <p className="og-buy__note" role="status">{coinsClampedNotice}</p>}
            {!coinsClampedNotice && maxRedeemableCoins > 0 && <p className="og-buy__note">1 xu bằng 1 VNĐ. Đơn này dùng được tối đa {formatNumber(maxRedeemableCoins)} xu.</p>}
          </section>
        </div>

        <aside className="og-panel og-buy__total">
          <h2 className="og-title-s">Tổng tiền</h2>
          <dl className="og-facts">
            <MoneyRow label={`Tiền hàng${count > 1 ? ` (${count} món)` : ''}`} amount={(preview.agreedPrice ?? preview.listedPrice) * count} />
            <MoneyRow label="Phí giao" amount={preview.shippingFee} />
            {preview.voucherDiscount > 0 && <MoneyRow label="Voucher" amount={preview.voucherDiscount} minus />}
            {preview.shippingDiscount > 0 && <MoneyRow label="Giảm phí giao" amount={preview.shippingDiscount} minus />}
            {effectiveCoins > 0 && <div data-testid="checkout-summary-coins-row"><dt>Xu</dt><dd>-{formatVnd(effectiveCoins)}</dd></div>}
            <div className="is-total"><dt>Cần trả</dt><dd className="og-money og-money--l" data-testid="checkout-summary-total">{formatVnd(finalPayableTotal)}</dd></div>
          </dl>

          {needsEkyc && (
            <div className="og-notice og-notice--warning">
              <Icon name="shield" size={18} />
              <p>Món giá trị cao, bạn cần xác minh danh tính trước khi mua. <Link to="/ekyc/verification">Xác minh ngay</Link></p>
            </div>
          )}

          <Button type="button" fullWidth isLoading={submitting} disabled={!isCheckoutAddressValid || needsEkyc} onClick={handleConfirmOrder}>
            {needsEkyc ? 'Cần xác minh danh tính' : isCheckoutAddressValid ? 'Đặt hàng và thanh toán' : 'Cần địa chỉ giao được'}
          </Button>
          {submitError && <div className="og-notice og-notice--danger" role="alert"><Icon name="alert" size={18} /><p>{submitError}</p></div>}
          <p>Món được giữ cho bạn 1 giờ để thanh toán. O.G Shop giữ tiền tới khi bạn nhận và ưng hàng.</p>
        </aside>
      </div>

      <QuickFaceAuthModal
        isOpen={showHighValueQuickAuth}
        onClose={() => setShowHighValueQuickAuth(false)}
        onSuccess={handleHighValueQuickAuthSuccess}
        title="Xác thực đơn hàng giá trị cao"
        description="Vui lòng quét khuôn mặt 2 giây để xác nhận đặt món đồ giá trị cao này."
      />
    </section>
  );
};
