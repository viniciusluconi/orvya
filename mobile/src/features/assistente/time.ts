import { dayMonthLabel, longDateLabel } from '@/lib/calendar';
import { addDaysIso, splitDateTime, time } from '@/lib/format';
import type { Chat } from './types';

/** "8 s", "1 min 05 s". */
export function elapsed(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  return `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, '0')} s`;
}

/** Dia, no fuso do escritório, de um instante do servidor. */
export const dayOf = (instant: string | null) => splitDateTime(instant).date;

/** Separador de dia entre as mensagens: "Hoje", "Ontem", "8 de dezembro" (com o ano, se for de outro). */
export function dayLabel(day: string, today: string): string {
  if (day === today) return 'Hoje';
  if (day === addDaysIso(today, -1)) return 'Ontem';
  return day.slice(0, 4) === today.slice(0, 4) ? dayMonthLabel(day) : longDateLabel(day);
}

const lastAt = (chat: Chat) => chat.lastMessageAt ?? chat.createdAt;

/** Quando foi a última mensagem, na linha da conversa: a hora, se foi hoje, ou o dia. */
export function chatWhen(chat: Chat, today: string): string {
  const at = lastAt(chat);
  const day = dayOf(at);
  if (!day) return '';
  return day === today ? time(at) : dayLabel(day, today);
}

/** Conversas por época, com as fixadas primeiro. O servidor já as manda nesta ordem. */
export function groupChats(chats: Chat[], today: string) {
  const groupOf = (chat: Chat) => {
    const day = dayOf(lastAt(chat));
    if (chat.pinned) return 'Fixadas';
    if (day >= today) return 'Hoje';
    if (day >= addDaysIso(today, -1)) return 'Ontem';
    if (day >= addDaysIso(today, -7)) return 'Últimos 7 dias';
    return day >= addDaysIso(today, -30) ? 'Últimos 30 dias' : 'Mais antigas';
  };
  const groups: { key: string; title: string; data: Chat[] }[] = [];
  for (const chat of chats) {
    const title = groupOf(chat);
    const group = groups.find((other) => other.title === title);
    if (group) group.data.push(chat);
    else groups.push({ key: title, title, data: [chat] });
  }
  return groups;
}
