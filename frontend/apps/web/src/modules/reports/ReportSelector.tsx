import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { SecondarySidebar } from '@orvya/ui';
import { REPORT_GROUPS, REPORT_TABS, type ReportType } from './config';

export function ReportSelector({ type, reports, children }: { type: ReportType; reports: (typeof REPORT_TABS)[number][]; children: ReactNode }) {
  const items = REPORT_GROUPS.flatMap(group => reports.filter(report => report.group === group.key).map(report => ({ key: report.key, label: report.label })));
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
