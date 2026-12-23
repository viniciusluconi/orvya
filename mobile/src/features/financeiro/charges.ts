import { CHARGE_STATUS_LABEL } from '@orvya/shared';
import { ApiError, unconfirmed } from '@/lib/errors';

/** Cobrança (boleto e Pix) de um lançamento ou de uma fatura: os dois registros guardam os mesmos campos. */
export interface ChargeFields {
  chargeExternalId: string | null;
  chargeStatus: string | null;
  /** Página de pagamento do cliente. */
  chargeUrl: string | null;
  boletoUrl: string | null;
  /** Linha digitável. */
  identificationField: string | null;
  pixPayload: string | null;
  /** Fim da validade do Pix. A fatura não o informa. */
  pixExpiresAt?: string | null;
}

/** As cobranças são consultadas e emitidas fora do Orvya: a resposta pode levar mais de um minuto. */
export const SLOW_CHARGES = 90_000;

/** Cobrança que não vale mais: o cliente não paga por ela, e outra pode ser emitida. */
const DEAD = ['CANCELED', 'DELETED', 'REFUNDED'];
const PAID = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'];

export const hasCharge = (record: ChargeFields) =>
  !!(record.chargeStatus || record.chargeUrl || record.identificationField || record.pixPayload);

/** Há uma cobrança que o servidor protege: ela impede baixa, exclusão e mudança de valor, vencimento, conta e contato. */
export const hasActiveCharge = (record: ChargeFields) =>
  !!record.chargeExternalId && !DEAD.includes(record.chargeStatus ?? '');

export const isPaidByCharge = (record: ChargeFields) =>
  !!record.chargeExternalId && PAID.includes(record.chargeStatus ?? '');

/** O banco recusa o Pix copiado depois da validade. */
export const isPixExpired = ({ pixExpiresAt }: Pick<ChargeFields, 'pixExpiresAt'>, now: number) =>
  !!pixExpiresAt && Date.parse(pixExpiresAt) < now;

/** O cliente ainda pode pagar. */
export const isOpenCharge = (record: ChargeFields) =>
  !!record.chargeExternalId && [null, 'PENDING', 'OVERDUE'].includes(record.chargeStatus);

const LABEL: Record<string, string> = {
  ...CHARGE_STATUS_LABEL,
  CHARGEBACK_REQUESTED: 'Contestada pelo cliente',
  CHARGEBACK_DISPUTE: 'Em contestação',
  CANCELED: 'Cancelada',
  DELETED: 'Removida',
};
export const chargeStatusLabel = (status: string | null) =>
  (status && LABEL[status]) || 'Situação não informada';

export const chargeTone = (status: string | null) =>
  PAID.includes(status ?? '')
    ? 'success'
    : status === 'OVERDUE'
      ? 'danger'
      : status === 'PENDING' || !status
        ? 'info'
        : 'neutral';

/** Textos do app para as recusas que o servidor explica com nomes de serviços ou de telas que só existem no web. */
const BY_CODE: Record<string, string> = {
  ENTRY_HAS_CHARGE:
    'Este lançamento tem uma cobrança em aberto. Cancele a cobrança antes de alterar ou dar baixa.',
  BILL_HAS_CHARGE: 'Esta fatura tem uma cobrança em aberto. Cancele a cobrança antes.',
  ACCOUNT_NOT_CREDENTIALED: 'Esta conta não emite cobranças. Fale com o administrador do escritório.',
  CHARGE_IN_PROGRESS: 'A cobrança já está sendo emitida. Aguarde e atualize a tela.',
  UPSTREAM_ERROR: 'O serviço de cobrança não respondeu agora. Tente novamente em instantes.',
  ASAAS_RATE_LIMITED: 'Muitas consultas em pouco tempo. Tente de novo em alguns minutos.',
  EFI_RATE_LIMITED: 'Muitas consultas em pouco tempo. Tente de novo em alguns minutos.',
};
// ENTRY_HAS_CHARGE também vem das ocorrências seguintes de uma série mensal, e ali a saída é outra.
const SERIES = /^Há lançamentos futuros/;
// `\b` não separa depois de "í"; o que vem adiante evita "definir" e "benefício".
const TECHNICAL = /asaas|ef[ií](?![a-zà-ú])|efipay|gerencianet|webhook|sandbox|client_?id|\bapi\b|provedor/i;

function neutralText(error: ApiError): string {
  if (error.code === 'ENTRY_HAS_CHARGE' && SERIES.test(error.message))
    return 'Há lançamentos futuros com cobrança em aberto ou gerados por fatura. Cancele as cobranças ou escolha somente este lançamento.';
  if (BY_CODE[error.code]) return BY_CODE[error.code];
  return TECHNICAL.test(error.message) ? BY_CODE.UPSTREAM_ERROR : error.message;
}

/** O mesmo erro, com o texto neutro. Os erros por campo e os que não vieram do servidor seguem como estão. */
export function neutralError(error: unknown): unknown {
  if (!(error instanceof ApiError)) return error;
  return new ApiError(error.status, error.code, neutralText(error), error.details, error.requestId);
}

/** Erro de um lançamento, honorário ou cobrança nova: pede para conferir quando a resposta não chegou. */
export const creationError = (error: unknown): unknown => neutralError(unconfirmed(error));
