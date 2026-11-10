import type { JSX } from 'react';
import {
  BellIcon, Building2Icon, CalculatorIcon, ContainerIcon, DatabaseIcon, FlagIcon, GaugeIcon, GavelIcon, HeartPulseIcon, LayersIcon,
  PlugIcon, ReceiptTextIcon, ServerIcon, ShieldCheckIcon, SlidersHorizontalIcon, TerminalIcon, WrenchIcon,
} from '@orvya/ui/icons';
import { hasPlatformArea, hasPlatformPermission, platformAreasForPage, type PlatformAccess, type PlatformArea, type PlatformPermission } from '@orvya/shared';

/**
 * Menu do painel: fonte única do menu lateral, da navegação contextual e da busca por páginas.
 * As áreas exigidas continuam em `platformAreasForPage`; as rotas, em `modules/superadmin/routes.tsx`.
 */
export interface AdminDestination {
  to: string;
  label: string;
  /** Termos alternativos usados na busca do menu. */
  keywords?: string;
  perm?: PlatformPermission;
  /** Basta uma destas áreas (a página mostra só as seções que a API liberar). */
  areasAny?: PlatformArea[];
  end?: boolean;
}

export interface AdminNavItem extends AdminDestination {
  icon: JSX.Element;
  help?: string;
  /** Páginas reunidas sob este item, exibidas ao lado do conteúdo. */
  context?: AdminDestination[];
}

export interface AdminNavGroup {
  label?: string;
  collapsed?: boolean;
  items: AdminNavItem[];
}

const SA = '/superadmin';

export const ADMIN_NAV: AdminNavGroup[] = [
  {
    items: [
      { to: SA, label: 'Visão geral', icon: <GaugeIcon />, end: true, keywords: 'início painel indicadores pendências' },
      {
        to: `${SA}/tenants`, label: 'Escritórios', icon: <Building2Icon />, keywords: 'clientes empresas contas',
        context: [
          { to: `${SA}/tenants`, label: 'Escritórios' },
          { to: `${SA}/users`, label: 'Usuários', keywords: 'pessoas login senha sessões' },
          { to: `${SA}/limits`, label: 'Uso e limites', keywords: 'capacidade armazenamento exceção' },
        ],
      },
    ],
  },
  {
    label: 'Financeiro',
    items: [
      {
        to: `${SA}/invoices`, label: 'Cobranças', icon: <ReceiptTextIcon />, keywords: 'faturas boletos pix pagamentos',
        context: [
          { to: `${SA}/invoices`, label: 'Cobranças' },
          { to: `${SA}/subscriptions`, label: 'Assinaturas', keywords: 'planos contratados recorrência' },
          { to: `${SA}/dunning`, label: 'Inadimplência', keywords: 'atraso vencidas suspensão cobrança automática régua' },
          { to: `${SA}/billing/metrics`, label: 'Resultados', keywords: 'receita indicadores mrr churn' },
          { to: `${SA}/billing/reconciliation`, label: 'Conferência com o provedor', keywords: 'conciliação divergências asaas efí' },
          { to: `${SA}/billing/webhooks`, label: 'Notificações de pagamento', keywords: 'webhook eventos' },
        ],
      },
      {
        to: `${SA}/plans`, label: 'Planos', icon: <LayersIcon />, keywords: 'preços promoções adicionais',
        context: [
          { to: `${SA}/plans`, label: 'Planos' },
          { to: `${SA}/coupons`, label: 'Cupons', keywords: 'desconto promoção' },
        ],
      },
    ],
  },
  {
    label: 'Comunicação',
    items: [
      { to: `${SA}/notices`, label: 'Avisos', icon: <BellIcon />, keywords: 'comunicados banner mensagem' },
    ],
  },
  {
    label: 'Administração',
    items: [
      { to: `${SA}/integrations`, label: 'Integrações', icon: <PlugIcon />, end: true, keywords: 'asaas efí e-mail smtp armazenamento s3 google mapas assinatura digital' },
      { to: `${SA}/admins`, label: 'Administradores', icon: <ShieldCheckIcon />, keywords: 'acessos permissões equipe super admin suporte' },
      {
        to: `${SA}/settings`, label: 'Configurações', icon: <SlidersHorizontalIcon />, areasAny: ['PLATFORM', 'OPERATIONS'], keywords: 'cadastro avaliação segurança retenção manutenção versão',
        context: [
          { to: `${SA}/settings`, label: 'Configurações', areasAny: ['PLATFORM', 'OPERATIONS'] },
          { to: `${SA}/audit`, label: 'Histórico de alterações', keywords: 'auditoria logs quem alterou' },
        ],
      },
    ],
  },
  {
    label: 'Operação técnica',
    collapsed: true,
    items: [
      { to: `${SA}/system`, label: 'Saúde do sistema', icon: <WrenchIcon />, perm: 'platform.ops.read', keywords: 'status filas tarefas versão serviços' },
      { to: `${SA}/ops/alerts`, label: 'Alertas', icon: <HeartPulseIcon />, perm: 'platform.ops.read', keywords: 'monitoramento regras avisos técnicos' },
      { to: `${SA}/ops/servers`, label: 'Servidores', icon: <ServerIcon />, perm: 'platform.ops.read', keywords: 'vps cpu memória disco logs backup' },
      { to: `${SA}/ops/docker`, label: 'Contêineres', icon: <ContainerIcon />, perm: 'platform.ops.read', keywords: 'docker imagens volumes stacks' },
      { to: `${SA}/database`, label: 'Banco de dados', icon: <DatabaseIcon />, perm: 'platform.ops.read', help: 'Conexões, credenciais, Amazon RDS e migração', keywords: 'rds postgres aurora migração' },
      { to: `${SA}/api-buscas`, label: 'Consultas judiciais', icon: <GavelIcon />, perm: 'platform.ops.read', keywords: 'tribunais datajud jusbr djen captcha api buscas' },
      { to: `${SA}/integrations/indices`, label: 'Índices dos cálculos', icon: <CalculatorIcon />, perm: 'platform.ops.read', keywords: 'correção monetária inpc ipca selic' },
      { to: `${SA}/feature-flags`, label: 'Recursos em teste', icon: <FlagIcon />, perm: 'platform.ops.read', keywords: 'feature flags liberação gradual' },
      { to: `${SA}/ops/cli`, label: 'Terminal de comandos', icon: <TerminalIcon />, perm: 'platform.ops.write', keywords: 'cli ssh' },
    ],
  },
];

