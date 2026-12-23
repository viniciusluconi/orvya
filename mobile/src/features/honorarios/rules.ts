import {
  expenseCreateSchema,
  EXPENSE_STATUS_LABEL,
  honoraryCreateSchema,
  HONORARY_STATUS_LABEL,
} from '@orvya/shared';
import type { BadgeTone } from '@/components/Badge';
import { addMonthsIso } from '@/lib/calendar';
import type { PickedFile } from '@/lib/files';
import { problemsOf } from '@/lib/validation';
import type { Expense, ExpenseType, Fee, FeeKind, Honorary } from './types';

const TONE: Record<string, BadgeTone> = {
  TO_BILL: 'warning',
  TO_REIMBURSE: 'warning',
  BILLED: 'info',
  RECEIVED: 'success',
  REIMBURSED: 'success',
  ADVANCED: 'primary',
  PENDING_SUCCESS: 'neutral',
};

/** Texto e cor da situação: a mesma situação é "Faturado" no honorário e "Faturada" na despesa. */
export const statusOf = (kind: FeeKind, status: string): { label: string; tone: BadgeTone } => ({
  label: (kind === 'honoraries' ? HONORARY_STATUS_LABEL : EXPENSE_STATUS_LABEL)[status] ?? '—',
  tone: TONE[status] ?? 'neutral',
});

/** Depois de faturado, só muda cancelando a fatura: o servidor recusa editar e excluir. */
export const isOpen = (fee: Pick<Fee, 'status' | 'billId'>) =>
  !fee.billId && ['TO_BILL', 'PENDING_SUCCESS', 'TO_REIMBURSE', 'ADVANCED'].includes(fee.status);

/** Processo ou atendimento a que o item se refere. */
export const recordNameOf = (fee: Pick<Fee, 'matter' | 'consultation'>) =>
  fee.matter?.title ?? fee.consultation?.subject ?? null;

/** Percentual como a pessoa lê: "20", "12,5". */
export const percent = (value: string | number) => String(Number(value)).replace('.', ',');

// ---------------------------------------------------------------- formulários

/** Item de "Processo ou atendimento": o tipo decide em qual campo o identificador vai. */
export interface FeeLink {
  id: string;
  label: string;
  kind?: string;
}

export interface FeeLinks {
  link: FeeLink | null;
  client: { id: string; label: string } | null;
  responsibleId: string | null;
}

const linksBody = ({ link, client, responsibleId }: FeeLinks) => ({
  matterId: link && link.kind !== 'CONSULTATION' ? link.id : null,
  consultationId: link?.kind === 'CONSULTATION' ? link.id : null,
  clientId: client?.id,
  responsibleId: responsibleId ?? undefined,
});

export interface HonoraryLine {
  dueDate: string | null;
  value: string | null;
  description: string;
  recurringMonthly: boolean;
}

export interface HonoraryValues extends FeeLinks {
  success: boolean;
  items: HonoraryLine[];
  successPct: string;
  alertOnClose: boolean;
  /** Descrição do honorário por êxito; no de valor fixo, cada parcela tem a sua. */
  description: string;
}

export interface ExpenseLine {
  date: string | null;
  value: string | null;
  description: string;
  /** Comprovantes ainda não enviados. Na edição eles entram pela tela da despesa. */
  files: PickedFile[];
}

export interface ExpenseValues extends FeeLinks {
  kind: ExpenseType;
  items: ExpenseLine[];
}

/** Limite do servidor para um envio só. */
export const MAX_LINES = 60;

const monthNumber = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7));

/**
 * A parcela seguinte sai pronta: um mês depois, com o mesmo valor e a mesma descrição. Quando a última segue o dia da
 * primeira, ela também segue: depois de 31/01 e 28/02 vem 31/03, como na repetição mensal do servidor.
 */
export function nextInstallment(lines: HonoraryLine[]): HonoraryLine {
  const last = lines[lines.length - 1];
  const { dueDate } = last;
  const first = lines[0].dueDate;
  const months = first && dueDate ? monthNumber(dueDate) - monthNumber(first) : 0;
  const next =
    first && addMonthsIso(first, months) === dueDate
      ? addMonthsIso(first, months + 1)
      : dueDate && addMonthsIso(dueDate, 1);
  return { ...last, dueDate: next, recurringMonthly: false };
}

const pctNumber = (text: string) => (text.trim() ? Number(text.replace(',', '.')) : undefined);
const amount = (value: string | null) => (value === null ? undefined : Number(value).toFixed(2));

