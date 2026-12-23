import {
  formatCnj,
  formatMatterCourt,
  formatMatterTitle,
  isValidCnj,
  matterSchema,
  type Instance,
  type MatterLookupResult,
} from '@orvya/shared';
import type { LookupItem } from '@/components/Select';
import { ApiError } from '@/lib/api';
import type { MatterDetail, MatterType } from '../types';
import { mergeCourtParties, partiesOf, partyBody, type PartyDraft } from './parties';

// Valores do cadastro e da edição do processo, e o corpo que o servidor recebe. As mesmas regras do web
// (MatterFormPage e matterEditing), sem nada de tela.

export interface Responsible extends LookupItem {
  kind: 'USER' | 'TEAM';
}

export interface MatterValues {
  type: MatterType;
  /** Com máscara. */
  cnjNumber: string;
  instance: Instance;
  distributedAt: string | null;
  court: LookupItem | null;
  courtDivision: string;
  actionType: string | null;
  claimValue: string | null;
  convictionValue: string | null;
  tribunalUrl: string;
  parties: PartyDraft[];
  subject: string;
  notes: string;
  responsible: Responsible | null;
  visibility: 'PUBLIC' | 'PRIVATE' | 'TEAM';
  team: LookupItem | null;
  judicialSecrecy: boolean;
}

export const newMatterValues = (
  me: { id: string; name: string },
  prefill: Partial<MatterValues> = {},
): MatterValues => ({
  type: 'LAWSUIT',
  cnjNumber: '',
  instance: 'FIRST',
  distributedAt: null,
  court: null,
  courtDivision: '',
  actionType: null,
  claimValue: null,
  convictionValue: null,
  tribunalUrl: '',
  parties: [],
  subject: '',
  notes: '',
  responsible: { id: me.id, label: me.name, kind: 'USER' },
  visibility: 'PUBLIC',
  team: null,
  judicialSecrecy: false,
  ...prefill,
});

export const valuesOf = (matter: MatterDetail): MatterValues => ({
  type: matter.type,
  cnjNumber: matter.cnjNumber ? formatCnj(matter.cnjNumber) : '',
  instance: matter.instance ?? 'FIRST',
  distributedAt: matter.distributedAt?.slice(0, 10) ?? null,
  court: matter.court && { id: matter.court.id, label: matter.court.code, sublabel: matter.court.name },
  courtDivision: formatMatterCourt(matter),
  actionType: matter.actionType,
  claimValue: matter.claimValue,
  convictionValue: matter.convictionValue,
  tribunalUrl: matter.tribunalUrl ?? '',
  parties: partiesOf(matter.parties),
  subject: matter.subject ?? '',
  notes: matter.notes ?? '',
  responsible: matter.responsibleTeam
    ? { id: matter.responsibleTeam.id, label: matter.responsibleTeam.name, kind: 'TEAM' }
    : matter.responsibleId
      ? { id: matter.responsibleId, label: matter.responsibleName ?? 'Responsável', kind: 'USER' }
      : null,
  visibility: matter.visibility,
  team: matter.team && { id: matter.team.id, label: matter.team.name },
  judicialSecrecy: matter.judicialSecrecy,
});

const titleOf = (parties: PartyDraft[]) =>
  formatMatterTitle(
    parties.map((party) => ({
      name: party.contact?.name,
      roleName: party.role?.name,
      pole: party.pole,
    })),
  );

