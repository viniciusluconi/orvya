import type { JSX } from 'react';
import { Building2Icon, HistoryIcon, LayoutDashboardIcon, LayersIcon, PlugIcon, ReceiptTextIcon, SettingsIcon, SupportAgentIcon, Merge } from '@orvya/ui/icons';
import { hasPlatformArea, hasPlatformPermission, platformAreasForPage, type PlatformAccess, type PlatformArea, type PlatformPermission } from '@orvya/shared';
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
  end?: boolean;
  /** Fica fora do menu lateral (vira botão no cabeçalho), mas continua na pesquisa e nas permissões. */
  headerOnly?: boolean;
}

const SA = '/superadmin';

/** Os destinos, numa lista única sem títulos: o Painel, os de clientes, os comerciais, os da plataforma e os da administração do painel. */
export const ADMIN_NAV: AdminNavItem[] = [
  { to: SA, label: 'Painel', icon: <LayoutDashboardIcon />, end: true, keywords: 'início visão geral serviços sistema versão erros servidor' },
  { to: `${SA}/accounts`, label: 'Contas e usuários', icon: <Building2Icon />, keywords: 'escritórios clientes contas usuários pessoas sessões membros exportações limites uso teste grátis estender renovar' },
  { to: `${SA}/acquisition`, label: 'Aquisição', areasAny: ['CLIENTS', 'PLATFORM'], icon: <Icon name="bullseye-pointer" />, keywords: 'origem campanha anúncio utm google ads meta microsoft funil conversão cadastro custo por cliente gasto marketing' },
  { to: `${SA}/support`, label: 'Atendimento', areasAny: ['CLIENTS', 'PLATFORM'], icon: <SupportAgentIcon />, feature: 'support', keywords: 'suporte whatsapp meta conexão credenciais webhook conversas mensagens chat ajuda respostas rápidas modelos' },
  { to: `${SA}/mail`, label: 'E-mail', areasAny: ['PLATFORM'], icon: <Icon name="envelope" />, keywords: 'caixa de entrada mensagens enviar responder encaminhar assinatura modelos templates suporte contato devoluções' },
  { to: `${SA}/plans`, label: 'Planos', icon: <LayersIcon />, keywords: 'preços ciclos cupons descontos adicionais limites promoções funções recursos incluídos' },
  { to: `${SA}/billing`, label: 'Cobranças', icon: <ReceiptTextIcon />, keywords: 'faturas boletos pix assinaturas inadimplência conciliação conferência webhooks notificações de pagamento regras multa juros resultados receita' },
  { to: `${SA}/integrations`, label: 'Integrações', icon: <PlugIcon />, areasAny: ['PLATFORM', 'OPERATIONS'], keywords: 'asaas efí e-mail smtp armazenamento s3 google consultas judiciais jusbr datajud djen captcha índices' },
  { to: `${SA}/repository`, label: 'Repositório', icon: <Merge />, feature: 'gitPanel', keywords: 'código commit envio pull repositório github git branch' },
  { to: `${SA}/activity`, label: 'Atividades', icon: <HistoryIcon />, headerOnly: true, keywords: 'auditoria histórico alterações quem alterou log' },
  { to: `${SA}/settings`, label: 'Configurações', icon: <SettingsIcon />, areasAny: ['PLATFORM', 'OPERATIONS', 'CLIENTS'], keywords: 'equipe superadmin administradores acessos permissões áreas contato cadastro teste grátis avaliação segurança retenção comunicação avisos central de ajuda manutenção' },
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

/**
 * Itens do menu visíveis para o usuário; com `search`, só os que correspondem ao termo. Item com `feature` só aparece
 * com a chave ligada (`true`) em `features`: sem ela, o servidor ainda não tem a tela.
 */
export function visibleNav(user: AdminUser, search = '', features: Record<string, boolean> = {}): AdminNavItem[] {
  const term = normalize(search.trim());
  return ADMIN_NAV.filter((item) => canOpen(user, item) && (!item.feature || features[item.feature] === true) && (!term || normalize(`${item.label} ${item.keywords ?? ''}`).includes(term)));
}

/** O item do menu corresponde à página atual (inclusive detalhes e abas). */
export function isNavItemActive(item: AdminNavItem, pathname: string) {
  return item.end ? pathname.replace(/\/$/, '') === item.to : under(item.to, pathname);
}
