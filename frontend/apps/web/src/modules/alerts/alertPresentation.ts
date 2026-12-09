import { formatCnj } from '@orvya/shared';
import { date, time } from '@/lib/format';
import type { AlertRow } from './types';

export type AlertDay = 'TODAY' | 'YESTERDAY' | 'OLDER';

/** Grupos de data do painel do sino. */
export const ALERT_DAY_LABEL: Record<AlertDay, string> = {
  TODAY: 'Hoje',
  YESTERDAY: 'Ontem',
  OLDER: 'Anteriores',
};

/** Dia da notificação no fuso do usuário: hoje, ontem ou antes. */
export function alertDay(at: string, now: number = Date.now()): AlertDay {
  const day = date(at);
  if (day === date(new Date(now))) return 'TODAY';
  return day === date(new Date(now - 86_400_000)) ? 'YESTERDAY' : 'OLDER';
}

/**
 * Hora curta das notificações no painel do sino, ao lado do título e abaixo do grupo de data: "agora" e "12 min" na
 * primeira hora; depois, o horário (10:21) de hoje e de ontem e a data das anteriores (13/11 no ano corrente, 13/11/2025
 * nos outros). A data e a hora completas ficam na dica.
 */
export function alertTime(at: string, now: number = Date.now()): string {
  const minutes = Math.floor((now - new Date(at).getTime()) / 60_000);
  if (minutes < 1) return 'agora';
  if (minutes < 60) return `${minutes} min`;
  if (alertDay(at, now) !== 'OLDER') return time(at);
  const day = date(at);
  return day.slice(6) === date(new Date(now)).slice(6) ? day.slice(0, 5) : day;
}

/** Também formata números antigos embutidos no título ou no corpo da notificação. */
export function formatAlertText(text: string): string {
  return text.replace(/\b\d{20}\b/g, formatCnj);
}

export function alertContextLabel(alert: Pick<AlertRow, 'matter' | 'contextLabel'>): string | null {
  const matter = alert.matter;
  const parts = [
    alert.contextLabel === matter?.title ? null : alert.contextLabel,
    matter?.cnjNumber,
    matter?.title,
  ]
    .filter((part): part is string => !!part?.trim())
    .map((part) => formatAlertText(part.trim()));
  return [...new Set(parts)].join(' · ') || null;
}
