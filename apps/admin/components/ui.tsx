'use client';

export * from '@naamsaathi/ui/staff/widgets';
export * from '@naamsaathi/ui/staff/form';
export { BackLink, Flash, flash, PageHead } from '@naamsaathi/ui/staff/shell';
export { useConfirm } from '@naamsaathi/ui/staff/confirm';

import type { NavGroup } from '@naamsaathi/ui/staff/shell';

/** The admin side menu, grouped by kind of work. */
export const ADMIN_MENU: NavGroup[] = [
  { title: 'Today', items: [{ href: '/dashboard/', label: 'Overview', icon: 'overview' }] },
  {
    title: 'Work',
    items: [
      { href: '/orders/', label: 'Orders', icon: 'orders', also: ['/order/'] },
      { href: '/documents/', label: 'Document review', icon: 'documents' },
      { href: '/lawyers/', label: 'Lawyers', icon: 'lawyers', also: ['/lawyer/'] },
      { href: '/payouts/', label: 'Payouts', icon: 'payouts' },
    ],
  },
  {
    title: 'Money',
    items: [
      { href: '/catalogue/', label: 'Catalogue', icon: 'catalogue' },
      { href: '/gst-report/', label: 'GST report', icon: 'gst' },
      { href: '/reconciliation/', label: 'Payment check', icon: 'check' },
    ],
  },
  { title: 'Compliance', items: [{ href: '/requests/', label: 'Privacy requests', icon: 'privacy', also: ['/request/'] }] },
  {
    title: 'Settings',
    items: [
      { href: '/admins/', label: 'Admins', icon: 'admins' },
      { href: '/system/', label: 'System', icon: 'system' },
      { href: '/account/', label: 'Account', icon: 'account' },
    ],
  },
];
