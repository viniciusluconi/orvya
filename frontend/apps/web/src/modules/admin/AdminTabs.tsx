import { Link } from 'react-router-dom';
import { PageHeader, Tabs } from '@orvya/ui';
import { usePerms } from '@/lib/auth';
import { useAiCreditsEnabled } from '@/modules/aiAnalysis/api';

export type AdminTabKey = 'office' | 'teams' | 'access' | 'publications' | 'templates' | 'integrations' | 'workflows' | 'tables' | 'holidays' | 'plan' | 'ai-credits';

/**
 * Abas que ficam em outros módulos: a página do módulo repete o cabeçalho e as abas das configurações.
 * `publications` não aparece mais como aba (a entrada é a engrenagem em Publicações), mas o link antigo segue redirecionando.
 */
export const ADMIN_TAB_LINKS: Partial<Record<AdminTabKey, string>> = {
  publications: '/app/publications/settings',
  templates: '/app/documents/templates',
  integrations: '/app/integrations',
  workflows: '/app/workflows',
  plan: '/app/plan',
};

export function useAdminTabItems() {
  const perms = usePerms();
  const aiCredits = useAiCreditsEnabled();
  const items: { key: AdminTabKey; label: string; hidden?: boolean }[] = [
    { key: 'office', label: 'Escritório' },
    { key: 'teams', label: 'Equipe' },
    { key: 'access', label: 'Acesso' },
    { key: 'plan', label: 'Plano de uso', hidden: !perms.can('plan.manage') },
    // Saldo, custos, extrato e compra de pacotes, ao lado do plano (desde 28/11/2026; antes um bloco em Escritório).
    { key: 'ai-credits', label: 'Créditos de IA', hidden: !aiCredits },
    { key: 'templates', label: 'Modelos de documento' },
    { key: 'integrations', label: 'Integrações' },
    { key: 'workflows', label: 'Workflows', hidden: !perms.feature('workflows') },

    { key: 'tables', label: 'Tabelas' },
    { key: 'holidays', label: 'Feriados' },
  ];
  return items;
}

/**
 * Cabeçalho "Configurações" com as abas. Nas páginas de outros módulos só aparece para quem acessa as
 * configurações; quem chega por outro caminho vê apenas a página do módulo.
 */
export function AdminTabs({ active }: { active: AdminTabKey }) {
  const perms = usePerms();
  const items = useAdminTabItems();
  if (!perms.can('admin.access')) return null;
  return (
    <>
      {/* A trilha nomeia a página pelo h1 dela (ex.: "Novo workflow"), e não por este cabeçalho comum. */}
      <div data-breadcrumb-skip className="contents"><PageHeader title="Configurações" /></div>
      <div className="mb-5 overflow-x-auto">
        <Tabs<AdminTabKey>
          value={active}
          renderLink={(item, props, content) => (
            <Link {...props} to={ADMIN_TAB_LINKS[item.key] ?? `/app/config/${item.key}`}>
              {content}
            </Link>
          )}
          items={items}
          ariaLabel="Seções das configurações"
        />
      </div>
    </>
  );
}