/** No extrajudicial, o que é do tribunal sai do corpo, mas continua na tela: trocar o tipo de volta não perde nada. */
const bodyOf = (values: MatterValues) => {
  const lawsuit = values.type === 'LAWSUIT';
  return {
    type: values.type,
    title: titleOf(values.parties),
    parties: values.parties.map(partyBody),
    instance: lawsuit ? values.instance : null,
    cnjNumber: lawsuit ? values.cnjNumber : null,
    courtId: lawsuit ? (values.court?.id ?? null) : null,
    courtDivision: lawsuit ? values.courtDivision : null,
    courtBranch: null,
    courtForum: null,
    actionType: lawsuit ? values.actionType : null,
    tribunalUrl: lawsuit ? values.tribunalUrl : null,
    subject: values.subject,
    notes: values.notes,
    claimValue: lawsuit ? values.claimValue : null,
    convictionValue: lawsuit ? values.convictionValue : null,
    distributedAt: lawsuit ? values.distributedAt : null,
    responsibleId: values.responsible?.kind === 'USER' ? values.responsible.id : null,
    responsibleTeamId: values.responsible?.kind === 'TEAM' ? values.responsible.id : null,
    visibility: values.visibility,
    teamId: values.visibility === 'TEAM' ? (values.team?.id ?? null) : null,
    judicialSecrecy: values.judicialSecrecy,
  };
};

export type MatterEditGroup = 'process' | 'parties' | 'access' | 'values' | 'notes';

type Body = ReturnType<typeof bodyOf>;

const GROUP_FIELDS = {
  process: ['type', 'instance', 'cnjNumber', 'courtId', 'actionType', 'tribunalUrl', 'distributedAt'],
  parties: ['parties', 'title'],
  access: ['responsibleId', 'responsibleTeamId', 'visibility', 'teamId', 'judicialSecrecy'],
  values: ['claimValue', 'convictionValue'],
  notes: ['subject', 'notes'],
} as const satisfies Record<MatterEditGroup, readonly (keyof Body)[]>;

/**
 * O processo como está gravado, no formato do envio. Sem ler nada da tela: o que ela completa (o polo de um registro
 * antigo, o nome de uma equipe) não pode mudar um campo que a pessoa nem viu.
 */
const savedBody = (matter: MatterDetail) => ({
  type: matter.type,
  title: matter.title,
  parties: matter.parties.map(({ contactId, roleId, pole, isClient, isMainClient }) => ({
    contactId,
    contactName: null,
    roleId,
    roleName: null,
    pole,
    isClient,
    isMainClient,
  })),
  instance: matter.instance,
  cnjNumber: matter.cnjNumber,
  courtId: matter.courtId,
  courtDivision: matter.courtDivision,
  courtBranch: matter.courtBranch,
  courtForum: matter.courtForum,
  actionType: matter.actionType,
  tribunalUrl: matter.tribunalUrl,
  subject: matter.subject,
  notes: matter.notes,
  claimValue: matter.claimValue,
  convictionValue: matter.convictionValue,
  distributedAt: matter.distributedAt?.slice(0, 10) ?? null,
  responsibleId: matter.responsibleId,
  responsibleTeamId: matter.responsibleTeamId,
  visibility: matter.visibility,
  teamId: matter.teamId,
  judicialSecrecy: matter.judicialSecrecy,
});

/** Corpo da edição: o servidor recebe o processo completo, e só os campos dos grupos abertos mudam. */
export function editBody(matter: MatterDetail, values: MatterValues, groups: MatterEditGroup[]) {
  const edited = bodyOf(values);
  const fields = groups.flatMap<keyof Body>((group) => [...GROUP_FIELDS[group]]);
  // O juízo de registros antigos ocupa até três campos: só quando a pessoa muda o texto eles viram um.
  if (groups.includes('process') && edited.courtDivision !== formatMatterCourt(matter))
    fields.push('courtDivision', 'courtBranch', 'courtForum');
  // Ao virar extrajudicial, os valores da causa saem junto com os dados do tribunal.
  if (edited.type === 'CASE') fields.push(...GROUP_FIELDS.values);
  return { ...savedBody(matter), ...Object.fromEntries(fields.map((field) => [field, edited[field]])) };
}

/** Nome do campo da tela para cada caminho do servidor; as partes levam a chave da linha: `parties.<chave>.role`. */
const FIELD: Record<string, string> = {
  courtId: 'court',
  courtBranch: 'courtDivision',
  courtForum: 'courtDivision',
  responsibleId: 'responsible',
  responsibleTeamId: 'responsible',
  teamId: 'team',
};

