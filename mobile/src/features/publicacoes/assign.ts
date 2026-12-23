import type { LookupItem } from '@/components/Select';
import { ApiError } from '@/lib/errors';
import { combineDateTime, plural, splitDateTime } from '@/lib/format';
import type { PublicationSuggestion } from './types';

/** Valores, conferência e envio de "Criar atividades e concluir", com as regras do web. Nada aqui busca dados. */

type DraftType = PublicationSuggestion['type'];

/** Atividade a criar, para a pessoa conferir antes de salvar. */
export interface ActivityDraft {
  /** Identifica a linha na tela e os erros dela. */
  key: string;
  /** Será criada ao salvar. */
  checked: boolean;
  type: DraftType;
  title: string;
  date: string | null;
  /** Só vale nas audiências e nos eventos. */
  time: string;
  responsibleId: string | null;
  /** Como o servidor ou o Assistente chegou à data. */
  reason: string | null;
  /** Escrita pela pessoa: pode ser retirada, e não só desmarcada. */
  added: boolean;
}

export interface AssignValues {
  matter: LookupItem | null;
  activities: ActivityDraft[];
  workflowId: string | null;
}

export const isTimed = (type: DraftType) => type === 'HEARING' || type === 'EVENT';

/** Nome do campo de data de cada tipo; nas audiências e nos eventos, a hora fica ao lado. */
export const dateLabel = (type: DraftType) =>
  isTimed(type) ? 'Data' : type === 'DEADLINE' ? 'Data fatal' : 'Vencimento';

const DEFAULT_TIME = '09:00';
const dayOf = ({ dueDate, startAt }: PublicationSuggestion) => dueDate ?? startAt?.slice(0, 10) ?? '';

/**
 * Linhas do formulário: as sugestões do Assistente primeiro e, depois, as que o servidor leu no texto e não repetem o tipo e
 * o dia de uma delas. Sem permissão para o tipo, a linha vem desmarcada.
 */
export function draftsFrom(
  assistant: PublicationSuggestion[],
  rules: PublicationSuggestion[],
  me: string,
  canCreate: (type: DraftType) => boolean,
): ActivityDraft[] {
  const others = rules.filter(
    (rule) => !assistant.some((item) => item.type === rule.type && dayOf(item) === dayOf(rule)),
  );
  return [...assistant, ...others].map((item, index) => {
    const start = item.startAt ? splitDateTime(item.startAt) : { date: item.dueDate ?? '', time: '' };
    return {
      key: `sugestao-${index}`,
      checked: canCreate(item.type),
      type: item.type,
      title: item.title,
      date: start.date || null,
      time: start.time || DEFAULT_TIME,
      responsibleId: me,
      reason: item.reason ?? null,
      added: false,
    };
  });
}

export const newDraft = (key: string, me: string, type: DraftType): ActivityDraft => ({
  key,
  checked: true,
  type,
  title: '',
  date: null,
  time: DEFAULT_TIME,
  responsibleId: me,
  reason: null,
  added: true,
});

/** Erro de um campo de uma linha: `activities.<linha>.<campo>`. */
export const draftPath = (key: string, field: string) => `activities.${key}.${field}`;

/** Só o processo é obrigatório, e só as linhas marcadas são conferidas: dá para concluir sem criar nada. */
export function checkAssign({ matter, activities }: AssignValues): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!matter) errors.matter = 'Selecione o processo';
  for (const { key, checked, type, title, date, responsibleId } of activities) {
    if (!checked) continue;
    if (!title.trim()) errors[draftPath(key, 'title')] = 'Obrigatório';
    if (!date && type !== 'TASK')
      errors[draftPath(key, 'date')] =
        type === 'DEADLINE' ? 'Informe a data do prazo' : 'Informe data e hora';
    if (!responsibleId) errors[draftPath(key, 'responsible')] = 'Obrigatório';
  }
  return errors;
}

export const assignBody = ({ matter, activities, workflowId }: AssignValues) => ({
  matterId: matter?.id ?? '',
  createActivities: activities
    .filter(({ checked }) => checked)
    .map(({ type, title, date, time, responsibleId }) => ({
      type,
      title: title.trim(),
      responsibleId,
      dueDate: isTimed(type) ? null : date,
      startAt: isTimed(type) && date ? combineDateTime(date, time) : null,
    })),
  workflowId,
});

const DRAFT_FIELDS: Record<string, string> = {
  title: 'title',
  dueDate: 'date',
  startAt: 'date',
  responsibleId: 'responsible',
};

/** A recusa do servidor cita a posição da atividade entre as enviadas; na tela, vale a linha dela. */
export function withDraftErrors(error: unknown, activities: ActivityDraft[]): unknown {
  if (!(error instanceof ApiError)) return error;
  const sent = activities.filter(({ checked }) => checked);
  const fieldErrors = Object.entries(error.fieldErrors).map(([path, message]) => {
    if (path === 'matterId') return { path: 'matter', message };
    if (path === 'workflowId') return { path, message: 'Modelo de atividades não encontrado.' };
    const [, index, field = ''] = /^createActivities\.(\d+)\.(\w+)$/.exec(path) ?? [];
    const draft = sent[Number(index)];
    return draft && DRAFT_FIELDS[field]
      ? { path: draftPath(draft.key, DRAFT_FIELDS[field]), message }
      : { path: 'activities', message };
  });
  return fieldErrors.length
    ? new ApiError(error.status, error.code, error.message, { fieldErrors }, error.requestId)
    : error;
}

export const assignedMessage = (created: number) =>
  created
    ? `${plural(created, 'atividade criada', 'atividades criadas')} e publicação concluída.`
    : 'Publicação concluída no processo.';
