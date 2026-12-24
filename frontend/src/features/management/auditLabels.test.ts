import { describe, expect, it } from 'vitest';
import { auditActionLabel, auditChanges, auditTargetLabel } from './auditLabels';

describe('auditLabels', () => {
  it('giữ nguyên mã chưa có nhãn', () => {
    expect(auditActionLabel('SOMETHING_NEW')).toBe('SOMETHING_NEW');
    expect(auditTargetLabel({ entityType: 'NEW_TABLE', entityId: null })).toBe('NEW_TABLE');
  });

  it('đổi tiền, tỷ lệ và trạng thái sang dạng dễ đọc', () => {
    const { after } = auditChanges({ oldValues: {}, newValues: { fixedBelow: 12000, rateAtOrAbove: 0.012, status: 'DEACTIVATED', phoneNumber: null } });
    expect(after).toEqual([
      { label: 'Phí dưới ngưỡng', value: '12,000 VNĐ' },
      { label: 'Tỷ lệ từ ngưỡng', value: '1.2%' },
      { label: 'Trạng thái', value: 'Đã vô hiệu hóa' },
      { label: 'Số điện thoại', value: 'Không có' },
    ]);
  });

  it('tách trạng thái trước và sau trong nhật ký voucher', () => {
    const changes = auditChanges({ oldValues: {}, newValues: { value: { code: 'TET50K', active: false }, before: { code: 'TET50K', active: true } } });
    expect(changes.before).toContainEqual({ label: 'Đang bật', value: 'Có' });
    expect(changes.after).toContainEqual({ label: 'Đang bật', value: 'Không' });
  });
});
