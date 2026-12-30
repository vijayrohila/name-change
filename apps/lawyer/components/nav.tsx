import type { NavGroup } from '@naamsaathi/ui/staff/shell';

/** The lawyer side menu. */
export const LAWYER_MENU: NavGroup[] = [
  {
    items: [
      { href: '/overview/', label: 'Overview', icon: 'overview' },
      { href: '/tasks/', label: 'My cases', icon: 'tasks', also: ['/task/'] },
      { href: '/earnings/', label: 'Earnings', icon: 'earnings' },
      { href: '/account/', label: 'Profile', icon: 'account' },
    ],
  },
];
