/** Somente identidade de contexto em memória; nunca armazena cookie, formulário ou documento. */
export type SessionIdentity = {
  user: { id: string };
  tenant: { id: string } | null;
  sessionKind: string;
  impersonation: { mode: string } | null;
};
const listeners = new Set<() => void>();
let accepted: string | null = null;
let reason: 'changed' | 'expired' | null = null;
let generation = 0;
let transitionApproved = false;
let transitions = 0;
let switching: Promise<void> | null = null;
const key = 'orvya:session-context-change';
export const identityOf = (me: SessionIdentity) =>
  JSON.stringify([me.user.id, me.tenant?.id ?? null, me.sessionKind, me.impersonation?.mode ?? null]);
/** Marca curta da identidade para as outras abas saberem se é a mesma, sem guardar os identificadores. */
const fingerprint = (identity: string | null) => {
  let hash = 0x811c9dc5;
  for (const char of identity ?? '') hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
  return (hash >>> 0).toString(36);
};
export const sessionContext = {
  identity: () => accepted,
  approveTransition: () => {
    transitionApproved = true;
    transitions++;
  },
  transitionApproved: () => transitionApproved,
  /** Quantas trocas de sessão esta aba já aprovou: o 401 de uma requisição anterior à última fala da sessão antiga. */
  transitions: () => transitions,
  /** Troca de sessão em andamento no servidor, ou null. Termina com sucesso ou com falha, sem rejeitar. */
  switching: () => switching,
  /** Marca o início da troca; a função devolvida marca o fim. */
  beginSwitch() {
    let finish!: () => void;
    const current = new Promise<void>((resolve) => {
      finish = resolve;
    });
    switching = current;
    return () => {
      if (switching === current) switching = null;
      finish();
    };
  },
  generation: () => generation,
  snapshot: () => reason,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  block(next: 'changed' | 'expired') {
    reason = next;
    generation++;
    listeners.forEach((fn) => fn());
  },
  accept(me: SessionIdentity | null, broadcast = false) {
    const next = me ? identityOf(me) : null;
    if (accepted !== next || reason) generation++;
    accepted = next;
    reason = null;
    transitionApproved = false;
    listeners.forEach((fn) => fn());
    if (broadcast) {
      try {
        localStorage.setItem(key, `${fingerprint(next)}:${Date.now()}:${Math.random()}`);
      } catch {
        /* A conferência no servidor continua ativa. */
      }
    }
  },
  listen(onChange: () => void) {
    const changed = (event: StorageEvent) => {
      if (event.key !== key) return;
      // Outra aba aberta na mesma conta e no mesmo escritório: bloquear aqui descartaria o que está em curso.
      const same = accepted !== null && event.newValue?.split(':')[0] === fingerprint(accepted);
      if (same && !reason) return;
      if (!same) sessionContext.block('changed');
      onChange();
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  },
};
