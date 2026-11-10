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

/** Dashboard e busca global agregam dados das quatro áreas. Perfil é comum a todos e Configurações mostra só as seções que a API liberar. */
export function platformAreasForPage(pathname: string): readonly PlatformArea[] {
  const page = pathname.replace(/^\/superadmin\/?/, '').split('/')[0];
  if (!page || page === 'profile' || page === 'settings') return [];
  if (['api-buscas', 'feature-flags'].includes(page) || pathname.startsWith('/superadmin/integrations/indices')) return ['OPERATIONS'];
  if (['tenants', 'users', 'admins', 'limits'].includes(page)) return ['CLIENTS'];
  if (['plans', 'coupons', 'subscriptions', 'invoices', 'dunning', 'billing'].includes(page)) return ['BILLING'];
  if (['integrations', 'assistente', 'notices', 'audit'].includes(page)) return ['PLATFORM'];
  if (['ops', 'system', 'database'].includes(page)) return ['OPERATIONS'];
  return PLATFORM_AREAS;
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
  | 'platform.tenants.delete';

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
  ],
  SUPPORT: ['platform.read', 'platform.impersonate.readonly', 'platform.ops.read'],
};

export function hasPlatformPermission(role: string | null | undefined, p: PlatformPermission, access?: PlatformAccess): boolean {
  if (role !== 'SUPER_ADMIN' && role !== 'SUPPORT') return false;
  if (!PLATFORM_ROLE_PERMISSIONS[role].includes(p)) return false;
  if (!access) return true;
  if (p === 'platform.billing.write') return hasPlatformArea(access, 'BILLING');
  if (p === 'platform.superadmins.manage') return hasFullPlatformAccess(access);
  if (p === 'platform.ops.read' || p === 'platform.ops.write') return hasPlatformArea(access, 'OPERATIONS');
  if (p === 'platform.impersonate' || p === 'platform.impersonate.readonly' || p === 'platform.tenants.delete') return hasPlatformArea(access, 'CLIENTS');
  return true;
}

/** Presets reutilizam as capacidades existentes, sem transformar Suporte em escrita. */
export const PLATFORM_ACCESS_PRESETS = {
  SUPPORT: { label: 'Atendimento', description: 'Consulta de clientes e acesso de atendimento somente para leitura.', role: 'SUPPORT', areas: ['CLIENTS'] },
  COMMERCIAL: { label: 'Comercial e cobrança', description: 'Clientes, condições comerciais, planos e cobranças.', role: 'SUPER_ADMIN', areas: ['CLIENTS', 'BILLING'] },
  MANAGEMENT: { label: 'Gestão', description: 'Operação comercial, integrações e configurações. Sem infraestrutura.', role: 'SUPER_ADMIN', areas: ['CLIENTS', 'BILLING', 'PLATFORM'] },
  TECHNICAL: { label: 'Operação técnica', description: 'Servidores, banco, consultas judiciais e recursos em teste.', role: 'SUPER_ADMIN', areas: ['OPERATIONS'] },
} as const;
