import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { ACCESS_PROFILES, type AccessProfile } from '@orvya/shared';
import type { BadgeTone } from '@/components/Badge';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/errors';
import { date } from '@/lib/format';

/** Usuário do escritório (GET /office/members). `id` é o vínculo com o escritório; `userId`, a pessoa. */
export interface OfficeMember {
  id: string;
  userId: string;
  /** Num convite pendente, o nome digitado no convite. */
  name: string;
  email: string;
  profile: AccessProfile;
  isAdmin: boolean;
  canAccessFinancial: boolean;
  canAccessHonoraries: boolean;
  status: 'INVITED' | 'ACTIVE' | 'INACTIVE';
  inviteExpiresAt: string | null;
  /** Desativado sem nunca ter aceitado: só volta a valer com um novo convite. */
  inviteCancelled: boolean;
  isMe: boolean;
}

/** Vagas de usuário do escritório: contam os ativos e os convidados. */
export interface Seats {
  max: number;
  used: number;
  available: number;
}

export const membersQuery = queryOptions({
  queryKey: ['office', 'members'],
  queryFn: ({ signal }) => api.get<OfficeMember[]>('/office/members', undefined, { signal }),
});

export const seatsQuery = queryOptions({
  queryKey: ['office', 'usage'],
  queryFn: ({ signal }) => api.get<{ seats: Seats }>('/office/usage', undefined, { signal }),
  select: (usage) => usage.seats,
});

export const MEMBER_STATUS: Record<OfficeMember['status'], { label: string; tone: BadgeTone }> = {
  ACTIVE: { label: 'Ativo', tone: 'success' },
  INVITED: { label: 'Convite enviado', tone: 'warning' },
  INACTIVE: { label: 'Inativo', tone: 'neutral' },
};

/** Validade do convite, ou por que o acesso só volta com outro convite. */
export function inviteNote(member: OfficeMember, now = new Date()): string | null {
  if (member.inviteCancelled) return 'Convite cancelado';
  if (member.status !== 'INVITED' || !member.inviteExpiresAt) return null;
  return new Date(member.inviteExpiresAt) < now
    ? 'Convite expirado'
    : `Válido até ${date(member.inviteExpiresAt)}`;
}

/** Acessos além do perfil. O financeiro inclui os honorários. */
export const extraAccess = (member: OfficeMember): string[] => [
  ...(member.isAdmin ? ['Admin'] : []),
  ...(member.canAccessFinancial ? ['Financeiro'] : []),
  ...(member.canAccessHonoraries || member.canAccessFinancial ? ['Honorários'] : []),
];

/** Sem vaga, o app só diz como liberar uma. Quem passou do limite precisa desativar mais de um usuário. */
export function noSeatsText({ used, max }: Pick<Seats, 'used' | 'max'>): string {
  const excess = Math.max(1, used - max + 1);
  return `O escritório está com todas as vagas de usuário ocupadas. Desative ${excess === 1 ? 'um usuário' : `${excess} usuários`} para liberar uma vaga.`;
}

/** A recusa por falta de vaga, com o texto do app no lugar do que fala de plano. */
export function seatError(error: unknown): unknown {
  if (!(error instanceof ApiError) || error.code !== 'PLAN_LIMIT_REACHED') return error;
  const { used = 0, max = 0 } = (error.details ?? {}) as Partial<Seats>;
  return new ApiError(error.status, 'NO_SEATS', noSeatsText({ used, max }));
}

// ---------------------------------------------------------------- formulário

export interface MemberValues {
  name: string;
  email: string;
  profile: AccessProfile;
  isAdmin: boolean;
  canAccessFinancial: boolean;
  canAccessHonoraries: boolean;
}

export const memberValues = (member?: OfficeMember): MemberValues => ({
  name: member?.name ?? '',
  email: member?.email ?? '',
  profile: member?.profile ?? 'COLLABORATOR',
  isAdmin: member?.isAdmin ?? false,
  canAccessFinancial: member?.canAccessFinancial ?? false,
  canAccessHonoraries: member?.canAccessHonoraries ?? false,
});

const access = {
  profile: z.enum(ACCESS_PROFILES),
  isAdmin: z.boolean(),
  canAccessFinancial: z.boolean(),
  canAccessHonoraries: z.boolean(),
};

const inviteSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome.'),
  email: z.string().trim().toLowerCase().email('E-mail inválido.'),
  ...access,
});

/**
 * O convite leva o nome e o email; na edição eles são da própria pessoa e não vão. Dela vai só o que mudou: o que outro
 * administrador alterou enquanto o formulário estava aberto fica como ele deixou. Colaborador nunca é administrador.
 */
export function parseMember(values: MemberValues, member?: OfficeMember) {
  const body = { ...values, isAdmin: values.profile !== 'COLLABORATOR' && values.isAdmin };
  if (!member) return inviteSchema.safeParse(body);
  const opened: Record<string, unknown> = { ...memberValues(member) };
  const changes = Object.entries(body).filter(([field, value]) => value !== opened[field]);
  return z.object(access).partial().safeParse(Object.fromEntries(changes));
}
