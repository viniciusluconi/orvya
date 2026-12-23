import { ALERT_CATEGORY_LABEL, formatCnj, type AlertCategory } from '@orvya/shared';
import type { IconName } from '@/components/Icon';
import type { ListSection } from '@/components/Screen';
import { date, time } from '@/lib/format';
import type { AlertRow } from './types';

/** Ícone de cada categoria, como no web. `DOCUMENT` (assinaturas) não tem um lá. */
const ICONS: Record<AlertCategory | 'DOCUMENT', IconName> = {
  PUBLICATION: 'file-alt',
  MOVEMENT: 'globe',
  LAWSUIT: 'folder',
  TASK: 'tasks',
  CALENDAR: 'calendar-alt',
  FINANCIAL: 'usd-circle',
  CUSTOMER_PORTAL: 'users',
  INTEGRATION: 'plug',
  OTHER: 'bell',
  DOCUMENT: 'file-signature',
};
const LABELS: Record<string, string | undefined> = {
  ...ALERT_CATEGORY_LABEL,
  INTEGRATION: 'Conexões',
  DOCUMENT: 'Documentos',
};

export const categoryIcon = (category: string): IconName =>
  (ICONS as Record<string, IconName | undefined>)[category] ?? ICONS.OTHER;
export const categoryLabel = (category: string) => LABELS[category] ?? ALERT_CATEGORY_LABEL.OTHER;

type AlertDay = 'TODAY' | 'YESTERDAY' | 'OLDER';
const DAY_LABEL: Record<AlertDay, string> = {
  TODAY: 'Hoje',
  YESTERDAY: 'Ontem',
  OLDER: 'Anteriores',
};

const DAY = 86_400_000;

/** Dia da notificação no fuso do usuário: hoje, ontem ou antes. O relógio do aparelho pode estar atrás do servidor. */
export function alertDay(at: string, now: number): AlertDay {
  const day = date(at);
  if (day === date(new Date(now)) || new Date(at).getTime() > now) return 'TODAY';
  return day === date(new Date(now - DAY)) ? 'YESTERDAY' : 'OLDER';
}

/** Hora curta: "agora" e "12 min" na primeira hora; depois, o horário de hoje e de ontem e a data das anteriores. */
export function alertTime(at: string, now: number): string {
  const minutes = Math.floor((now - new Date(at).getTime()) / 60_000);
  if (minutes < 1) return 'agora';
  if (minutes < 60) return `${minutes} min`;
  if (alertDay(at, now) !== 'OLDER') return time(at);
  const day = date(at);
  return day.slice(6) === date(new Date(now)).slice(6) ? day.slice(0, 5) : day;
}

/**
 * Trechos fixos que o servidor escreve com nomes de sistemas, trocados por palavras que a pessoa reconhece. Só o texto
 * fixo muda: o assunto e os nomes digitados no escritório ficam como estão.
 */
const NEUTRAL: [RegExp, string][] = [
  [/^Envelope conclu[ií]do(?=:)/, 'Assinatura concluída'],
  [/^Envelope recusado(?=:)/, 'Assinatura recusada'],
  [/^Envelope anulado(?=:)/, 'Assinatura anulada'],
  [/^Envelope expirado(?=:)/, 'Assinatura vencida'],
  [/visualizou o envelope(?=:)/, 'visualizou o documento para assinar'],
  [/^Um destinatário recusou o envelope\.$/, 'Um destinatário recusou a assinatura.'],
  [
    /^O envelope foi anulado e os links de assinatura deixaram de funcionar\.$/,
    'A assinatura foi anulada e os links deixaram de funcionar.',
  ],
  [
    /^O prazo do envelope terminou antes de todos concluírem\.$/,
    'O prazo da assinatura terminou antes de todos concluírem.',
  ],
  [/^Reconecte o ODSign$/, 'Reconecte a assinatura eletrônica'],
  [/^A conexão com o ODSign foi desfeita no ODSign$/, 'A conexão da assinatura eletrônica foi desfeita'],
  [
    /^(?:O ODSign não aceitou mais a autorização|A conta ODSign desconectou o Orvya)[^]*$/,
    'A autorização do escritório para assinatura eletrônica venceu. Um administrador precisa conectar de novo pelo computador. Os documentos continuam no Orvya.',
  ],
  [/^Certificado da Efí (?=venc)/, 'Certificado da conta de cobrança '],
  [
    /^Gere um novo certificado na Efí[^]*$/,
    'Um administrador precisa renovar o certificado pelo computador para manter saldo e extrato.',
  ],
  [/ no SEEU$/, ''],
  [/ tramita no SEEU, que não tem consulta automática, então/, ' não tem consulta automática, então'],
];

/** Título ou texto de uma notificação pronto para a tela: números de processo pontuados e sem nomes de sistemas. */
export function alertText(text: string): string {
  const neutral = NEUTRAL.reduce((current, [pattern, words]) => current.replace(pattern, words), text);
  return neutral.replace(/\b\d{20}\b/g, formatCnj);
}

/** Começo do texto, para a linha da lista: um andamento inteiro pesa na medição e não aparece. */
const PREVIEW = 400;
export function alertPreview(body: string | null): string {
  const text = alertText((body ?? '').trim());
  return text.length > PREVIEW ? `${text.slice(0, PREVIEW)}…` : text;
}

/** Vínculo da notificação: o registro, o número e o nome do processo, sem repetir. */
export function alertContext({ contextLabel, matter }: Pick<AlertRow, 'contextLabel' | 'matter'>): string {
  const parts = [contextLabel === matter?.title ? null : contextLabel, matter?.cnjNumber, matter?.title]
    .filter((part): part is string => !!part?.trim())
    .map((part) => alertText(part.trim()));
  return [...new Set(parts)].join(' · ');
}

/** Grupos seguidos de Hoje, Ontem e Anteriores, na ordem em que as notificações vêm (das mais novas às mais antigas). */
export function groupByDay(rows: AlertRow[], now: number): ListSection<AlertRow>[] {
  const groups: ListSection<AlertRow>[] = [];
  for (const row of rows) {
    const day = alertDay(row.createdAt, now);
    const last = groups.at(-1);
    if (last?.title === DAY_LABEL[day]) last.data.push(row);
    else groups.push({ key: `${day}-${groups.length}`, title: DAY_LABEL[day], data: [row] });
  }
  return groups;
}
