import { Autocomplete, Field, type AcOption } from '@orvya/ui';
import { suggest } from '@/lib/lookups';
import { useMe } from '@/lib/auth';
import type { QuickAddContext } from '@/app/quickAdd';

// Peças compartilhadas pelos formulários de faturamento, documentos e financeiro.

export interface Ref {
  id: string;
  name?: string;
  title?: string;
  subject?: string;
  type?: string;
}

export interface Honorary {
  id: string;
  kind: 'FIXED' | 'SUCCESS_PERCENTAGE';
  description: string;
  dueDate: string | null;
  value: string | null;
  successPct: string | null;
  alertOnClose: boolean;
  recurringMonthly: boolean;
  status: string;
  receivedValue: string | null;
  matterId: string | null;
  consultationId: string | null;
  clientId: string;
  responsibleId: string;
  billId: string | null;
  client: Ref | null;
  matter: Ref | null;
  consultation: Ref | null;
}
export interface Expense {
  id: string;
  kind: 'CLIENT_EXPENSE' | 'ADVANCE';
  date: string;
  value: string;
  description: string;
  status: string;
  /** `id`: hash estável do anexo; a remoção o envia para recusar a lista desatualizada (409 ATTACHMENTS_CHANGED). */
  attachments: { id?: string; index: number; name: string }[];
  matterId: string | null;
  consultationId: string | null;
  clientId: string;
  responsibleId: string;
  billId: string | null;
  client: Ref | null;
  matter: Ref | null;
  consultation: Ref | null;
}
/** Percentual da API ("12.5") como se escreve no Brasil ("12,5"). */
export const percentText = (value: string | number | null) => String(Number(value)).replace('.', ',');

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  total?: number;
}
export interface BillingSummary {
  honoraries: {
    count: number;
    gross: string;
    billedReceivedNet: string;
    toBillNet: string;
    toBillGross: string;
  };
  expenses: { count: number; reimbursed: string; toReimburse: string };
  advances: { count: number; advanced: string; used: string; balance: string };
}

/** Vínculo "Processo ou atendimento" → ids separados. */
export function linkIds(v: AcOption | null) {
  if (!v) return { matterId: null, consultationId: null };
  return v.kind === 'CONSULTATION'
    ? { matterId: null, consultationId: v.id }
    : { matterId: v.id, consultationId: null };
}

export function linkOption(row: {
  matter?: Ref | null;
  consultation?: Ref | null;
  matterId?: string | null;
  consultationId?: string | null;
}): AcOption | null {
  if (row.matterId) return { id: row.matterId, label: row.matter?.title ?? 'Processo', kind: 'MATTER' };
  if (row.consultationId)
    return {
      id: row.consultationId,
      label: row.consultation?.subject ?? 'Atendimento',
      kind: 'CONSULTATION',
    };
  return null;
}

/** Valores iniciais de vínculo a partir do contexto do "adicionar rápido". */
export function useContextLinks(context: QuickAddContext) {
  const me = useMe();
  const link: AcOption | null = context.matterId
    ? { id: context.matterId, label: context.matterLabel ?? 'Processo', kind: 'MATTER' }
    : context.consultationId
      ? {
          id: context.consultationId,
          label: context.consultationLabel ?? 'Atendimento',
          kind: 'CONSULTATION',
        }
      : null;
  const client: AcOption | null = context.contactId
    ? { id: context.contactId, label: context.contactLabel ?? 'Cliente' }
    : null;
  const responsible: AcOption = { id: me.user.id, label: me.user.name };
  return { link, client, responsible };
}

export function LinkFields({
  link,
  onLink,
  client,
  onClient,
  responsible,
  onResponsible,
  errors,
  linkRequired,
  clientLabel = 'Cliente',
  clientRequired = true,
}: {
  link: AcOption | null;
  onLink: (v: AcOption | null) => void;
  client: AcOption | null;
  onClient: (v: AcOption | null) => void;
  responsible: AcOption | null;
  onResponsible: (v: AcOption | null) => void;
  errors: Record<string, string>;
  linkRequired?: boolean;
  clientLabel?: string;
  clientRequired?: boolean;
}) {
  return (
    <>
      <Field
        label="Processo ou atendimento"
        required={linkRequired}
        error={errors.matterId ?? errors.consultationId}
        htmlFor="lf-link"
      >
        <Autocomplete
          id="lf-link"
          value={link}
          onChange={onLink}
          load={suggest('matter-or-consultation')}
          placeholder="Encontre processo ou atendimento"
          invalid={!!(errors.matterId ?? errors.consultationId)}
        />
      </Field>
      <Field
        label={clientLabel}
        required={clientRequired}
        error={errors.clientId ?? errors.contactId}
        htmlFor="lf-client"
      >
        <Autocomplete
          id="lf-client"
          value={client}
          onChange={onClient}
          load={suggest('contact')}
          placeholder="Digite o nome do cliente"
          invalid={!!(errors.clientId ?? errors.contactId)}
        />
      </Field>
      <Field label="Responsável" required error={errors.responsibleId} htmlFor="lf-resp">
        <Autocomplete
          id="lf-resp"
          value={responsible}
          onChange={onResponsible}
          load={suggest('user')}
          placeholder="Digite o nome do responsável"
          invalid={!!errors.responsibleId}
        />
      </Field>
    </>
  );
}

/** "Processo/cliente" das tabelas. */
export function caseClient(r: { matter?: Ref | null; consultation?: Ref | null; client?: Ref | null }) {
  return {
    main: r.matter?.title ?? r.consultation?.subject ?? '—',
    sub: r.client?.name ?? '',
  };
}

export const STATUS_TONE: Record<string, 'success' | 'warning' | 'info' | 'neutral' | 'danger' | 'primary'> =
  {
    TO_BILL: 'warning',
    TO_REIMBURSE: 'warning',
    BILLED: 'info',
    RECEIVED: 'success',
    REIMBURSED: 'success',
    ADVANCED: 'primary',
    PENDING_SUCCESS: 'neutral',
    OPEN: 'info',
    OVERDUE: 'danger',
    PAID: 'success',
    CANCELED: 'neutral',
  };
