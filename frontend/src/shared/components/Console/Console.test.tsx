import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DataTable, OptionCards, QueueItem } from './Console';

describe('Console components', () => {
  it('reports the chosen option and keeps the group in one radio set', () => {
    const onChange = vi.fn();
    render(
      <OptionCards
        legend="Phương án"
        value="KEEP"
        onChange={onChange}
        options={[
          { value: 'KEEP', title: 'Giữ nguyên' },
          { value: 'REFUND', title: 'Hoàn tiền', description: 'Hoàn 100% tiền hàng' },
        ]}
      />
    );
    const group = screen.getByRole('group', { name: 'Phương án' });
    const [keep, refund] = within(group).getAllByRole('radio');
    expect(keep).toBeChecked();
    expect(refund).toHaveAttribute('name', keep.getAttribute('name'));
    expect(refund).toHaveAccessibleDescription('Hoàn 100% tiền hàng');
    fireEvent.click(refund);
    expect(onChange).toHaveBeenCalledWith('REFUND');
  });

  it('keeps the queue checkbox separate from the select button', () => {
    const onSelect = vi.fn();
    render(
      <ul>
        <QueueItem label="Xem tin 1" title="Tin 1" selected onSelect={onSelect} checkbox={<input type="checkbox" aria-label="Chọn tin 1" />} />
      </ul>
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'Chọn tin 1' }));
    expect(onSelect).not.toHaveBeenCalled();
    const button = screen.getByRole('button', { name: 'Xem tin 1' });
    expect(button).toHaveAttribute('aria-current', 'true');
    fireEvent.click(button);
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('renders a labelled table with column headers', () => {
    render(
      <DataTable
        caption="Danh sách đơn"
        rows={[{ id: 7, code: 'ORD-7' }]}
        rowKey={(row) => row.id}
        columns={[{ key: 'code', header: 'Mã đơn', render: (row) => row.code }]}
      />
    );
    const table = screen.getByRole('table', { name: 'Danh sách đơn' });
    expect(within(table).getByRole('columnheader', { name: 'Mã đơn' })).toBeInTheDocument();
    expect(within(table).getByRole('cell', { name: 'ORD-7' })).toBeInTheDocument();
  });
});
