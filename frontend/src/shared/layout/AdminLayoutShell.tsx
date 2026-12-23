import React, { useEffect, useState } from 'react';
import { notificationApi } from '../../features/notifications/notificationApi';
import { ConsoleIcons } from './ConsoleIcons';
import { ConsoleShell, type ConsoleNavGroup } from './ConsoleShell';

export const AdminLayoutShell: React.FC = () => {
  const [unreadAlertsCount, setUnreadAlertsCount] = useState(0);

  useEffect(() => {
    let active = true;
    notificationApi
      .list(0, 1)
      .then((res) => {
        if (active) setUnreadAlertsCount(res.unreadCount || 0);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const navGroups: ConsoleNavGroup[] = [
    {
      items: [
        { to: '/admin', label: 'Tổng quan', icon: ConsoleIcons.BarChart, exact: true, aliases: ['/admin/dashboard'] },
      ],
    },
    {
      label: 'Điều hành',
      items: [
        { to: '/admin/emergency-alerts', label: 'Cảnh báo khẩn', icon: ConsoleIcons.BellRing, count: unreadAlertsCount },
        { to: '/admin/escalated-cases', label: 'Hồ sơ leo thang SLA', icon: ConsoleIcons.AlertTriangle },
        { to: '/admin/fulfillment-incidents', label: 'Sự cố vận đơn GHN', icon: ConsoleIcons.Refresh },
        { to: '/admin/broadcasts', label: 'Thông báo diện rộng', icon: ConsoleIcons.Megaphone },
      ],
    },
    {
      label: 'Tài chính & ưu đãi',
      items: [
        { to: '/admin/system-fees', label: 'Phí hệ thống', icon: ConsoleIcons.Percent },
        { to: '/admin/vouchers', label: 'Voucher hệ thống', icon: ConsoleIcons.Ticket },
        { to: '/admin/seller-kpi', label: 'Thưởng KPI người bán', icon: ConsoleIcons.TrendingUp },
      ],
    },
    {
      label: 'Nhân sự & kiểm toán',
      items: [
        { to: '/admin/ktv-accounts', label: 'Tài khoản KTV', icon: ConsoleIcons.UserCog },
        { to: '/admin/audit-logs', label: 'Nhật ký hoạt động', icon: ConsoleIcons.History },
      ],
    },
  ];

  return (
    <ConsoleShell
      roleLabel="Quản trị viên"
      areaLabel="Không gian quản trị"
      sidebarLabel="Bảng điều hành quản trị hệ thống"
      navGroups={navGroups}
      logoutTitle="Xác nhận đăng xuất Quản trị viên"
      logoutMessage="Bạn có chắc chắn muốn đăng xuất khỏi bảng điều khiển Quản trị viên?"
    />
  );
};
