import { describe, expect, it } from 'vitest';
import type { ShipmentIncident } from '../fulfillment/fulfillmentAdminApi';
import { inIncidentGroup, parseIncidentNotes } from './adminOpsLabels';

describe('parseIncidentNotes', () => {
  it('splits admin entries from the original system note', () => {
    const notes = '[MARK_FAILED by admin2 at 2026-12-02T03:00:00Z]: Kho báo mất | [DISMISS_AND_RESUME by admin1 at 2026-12-01T03:00:00Z]: Chờ thêm | Sự cố GHN (lost): mất hàng';
    const parsed = parseIncidentNotes(notes);
    expect(parsed.map((item) => [item.title, item.text])).toEqual([
      ['Đánh dấu thất bại', 'Kho báo mất'],
      ['Bỏ qua và đối soát lại', 'Chờ thêm'],
      [undefined, 'Sự cố GHN (lost): mất hàng'],
    ]);
    expect(parsed[0].meta).toContain('admin2');
  });

  it('keeps an unstructured note as is', () => {
    expect(parseIncidentNotes('Đã đối soát 5 lần')).toEqual([{ text: 'Đã đối soát 5 lần' }]);
    expect(parseIncidentNotes(null)).toEqual([]);
  });
});

it('counts failed returns as delivery exceptions', () => {
  const incident = { rawGhnStatus: 'return_fail', reconciliationAttempts: 0 } as ShipmentIncident;
  expect(inIncidentGroup(incident, 'EXCEPTION')).toBe(true);
  expect(inIncidentGroup(incident, 'DAMAGE_LOST')).toBe(false);
});
