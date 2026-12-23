import type { TabItem } from '@/components/Tabs';
import { useAccounts } from '@/features/financeiro/accounts';
import { usePerms } from '@/lib/auth';
import type { ContactSummary } from './types';

/** Seções da ficha no endereço (`?secao=comentarios`), na ordem do web. */
export const SECTIONS = [
  'cadastro',
  'documentos',
  'atendimentos',
  'processos',
  'despesas',
  'honorarios',
  'cobrancas',
  'notificacoes',
  'mensagens',
  'comentarios',
  'assinaturas',
  'historico',
] as const;
export type Section = (typeof SECTIONS)[number];

/** Seções que a pessoa pode ver, com as quantidades. Sem o acesso ou sem o recurso no escritório, a seção não existe. */
export function useSections(counts: ContactSummary['counts'] | undefined): TabItem<Section>[] {
  const perms = usePerms();
  const fees = perms.can('honoraries.access');
  const financial = perms.can('financial.access');
  // Cobranças dependem de uma conta do escritório que as emita.
  const accounts = useAccounts(financial).data;
  const charges = financial && !!accounts?.some((account) => account.chargeEnabled && account.isActive);
  const items: (TabItem<Section> & { hidden?: boolean })[] = [
    { value: 'cadastro', label: 'Cadastro', icon: 'id-card' },
    { value: 'documentos', label: 'Documentos', icon: 'file-alt', count: counts?.documents },
    { value: 'atendimentos', label: 'Atendimentos', icon: 'user-sound', count: counts?.consultations },
    { value: 'processos', label: 'Processos', icon: 'folder', count: counts?.matters },
    { value: 'despesas', label: 'Despesas', icon: 'wallet', count: counts?.expenses ?? 0, hidden: !fees },
    {
      value: 'honorarios',
      label: 'Honorários',
      icon: 'money-bill',
      count: counts?.honoraries ?? 0,
      hidden: !fees,
    },
    { value: 'cobrancas', label: 'Cobranças', icon: 'hand-holding-usd', hidden: !charges },
    { value: 'notificacoes', label: 'Notificações', icon: 'bell', count: counts?.notifications },
    { value: 'mensagens', label: 'Mensagens', icon: 'comments' },
    { value: 'comentarios', label: 'Comentários', icon: 'comments' },
    { value: 'assinaturas', label: 'Assinaturas', icon: 'signature', hidden: !perms.feature('odsign') },
    { value: 'historico', label: 'Histórico', icon: 'history' },
  ];
  return items.filter((item) => !item.hidden);
}
