import { onlineManager, QueryClientProvider } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';
import { Permissions, type ActivityType, type OfficeAction } from '@orvya/shared';
import { api, ApiError, setApiHandlers } from './api';
import { biometricLock } from './biometrics';
import { isStale } from './errors';
import { clearOpenedFiles } from './files';
import { setTimeZone } from './format';
import type { Feature, Me } from './me';
import { createQueryClient } from './query';
import { identityOf, session } from './session';

/**
 * Situação do acesso:
 * - `loading`: conferindo a sessão guardada;
 * - `signedOut`: sem sessão (`expired` quando ela terminou sozinha, para o aviso na tela de entrada);
 * - `unavailable`: há sessão, mas o servidor não respondeu; falta de internet nunca derruba o acesso;
 * - `signedIn`: pessoa e escritório carregados.
 */
export type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut'; expired: boolean }
  | { status: 'unavailable'; error: unknown }
  | { status: 'signedIn'; me: Me };

/**
 * O que a pessoa pode ver em cada situação: a abertura, a entrada, o app ou a tela de acesso restrito (escritório
 * suspenso para quem não administra, conta sem escritório e conta do Portal do Cliente, que é só do navegador).
 */
export function viewOf(state: AuthState): 'opening' | 'signedOut' | 'app' | 'restricted' {
  if (state.status === 'signedOut') return 'signedOut';
  if (state.status !== 'signedIn') return 'opening';
  const { me } = state;
  if (me.sessionKind === 'PORTAL' || !me.tenant) return 'restricted';
  return me.tenant.readOnly && !me.impersonation && !me.membership?.isAdmin ? 'restricted' : 'app';
}

interface AuthActions {
  /** Executa uma entrada (senha, Apple ou Google) e carrega a pessoa. `false` quando ela desistiu. */
  signIn: (enter: () => Promise<boolean | void>) => Promise<boolean>;
  signOut: () => Promise<void>;
  /** Encerra só neste aparelho, quando o servidor não responde ou a conta deixou de existir. */
  forget: () => Promise<void>;
  switchOffice: (tenantId: string) => Promise<void>;
  /** Recarrega a pessoa e o escritório. */
  refresh: () => Promise<void>;
  retry: () => void;
  /** Bloqueio por Face ID ou Touch ID em vigor. */
  locked: boolean;
  unlock: () => void;
}

const StateContext = createContext<AuthState | null>(null);
const ActionsContext = createContext<AuthActions | null>(null);

const FRESH_FOR = 60_000;
/** Tempo fora do app até pedir o rosto ou a digital de novo. */
const LOCK_AFTER = 60_000;
/** Quanto a saída espera por `leaving`, em milissegundos. */
const LEAVING_LIMIT = 3_000;

/** Quem precisa agir no fim da sessão, sem depender da tela aberta (ex.: os avisos deste iPhone). */
export interface SessionWatcher {
  /** Antes de sair, com a sessão ainda aberta. A saída não espera mais de 3 s nem para se isto falhar. */
  leaving?: () => Promise<unknown>;
  /** Depois do fim, por qualquer motivo: saída, sessão vencida (`expired`) ou conta excluída. */
  ended?: (expired: boolean) => void;
}

const watchers = new Set<SessionWatcher>();

