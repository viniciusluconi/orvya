import { AppState } from 'react-native';
import type { MovementHearingSuggestion } from '@orvya/shared';
import type { AlertRow } from '@/features/notificacoes/types';
import { NOW } from '../relogio';
import type { ServerAnswer, ServerRequest } from '../servidor';

/** Dados fictícios de Notificações e um iPhone de mentira, no lugar do expo-notifications. */

const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

export const alert = (id: string, changes: Partial<AlertRow> = {}): AlertRow => ({
  id,
  category: 'TASK',
  important: false,
  title: `Aviso ${id}`,
  body: null,
  link: '/app/workspace',
  readAt: null,
  createdAt: minutesAgo(5),
  ...changes,
});

export const matter = {
  id: 'p-souza',
  title: 'Souza x Banco Exemplo',
  cnjNumber: '00012345620268260001',
};

export const deadline = alert('a-prazo', {
  category: 'CALENDAR',
  important: true,
  title: 'Prazo se aproximando: Contestação',
  body: 'Prazo em 23/12/2026.',
  link: '/app/calendar?activity=t-contestacao',
  contextLabel: 'Contestação',
  matter,
});

export const movement = alert('a-andamento', {
  category: 'MOVEMENT',
  title: 'Novo andamento recebido',
  body: 'Conclusos para decisão.',
  link: '/app/matters/p-souza?tab=events&movementId=v-1',
  readAt: minutesAgo(1),
  createdAt: minutesAgo(9),
  matter,
});

export const discontinued = alert('a-geral', {
  category: 'OTHER',
  title: 'Recursos descontinuados: peça a exportação dos registros até 20/01/2027',
  body: 'Os registros do escritório estão preservados até 20/01/2027.',
  link: null,
  createdAt: minutesAgo(12),
});

export const certificate = alert('a-conta', {
  category: 'FINANCIAL',
  title: 'Certificado da Efí vencido: Conta principal',
  link: '/app/financial/accounts/c1/charge-provider',
  createdAt: minutesAgo(20),
});

export const suggestion = (changes: Partial<MovementHearingSuggestion> = {}): MovementHearingSuggestion => ({
  event: 'SCHEDULED',
  action: 'CREATE',
  title: 'Audiência de conciliação',
  date: '2027-01-14',
  time: '14:00',
  previousDate: null,
  modality: 'VIRTUAL',
  location: null,
  meetingUrl: 'https://sala.exemplo.com.br/123',
  rule: 'SCHEDULED/AGENDADA_PARA',
  confidence: 0.9,
  movementId: 'v-aud',
  excerpt: 'Audiência de conciliação designada para 14/01/2027 às 14:00.',
  activities: [],
  canApply: true,
  feedback: null,
  ...changes,
});

export const hearingAlert = (suggestions: MovementHearingSuggestion[]) =>
  alert('a-audiencia', {
    category: 'MOVEMENT',
    important: true,
    title: 'Novo andamento recebido',
    body: 'Audiência de conciliação designada.',
    link: '/app/matters/p-souza?tab=events&movementId=v-aud',
    matter,
    hearingSuggestions: suggestions,
  });

/** Caixa de entrada que filtra, divide em páginas e muda como a do servidor. */
export function inbox(initial: AlertRow[]) {
  let rows = initial;
  const change = (test: (row: AlertRow) => boolean, changes: Partial<AlertRow>) => {
    rows = rows.map((row) => (test(row) ? { ...row, ...changes } : row));
    return {};
  };
  const inScope = (body: unknown) => (row: AlertRow) => {
    const { important, category } = (body ?? {}) as { important?: boolean; category?: string };
    return (!important || row.important) && (!category || row.category === category);
  };
  const today = () => new Date().toISOString();
  const answers: Record<string, ServerAnswer> = {
    'GET /alerts': ({ query }: ServerRequest) => {
      const found = rows.filter(
        (row) =>
          inScope({ important: query.get('important') === 'true', category: query.get('category') })(row) &&
          (query.get('unread') !== 'true' || !row.readAt) &&
          (query.get('read') !== 'true' || !!row.readAt),
      );
      const start = Number(query.get('cursor') ?? 0);
      const end = start + Number(query.get('limit'));
      return {
        items: found.slice(start, end),
        nextCursor: found.length > end ? String(end) : null,
        total: found.length,
      };
    },
    'GET /alerts/counts': () => {
      const unread = rows.filter((row) => !row.readAt);
      const byCategory: Record<string, number> = {};
      for (const { category } of unread) byCategory[category] = (byCategory[category] ?? 0) + 1;
      return { unread: unread.length, important: unread.filter((row) => row.important).length, byCategory };
    },
    'POST /alerts/:id/read': (_: ServerRequest, [id]: string[]) =>
      change((row) => row.id === id, { readAt: today() }),
    'POST /alerts/:id/unread': (_: ServerRequest, [id]: string[]) =>
      change((row) => row.id === id, { readAt: null }),
    'PATCH /alerts/:id/important': ({ body }: ServerRequest, [id]: string[]) =>
      change((row) => row.id === id, body as { important: boolean }),
    'POST /alerts/read-all': ({ body }: ServerRequest) => change(inScope(body), { readAt: today() }),
    'POST /alerts/unread-all': ({ body }: ServerRequest) => change(inScope(body), { readAt: null }),
  };
  return {
    answers,
    /** Chega uma notificação enquanto a tela está aberta. */
    receive: (row: AlertRow) => void (rows = [row, ...rows]),
  };
}

