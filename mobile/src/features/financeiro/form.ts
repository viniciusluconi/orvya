import { entrySchema, entryUpdateSchema, transferSchema } from '@orvya/shared';
import type { LookupItem } from '@/components/Select';
import type { PickedFile } from '@/lib/files';
import { problemsOf } from '@/lib/validation';
import { dayOf, entryDocument, entryTitle, type Direction, type EntryDetail } from './entries';

/** As chaves são os nomes dos campos na API: a recusa do servidor cai direto no campo certo. */
export interface EntryValues {
  settled: boolean;
  value: string | null;
  description: string;
  counterpartId: LookupItem | null;
  dueDate: string | null;
  settledAt: string | null;
  kind: string;
  categoryId: string | null;
  accountId: string | null;
  matterId: LookupItem | null;
  costCenterId: string | null;
  documentNumber: string;
  recurringMonthly: boolean;
  /** Na edição de uma série: só este ou também os próximos em aberto. */
  scope: 'this' | 'following';
  /** Comprovantes do lançamento novo, enviados depois de ele existir. */
  files: PickedFile[];
}

/** Categoria que já vem escolhida em cada tipo; a entrada e a saída avulsas não mexem na categoria. */
export const CATEGORY_FOR: Record<string, string> = {
  HONORARY: 'HONORARY',
  ADVANCE: 'ADVANCE_EXPENSE',
  CLIENT_EXPENSE: 'EXPENSE',
};

export const entryLabels = (direction: Direction) => {
  const incoming = direction === 'IN';
  return {
    value: 'Valor',
    description: 'Descrição',
    counterpartId: incoming ? 'Recebida de' : 'Paga para',
    dueDate: incoming ? 'A receber em' : 'Vencimento',
    settledAt: incoming ? 'Recebida em' : 'Paga em',
    kind: 'Tipo',
    categoryId: 'Categoria',
    accountId: 'Conta',
    matterId: 'Processo',
    costCenterId: 'Centro de custo',
    documentNumber: 'Número do documento',
  };
};

/** Nomes dos campos com erro, na ordem da tela. */
export const invalidLabels = (labels: Record<string, string>, errors: Record<string, string>) =>
  Object.entries(labels).flatMap(([field, label]) => (errors[field] ? [label] : []));

// Sem data ou valor, `undefined`: é o que faz a conferência dizer "Obrigatório", e não "Data inválida".
const fieldsOf = (values: EntryValues) => ({
  kind: values.kind,
  settled: values.settled,
  dueDate: values.dueDate ?? undefined,
  settledAt: values.settled ? values.settledAt : null,
  counterpartId: values.counterpartId?.id ?? '',
  description: values.description.trim(),
  value: values.value ?? undefined,
  documentNumber: values.documentNumber.trim() || null,
  categoryId: values.categoryId ?? '',
  costCenterId: values.costCenterId,
  accountId: values.accountId ?? '',
  matterId: values.matterId?.id ?? null,
});

export const newEntryBody = (direction: Direction, values: EntryValues) => ({
  direction,
  ...fieldsOf(values),
  recurringMonthly: values.recurringMonthly,
});

export const newEntryProblems = (direction: Direction, values: EntryValues) =>
  problemsOf(entrySchema.safeParse(newEntryBody(direction, values)));

/**
 * Só o que mudou. O servidor confere cada campo recebido: repetir um processo que a pessoa não pode ver, ou o contato vazio
 * de uma tarifa, faria a edição de qualquer outro campo ser recusada.
 */
export function entryChanges(before: EntryValues, after: EntryValues): Record<string, unknown> {
  const opened: Record<string, unknown> = fieldsOf(before);
  return Object.fromEntries(
    Object.entries(fieldsOf(after)).filter(([field, value]) => value !== opened[field]),
  );
}

/**
 * O que este lançamento já tem, para levar aos próximos da série sem mudar nada nele, como no web: é o caminho de quem mudou
 * primeiro só este. Fica de fora o que é de cada um: a baixa e o dia do vencimento, que num mês curto é outro.
 */
export function seriesData(entry: Pick<EntryDetail, 'matter'>, values: EntryValues): Record<string, unknown> {
  const { settled: _settled, settledAt: _settledAt, dueDate: _dueDate, matterId, ...data } = fieldsOf(values);
  return matterId && !entry.matter ? data : { ...data, matterId };
}

export function changeProblems(changes: Record<string, unknown>) {
  const blank = Object.keys(changes).filter((field) => changes[field] === undefined);
  return {
    ...problemsOf(entryUpdateSchema.safeParse(changes)),
    ...Object.fromEntries(blank.map((field) => [field, 'Obrigatório'])),
  };
}

export const entryValuesOf = (entry: EntryDetail, today: string): EntryValues => ({
  settled: entry.settled,
  value: entry.value,
  description: entryTitle(entry),
  counterpartId: entry.counterpart && { id: entry.counterpart.id, label: entry.counterpart.name },
  dueDate: dayOf(entry.dueDate),
  settledAt: entry.settledAt ? dayOf(entry.settledAt) : today,
  kind: entry.kind,
  categoryId: entry.categoryId,
  accountId: entry.accountId,
  // O processo que a pessoa não pode ver continua ligado: o campo o mostra sem o nome.
  matterId: entry.matterId ? { id: entry.matterId, label: entry.matter?.title ?? 'Processo restrito' } : null,
  costCenterId: entry.costCenterId,
  documentNumber: entryDocument(entry) ?? '',
  recurringMonthly: false,
  scope: 'this',
  files: [],
});

export interface TransferValues {
  fromAccountId: string | null;
  toAccountId: string | null;
  date: string | null;
  value: string | null;
  description: string;
  documentNumber: string;
  responsibleId: string | null;
}

export const TRANSFER_LABELS = {
  fromAccountId: 'Conta de origem',
  toAccountId: 'Conta de destino',
  date: 'Data',
  value: 'Valor',
  description: 'Descrição',
  documentNumber: 'Número do documento',
  responsibleId: 'Responsável',
};

export const transferBody = (values: TransferValues) => ({
  fromAccountId: values.fromAccountId ?? '',
  toAccountId: values.toAccountId ?? '',
  date: values.date ?? undefined,
  value: values.value ?? undefined,
  documentNumber: values.documentNumber.trim() || null,
  description: values.description.trim(),
  responsibleId: values.responsibleId ?? '',
});

export const transferProblems = (values: TransferValues) =>
  problemsOf(transferSchema.safeParse(transferBody(values)));
