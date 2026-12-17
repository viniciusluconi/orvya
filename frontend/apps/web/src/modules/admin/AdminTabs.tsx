import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ACTIVITY_TITLE_TYPES } from '@orvya/shared';
import { Icon, PageHeader, Tabs, type IconName, type TabSection } from '@orvya/ui';
import { useMe, usePerms } from '@/lib/auth';
import { useCaptainStatus } from '@/modules/captain/api';
import { CAPTAIN_CONFIG_SECTIONS, KNOWLEDGE_SECTIONS } from '@/modules/captain/configLinks';
import { useOdsignEnabled } from '@/modules/odsign/api';

/** Tabelas de títulos (Configurações › Tabelas): rótulo, ícone e endereço de cada uma. */
export const TABLE_SECTIONS: { type: (typeof ACTIVITY_TITLE_TYPES)[number]; slug: string; label: string; icon: IconName }[] = [
  { type: 'TASK', slug: 'tasks', label: 'Tarefas', icon: 'tasks' },
  { type: 'EVENT', slug: 'events', label: 'Eventos', icon: 'calendar-alt' },
  { type: 'DEADLINE', slug: 'deadlines', label: 'Prazos', icon: 'clock' },
  { type: 'HEARING', slug: 'hearings', label: 'Audiências', icon: 'gavel' },
];

/**
 * Seções das abas das configurações (Acesso, Integrações, Assistente, Tabelas), para o menu da aba (TabSectionMenu), que
 * abre com o ponteiro sobre ela mesmo com a aba fechada; a seção aberta vem do endereço.
 */
function useAdminSections(): Partial<Record<AdminTabKey, TabSection[]>> {
  const { pathname, search } = useLocation();
  const me = useMe();
  const perms = usePerms();
  const odsign = useOdsignEnabled();
  const portal = me.features?.customerPortal !== false;
  const clients = new URLSearchParams(search).get('section') === 'clients';
  const at = (path: string) => pathname === path || pathname.startsWith(`${path}/`);
  const OFFICE = 'Do escritório';
  const PERSONAL = 'Pessoal';
  return {
    access: [
      {
        key: 'users',
        label: 'Usuários',
        icon: <Icon name="users" />,
        to: '/app/config/access',
        active: at('/app/config/access') && !clients,
      },
      {
        key: 'clients',
        label: 'Clientes',
        icon: <Icon name="address-book" />,
        to: '/app/config/access?section=clients',
        active: at('/app/config/access') && clients,
        hidden: !portal,
      },
    ],
    integrations: [
      {
        key: 'odsign',
        label: 'ODSign',
        icon: <Icon name="file-signature" />,
        to: '/app/integrations/odsign',
        group: OFFICE,
        hidden: !odsign,
        active: at('/app/integrations/odsign'),
      },
      {
        key: 'cobrancas',
        label: 'Cobranças',
        icon: <Icon name="hand-holding-usd" />,
        to: '/app/integrations/cobrancas',
        group: OFFICE,
        hidden: !perms.can('financial.access'),
        active: at('/app/integrations/cobrancas'),
      },
      {
        key: 'agenda',
        label: 'Agenda no calendário',
        icon: <Icon name="calendar-alt" />,
        to: '/app/integrations/agenda',
        group: PERSONAL,
        active: at('/app/integrations/agenda'),
      },
      {
        key: 'google',
        label: 'Conta Google',
        icon: <Icon name="user" />,
        to: '/app/integrations/google',
        group: PERSONAL,
        hidden: !me.user.google,
        active: at('/app/integrations/google'),
      },
    ],
    captain: [
      ...CAPTAIN_CONFIG_SECTIONS.filter((item) => item.key !== 'assistant').map((item) => ({
        key: item.key,
        label: item.label,
        icon: <Icon name={item.icon} />,
        to: `/app/config/captain/${item.key}`,
        active: at(`/app/config/captain/${item.key}`),
      })),
      ...KNOWLEDGE_SECTIONS.map((item, index) => ({
        key: `assistant/${item.key}`,
        label: item.label,
        to: `/app/config/captain/assistant/${item.key}`,
        group: 'Assistente do escritório',
        divider: index === 0,
        active: at(`/app/config/captain/assistant/${item.key}`),
      })),
    ],
    tables: TABLE_SECTIONS.map((item) => ({
      key: item.slug,
      label: item.label,
      icon: <Icon name={item.icon} />,
      to: `/app/config/tables/${item.slug}`,
      // Sem tabela no endereço, a página abre em Eventos.
      active: at(`/app/config/tables/${item.slug}`) || (item.slug === 'events' && pathname === '/app/config/tables'),
    })),
  };
}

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
  const sections = useAdminSections();
  const items: { key: AdminTabKey; label: string; icon: ReactNode; hidden?: boolean; sectionMenu?: TabSection[] }[] = [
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
  return items.map((item) => ({ ...item, sectionMenu: sections[item.key] }));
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
