import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

describe('App Root & Navigation', () => {
  beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
  it('renders brand title and navigation links', () => {
    render(<App />);

    expect(screen.getAllByRole('link', { name: 'O.G Shop, về trang chủ' })[0]).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: /Đồ cũ\s*tìm chủ mới/ })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Đăng nhập' }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('link', { name: 'Đăng ký' })[0]).toBeInTheDocument();
  });
});