export function watchSession(watcher: SessionWatcher): () => void {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

function announceLeaving(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, LEAVING_LIMIT);
    void Promise.allSettled([...watchers].map((watcher) => watcher.leaving?.())).then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const [locked, setLocked] = useState(false);
  const loadedAt = useRef(0);
  const status = useRef<AuthState['status']>('loading');

  const update = useCallback((next: AuthState) => {
    status.current = next.status;
    setState(next);
  }, []);

  const end = useCallback(
    async (expired: boolean) => {
      await session.clear();
      watchers.forEach((watcher) => watcher.ended?.(expired));
      setLocked(false);
      update({ status: 'signedOut', expired });
    },
    [update],
  );

  /** Busca a pessoa e o escritório da sessão. Uma resposta de antes de uma saída ou de outra entrada é descartada. */
  const fetchMe = useCallback(async () => {
    const generation = session.generation();
    const me = await api.get<Me>('/auth/me');
    if (generation !== session.generation()) return;
    session.setContext(me);
    setTimeZone(me.preferences?.timezone);
    loadedAt.current = Date.now();
    update({ status: 'signedIn', me });
  }, [update]);

  /** Só um 401 encerra o acesso; qualquer outra falha mantém o que havia. */
  const load = useCallback(async () => {
    try {
      await fetchMe();
    } catch (error) {
      if (isStale(error)) return;
      if (error instanceof ApiError && error.status === 401) await end(true);
      else if (status.current !== 'signedIn') update({ status: 'unavailable', error });
    }
  }, [end, fetchMe, update]);

  /** Com sessão guardada no aparelho, pede o rosto ou a digital e confere no servidor; sem ela, vai para a entrada. */
  useEffect(() => {
    void session.restore().then((stored) => {
      if (!stored) {
        update({ status: 'signedOut', expired: false });
        return;
      }
      setLocked(biometricLock.enabled());
      void load();
    });
  }, [load, update]);

  useEffect(() => {
    setApiHandlers({
      unauthenticated: () => {
        if (status.current === 'signedIn') void end(true);
      },
      contextChanged: () => void load(),
    });
  }, [end, load]);

  useEffect(() => {
    let leftAt = 0;
    // Quem ficou sem resposta do servidor na abertura não precisa tocar em "Tentar novamente".
    const recover = () => {
      if (status.current === 'unavailable') void load();
    };
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') leftAt = Date.now();
      if (next !== 'active') return;
      const signedOut = status.current === 'signedOut';
      if (leftAt && !signedOut && biometricLock.enabled() && Date.now() - leftAt > LOCK_AFTER)
        setLocked(true);
      leftAt = 0;
      recover();
      if (status.current === 'signedIn' && Date.now() - loadedAt.current > FRESH_FOR) void load();
    });
    const stopWatching = onlineManager.subscribe((online) => {
      if (online) recover();
    });
    return () => {
      subscription.remove();
      stopWatching();
    };
  }, [load]);

  const actions = useMemo<AuthActions>(
    () => ({
      locked,
      unlock: () => setLocked(false),
      // Vale a sessão em uso, e não a guardada: a de quem não quis manter o acesso só existe na memória.
      retry: () => {
        update({ status: 'loading' });
        void load();
      },
      refresh: load,
      signIn: async (enter) => {
        if ((await enter()) === false) return false;
        // Quem acabou de provar a identidade não precisa do Face ID em seguida.
        setLocked(false);
        await load();
        return true;
      },
      signOut: async () => {
        await announceLeaving();
        await api.post('/auth/logout');
        await end(false);
      },
      forget: () => end(false),
      switchOffice: async (tenantId) => {
        await api.post('/auth/switch-tenant', { tenantId });
        await fetchMe();
      },
    }),
    [end, fetchMe, load, locked, update],
  );

  return (
    <ActionsContext.Provider value={actions}>
      <StateContext.Provider value={state}>
        <SessionQueries identity={state.status === 'signedIn' ? identityOf(state.me) : 'sem-sessao'}>
          {children}
        </SessionQueries>
      </StateContext.Provider>
    </ActionsContext.Provider>
  );
}

/** Um conjunto de consultas por pessoa e escritório: dados de um escritório nunca aparecem em outro. */
function SessionQueries({ identity, children }: { identity: string; children: ReactNode }) {
  // A identidade é a chave do conjunto: mudou, começa outro do zero.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const client = useMemo(() => createQueryClient(), [identity]);
  useEffect(() => {
    // Arquivos abertos não ficam no aparelho: saem ao abrir o app, ao sair e ao trocar de escritório.
    clearOpenedFiles();
    return () => client.clear();
  }, [client]);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

export function useAuthState(): AuthState {
  const state = useContext(StateContext);
  if (!state) throw new Error('useAuthState fora do AuthProvider');
  return state;
}

export function useAuth(): AuthActions {
  const actions = useContext(ActionsContext);
  if (!actions) throw new Error('useAuth fora do AuthProvider');
  return actions;
}

/** Pessoa e escritório da sessão. Só nas telas de dentro do app. */
export function useMe(): Me {
  const state = useAuthState();
  if (state.status !== 'signedIn') throw new Error('useMe sem sessão');
  return state.me;
}

/** Permissões do vínculo e recursos do escritório: as mesmas regras do web (packages/shared/src/permissions.ts). */
export function usePerms() {
  const me = useMe();
  return useMemo(() => {
    const member = me.membership;
    return {
      member,
      can: (action: OfficeAction) =>
        !!member &&
        Permissions.can(member, action) &&
        (action !== 'honoraries.access' || me.features.billing !== false),
      canCreateActivity: (type: ActivityType) => !!member && Permissions.canCreateActivity(member, type),
      /** Escritório só para consulta: nenhuma tela oferece criar, editar ou excluir. */
      readOnly: !!me.tenant?.readOnly || me.impersonation?.mode === 'READ_ONLY',
      feature: (key: Feature) =>
        key === 'odsign' ? me.features.odsign === true : me.features[key] !== false,
    };
  }, [me]);
}

export type Perms = ReturnType<typeof usePerms>;