/** Conteúdo de um aviso como o servidor manda: os campos do Orvya ficam ao lado de `aps`. */
export const pushPayload = (changes: Record<string, unknown> = {}) => ({
  aps: { alert: { title: 'Prazo se aproximando', body: 'Contestação' }, sound: 'default', badge: 3 },
  alertId: 'a-prazo',
  tenantId: 't-silva',
  link: '/app/calendar?activity=t-contestacao',
  movementMatterId: null,
  ...changes,
});

/** Controla a ida do app para o segundo plano e a volta. `jest.restoreAllMocks()` desfaz. */
export function followAppState(): (state: 'active' | 'inactive' | 'background') => void {
  const listeners = new Set<(state: never) => void>();
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    listeners.add(listener as (state: never) => void);
    return { remove: () => listeners.delete(listener as (state: never) => void) } as never;
  });
  return (state) => listeners.forEach((listener) => listener(state as never));
}

type Payload = ReturnType<typeof pushPayload>;

/** Aviso no formato que o expo-notifications entrega: `content.data` vem vazio, e o conteúdo todo em `payload`. */
export const pushNotification = (payload: Payload | Record<string, unknown>) =>
  ({
    date: Date.now(),
    request: {
      identifier: String((payload as Payload).alertId ?? 'aviso'),
      content: { title: 'Aviso', body: null, data: null },
      trigger: { type: 'push', payload },
    },
  }) as never;

const TOKEN = 'ab12cd34'.repeat(8);
const taps = new Set<(response: unknown) => void>();
const tokens = new Set<(token: { type: string; data: string }) => void>();
let handler: { handleNotification: (notification: never) => Promise<Record<string, boolean>> } | null = null;
let last: { notification: never } | null = null;

export const phone = {
  permission: 'granted' as 'granted' | 'denied' | 'undetermined',
  /** O que a pessoa responde à pergunta do sistema. */
  answer: 'granted' as 'granted' | 'denied',
  token: TOKEN,
  badge: 0,
  /** Avisos na Central de Notificações, pelo id. */
  delivered: [] as string[],
  registered: true,

  /** Toca num aviso, com o app aberto ou fechado. */
  tap(payload: Payload) {
    last = { notification: pushNotification(payload) };
    taps.forEach((listener) => listener(last));
  },
  /** Chega um aviso com o app aberto; devolve como ele aparece. */
  receive: (payload: Payload) => handler?.handleNotification(pushNotification(payload)),
  /** A Apple troca o endereço do aparelho. */
  renew(token: string) {
    phone.token = token;
    tokens.forEach((listener) => listener({ type: 'ios', data: token }));
  },
  reset() {
    Object.assign(phone, {
      permission: 'granted',
      answer: 'granted',
      token: TOKEN,
      badge: 0,
      delivered: [],
      registered: true,
    });
    taps.clear();
    tokens.clear();
    handler = null;
    last = null;
  },
};

const status = () => ({ status: phone.permission, granted: phone.permission === 'granted' });

/** Para `jest.mock('expo-notifications', …)`. */
export const expoNotifications = {
  getPermissionsAsync: async () => status(),
  requestPermissionsAsync: async () => {
    phone.permission = phone.answer;
    return status();
  },
  getDevicePushTokenAsync: async () => {
    phone.registered = true;
    tokens.forEach((listener) => listener({ type: 'ios', data: phone.token }));
    return { type: 'ios', data: phone.token };
  },
  unregisterForNotificationsAsync: async () => void (phone.registered = false),
  addPushTokenListener: (listener: (token: { type: string; data: string }) => void) => {
    tokens.add(listener);
    return { remove: () => tokens.delete(listener) };
  },
  addNotificationResponseReceivedListener: (listener: (response: unknown) => void) => {
    taps.add(listener);
    return { remove: () => taps.delete(listener) };
  },
  getLastNotificationResponse: () => last,
  clearLastNotificationResponse: () => void (last = null),
  setNotificationHandler: (next: typeof handler) => void (handler = next),
  getBadgeCountAsync: async () => phone.badge,
  setBadgeCountAsync: async (count: number) => void (phone.badge = count),
  dismissNotificationAsync: async (id: string) =>
    void (phone.delivered = phone.delivered.filter((item) => item !== id)),
  dismissAllNotificationsAsync: async () => void (phone.delivered = []),
};
