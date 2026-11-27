// Matriz de permissões do escritório (doc 01 §4) — usada pela API (guards/policies) e pela SPA (ocultar/desabilitar ações).
import type { AccessProfile, ActivityType } from './enums';

export interface MemberCtx {
  userId: string;
  profile: AccessProfile;
  isAdmin: boolean;
  canAccessFinancial: boolean;
  canAccessHonoraries: boolean;
  teamIds?: string[];
}

export interface ActivityRef {
  type: ActivityType;
  createdById: string;
  /** Usuário responsável OU equipe responsável (todos os membros contam como responsáveis). */
  responsibleId: string | null;
  responsibleTeamId?: string | null;
  participantIds?: string[];
}

export interface MatterRef {
  createdById: string;
  responsibleId: string;
  visibility: 'PUBLIC' | 'PRIVATE' | 'TEAM';
  teamId?: string | null;
  participantIds?: string[];
}

const isCoordinator = (m: MemberCtx) => m.profile === 'COORDINATOR';
const isLegalType = (t: ActivityType) => t === 'DEADLINE' || t === 'HEARING';
const isResponsible = (m: MemberCtx, a: ActivityRef) =>
  a.responsibleId === m.userId || (!!a.responsibleTeamId && (m.teamIds ?? []).includes(a.responsibleTeamId));

export const Permissions = {
  /** Ações de escritório não relacionadas a um registro específico. */
  can(m: MemberCtx, action: OfficeAction): boolean {
    switch (action) {
      case 'admin.access':
        return m.isAdmin;
      case 'financial.access':
        return m.canAccessFinancial;
      case 'honoraries.access':
        return m.canAccessHonoraries || m.canAccessFinancial;
      case 'publications.access':
        return m.profile !== 'COLLABORATOR';
      case 'activity.create.legal':
        return m.profile !== 'COLLABORATOR';
      case 'records.create':
        return true;
      case 'records.editOthers':
        return isCoordinator(m);
      case 'plan.manage':
        return m.isAdmin;
      default:
        return false;
    }
  },

  canCreateActivity(m: MemberCtx, type: ActivityType): boolean {
    return isLegalType(type) ? m.profile !== 'COLLABORATOR' : true;
  },

  canEditActivity(m: MemberCtx, a: ActivityRef): boolean {
    if (isCoordinator(m)) return true;
    if (isLegalType(a.type)) {
      if (m.profile === 'COLLABORATOR') return false;
      if (m.profile === 'SUPERVISED_LAWYER') return a.createdById === m.userId;
      return isResponsible(m, a) || a.createdById === m.userId;
    }
    if (m.profile === 'AUTONOMOUS_LAWYER') return a.createdById === m.userId || isResponsible(m, a);
    return a.createdById === m.userId;
  },

  canCompleteActivity(m: MemberCtx, a: ActivityRef): boolean {
    // Registro não se conclui nem se cancela.
    if (a.type === 'RECORD') return false;
    if (isCoordinator(m)) return true;
    const involved = isResponsible(m, a) || (a.participantIds ?? []).includes(m.userId);
    if (isLegalType(a.type)) {
      if (m.profile === 'COLLABORATOR') return false;
      if (m.profile === 'SUPERVISED_LAWYER') return a.createdById === m.userId;
      return isResponsible(m, a);
    }
    if (m.profile === 'COLLABORATOR') return isResponsible(m, a);
    return involved;
  },

  canDeleteActivity(m: MemberCtx, a: ActivityRef): boolean {
    if (isCoordinator(m)) return true;
    if (isLegalType(a.type) && m.profile === 'COLLABORATOR') return false;
    return a.createdById === m.userId;
  },

  canViewMatter(m: MemberCtx, x: MatterRef): boolean {
    if (x.visibility === 'PUBLIC') return true;
    if (isCoordinator(m) && m.isAdmin) return true;
    const own = x.createdById === m.userId || x.responsibleId === m.userId || (x.participantIds ?? []).includes(m.userId);
    if (x.visibility === 'PRIVATE') return own;
    return own || (!!x.teamId && (m.teamIds ?? []).includes(x.teamId));
  },

  canEditRecord(m: MemberCtx, r: { createdById: string; responsibleId?: string | null }): boolean {
    if (isCoordinator(m)) return true;
    if (m.profile === 'COLLABORATOR') return r.createdById === m.userId;
    // Matriz (doc 01 §4): só o Coordenador edita registro de outro usuário; `visibility` segue esta mesma regra.
    return r.createdById === m.userId || r.responsibleId === m.userId;
  },

  canDeleteRecord(m: MemberCtx, r: { createdById: string }): boolean {
    return isCoordinator(m) || r.createdById === m.userId;
  },
};

