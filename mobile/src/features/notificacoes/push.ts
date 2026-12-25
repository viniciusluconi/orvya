import * as Application from 'expo-application';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState, Linking } from 'react-native';
import { api } from '@/lib/api';
import { useMe, watchSession } from '@/lib/auth';
import { storage } from '@/lib/storage';
import { iphone } from './iphone';
import { nextBadge } from './pushRules';
import { useAlertCounts } from './useUnreadCount';

export interface PushPermission {
  /** `unavailable`: aparelho que não recebe avisos (o simulador, no desenvolvimento). */
  status: 'granted' | 'denied' | 'undetermined' | 'unavailable' | 'loading';
  /** Pede a permissão do iPhone; quem já recusou vai para os Ajustes. */
  request: () => Promise<void>;
}

const UNKNOWN: PushPermission['status'] = iphone.supported ? 'loading' : 'unavailable';
// A situação é uma só para o app: o Perfil, as Notificações e o registro do aparelho olham para ela.
let status: PushPermission['status'] = UNKNOWN;
const listeners = new Set<() => void>();

function update(next: PushPermission['status']) {
  if (next === status) return;
  status = next;
  listeners.forEach((listener) => listener());
}

const check = () => iphone.permission().then(update, () => update('unavailable'));

let returning: { remove: () => void } | null = null;
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (iphone.supported && !returning) {
    void check();
    // A pessoa pode mudar a permissão nos Ajustes e voltar.
    returning = AppState.addEventListener('change', (state) => {
      if (state === 'active') void check();
    });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    returning?.remove();
    returning = null;
    // Sem ninguém olhando (a sessão terminou), a permissão pode mudar: a próxima entrada confere de novo.
    status = UNKNOWN;
  };
}

async function request() {
  if (status === 'denied') await Linking.openSettings();
  else if (status === 'undetermined') update(await iphone.ask());
}

/** Permissão dos avisos neste iPhone, para o Perfil e para as Notificações. */
export function usePushPermission(): PushPermission {
  const current = useSyncExternalStore(
    subscribe,
    () => status,
    () => status,
  );
  return { status: current, request };
}

/** De quem são os avisos que chegam a este iPhone. Fica guardado: um aviso pode ser tocado depois de a sessão terminar. */
const OWNER = 'avisos-de';
export const pushOwner = () => storage.get<string>(OWNER);
const ownedByOther = (userId: string) => (pushOwner() ?? userId) !== userId;

const APP_VERSION =
  `${Application.nativeApplicationVersion ?? ''} (${Application.nativeBuildVersion ?? ''})`.slice(0, 40);

/** Registro em vigor nesta sessão; o servidor liga o aparelho à sessão que o registrou. */
let registered: { userId: string; token: string } | null = null;
/** O servidor já tirou este aparelho, na saída. */
let removed = false;

async function register(userId: string, token: string) {
  if (registered?.userId === userId && registered.token === token) return;
  const mine = { userId, token };
  registered = mine;
  removed = false;
  try {
    await api.post('/me/devices', {
      token,
      environment: await iphone.environment(),
      platform: iphone.platform,
      appVersion: APP_VERSION,
    });
    storage.set(OWNER, userId);
  } catch {
    // Avisos são conveniência: sem internet, o registro é refeito quando o app voltar à frente.
    if (registered === mine) registered = null;
  }
}

watchSession({
  leaving: async () => {
    if (!registered) return;
    await api.del(iphone.addressOf(registered.token), undefined, { timeout: 3_000 });
    // Sem registro em vigor, a sessão que continuar aberta (a saída falhou) registra o aparelho de novo.
    registered = null;
    removed = true;
  },
  ended: (expired) => {
    void iphone.badge(() => 0);
    void iphone.dismissAll();
    // Sessão vencida: os avisos continuam chegando, e a pessoa entra de novo ao tocar em um. Na saída, eles param aqui
    // mesmo quando o servidor não pôde ser avisado.
    if (!expired) {
      if (!removed && pushOwner()) void iphone.unregister();
      storage.remove(OWNER);
    }
    registered = null;
    removed = false;
  },
});

/** Mantém este iPhone registrado no servidor enquanto há permissão e sessão. */
export function usePushDevice() {
  const me = useMe();
  const { status: permission } = usePushPermission();
  const userId = me.user.id;
  // Quem acessa a conta de outra pessoa pelo suporte não recebe os avisos dela.
  const active = permission === 'granted' && !me.impersonation;
  useEffect(() => {
    if (!active) return;
    // A sessão de quem usou este iPhone antes venceu, e os avisos dela continuaram a chegar.
    if (ownedByOther(userId)) void iphone.dismissAll();
    const stop = iphone.onToken((token) => void register(userId, token));
    const renew = () => {
      if (!registered)
        iphone.token().then(
          (token) => register(userId, token),
          () => undefined,
        );
    };
    renew();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') renew();
    });
    return () => {
      stop();
      subscription.remove();
    };
  }, [active, userId]);
}

/** Número no ícone do app, a cada conferência das não lidas. */
export function useBadge() {
  const me = useMe();
  const { data, dataUpdatedAt } = useAlertCounts();
  const userId = me.user.id;
  const office = me.tenant?.id;
  const offices = me.memberships.length;
  const unread = data?.unread;
  const last = useRef<{ office: string | undefined; unread: number } | null>(null);
  useEffect(() => {
    if (unread === undefined) return;
    const previous = last.current?.office === office ? last.current?.unread : undefined;
    last.current = { office, unread };
    // O número que ficou de outra pessoa não entra na conta.
    const mine = !ownedByOther(userId);
    void iphone.badge((current) => nextBadge({ current: mine ? current : 0, previous, unread, offices }));
    if (!unread && offices <= 1) void iphone.dismissAll();
  }, [userId, office, offices, unread, dataUpdatedAt]);
}