export function fieldErrorsOf(
  issues: { path: string; message: string }[],
  parties: PartyDraft[],
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const { path, message } of issues) {
    // O servidor escreve `parties[1].contactId`, e a conferência do app, `parties.1.contactId`.
    const [field, index, detail] = path.replace(/\[(\d+)\]/g, '.$1').split('.');
    const party = field === 'parties' && index !== undefined ? parties[Number(index)] : undefined;
    const key = party
      ? `parties.${party.key}.${detail?.startsWith('role') ? 'role' : 'contact'}`
      : (FIELD[field] ?? field);
    errors[key] ??= message;
  }
  return errors;
}

/** Confere com o mesmo esquema do web e do servidor. `parties` são as linhas enviadas, na mesma ordem. */
export function checkMatter(body: object, parties: PartyDraft[]) {
  const result = matterSchema.safeParse(body);
  if (result.success) return { body: result.data, errors: {} };
  return {
    body: null,
    errors: fieldErrorsOf(
      result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      parties,
    ),
  };
}

export const checkNewMatter = (values: MatterValues, fromConsultationId?: string) =>
  checkMatter({ ...bodyOf(values), fromConsultationId }, values.parties);

/** Só o que falta nas partes, para conferir a cada mudança delas. */
export const partyErrors = (values: MatterValues) =>
  Object.fromEntries(
    Object.entries(checkNewMatter(values).errors).filter(([field]) => field.startsWith('parties')),
  );

/** Recusa do servidor com os nomes dos campos desta tela, para o `useForm` mostrar cada mensagem no lugar certo. */
export function withFormFields(error: unknown, parties: PartyDraft[]): unknown {
  if (!(error instanceof ApiError) || !error.details?.fieldErrors?.length) return error;
  const fields = fieldErrorsOf(error.details.fieldErrors, parties);
  return new ApiError(
    error.status,
    error.code,
    error.message,
    { ...error.details, fieldErrors: Object.entries(fields).map(([path, message]) => ({ path, message })) },
    error.requestId,
  );
}

/** O processo já pode ser gravado com as partes que tem? Sem isso, nenhum outro grupo salva. */
export const hasCompleteParties = (matter: MatterDetail) =>
  !Object.keys(checkMatter(savedBody(matter), []).errors).some((field) => field.startsWith('parties'));

/**
 * O que a busca no tribunal preenche: só os campos que a pessoa não mexeu desde o toque em "Buscar dados".
 * `before` são os valores daquele momento e `current`, os de agora.
 */
export function courtDataPatch(
  before: MatterValues,
  current: MatterValues,
  found: MatterLookupResult,
): Partial<MatterValues> {
  const patch: Partial<MatterValues> = {};
  const fill = <K extends keyof MatterValues>(field: K, value: MatterValues[K] | null) => {
    if (value !== null && value !== '' && current[field] === before[field]) patch[field] = value;
  };
  fill('instance', found.instance);
  fill('courtDivision', found.courtDivision);
  fill('actionType', found.actionType);
  // O assunto escrito à mão antes da busca não se perde; os outros campos valem como o tribunal informa.
  if (!current.subject.trim()) fill('subject', found.subject);
  fill('claimValue', found.claimValue);
  fill('distributedAt', found.distributedAt);
  if (found.court && current.court?.id === before.court?.id)
    patch.court = { id: found.court.id, label: found.court.code, sublabel: found.court.name };
  if (found.parties.length && JSON.stringify(current.parties) === JSON.stringify(before.parties))
    patch.parties = mergeCourtParties(current.parties, found.parties);
  return patch;
}

/** Número que chega de outra tela (publicação): só entra quando é válido. */
export const cnjOrEmpty = (value?: string | null) => (value && isValidCnj(value) ? formatCnj(value) : '');
