import { CHARGE_BILLING_TYPE_LABEL, CHARGE_BILLING_TYPES, type ChargeGroup } from '@orvya/shared';
import type { BadgeTone } from '@/components/Badge';
import { chargeStatusLabel } from '@/features/financeiro/charges';
import { addMonths, endOfMonth, monthOf, startOfMonth } from '@/lib/calendar';
import { addDaysIso, date, money } from '@/lib/format';
import type { Charge, ChargeAccountInfo } from './types';

// ---------------------------------------------------------------- situação

const GROUP_TONE: Record<ChargeGroup, BadgeTone> = {
  RECEIVED: 'success',
  CONFIRMED: 'success',
  PENDING: 'info',
  OVERDUE: 'danger',
};
const CARNET_STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  UP_TO_DATE: { label: 'Em dia', tone: 'info' },
  OVERDUE: { label: 'Atrasado', tone: 'danger' },
  PAID: { label: 'Finalizado', tone: 'success' },
  CANCELED: { label: 'Cancelado', tone: 'neutral' },
};

export const carnetStatus = (status: string | null) =>
  CARNET_STATUS[status ?? ''] ?? { label: 'Situação não informada', tone: 'neutral' as const };

/** Texto e cor da situação de uma cobrança, de uma parcela ou da linha de um carnê. */
export function statusOf(charge: Pick<Charge, 'kind' | 'status' | 'group'> & { canceled?: boolean }): {
  label: string;
  tone: BadgeTone;
} {
  if (charge.kind === 'CARNET') return carnetStatus(charge.status);
  if (charge.canceled) return { label: 'Cancelada', tone: 'neutral' };
  return {
    label: chargeStatusLabel(charge.status),
    tone: charge.group ? GROUP_TONE[charge.group] : 'neutral',
  };
}

/** O cliente ainda pode pagar. */
export const isPayable = (charge: Pick<Charge, 'status'> & { canceled?: boolean }) =>
  !charge.canceled && ['PENDING', 'OVERDUE'].includes(charge.status ?? '');

/** Forma de pagamento. "Pergunte ao cliente", do web, é a escolha feita pelo cliente na hora de pagar. */
export const billingTypeOf = (type: string | null) =>
  CHARGE_BILLING_TYPE_LABEL[type ?? ''] ?? 'Não informada';

/** Registro do Orvya de onde a cobrança saiu, ou o aviso de que ela não saiu dele. */
export const originOf = (charge: Pick<Charge, 'origin' | 'source'>) =>
  charge.origin === 'bill'
    ? 'Gerada por fatura'
    : charge.origin === 'entry'
      ? 'Gerada por lançamento'
      : charge.source === 'PROVIDER'
        ? 'Emitida fora do Orvya'
        : null;

// ---------------------------------------------------------------- períodos

export const PERIOD_LABEL = {
  'this-month': 'Este mês',
  'last-month': 'Mês passado',
  'next-month': 'Próximo mês',
  'last-30': 'Últimos 30 dias',
  'this-year': 'Este ano',
  all: 'Todo o período',
} as const;
export type ChargePeriod = keyof typeof PERIOD_LABEL;

export const PERIOD_OPTIONS = (Object.keys(PERIOD_LABEL) as ChargePeriod[]).map((value) => ({
  value,
  label: PERIOD_LABEL[value],
}));

/** Vencimentos de um período. "Todo o período" não tem limites. */
export function periodRange(period: ChargePeriod, today: string): { from?: string; to?: string } {
  const month = (offset: number) => {
    const target = addMonths(monthOf(today), offset);
    return { from: startOfMonth(target), to: endOfMonth(target) };
  };
  switch (period) {
    case 'this-month':
      return month(0);
    case 'last-month':
      return month(-1);
    case 'next-month':
      return month(1);
    case 'last-30':
      return { from: addDaysIso(today, -29), to: today };
    case 'this-year':
      return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
    default:
      return {};
  }
}

// ---------------------------------------------------------------- conta

/** Estas contas têm consulta por cobrança, baixa manual, anotações e reenvio por e-mail; as outras, só a listagem. */
export const hasPanel = (info: ChargeAccountInfo) => info.provider === 'EFI';

export const billingTypeOptions = (info: ChargeAccountInfo | undefined) =>
  CHARGE_BILLING_TYPES.filter((type) => info?.capabilities?.billingTypes.includes(type)).map((type) => ({
    value: type,
    label: CHARGE_BILLING_TYPE_LABEL[type],
    description: type === 'UNDEFINED' ? 'O cliente escolhe como pagar' : undefined,
  }));

/**
 * Códigos guardados no lançamento de origem. Eles são os da emissão: depois de um vencimento alterado, a linha digitável já é
 * outra, e copiar a antiga levaria o cliente a pagar errado.
 */
export function codesOf(
  entry: {
    dueDate: string;
    pixPayload: string | null;
    pixExpiresAt: string | null;
    identificationField: string | null;
  },
  charge: Pick<Charge, 'dueDate' | 'dateCreated'>,
  now: number,
): { pix: string | null; line: string | null } {
  const due = entry.dueDate.slice(0, 10);
  // Lançamento já vencido: a cobrança sai com o vencimento no dia da emissão.
  const issued = charge.dateCreated && due < charge.dateCreated ? charge.dateCreated : due;
  if (issued !== charge.dueDate) return { pix: null, line: null };
  const expired = !!entry.pixExpiresAt && Date.parse(entry.pixExpiresAt) < now;
  return { pix: expired ? null : entry.pixPayload, line: entry.identificationField };
}

// ---------------------------------------------------------------- textos

/** Mensagem para o cliente, a mesma do web, com o link de pagamento. */
export const shareText = (charge: Pick<Charge, 'kind' | 'value' | 'dueDate'>, link: string) =>
  charge.kind === 'CARNET'
    ? `Olá! Segue o carnê de pagamento (${money(charge.value)}): ${link}`
    : `Olá! Segue o link para pagamento (${money(charge.value)}, vencimento ${date(charge.dueDate)}): ${link}`;

/** "2026-10-28 15:16:52" → "28/10/2026 - 15:16". O horário já é o de Brasília; meia-noite é um dia sem horário. */
export function eventTime(at: string | null): string {
  const match = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/.exec(at ?? '');
  if (!match) return '';
  return `${date(match[1])}${match[2] && match[2] !== '00:00' ? ` - ${match[2]}` : ''}`;
}

const BRAND = '(?:provedor|asaas|gerencianet|efipay|ef[ií](?![a-zà-ú])(?: (?:bank|pay))?)';
const FEMININE = new RegExp(`(^|\\s)(pela|na|da|à|a)\\s+${BRAND}`, 'gi');
const ANY = new RegExp(BRAND, 'gi');
const MASCULINE: Record<string, string> = { pela: 'pelo', na: 'no', da: 'do', à: 'ao', a: 'o' };
const TECHNICAL = /webhook|callback|sandbox|client_?id|\bapi\b|\burl\b/i;

/** Evento escrito pelo serviço de cobrança, sem o nome dele. Os que só interessam ao sistema não aparecem. */
export const eventText = (message: string): string | null =>
  TECHNICAL.test(message)
    ? null
    : message
        .replace(
          FEMININE,
          (_match, before: string, article: string) =>
            `${before}${MASCULINE[article.toLowerCase()]} serviço de cobrança`,
        )
        .replace(ANY, 'serviço de cobrança');
