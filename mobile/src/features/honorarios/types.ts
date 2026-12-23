/** Honorários de um lado, despesas e adiantamentos do outro: o mesmo par em listas, rotas e chaves de consulta. */
export type FeeKind = 'honoraries' | 'expenses';

interface Links {
  matterId: string | null;
  consultationId: string | null;
  clientId: string;
  responsibleId: string;
  billId: string | null;
  client: { id: string; name: string } | null;
  /** Vazio também quando a pessoa não pode ver o processo; `matterId` continua preenchido. */
  matter: { id: string; title: string } | null;
  consultation: { id: string; subject: string } | null;
}

export type HonoraryStatus = 'TO_BILL' | 'BILLED' | 'RECEIVED' | 'PENDING_SUCCESS';
export type ExpenseStatus = 'TO_REIMBURSE' | 'BILLED' | 'REIMBURSED' | 'ADVANCED';
export type ExpenseType = 'CLIENT_EXPENSE' | 'ADVANCE';

/** Item de GET /honoraries. */
export interface Honorary extends Links {
  id: string;
  kind: 'FIXED' | 'SUCCESS_PERCENTAGE';
  description: string;
  /** Data pura à meia-noite UTC; vazia, como o valor, no honorário por êxito ainda não apurado. */
  dueDate: string | null;
  value: string | null;
  successPct: string | null;
  alertOnClose: boolean;
  recurringMonthly: boolean;
  status: HonoraryStatus;
  receivedValue: string | null;
}

export interface FeeAttachment {
  /** Marca estável do arquivo; vai na exclusão, para o servidor recusar uma lista desatualizada. */
  id: string;
  index: number;
  name: string;
}

/** Item de GET /expenses. */
export interface Expense extends Links {
  id: string;
  kind: ExpenseType;
  date: string;
  value: string;
  description: string;
  status: ExpenseStatus;
  attachments: FeeAttachment[];
}

export type Fee = Honorary | Expense;

/** GET /billing/summary: totais do escritório ou de um cliente, já com as retenções do escritório. */
export interface BillingSummary {
  honoraries: { count: number; gross: string; billedReceivedNet: string; toBillNet: string };
  expenses: { count: number; reimbursed: string; toReimburse: string };
  advances: { count: number; advanced: string; used: string; balance: string };
}

/** GET /contacts/{id}/related/honoraries: a lista vem inteira, com os nomes já resolvidos. */
export interface ContactHonorary {
  id: string;
  status: HonoraryStatus;
  dueDate: string | null;
  description: string;
  value: string | null;
  receivedValue: string | null;
  matterTitle: string | null;
  responsibleName: string | null;
}

/** GET /contacts/{id}/related/expenses. */
export interface ContactExpense {
  id: string;
  kind: ExpenseType;
  date: string;
  description: string;
  status: ExpenseStatus;
  value: string;
  billNumber: number | null;
  matterTitle: string | null;
  /** Saldo do cliente logo depois desta linha. */
  clientBalance: string;
}
