export interface ReturnShipmentStatusMeta {
  label: string;
  color: string;
  bg: string;
}

export function getReturnShipmentStatusMeta(status?: string | null): ReturnShipmentStatusMeta {
  switch (status) {
    case 'RETURN_CREATED':
      return {
        label: 'Chờ bàn giao cho GHN',
        color: 'var(--og-color-warning)',
        bg: 'var(--og-color-warning-bg)',
      };
    case 'RETURN_SHIPPING':
      return {
        label: 'Đang vận chuyển hoàn trả về Người bán',
        color: 'var(--og-color-info)',
        bg: 'var(--og-color-info-bg)',
      };
    case 'RETURN_DELIVERED':
      return {
        label: 'Đã giao trả thành công',
        color: 'var(--og-color-success)',
        bg: 'var(--og-color-success-bg)',
      };
    default:
      return {
        label: 'Đang cập nhật hoàn trả',
        color: 'var(--og-color-text-secondary)',
        bg: 'var(--og-color-bg-subtle)',
      };
  }
}

