import React from 'react';
import { useAuth } from '../../features/auth';
import { ConsoleIcons } from './ConsoleIcons';
import { ConsoleShell, type ConsoleNavGroup } from './ConsoleShell';
import { useKtvQueueCounts } from './useKtvQueueCounts';

export const KtvLayoutShell: React.FC = () => {
  const { user } = useAuth();
  const counts = useKtvQueueCounts(Boolean(user?.roles?.includes('KTV')));

  const navGroups: ConsoleNavGroup[] = [
    { items: [{ to: '/ktv', label: 'Việc cần làm', icon: ConsoleIcons.BarChart, exact: true }] },
    {
      label: 'Hàng đợi duyệt',
      items: [
        { to: '/ktv/moderation', label: 'Kiểm duyệt tin đăng', icon: ConsoleIcons.FileCheck, aliases: ['/moderation'] },
        { to: '/ktv/kyc', label: 'Duyệt eKYC người bán', icon: ConsoleIcons.IdCard, count: counts.kyc },
        { to: '/ktv/chat-moderation', label: 'Kiểm duyệt tin nhắn', icon: ConsoleIcons.MessageAlert, count: counts.chatReports },
      ],
    },
    {
      label: 'Giao dịch',
      items: [
        { to: '/ktv/disputes', label: 'Tranh chấp & trả hàng', icon: ConsoleIcons.Scale, count: counts.disputes },
        { to: '/ktv/complaints', label: 'Khiếu nại hệ thống', icon: ConsoleIcons.AlertTriangle, count: counts.complaints },
        { to: '/ktv/escrow', label: 'Dòng tiền Escrow', icon: ConsoleIcons.CreditCard },
      ],
    },
    {
      label: 'Người dùng & ưu đãi',
      items: [
        { to: '/ktv/users', label: 'Quản lý người dùng', icon: ConsoleIcons.Users },
        { to: '/ktv/vouchers', label: 'Tặng & thu hồi voucher', icon: ConsoleIcons.Gift },
        { to: '/ktv/seller-kpi', label: 'Thưởng KPI người bán', icon: ConsoleIcons.TrendingUp },
      ],
    },
  ];

  return (
    <ConsoleShell
      roleLabel="Kỹ thuật viên"
      areaLabel="Không gian KTV"
      sidebarLabel="Bảng điều khiển kiểm duyệt và vận hành KTV"
      navGroups={navGroups}
      logoutTitle="Xác nhận đăng xuất KTV"
      logoutMessage="Bạn có chắc chắn muốn đăng xuất khỏi phiên làm việc Kỹ thuật viên?"
    />
  );
};
