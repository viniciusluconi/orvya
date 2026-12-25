import * as Notifications from 'expo-notifications';
import { AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { api } from '@/lib/api';
import { session } from '@/lib/session';
import { storage } from '@/lib/storage';
import { alertContext, alertText } from './presentation';
import type { PushTarget } from './pushRules';
import type { AlertRow } from './types';

/**
 * Avisos no Android, com o app aberto, em segundo plano ou fechado: o servidor manda só a identificação do aviso, e aqui o
 * app busca o texto e monta a notificação. Este arquivo é carregado na partida (src/android/entry.ts), antes de qualquer tela.
 */
export const TASK = 'orvya-avisos';
/** Aparece para a pessoa nas configurações do Android. */
export const CHANNEL = 'avisos';
/** De quem são os avisos deste aparelho: o mesmo lugar em que `push.ts` guarda. */
const OWNER = 'avisos-de';

const TITLE_MAX = 120;
const BODY_MAX = 180;
/** O sistema dá poucos segundos a um app fechado. */
const TIMEOUT = 8_000;

const text = (value: unknown) => (typeof value === 'string' && value ? value : null);
const cut = (value: string, max: number) => {
  const line = value.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

export const prepareNotices = () =>
  Notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Avisos do escritório',
    description: 'Prazos, audiências, publicações e andamentos.',
    importance: AndroidImportance.HIGH,
    // Na tela bloqueada, vale a escolha da pessoa sobre conteúdo sigiloso.
    lockscreenVisibility: AndroidNotificationVisibility.PRIVATE,
  });

/** O que uma notificação abre: os dados que o app pôs nela. */
export function readNotice(data: unknown): PushTarget | null {
  const { alertId, tenantId, link } = (data ?? {}) as Record<string, unknown>;
  const [alert, office] = [text(alertId), text(tenantId)];
  return alert && office ? { alertId: alert, tenantId: office, link: text(link) } : null;
}

/** O texto do aviso. Sem internet ou num aviso de outro escritório, a notificação chama para o app sem dizer do que se trata. */
async function describe(
  alertId: string,
): Promise<{ title: string; body: string | null; link: string | null }> {
  if (!session.id()) await session.restore();
  if (session.id()) {
    try {
      const alert = await api.get<AlertRow>(`/alerts/${alertId}`, undefined, { timeout: TIMEOUT });
      const about = alert.category === 'MOVEMENT' && alert.matter ? alertContext(alert) : null;
      const body = about ?? alertText(alert.body ?? '');
      return {
        title: cut(alertText(alert.title), TITLE_MAX),
        body: cut(body, BODY_MAX) || null,
        link: alert.link,
      };
    } catch {
      // Segue com o texto geral.
    }
  }
  return { title: 'Novo aviso do escritório', body: 'Toque para abrir no Orvya.', link: null };
}

/** Monta a notificação de uma mensagem do servidor. A de quem usou o aparelho antes não aparece. */
export async function presentNotice(data: unknown): Promise<void> {
  const target = readNotice(data);
  const owner = storage.get<string>(OWNER);
  if (!target || !owner || owner !== (data as { userId?: unknown }).userId) return;
  const { title, body, link } = await describe(target.alertId);
  // A pessoa pode ter saído da conta enquanto o texto vinha.
  if (storage.get<string>(OWNER) !== owner) return;
  await prepareNotices();
  await Notifications.scheduleNotificationAsync({
    identifier: target.alertId,
    content: { title, body, data: { ...target, link } },
    trigger: { channelId: CHANNEL },
  });
}

/** A mensagem do Firebase como o sistema a entrega à tarefa: os dados vêm em `data`. O toque numa notificação não é uma. */
TaskManager.defineTask<{ data?: Record<string, unknown>; actionIdentifier?: string }>(
  TASK,
  async ({ data }) => {
    if (!data || data.actionIdentifier) return;
    await presentNotice(data.data).catch(() => undefined);
  },
);
