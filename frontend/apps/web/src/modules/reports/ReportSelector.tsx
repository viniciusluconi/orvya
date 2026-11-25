import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Icon, SecondarySidebar, type IconName } from '@orvya/ui';
import { APP_NAV_ICONS } from '@/layouts/navIcons';
import { REPORT_GROUPS, REPORT_TABS, type ReportType } from './config';

const reportIcons: Record<ReportType, IconName> = {
  activities: 'tasks', matters: APP_NAV_ICONS.matters, contacts: APP_NAV_ICONS.contacts,
  consultations: APP_NAV_ICONS.consultations, parties: 'users', values: 'dollar-sign',
  'cash-flow': 'chart-line', charges: APP_NAV_ICONS.charges, statement: 'receipt',
};

export function ReportSelector({ type, reports, children }: { type: ReportType; reports: (typeof REPORT_TABS)[number][]; children: ReactNode }) {
  const items = REPORT_GROUPS.flatMap(group => reports.filter(report => report.group === group.key).map(report => ({ key: report.key, label: report.label, icon: <Icon name={reportIcons[report.key]} /> })));
  return (
    <SecondarySidebar<ReportType>
      value={type}
      items={items}
      ariaLabel="Tipos de relatório"
      renderLink={(item, props, content) => <Link to={`?tab=${item.key}`} {...props}>{content}</Link>}
    >
      {children}
    </SecondarySidebar>
  );
}