type AdminUser = PlatformAccess & { platformRole: string };

const normalize = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const under = (to: string, pathname: string) => pathname === to || pathname.startsWith(`${to}/`);

/** O usuário pode abrir este destino? Mesma regra da guarda de rota, acrescida da permissão do item. */
export function canOpen(user: AdminUser, destination: AdminDestination) {
  return platformAreasForPage(destination.to).every((area) => hasPlatformArea(user, area))
    && (!destination.areasAny || destination.areasAny.some((area) => hasPlatformArea(user, area)))
    && (!destination.perm || hasPlatformPermission(user.platformRole, destination.perm, user));
}

/** Menu visível para o usuário. Com busca, um item contextual aparece como resultado próprio, com o ícone do item pai. */
export function visibleNav(user: AdminUser, search = ''): AdminNavGroup[] {
  const term = normalize(search.trim());
  const found = (text: string) => normalize(text).includes(term);
  return ADMIN_NAV.map((group) => ({
    ...group,
    items: group.items.flatMap((item): AdminNavItem[] => {
      if (!canOpen(user, item)) return [];
      const context = item.context?.filter((destination) => canOpen(user, destination));
      if (!term || found(`${item.label} ${item.keywords ?? ''} ${item.help ?? ''} ${group.label ?? ''}`)) return [{ ...item, context }];
      return (context ?? [])
        .filter((destination) => destination.to !== item.to && found(`${destination.label} ${destination.keywords ?? ''}`))
        .map((destination) => ({ ...destination, icon: item.icon }));
    }),
  })).filter((group) => group.items.length);
}

/** O item do menu corresponde à página atual, inclusive quando ela é uma das suas páginas contextuais. */
export function isNavItemActive(item: AdminNavItem, pathname: string) {
  if (item.end) return pathname === item.to;
  return under(item.to, pathname) || !!item.context?.some((destination) => under(destination.to, pathname));
}

/** Navegação contextual da página atual; detalhes e formulários usam o link de voltar do cabeçalho. */
export function contextOf(pathname: string, user: AdminUser): { links: AdminDestination[]; active: string } | null {
  const path = pathname.replace(/\/$/, '');
  for (const group of ADMIN_NAV) {
    for (const item of group.items) {
      if (!item.context?.some((destination) => destination.to === path)) continue;
      const links = item.context.filter((destination) => canOpen(user, destination));
      return links.length > 1 ? { links, active: path } : null;
    }
  }
  return null;
}
