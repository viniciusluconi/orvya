import { formatCnj, INSTANCE_LABEL, matterPartyPole, Permissions, type MemberCtx } from '@orvya/shared';
import type { IconName } from '@/components/Icon';
import { ApiError } from '@/lib/errors';
import { date, dateTime } from '@/lib/format';
import { colors, type Color } from '@/theme';
import { movementClock } from './movements';
import type { MatterDetail, MatterInstance, MatterListItem, MatterParty, NextActivity } from './types';

/**
 * Pode alterar o processo da lista, que vem sem permissões: a mesma conta do servidor (Core/Shared/Permissions.php), em que
 * os membros da equipe responsável valem como o responsável.
 */
export function canEditMatterItem(
  member: MemberCtx | null,
  matter: Pick<MatterListItem, 'createdById' | 'responsibleId' | 'responsibleTeamId'>,
): boolean {
  if (!member) return false;
  if (Permissions.canEditRecord(member, matter)) return true;
  const team = matter.responsibleTeamId;
  return member.profile !== 'COLLABORATOR' && !!team && (member.teamIds ?? []).includes(team);
}

/** Número com máscara ou, sem ele, a ficha do escritório. */
export const matterNumber = (matter: Pick<MatterListItem, 'cnjNumber' | 'recordNumber'>) =>
  matter.cnjNumber ? formatCnj(matter.cnjNumber) : `Ficha ${matter.recordNumber}`;

/** Desenho, cor e explicação do vínculo com o tribunal. */
export function monitorLook({
  isMonitored,
  monitorStatus,
}: Pick<MatterListItem, 'isMonitored' | 'monitorStatus'>): { icon: IconName; color: Color; label: string } {
  if (monitorStatus === 'SUSPENDED')
    return {
      icon: 'wifi-2',
      color: colors.attention,
      label: 'Acompanhamento pausado: limite de processos acompanhados atingido',
    };
  if (monitorStatus === 'PENDING')
    return {
      icon: isMonitored ? 'wifi' : 'wifi-slash',
      color: isMonitored ? colors.done : colors.subtle,
      label: 'Aguardando a primeira atualização do tribunal',
    };
  if (!isMonitored) return { icon: 'wifi-slash', color: colors.subtle, label: 'Não vinculado ao tribunal' };
  if (monitorStatus === 'FAILED')
    return {
      icon: 'wifi-2',
      color: colors.attention,
      label: 'A última consulta ao tribunal falhou; nova tentativa automática',
    };
  return { icon: 'wifi', color: colors.done, label: 'Vinculado ao tribunal (busca automática)' };
}

/** Dias corridos entre duas datas puras. */
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** A partir de quantos dias sem andamento o processo ativo é mostrado como parado. */
export const IDLE_FROM = 30;

/** Dias sem andamento, pelo dia mostrado em "Últ. andamento"; 0 em processo encerrado ou que nunca teve andamento. */
export const idleDays = (matter: Pick<MatterListItem, 'status' | 'lastMovementAt'>, today: string) =>
  matter.status === 'ACTIVE' && matter.lastMovementAt
    ? daysBetween(movementClock(matter.lastMovementAt).date, today)
    : 0;

/** Quando a atividade vence ou acontece: com horário só quando ela tem um. */
export function activityWhen({ startAt, dueDate, allDay }: NextActivity): string {
  if (startAt && !allDay) return dateTime(startAt);
  if (dueDate) return date(dueDate);
  return startAt ? date(startAt) : 'Sem data';
}

/** Atrasada é a que era para antes de hoje. Em evento e audiência, `dueDate` é o dia em que começam, no horário de Brasília. */
export const isLate = ({ dueDate }: NextActivity, today: string) => !!dueDate && dueDate.slice(0, 10) < today;

/** Tempo desde a distribuição ("há 9 anos e 2 meses"); vazio para uma data futura. */
export function elapsedSince(iso: string, today: string): string | null {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number);
  const [toYear, toMonth, toDay] = today.split('-').map(Number);
  const months = (toYear - year) * 12 + (toMonth - month) - (toDay < day ? 1 : 0);
  if (months < 0) return null;
  if (months === 0) return 'há menos de 1 mês';
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts = [
    years ? `${years} ${years === 1 ? 'ano' : 'anos'}` : '',
    rest ? `${rest} ${rest === 1 ? 'mês' : 'meses'}` : '',
  ].filter(Boolean);
  return `há ${parts.join(' e ')}`;
}

/** "Recurso · 2º Grau" */
export const instanceName = ({ kind, instance }: Pick<MatterInstance, 'kind' | 'instance'>) =>
  `${kind === 'APPEAL' ? 'Recurso' : 'Desdobramento'} · ${INSTANCE_LABEL[instance] ?? instance}`;

/** Cliente que acompanha o que é criado a partir do processo. */
export const mainClientOf = (parties: MatterParty[]) =>
  parties.find((party) => party.isMainClient) ?? parties.find((party) => party.isClient);

export interface PartyGroup {
  role: string;
  parties: MatterParty[];
}

/**
 * Partes por qualificação, com o polo ativo primeiro, depois o passivo e os demais. Vale o polo gravado; registros antigos
 * seguem a qualificação, e os terceiros ficam com os que não têm polo.
 */
export function partyGroups(parties: MatterParty[]): PartyGroup[] {
  const poleOf = (party: MatterParty) =>
    party.pole === 'THIRD' ? null : (party.pole ?? matterPartyPole(party.roleName));
  return (['ACTIVE', 'PASSIVE', null] as const).flatMap((pole) => {
    const roles = new Map<string, MatterParty[]>();
    for (const party of parties.filter((item) => poleOf(item) === pole)) {
      const role = party.roleName?.trim() || 'Sem qualificação';
      roles.set(role, [...(roles.get(role) ?? []), party]);
    }
    return [...roles].map(([role, members]) => ({ role, parties: members }));
  });
}

/** O processo, ou um recurso dele, é acompanhado no tribunal. */
export const isFollowedInCourt = (matter: Pick<MatterDetail, 'isMonitored' | 'instances'>) =>
  matter.isMonitored || matter.instances.some((instance) => instance.isMonitored);

const COURT_LIMITED = new Set([
  'COURT_RATE_LIMITED',
  'COURT_BUSY',
  'COURT_DAILY_LIMIT',
  'COURT_CIRCUIT_OPEN',
  'COURT_LOGIN_COOLDOWN',
]);

/**
 * Falha ao ler um documento no tribunal. A mensagem do servidor cita o sistema do tribunal, a conta e termos técnicos: vale
 * só o código dela.
 */
export function courtError(error: unknown): unknown {
  if (!(error instanceof ApiError)) return error;
  const { code } = error;
  if (code === 'COURT_NOT_FOUND') return 'O tribunal não encontrou este documento.';
  if (code === 'COURT_DISABLED' || code === 'COURT_NOT_SUPPORTED')
    return 'Os documentos deste andamento não podem ser abertos pelo app.';
  if (COURT_LIMITED.has(code))
    return 'O tribunal está limitando as consultas agora. Tente novamente em alguns minutos.';
  if (code === 'ENGINE_UNAVAILABLE' || code === 'UPSTREAM_ERROR' || /^COURT_(?!DOCUMENTS_)/.test(code))
    return 'O tribunal não respondeu agora. Tente novamente em instantes.';
  return error;
}
