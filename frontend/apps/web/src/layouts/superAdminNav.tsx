import type { JSX } from 'react';
import { Building2Icon, HistoryIcon, LayoutDashboardIcon, LayersIcon, PlugIcon, ReceiptTextIcon, SettingsIcon, ShieldCheckIcon, SlidersHorizontalIcon } from '@orvya/ui/icons';
import { hasPlatformArea, hasPlatformPermission, platformAreasForPage, type PlatformAccess, type PlatformArea, type PlatformPermission } from '@orvya/shared';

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
  end?: boolean;
}

const SA = '/superadmin';

/** Nove destinos, na ordem do painel de referência. */
export const ADMIN_NAV: AdminNavItem[] = [
  { to: SA, label: 'Painel', icon: <LayoutDashboardIcon />, end: true, keywords: 'início visão geral indicadores pendências serviços versão manutenção' },
  { to: `${SA}/accounts`, label: 'Contas e usuários', icon: <Building2Icon />, keywords: 'escritórios clientes contas usuários pessoas sessões membros exportações limites uso' },
  { to: `${SA}/plans`, label: 'Planos', icon: <LayersIcon />, keywords: 'preços ciclos cupons descontos adicionais limites promoções' },
  { to: `${SA}/billing`, label: 'Cobranças', icon: <ReceiptTextIcon />, keywords: 'faturas boletos pix assinaturas inadimplência conciliação conferência webhooks notificações de pagamento' },
  { to: `${SA}/features`, label: 'Funcionalidades', icon: <SlidersHorizontalIcon />, keywords: 'recursos liberação exceções módulos revisão ia íntegro' },
  { to: `${SA}/integrations`, label: 'Integrações', icon: <PlugIcon />, areasAny: ['PLATFORM', 'OPERATIONS'], keywords: 'asaas efí e-mail smtp armazenamento s3 google consultas judiciais jusbr datajud djen captcha índices anthropic github' },
  { to: `${SA}/team`, label: 'Equipe Superadmin', icon: <ShieldCheckIcon />, keywords: 'administradores acessos permissões áreas suporte' },
  { to: `${SA}/activity`, label: 'Atividades', icon: <HistoryIcon />, keywords: 'auditoria histórico alterações quem alterou log' },
  { to: `${SA}/settings`, label: 'Configurações', icon: <SettingsIcon />, areasAny: ['PLATFORM', 'OPERATIONS'], keywords: 'identidade cadastro avaliação segurança comunicação avisos retenção manutenção' },
];

type AdminUser = PlatformAccess & { platformRole: string };

const normalize = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const under = (to: string, pathname: string) => pathname === to || pathname.startsWith(`${to}/`);

/** O usuário pode abrir este destino? Mesma regra da guarda de rota, acrescida da permissão e das áreas do item. */
export function canOpen(user: AdminUser, destination: Pick<AdminNavItem, 'to' | 'perm' | 'areasAny'>) {
  return platformAreasForPage(destination.to).every((area) => hasPlatformArea(user, area))
    && (!destination.areasAny || destination.areasAny.some((area) => hasPlatformArea(user, area)))
    && (!destination.perm || hasPlatformPermission(user.platformRole, destination.perm, user));
}

/** Itens do menu visíveis para o usuário; com `search`, só os que correspondem ao termo. */
export function visibleNav(user: AdminUser, search = ''): AdminNavItem[] {
  const term = normalize(search.trim());
  return ADMIN_NAV.filter((item) => canOpen(user, item) && (!term || normalize(`${item.label} ${item.keywords ?? ''}`).includes(term)));
}

/** O item do menu corresponde à página atual (inclusive detalhes e abas). */
export function isNavItemActive(item: AdminNavItem, pathname: string) {
  return item.end ? pathname.replace(/\/$/, '') === item.to : under(item.to, pathname);
}
