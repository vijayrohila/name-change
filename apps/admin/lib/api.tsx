'use client';

export * from '@naamsaathi/ui/staff/api';
import type { PanelConfig } from '@naamsaathi/ui/staff/api';

export const PANEL: PanelConfig = {
  role: 'ADMIN',
  title: 'Admin login',
  meEndpoint: '/admin/me',
  wrongRoleMessage: 'This panel is for admins. Lawyers use lawyer.naamsaathi.com.',
};
