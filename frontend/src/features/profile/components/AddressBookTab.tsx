import React, { useState, useEffect } from 'react';
import { UserAddress, profileApi } from '../index';
import { AddressFormDialog } from './AddressFormDialog';
import { Alert, Badge, Button, ConfirmDialog } from '../../../shared/components';
import { Icon } from '../../../shared/components/Icon/Icon';

export const AddressBookTab: React.FC = () => {
  const [addresses, setAddresses] = useState<UserAddress[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [editing, setEditing] = useState<UserAddress | 'new' | null>(null);
  const [deleting, setDeleting] = useState<UserAddress | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const fetchAddresses = async () => {
    setIsLoading(true);
    try {
      const list = await profileApi.getAddresses();
      setAddresses(list);
      setErrorMsg(null);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tải danh sách địa chỉ.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchAddresses();
  }, []);

  const handleSaved = async () => {
    setSuccessMsg(editing === 'new' ? 'Đã thêm địa chỉ mới.' : 'Đã cập nhật địa chỉ.');
    setEditing(null);
    await fetchAddresses();
    setTimeout(() => setSuccessMsg(null), 4000);
  };

  const handleDelete = async (id: number) => {
    setIsDeleting(true);
    try {
      await profileApi.deleteAddress(id);
      setSuccessMsg('Đã xóa địa chỉ thành công!');
      await fetchAddresses();
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Xóa địa chỉ thất bại.');
    } finally {
      setIsDeleting(false);
      setDeleting(null);
    }
  };

  const handleSetDefault = async (id: number) => {
    try {
      await profileApi.setDefaultAddress(id);
      setSuccessMsg('Đã đặt làm địa chỉ mặc định thành công!');
      await fetchAddresses();
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể đặt làm mặc định.');
    }
  };

  const isNormalized = (addr: UserAddress) => {
    return Boolean(addr.ghnDistrictId && addr.ghnWardCode);
  };

  return (
    <>
      {successMsg && <Alert type="success">{successMsg}</Alert>}
      {errorMsg && <Alert type="danger">{errorMsg}</Alert>}

      {isLoading ? (
        <div className="og-loading" role="status"><div className="og-spinner" /><p>Đang tải sổ địa chỉ…</p></div>
      ) : addresses.length === 0 ? (
        <div className="og-empty">
          <Icon name="pin" size={32} />
          <h2 className="og-title-s">Bạn chưa có địa chỉ nào</h2>
          <Button onClick={() => setEditing('new')}>Thêm địa chỉ mới</Button>
        </div>
      ) : (
        <section className="og-panel og-return">
          <ul className="og-rows">
            {addresses.map((addr) => (
              <li key={addr.id}>
                <div className="og-rows__text">
                  <strong>{addr.recipientName}</strong>
                  <span>{addr.phoneNumber}</span>
                  <span>{addr.detailAddress}, {addr.ward}, {addr.district}, {addr.province}</span>
                  <div className="og-rows__actions">
                    {addr.isDefault && <Badge variant="success">Mặc định</Badge>}
                    {!isNormalized(addr) && <Badge variant="warning">Chọn lại phường xã để giao được hàng</Badge>}
                  </div>
                </div>
                <div className="og-rows__actions">
                  {!addr.isDefault && <Button variant="ghost" size="sm" onClick={() => handleSetDefault(addr.id)}>Đặt mặc định</Button>}
                  <Button variant="outline" size="sm" onClick={() => setEditing(addr)}>Sửa</Button>
                  <Button variant="outline" size="sm" onClick={() => setDeleting(addr)}>Xóa</Button>
                </div>
              </li>
            ))}
          </ul>
          <div className="og-flow__actions"><Button onClick={() => setEditing('new')}>Thêm địa chỉ mới</Button></div>
          <p className="og-muted">Địa chỉ mặc định cũng là nơi lấy hàng khi bạn bán.</p>
        </section>
      )}

      {editing && (
        <AddressFormDialog
          address={editing === 'new' ? null : editing}
          defaultChecked={addresses.length === 0}
          onClose={() => setEditing(null)}
          onSaved={() => void handleSaved()}
        />
      )}

      <ConfirmDialog
        isOpen={deleting !== null}
        title="Xóa địa chỉ này?"
        message={deleting ? `${deleting.recipientName}, ${deleting.detailAddress}, ${deleting.ward}, ${deleting.district}, ${deleting.province}` : ''}
        confirmText="Xóa địa chỉ"
        cancelText="Giữ lại"
        variant="danger"
        isLoading={isDeleting}
        onConfirm={() => { if (deleting) void handleDelete(deleting.id); }}
        onCancel={() => setDeleting(null)}
      />
    </>
  );
};