export const honoraryBody = (values: HonoraryValues) =>
  values.success
    ? {
        kind: 'SUCCESS_PERCENTAGE',
        successPct: pctNumber(values.successPct),
        alertOnClose: values.alertOnClose,
        description: values.description.trim(),
        ...linksBody(values),
      }
    : {
        kind: 'FIXED',
        items: values.items.map((line) => ({
          dueDate: line.dueDate ?? undefined,
          value: amount(line.value),
          description: line.description.trim(),
          recurringMonthly: line.recurringMonthly,
        })),
        ...linksBody(values),
      };

export const expenseBody = (values: ExpenseValues) => ({
  kind: values.kind,
  items: values.items.map((line) => ({
    date: line.date ?? undefined,
    value: amount(line.value),
    description: line.description.trim(),
  })),
  ...linksBody(values),
});

export function honoraryProblems(values: HonoraryValues) {
  const problems = problemsOf(honoraryCreateSchema.safeParse(honoraryBody(values)));
  // O schema só confere estes campos depois que os outros passam; aqui a pessoa vê de uma vez tudo o que falta.
  if (!values.link) problems.matterId ??= 'Obrigatório';
  if (values.success && !values.successPct.trim()) problems.successPct ??= 'Obrigatório';
  if (values.success && Number.isNaN(pctNumber(values.successPct)))
    problems.successPct = 'Percentual inválido';
  if (values.success && !values.description.trim()) problems.description ??= 'Obrigatório';
  return problems;
}

export const expenseProblems = (values: ExpenseValues) =>
  problemsOf(expenseCreateSchema.safeParse(expenseBody(values)));

/** Campos com o nome que têm no servidor, na ordem da tela. */
const FIELDS = [
  ['matterId', 'Processo ou atendimento'],
  ['consultationId', 'Processo ou atendimento'],
  ['clientId', 'Cliente'],
  ['responsibleId', 'Responsável'],
  ['dueDate', 'Vencimento'],
  ['date', 'Data'],
  ['value', 'Valor'],
  ['successPct', '% de honorário'],
  ['description', 'Descrição'],
];

/** Rótulos dos campos com erro, sem repetição, para o aviso no topo do formulário. */
export function problemLabels(errors: Record<string, string>) {
  const wrong = new Set(Object.keys(errors).map((path) => path.split('.').at(-1)));
  return [...new Set(FIELDS.filter(([field]) => wrong.has(field)).map(([, label]) => label))];
}

const linksOf = (fee: Fee): FeeLinks => ({
  link: fee.matterId
    ? { id: fee.matterId, label: fee.matter?.title ?? 'Processo', kind: 'MATTER' }
    : fee.consultationId
      ? {
          id: fee.consultationId,
          label: fee.consultation?.subject ?? 'Atendimento',
          kind: 'CONSULTATION',
        }
      : null,
  client: { id: fee.clientId, label: fee.client?.name ?? 'Cliente' },
  responsibleId: fee.responsibleId,
});

export const honoraryValuesOf = (fee: Honorary): HonoraryValues => ({
  ...linksOf(fee),
  success: fee.kind === 'SUCCESS_PERCENTAGE',
  items: [
    {
      dueDate: fee.dueDate?.slice(0, 10) ?? null,
      value: fee.value,
      description: fee.description,
      recurringMonthly: false,
    },
  ],
  successPct: fee.successPct ? percent(fee.successPct) : '',
  alertOnClose: fee.alertOnClose,
  description: fee.description,
});

export const expenseValuesOf = (fee: Expense): ExpenseValues => ({
  ...linksOf(fee),
  kind: fee.kind,
  items: [{ date: fee.date.slice(0, 10), value: fee.value, description: fee.description, files: [] }],
});

/** Corpo da edição: a linha única no mesmo nível dos demais campos, sem o que só vale ao criar. */
function flat(body: Record<string, unknown>): Record<string, unknown> {
  const { items, ...fields } = body;
  const [line] = (items as Record<string, unknown>[] | undefined) ?? [];
  const { recurringMonthly: _creationOnly, ...values } = line ?? {};
  return { ...fields, ...values };
}

/**
 * Só o que mudou. O servidor confere cada vínculo recebido: repetir um processo que a pessoa não pode ver faria a edição
 * de qualquer outro campo ser recusada.
 */
export function changesOf(before: Record<string, unknown>, after: Record<string, unknown>) {
  const old = flat(before);
  return Object.fromEntries(Object.entries(flat(after)).filter(([field, value]) => value !== old[field]));
}
