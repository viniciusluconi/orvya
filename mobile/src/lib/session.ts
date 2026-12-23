import { secureStore } from './secure-store';
import { storage } from './storage';

/**
 * Sessão em uso. O identificador (cookie `orvya_sid` do servidor) fica no Keychain quando a pessoa escolhe manter o
 * acesso no aparelho; sem isso, só na memória, até o app fechar.
 */
const KEY = 'sessao';
const INSTALLED = 'instalado';

/** Quem está usando o app, no formato que o servidor confere em cada pedido (`X-Orvya-Context`). */
export interface SessionIdentity {
  user: { id: string };
  tenant: { id: string } | null;
  sessionKind: string;
  impersonation: { mode: string } | null;
}

export const identityOf = (me: SessionIdentity) =>
  JSON.stringify([me.user.id, me.tenant?.id ?? null, me.sessionKind, me.impersonation?.mode ?? null]);

let sid: string | null = null;
let csrf: string | null = null;
let context: string | null = null;
let generation = 0;

export const session = {
  id: () => sid,
  csrf: () => csrf,
  setCsrf: (token: string | null) => {
    csrf = token;
  },
  context: () => context,
  /** Muda a cada entrada, saída ou troca de escritório: respostas de antes da troca são descartadas. */
  generation: () => generation,
  setContext(me: SessionIdentity | null) {
    const next = me ? identityOf(me) : null;
    if (next !== context) generation++;
    context = next;
  },

  /** Sessão guardada no aparelho, se houver. */
  async restore(): Promise<string | null> {
    // O Keychain sobrevive à desinstalação: numa instalação nova, o acesso antigo não volta sozinho.
    if (!storage.get<boolean>(INSTALLED)) {
      await secureStore.remove(KEY).catch(() => undefined);
      storage.set(INSTALLED, true);
      return null;
    }
    const stored = await secureStore.get(KEY).catch(() => null);
    sid = stored && /^[\w-]{20,200}$|^navegador$/.test(stored) ? stored : null;
    return sid;
  },

  async start(id: string, keep: boolean) {
    sid = id;
    context = null;
    generation++;
    // Se o Keychain recusar, a entrada vale até o app fechar. O acesso anterior nunca fica guardado no lugar deste.
    const kept =
      keep &&
      (await secureStore.set(KEY, id).then(
        () => true,
        () => false,
      ));
    if (!kept) await secureStore.remove(KEY).catch(() => undefined);
  },

  async clear() {
    sid = null;
    context = null;
    generation++;
    await secureStore.remove(KEY).catch(() => undefined);
  },
};
