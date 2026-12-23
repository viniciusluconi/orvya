import type { Notification } from 'expo-notifications';
import type { Me } from '@/lib/me';

/** O que um aviso do iPhone abre (PushService::payload no servidor). */
export interface PushTarget {
  alertId: string;
  /** Escritório do aviso, que pode não ser o que está aberto. */
  tenantId: string;
  link: string | null;
}

const text = (value: unknown) => (typeof value === 'string' && value ? value : null);

/**
 * Lê o conteúdo de um aviso. O servidor escreve os campos na raiz, ao lado de `aps`; o expo-notifications só passa para
 * `content.data` a chave `body`, então aqui vale o `payload` original.
 */
export function readPush(notification: Pick<Notification, 'request'>): PushTarget | null {
  const { trigger } = notification.request;
  const payload = trigger && 'payload' in trigger ? trigger.payload : null;
  const alertId = text(payload?.alertId);
  const tenantId = text(payload?.tenantId);
  if (!alertId || !tenantId) return null;
  const matter = text(payload?.movementMatterId);
  return {
    alertId,
    tenantId,
    link: text(payload?.link) ?? (matter ? `/app/matters/${encodeURIComponent(matter)}?tab=events` : null),
  };
}

type TapPlan =
  /** Abre o registro no escritório atual. */
  | 'open'
  /** O aviso é de outro escritório da pessoa: troca antes de abrir. */
  | 'switch'
  /** A pessoa não participa mais do escritório do aviso: mostra só a lista. */
  | 'list'
  /** Aviso de quem usou este iPhone antes. */
  | 'ignore';

/** O que fazer com um aviso tocado. `owner` é a pessoa que recebia avisos neste iPhone quando ele chegou. */
export function planTap(target: PushTarget, me: Me, owner: string | undefined): TapPlan {
  if (owner && owner !== me.user.id) return 'ignore';
  if (target.tenantId === me.tenant?.id) return 'open';
  return me.memberships.some((office) => office.tenantId === target.tenantId) ? 'switch' : 'list';
}

/**
 * Número do ícone. O servidor manda a soma de todos os escritórios em cada aviso; o app só conhece as não lidas do que
 * está aberto. Com um escritório, os dois números são o mesmo; com mais de um, desconta o que foi lido aqui.
 */
export function nextBadge({
  current,
  previous,
  unread,
  offices,
}: {
  current: number;
  /** Não lidas deste escritório na conferência anterior. */
  previous: number | undefined;
  unread: number;
  offices: number;
}): number {
  if (offices <= 1) return unread;
  const read = previous === undefined ? 0 : Math.max(0, previous - unread);
  return Math.max(unread, current - read);
}