export type OfficeAction =
  | 'admin.access'
  | 'financial.access'
  | 'honoraries.access'
  | 'publications.access'
  | 'activity.create.legal'
  | 'records.create'
  | 'records.editOthers'
  | 'plan.manage';

// ---------------- Plataforma (doc 05 §6.1) ----------------
export const PLATFORM_AREAS = ['CLIENTS', 'BILLING', 'PLATFORM', 'OPERATIONS'] as const;
export type PlatformArea = (typeof PLATFORM_AREAS)[number];
export const PLATFORM_AREA_LABEL: Record<PlatformArea, string> = {
  CLIENTS: 'Clientes',
  BILLING: 'Cobrança',
  PLATFORM: 'Plataforma',
  OPERATIONS: 'Operação',
};

export interface PlatformAccess {
  platformAreas: readonly PlatformArea[];
  isPrimarySuperAdmin?: boolean;
}

export const hasPlatformArea = (access: PlatformAccess, area: PlatformArea) =>
  !!access.isPrimarySuperAdmin || access.platformAreas.includes(area);

export const hasFullPlatformAccess = (access: PlatformAccess) => PLATFORM_AREAS.every((area) => hasPlatformArea(access, area));

/**
 * Áreas exigidas (todas) para abrir uma página do painel. Painel, perfil e configurações são comuns: cada um mostra
 * só as seções que a API liberar. Endereços anteriores continuam mapeados até redirecionarem.
 */
export function platformAreasForPage(pathname: string): readonly PlatformArea[] {
  const [page = '', sub = ''] = pathname.replace(/^\/superadmin\/?/, '').split('/');
  if (!page || page === 'profile' || page === 'settings') return [];
  if (page === 'integrations') return sub ? INTEGRATION_AREA[sub] ?? ['PLATFORM'] : [];
  if (['reviews', 'api-buscas'].includes(page)) return ['OPERATIONS'];
  if (page === 'support' || page === 'acquisition') {
    if (!sub) return [];
    if ((page === 'support' && sub === 'whatsapp') || (page === 'acquisition' && sub === 'conversions')) return ['PLATFORM'];
    return ['CLIENTS'];
  }
  if (['accounts', 'tenants', 'users', 'team', 'admins', 'limits'].includes(page)) return ['CLIENTS'];
  if (['plans', 'features', 'feature-flags', 'coupons', 'subscriptions', 'invoices', 'dunning', 'billing'].includes(page)) return ['BILLING'];
  if (['activity', 'notices', 'audit'].includes(page)) return ['PLATFORM'];
  if (page === 'system') return ['OPERATIONS'];
  return PLATFORM_AREAS;
}

/** Área de cada integração (detalhe): operação técnica para consultas judiciais, índices, IA e GitHub. */
const INTEGRATION_AREA: Record<string, readonly PlatformArea[]> = {
  asaas: ['PLATFORM'], 'office-charges': ['PLATFORM'], smtp: ['PLATFORM'], storage: ['PLATFORM'], google: ['PLATFORM'], sms: ['PLATFORM'], whatsapp: ['PLATFORM'],
  courts: ['OPERATIONS'], indices: ['OPERATIONS'], anthropic: ['OPERATIONS'], github: ['OPERATIONS'],
};

