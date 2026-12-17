import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Icon, PageHeader, Tabs } from '@orvya/ui';
import { usePerms } from '@/lib/auth';
import { useCaptainStatus } from '@/modules/captain/api';

export type AdminTabKey =
  | 'office'
  | 'teams'
  | 'access'
  | 'publications'
  | 'templates'
  | 'integrations'
  | 'workflows'
  | 'tables'
  | 'tags'
  | 'messages'
  | 'holidays'
  | 'plan'
  | 'captain';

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
  const captain = useCaptainStatus(perms.can('admin.access'));
  const items: { key: AdminTabKey; label: string; icon: ReactNode; hidden?: boolean }[] = [
    { key: 'office', label: 'Escritório', icon: <Icon name="building" /> },
    { key: 'teams', label: 'Equipe', icon: <Icon name="users" /> },
    { key: 'access', label: 'Acesso', icon: <Icon name="lock" /> },
    {
      key: 'plan',
      label: 'Plano de uso',
      icon: <Icon name="credit-card" />,
      hidden: !perms.can('plan.manage'),
    },
    { key: 'templates', label: 'Modelos de documento', icon: <Icon name="file-alt" /> },
    { key: 'integrations', label: 'Integrações', icon: <Icon name="plugs" /> },
    { key: 'captain', label: 'Assistente', icon: <Icon name="captain" />, hidden: !captain.data?.available },
    {
      key: 'workflows',
      label: 'Workflows',
      icon: <Icon name="sitemap" />,
      hidden: !perms.feature('workflows'),
    },

    { key: 'tables', label: 'Tabelas', icon: <Icon name="table" /> },
    { key: 'tags', label: 'Etiquetas', icon: <Icon name="tag" /> },
    { key: 'messages', label: 'Modelos de mensagem', icon: <Icon name="comments" /> },
    { key: 'holidays', label: 'Feriados', icon: <Icon name="calendar-alt" /> },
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
      <div data-breadcrumb-skip className="contents">
        <PageHeader title="Configurações" />
      </div>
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
