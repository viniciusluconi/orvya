import type { z } from 'zod';
import type { matterSchema } from '@orvya/shared';
import { formatMatterCourt } from '@orvya/shared';
import type { MatterDetail } from './types';

export type MatterEditField =
  | 'type'
  | 'parties'
  | 'instance'
  | 'cnjNumber'
  | 'courtId'
  | 'courtDivision'
  | 'actionType'
  | 'tribunalUrl'
  | 'subject'
  | 'claimValue'
  | 'convictionValue'
  | 'distributedAt'
  | 'notes'
  | 'responsibleId'
  | 'visibility';
export const MATTER_EDIT_GROUPS = {
  process: {
    title: 'Dados processuais',
    fields: [
      'type',
      'instance',
      'cnjNumber',
      'courtId',
      'courtDivision',
      'actionType',
      'tribunalUrl',
      'distributedAt',
    ],
  },
  parties: { title: 'Partes e envolvidos', fields: ['parties'] },
  access: { title: 'Responsável e acesso', fields: ['responsibleId', 'visibility'] },
  values: { title: 'Valores cadastrais', fields: ['claimValue', 'convictionValue'] },
  notes: { title: 'Assunto e observações', fields: ['subject', 'notes'] },
} as const satisfies Record<string, { title: string; fields: readonly MatterEditField[] }>;
export type MatterEditGroup = keyof typeof MATTER_EDIT_GROUPS;

/** Campos que a API nomeia e que a gaveta mostra junto de outro. */
const SHOWN_WITH: Record<string, MatterEditField> = {
  responsibleTeamId: 'responsibleId',
  teamId: 'visibility',
  judicialSecrecy: 'visibility',
  courtBranch: 'courtDivision',
  courtForum: 'courtDivision',
};

/** Erros de campos que a gaveta aberta não mostra, por extenso e com o grupo em que se corrigem. */
export function hiddenFieldErrors(
  errors: Record<string, string | undefined>,
  shown: readonly MatterEditField[],
): string | null {
  const texts = Object.entries(errors).flatMap(([path, message]) => {
    const root = path.split(/[.[]/)[0];
    const key = SHOWN_WITH[root] ?? root;
    const group = Object.values(MATTER_EDIT_GROUPS).find((g) =>
      (g.fields as readonly string[]).includes(key),
    );
    return group && message && !(shown as readonly string[]).includes(key)
      ? [`Corrija antes em “${group.title}”: ${message.replace(/\.$/, '')}.`]
      : [];
  });
  return texts.length ? [...new Set(texts)].join(' ') : null;
}

type Input = z.output<typeof matterSchema>;
/** O PUT continua completo, mas apenas os campos do grupo aberto são alterados. */
export function mergeMatterEdit(
  m: MatterDetail,
  parsed: Input,
  fields: readonly MatterEditField[],
  title: string,
): Input {
  const body: Input = {
    ...parsed,
    type: m.type,
    title: m.title,
    instance: m.instance,
    cnjNumber: m.cnjNumber,
    courtId: m.courtId,
    courtDivision: m.courtDivision,
    courtBranch: m.courtBranch,
    courtForum: m.courtForum,
    actionType: m.actionType,
    tribunalUrl: m.tribunalUrl,
    subject: m.subject,
    notes: m.notes,
    claimValue: m.claimValue,
    convictionValue: m.convictionValue,
    distributedAt: m.distributedAt?.slice(0, 10) ?? null,
    responsibleId: m.responsibleId,
    responsibleTeamId: m.responsibleTeamId,
    visibility: m.visibility,
    teamId: m.teamId,
    parties: m.parties.map((p) => ({
      contactId: p.contactId,
      contactName: null,
      roleId: p.roleId,
      roleName: null,
      pole: p.pole,
      isClient: p.isClient,
      isMainClient: p.isMainClient,
    })),
  };
  for (const key of fields) Object.assign(body, { [key]: parsed[key] });
  if (fields.includes('parties')) body.title = title;
  if (fields.includes('visibility')) body.teamId = parsed.teamId;
  if (fields.includes('responsibleId')) body.responsibleTeamId = parsed.responsibleTeamId;
  if (fields.includes('courtDivision') && parsed.courtDivision !== formatMatterCourt(m)) {
    body.courtBranch = null;
    body.courtForum = null;
  } else if (fields.includes('courtDivision')) {
    body.courtDivision = m.courtDivision;
  }
  if (fields.includes('type') && parsed.type === 'CASE') {
    body.cnjNumber = null;
    body.tribunalUrl = null;
    body.claimValue = null;
    body.convictionValue = null;
    body.distributedAt = null;
  }
  return body;
}