/** Páginas comuns que exigem ao menos uma destas áreas (a visão geral das integrações e as configurações). */
export function platformAreasAnyForPage(pathname: string): readonly PlatformArea[] | null {
  const path = pathname.replace(/\/$/, '');
  if (path === '/superadmin/support' || path === '/superadmin/acquisition') return ['CLIENTS', 'PLATFORM'];
  if (path === '/superadmin/integrations') return ['PLATFORM', 'OPERATIONS'];
  if (path === '/superadmin/settings') return ['PLATFORM', 'OPERATIONS', 'BILLING'];
  return null;
}

/** O dashboard mostra os cards de cada área; sem nenhuma área, só o perfil. */
export function platformHome(access: PlatformAccess): string {
  return access.isPrimarySuperAdmin || access.platformAreas.length ? '/superadmin' : '/superadmin/profile';
}

export type PlatformPermission =
  | 'platform.read'
  | 'platform.write'
  | 'platform.superadmins.manage'
  | 'platform.billing.write'
  | 'platform.impersonate'
  | 'platform.impersonate.readonly'
  | 'platform.ops.read'
  | 'platform.ops.write'
  | 'platform.tenants.delete'
  /** Responder no Atendimento (suporte do Orvya pelo WhatsApp): assumir, devolver, enviar e editar respostas rápidas. */
  | 'platform.support.reply';

export const PLATFORM_ROLE_PERMISSIONS: Record<'SUPER_ADMIN' | 'SUPPORT', PlatformPermission[]> = {
  SUPER_ADMIN: [
    'platform.read',
    'platform.write',
    'platform.superadmins.manage',
    'platform.billing.write',
    'platform.impersonate',
    'platform.impersonate.readonly',
    'platform.ops.read',
    'platform.ops.write',
    'platform.tenants.delete',
    'platform.support.reply',
  ],
  // Suporte só lê o painel, mas responde no Atendimento.
  SUPPORT: ['platform.read', 'platform.impersonate.readonly', 'platform.ops.read', 'platform.support.reply'],
};

export function hasPlatformPermission(role: string | null | undefined, p: PlatformPermission, access?: PlatformAccess): boolean {
  if (role !== 'SUPER_ADMIN' && role !== 'SUPPORT') return false;
  if (!PLATFORM_ROLE_PERMISSIONS[role].includes(p)) return false;
  if (!access) return true;
  if (p === 'platform.billing.write') return hasPlatformArea(access, 'BILLING');
  if (p === 'platform.superadmins.manage') return hasFullPlatformAccess(access);
  if (p === 'platform.ops.read' || p === 'platform.ops.write') return hasPlatformArea(access, 'OPERATIONS');
  if (p === 'platform.impersonate' || p === 'platform.impersonate.readonly' || p === 'platform.tenants.delete' || p === 'platform.support.reply') return hasPlatformArea(access, 'CLIENTS');
  return true;
}

/** Presets reutilizam as capacidades existentes, sem transformar Suporte em escrita. */
export const PLATFORM_ACCESS_PRESETS = {
  SUPPORT: { label: 'Atendimento', description: 'Consulta de clientes, respostas no Atendimento do suporte e acesso aos escritórios somente para leitura.', role: 'SUPPORT', areas: ['CLIENTS'] },
  COMMERCIAL: { label: 'Comercial e cobrança', description: 'Clientes, condições comerciais, planos e cobranças.', role: 'SUPER_ADMIN', areas: ['CLIENTS', 'BILLING'] },
  MANAGEMENT: { label: 'Gestão', description: 'Operação comercial, integrações da plataforma, atividades e configurações.', role: 'SUPER_ADMIN', areas: ['CLIENTS', 'BILLING', 'PLATFORM'] },
  TECHNICAL: { label: 'Operação técnica', description: 'Revisões por IA, buscas judiciais, índices, Anthropic e GitHub.', role: 'SUPER_ADMIN', areas: ['OPERATIONS'] },
} as const;
