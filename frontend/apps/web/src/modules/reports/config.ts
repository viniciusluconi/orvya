import { todayIso } from '@/lib/format';

export const REPORT_TABS = [
  { key: 'activities', label: 'Atividades', group: 'office', icon: 'checklist', description: 'Consulte tarefas, eventos, prazos e audiências por período e situação.' },
  { key: 'matters', label: 'Processos', group: 'matters', icon: 'folder', description: 'Gere listas, fichas ou resumos dos processos do escritório.' },
  { key: 'contacts', label: 'Contatos', group: 'office', icon: 'group', description: 'Organize os dados de clientes e demais contatos em um único arquivo.' },
  { key: 'consultations', label: 'Atendimentos', group: 'office', icon: 'chat_bubble', description: 'Reúna os atendimentos e seus registros por cliente e período de criação.' },
  { key: 'parties', label: 'Partes', group: 'matters', icon: 'group', description: 'Selecione um processo para reunir os dados das partes envolvidas.' },
  { key: 'values', label: 'Valores dos processos', group: 'matters', icon: 'balance', description: 'Selecione um processo para consultar seus valores e pedidos.' },
  { key: 'cash-flow', label: 'Fluxo de caixa', group: 'financial', icon: 'finance', description: 'Compare entradas, saídas e saldos mensais do ano selecionado.', financial: true },
  { key: 'charges', label: 'Cobranças', group: 'financial', icon: 'payments', description: 'Consulte cobranças por conta, vencimento e situação de pagamento.', financial: true },
  { key: 'statement', label: 'Extrato', group: 'financial', icon: 'receipt_long', description: 'Reúna as entradas e saídas de uma conta Efí no período selecionado.', financial: true },
] as const;
export const REPORT_GROUPS = [
  { key: 'office', label: 'Rotina do escritório' },
  { key: 'matters', label: 'Processos e partes' },
  { key: 'financial', label: 'Financeiro' },
] as const;
export type ReportType = typeof REPORT_TABS[number]['key'];
export type Filters = Record<string, unknown>;
export function defaults(type: ReportType): Filters {
  if (type === 'activities') return { status: 'OPEN', sort: 'dueDate:asc' };
  if (type === 'matters') return { status: 'ACTIVE', type: 'ALL', model: 'LISTA', sort: 'title:asc' };
  if (type === 'consultations') return { status: 'ACTIVE' };
  if (type === 'cash-flow') return { year: Number(todayIso().slice(0, 4)) };
  if (type === 'charges') return { sort: 'dueDate', dir: 'desc' };
  if (type === 'statement') { const to = todayIso(); return { from: new Date(new Date(`${to}T12:00:00Z`).getTime() - 29 * 86400000).toISOString().slice(0, 10), to }; }
  return {};
}
export const needsSelection = (type: ReportType, filters: Filters) =>
  (['parties', 'values'].includes(type) || type === 'matters' && filters.model === 'DETAIL') && !filters.matterId ? 'Selecione um processo.'
    : ['charges', 'statement'].includes(type) && !filters.accountId ? 'Selecione uma conta.' : '';

// Parâmetros nativos preservam os contratos e os filtros das exportações existentes.
export function exportTarget(type: ReportType, f: Filters): { path: string; query: Record<string, string | number | boolean | string[]>; name: string } | null {
  const flat = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== null && v !== '')) as Record<string, string | number | boolean | string[]>;
  switch (type) {
    case 'activities': return { path: '/activities/export', query: flat, name: 'atividades.xlsx' };
    case 'matters': return f.model === 'DETAIL' ? null : { path: '/matters/export', query: { filters: JSON.stringify(f), sort: String(f.sort ?? '') }, name: 'processos.xlsx' };
    case 'contacts': return { path: '/contacts/export', query: flat, name: 'contatos.xlsx' };
    case 'consultations': return { path: '/reports/consultations/export', query: { filters: JSON.stringify(f) }, name: 'atendimentos.xlsx' };
    case 'parties': return { path: `/matters/${encodeURIComponent(String(f.matterId))}/parties/export`, query: {}, name: 'partes.xlsx' };
    case 'values': return { path: `/matters/${encodeURIComponent(String(f.matterId))}/demands/export`, query: {}, name: 'valores.xlsx' };
    case 'cash-flow': return { path: '/financial/cash-flow/export', query: flat, name: 'fluxo-de-caixa.xlsx' };
    case 'charges': return { path: '/financial/charges/export', query: flat, name: 'cobrancas.csv' };
    case 'statement': return { path: `/financial/efi/${encodeURIComponent(String(f.accountId))}/statement/export`, query: flat, name: 'extrato.csv' };
  }
}
