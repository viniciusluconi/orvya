import type { JSX } from 'react';
import {
  Building2Icon,
  HistoryIcon,
  LayoutDashboardIcon,
  LayersIcon,
  PlugIcon,
  ReceiptTextIcon,
  SettingsIcon,
  TerminalIcon,
  Merge,
} from '@orvya/ui/icons';
import {
  hasPlatformArea,
  hasPlatformPermission,
  platformAreasForPage,
  type PlatformAccess,
  type PlatformArea,
  type PlatformPermission,
} from '@orvya/shared';
import { Icon } from '@orvya/ui';

/**
 * Menu do painel: fonte única do menu lateral e da busca por páginas do cabeçalho. As áreas exigidas por página
 * continuam em `platformAreasForPage` (mesma regra da guarda de rota); as rotas, em `modules/superadmin/routes.tsx`.
 */
export interface AdminNavItem {
  to: string;
  label: string;
  icon: JSX.Element;
  /** Termos alternativos usados na busca do cabeçalho. */
  keywords?: string;
  perm?: PlatformPermission;
  /** Basta uma destas áreas (a página mostra só as seções que a API liberar). */
  areasAny?: PlatformArea[];
  /** Só aparece com esta chave ligada em `features` do /auth/me (o servidor publica quando a tela já existe nele). */
  feature?: string;
  /** Só aparece para quem tem a CLI ligada (`cliAccess` no /auth/me). */
  cli?: boolean;
  end?: boolean;
  /** Fica fora do menu lateral (vira botão no cabeçalho), mas continua na pesquisa e nas permissões. */
  headerOnly?: boolean;
  /** Grupo do menu lateral (rótulo em caixa alta pequena acima do primeiro item, como no console do Chatwoot). */
  group?: AdminNavGroup;
  /** Sempre na barra de abas do celular; os demais ficam em "Mais". */
  pinned?: boolean;
  /** Nome curto para a barra de abas do celular, abaixo do ícone. */
  tabLabel?: string;
}

/** Grupos do menu, na ordem em que aparecem: o Painel fica sozinho no topo, sem rótulo. */
export const ADMIN_NAV_GROUPS = ['Clientes', 'Comercial', 'Plataforma'] as const;
export type AdminNavGroup = (typeof ADMIN_NAV_GROUPS)[number];

const SA = '/superadmin';

/**
 * Os destinos, no método do console do Chatwoot (03/12/2026): o Painel sozinho no topo e os demais em grupos com rótulo —
 * Clientes, Comercial e Plataforma (onde ficam também Atividades e Configurações, como a "Instância" do Chatwoot).
 */
export const ADMIN_NAV: AdminNavItem[] = [
  {
    to: SA,
    label: 'Painel',
    icon: <LayoutDashboardIcon />,
    end: true,
    pinned: true,
    keywords: 'início visão geral serviços sistema versão erros servidor',
  },
  {
    to: `${SA}/accounts`,
    label: 'Contas e usuários',
    tabLabel: 'Contas',
    group: 'Clientes',
    pinned: true,
    icon: <Building2Icon />,
    keywords:
      'escritórios clientes contas usuários pessoas sessões membros exportações limites uso teste grátis estender renovar',
  },
  {
    to: `${SA}/acquisition`,
    label: 'Aquisição',
    group: 'Clientes',
    areasAny: ['CLIENTS', 'PLATFORM'],
    icon: <Icon name="bullseye-pointer" />,
    keywords:
      'origem campanha anúncio utm google ads meta microsoft funil conversão cadastro custo por cliente gasto marketing',
  },
  {
    to: `${SA}/captain`,
    label: 'Assistente',
    group: 'Clientes',
    areasAny: ['CLIENTS'],
    icon: <Icon name="captain" className="captain-mark" />,
    keywords:
      'ia inteligência artificial assistente copilot chave de api modelo escritórios respostas incluídas',
  },
  {
    to: `${SA}/plans`,
    label: 'Planos',
    group: 'Comercial',
    icon: <LayersIcon />,
    keywords: 'preços ciclos cupons descontos adicionais limites promoções funções recursos incluídos',
  },
  {
    to: `${SA}/billing`,
    label: 'Cobranças',
    group: 'Comercial',
    icon: <ReceiptTextIcon />,
    keywords:
      'faturas boletos pix assinaturas inadimplência conciliação conferência webhooks notificações de pagamento regras multa juros resultados receita',
  },
  {
    to: `${SA}/integrations`,
    label: 'Integrações',
    group: 'Plataforma',
    icon: <PlugIcon />,
    areasAny: ['PLATFORM', 'OPERATIONS'],
    keywords: 'asaas efí e-mail smtp armazenamento s3 google consultas judiciais jusbr djen captcha índices',
  },
  {
    to: `${SA}/repository`,
    label: 'Repositório',
    group: 'Plataforma',
    icon: <Merge />,
    feature: 'gitPanel',
    keywords: 'código commit envio pull repositório github git branch',
  },
  {
    to: `${SA}/activity`,
    label: 'Atividades',
    group: 'Plataforma',
    icon: <HistoryIcon />,
    keywords: 'auditoria histórico alterações quem alterou log',
  },
  {
    to: `${SA}/cli`,
    label: 'CLI',
    group: 'Plataforma',
    icon: <TerminalIcon />,
    perm: 'platform.ops.write',
    cli: true,
    keywords: 'terminal root servidor console shell comandos arquivos',
  },
  {
    to: `${SA}/settings`,
    label: 'Configurações',
    tabLabel: 'Ajustes',
    group: 'Plataforma',
    pinned: true,
    icon: <SettingsIcon />,
    areasAny: ['PLATFORM', 'OPERATIONS', 'CLIENTS'],
    keywords:
      'equipe superadmin administradores acessos permissões áreas contato cadastro teste grátis avaliação segurança retenção comunicação avisos central de ajuda manutenção',
  },
];

type AdminUser = PlatformAccess & { platformRole: string; cliAccess?: boolean };

const normalize = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const under = (to: string, pathname: string) => pathname === to || pathname.startsWith(`${to}/`);

/** O usuário pode abrir este destino? Mesma regra da guarda de rota, acrescida da permissão e das áreas do item. */
export function canOpen(
  user: AdminUser,
  destination: Pick<AdminNavItem, 'to' | 'perm' | 'areasAny' | 'cli'>,
) {
  return (
    platformAreasForPage(destination.to).every((area) => hasPlatformArea(user, area)) &&
    (!destination.areasAny || destination.areasAny.some((area) => hasPlatformArea(user, area))) &&
    (!destination.cli || user.cliAccess === true) &&
    (!destination.perm || hasPlatformPermission(user.platformRole, destination.perm, user))
  );
}

/**
 * Itens do menu visíveis para o usuário; com `search`, só os que correspondem ao termo. Item com `feature` só aparece
 * com a chave ligada (`true`) em `features`: sem ela, o servidor ainda não tem a tela.
 */
export function visibleNav(
  user: AdminUser,
  search = '',
  features: Record<string, boolean> = {},
): AdminNavItem[] {
  const term = normalize(search.trim());
  return ADMIN_NAV.filter(
    (item) =>
      canOpen(user, item) &&
      (!item.feature || features[item.feature] === true) &&
      (!term || normalize(`${item.label} ${item.keywords ?? ''}`).includes(term)),
  );
}

/** O item do menu corresponde à página atual (inclusive detalhes e abas). */
export function isNavItemActive(item: AdminNavItem, pathname: string) {
  return item.end ? pathname.replace(/\/$/, '') === item.to : under(item.to, pathname);
}
