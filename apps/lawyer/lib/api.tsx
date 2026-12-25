'use client';

export * from '@naamsaathi/ui/staff/api';
import type { PanelConfig } from '@naamsaathi/ui/staff/api';

export const PANEL: PanelConfig = {
  role: 'LAWYER',
  title: 'Lawyer login',
  meEndpoint: '/lawyer/me',
  wrongRoleMessage: 'This panel is for lawyers working with NaamSaathi. The team uses admin.naamsaathi.com.',
};
