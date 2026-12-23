import { CalendarTimeZone } from '@orvya/ui';
import { setTimeZone } from './format';
import { AuthCtx } from './authContext';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useContext, useEffect, useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import {
  Permissions,
  type ActivityType,
  type MemberCtx,
  type OfficeAction,
  type PlatformArea,
} from '@orvya/shared';
import { ErrorState, PageLoading } from '@orvya/ui';
import { api, ApiError } from './api';
import { Banner, Button, Modal, draftRegistry, useConfirm } from '@orvya/ui';
import { identityOf, sessionContext } from './sessionContext';
import { disableGoogleAutoSelect } from './googleIdentity';

export interface Me {
  sessionKind: 'APP' | 'PORTAL';
  user: {
    id: string;
    name: string;
    nickname: string | null;
    email: string;
    welcomeOabPending?: boolean;
    platformRole: 'NONE' | 'SUPPORT' | 'SUPER_ADMIN';
    platformAreas: PlatformArea[];
    isPrimarySuperAdmin: boolean;
    /** A CLI do servidor, ligada por pessoa em Configurações › Equipe (docs/modulos/cli.md). */
    cliAccess?: boolean;
    hasPhoto: boolean;
    /** Conta com senha própria (contas criadas só com o Google ou só com a Apple não têm). */
    hasPassword?: boolean;
    /** Celular só com dígitos (DDD + número) e a data da confirmação por SMS, anterior à remoção do SMS (11/2026). */
    phone?: string | null;
    phoneVerifiedAt?: string | null;
    google?: { email: string | null; linkedAt: string | null } | null;
    /** ID Apple ligado (no iPhone ou no web); o e-mail pode ser o privado do "Ocultar meu e-mail". */
    apple?: { email: string | null; linkedAt: string | null } | null;
  };
  /** Na sessão do Portal do Cliente, `status`, o teste e a assinatura vêm nulos (e `plan` também): o cliente não vê o plano do escritório. */
  tenant: {
    id: string;
    name: string;
    status: string | null;
    trialEndsAt: string | null;
    trialDaysLeft: number | null;
    readOnly: boolean;
    subscriptionStatus: string | null;
  } | null;
  membership: MemberCtx | null;
  memberships: { tenantId: string; tenantName: string; tenantStatus: string }[];
  impersonation: { by: string; mode: 'READ_WRITE' | 'READ_ONLY'; endsAt: string; reason?: string } | null;
  plan: {
    limits: {
      planCode: string | null;
      planName: string | null;
      features: Record<string, boolean>;
      maxUsers: number;
      monitoredLawsuits: number;
      publicationNames: number;
    };
    usage: {
      suspendedMonitorings?: number;
      users: number;
      monitoredLawsuits: number;
      publicationNames: number;
    };
  } | null;
  /** Chaves do servidor que ligam telas e recursos. */
  features: Record<string, boolean>;
  /** Versão do app exibida no rodapé (Super Admin › Visão geral). */
  appVersion?: string;
  /** Chat do suporte (widget do Libredesk), com o JWT do usuário quando o servidor tem o segredo da caixa; null sem a configuração. */
  supportChat?: { baseUrl: string; inboxId: string; userJwt: string | null } | null;
  preferences: {
    timezone: string;
    notificationPrefs: any;
    widgetsConfig: Record<string, boolean>;
    icalToken?: string;
  } | null;
}

export const ME_KEY = ['auth', 'me'];

/** Descarta dados e consultas em andamento do usuário/escritório anterior. */
export async function clearSessionData(qc: QueryClient) {
  const filters = {
    predicate: (query: { queryKey: readonly unknown[] }) =>
      query.queryKey.length !== ME_KEY.length ||
      !ME_KEY.every((part, index) => query.queryKey[index] === part),
  };
  await qc.cancelQueries(filters);
  qc.removeQueries(filters);
  qc.getMutationCache().clear();
}

const sessionScope = (me: Me | null | undefined) =>
  JSON.stringify([
    me?.user.id,
    me?.user.platformRole,
    me?.user.platformAreas,
    me?.user.isPrimarySuperAdmin,
    me?.user.cliAccess,
    me?.tenant?.id,
    me?.sessionKind,
    me?.membership,
    me?.impersonation,
  ]);

let verifiedSession: Me | null | undefined;

export function useMeQuery() {
  const qc = useQueryClient();
  return useQuery<Me | null>({
    queryKey: ME_KEY,
    queryFn: async ({ signal }) => {
      verifiedSession = undefined;
      try {
        const me = await api.get<Me>('/auth/me', undefined, { signal });
        const previous = qc.getQueryData<Me | null>(ME_KEY);
        if (
          previous &&
          identityOf(previous) !== identityOf(me) &&
          draftRegistry.snapshot() &&
          !sessionContext.transitionApproved()
        ) {
          sessionContext.block('changed');
          return previous;
        }
        const changed = sessionScope(previous) !== sessionScope(me);
        if (changed) {
          if (previous) sessionContext.block('changed');
          await clearSessionData(qc);
        }
        sessionExpired.clear();
        verifiedSession = me;
        return me;
      } catch (e) {
        if (
          e instanceof ApiError &&
          e.status === 401 &&
          draftRegistry.snapshot() &&
          !sessionContext.transitionApproved()
        ) {
          sessionContext.block('expired');
          return qc.getQueryData<Me | null>(ME_KEY) ?? null;
        }
        if (e instanceof ApiError && (e.status === 401 || e.code === 'INSTALL_REQUIRED')) {
          verifiedSession = null;
          return null;
        }
        throw e;
      }
    },
    staleTime: 60_000,
    refetchOnWindowFocus: 'always',
  });
}

/** Garante sessão: renderiza `fallback` sem usuário. */
export function AuthProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const qc = useQueryClient();
  const notice = useSyncExternalStore(sessionContext.subscribe, sessionContext.snapshot);
  const confirm = useConfirm();
  const { data, dataUpdatedAt, isLoading, isError, isFetching, refetch } = useMeQuery();
  // A identidade só avança quando a nova árvore foi confirmada pelo React. Assim, controles
  // antigos nunca enviam a identidade do escritório novo antes de serem desmontados.
  useLayoutEffect(() => {
    if (
      verifiedSession !== undefined &&
      data !== undefined &&
      sessionScope(data) === sessionScope(verifiedSession)
    )
      sessionContext.accept(data, !!data && sessionContext.identity() !== identityOf(data));
  }, [data, dataUpdatedAt, isFetching]);
  useEffect(
    () =>
      sessionContext.listen(() => {
        void qc.invalidateQueries({ queryKey: ME_KEY });
      }),
    [qc],
  );
  if (isLoading) return <PageLoading />;
  if (isError && !data)
    return (
      <div className="flex min-h-svh items-center justify-center p-6">
        <ErrorState
          className="max-w-[var(--size-empty-copy-w)]"
          title="Não foi possível verificar sua sessão."
          description="Confira a conexão e tente novamente."
          onRetry={() => void refetch()}
        />
      </div>
    );
  if (!data) {
    setTimeZone(null);
    return <>{fallback}</>;
  }
  setTimeZone(data.preferences?.timezone);
  return (
    <AuthCtx.Provider value={data}>
      <CalendarTimeZone.Provider value={data.preferences?.timezone || 'America/Sao_Paulo'}>
        <div className={notice ? 'hidden' : 'contents'} inert={!!notice}>
          {children}
        </div>
        <Modal
          open={!!notice}
          dismissible={false}
          onClose={() => undefined}
          title={
            notice === 'expired' ? 'Entre novamente para recuperar sua edição' : 'O contexto da sessão mudou'
          }
          footer={
            <>
              {notice === 'expired' && (
                <Button asChild>
                  <a href="/login" target="_blank" rel="noopener noreferrer">
                    Entrar em outra aba
                  </a>
                </Button>
              )}
              <Button variant="outline" loading={isFetching} onClick={() => void refetch()}>
                Verificar sessão
              </Button>
              <Button
                onClick={async () => {
                  if (await draftRegistry.requestExit(confirm)) {
                    sessionContext.approveTransition();
                    draftRegistry.discardAll();
                    await clearSessionData(qc);
                    await refetch();
                  }
                }}
              >
                Atualizar contexto
              </Button>
            </>
          }
        >
          {isError && (
            <Banner tone="danger">
              Não foi possível conferir a sessão. Verifique a conexão e tente novamente.
            </Banner>
          )}
          <p>
            As operações desta aba estão bloqueadas. As alterações não salvas continuam nela por enquanto.
          </p>
          <p>
            Para recuperá-las, volte à mesma conta e ao escritório {data.tenant?.name ?? 'original'} em outra
            aba e verifique a sessão. Para usar o novo contexto, atualize e confirme o descarte. Recarregar ou
            fechar esta aba perde o rascunho.
          </p>
        </Modal>
      </CalendarTimeZone.Provider>
    </AuthCtx.Provider>
  );
}

export function useMe(): Me {
  const me = useContext(AuthCtx);
  if (!me) throw new Error('useMe fora do AuthProvider');
  return me;
}

// Sessão perdida (401 com usuário carregado): o login exibe o aviso "Sua sessão expirou" (F-01).
let expiredFlag = false;
export const sessionExpired = {
  mark: () => {
    expiredFlag = true;
  },
  // Rendering can run more than once (StrictMode or an interrupted render).
  // Keep the reason until a successful login or an intentional logout.
  read: () => expiredFlag,
  clear: () => {
    expiredFlag = false;
  },
};

/** Logout voluntário: encerra a sessão na API e limpa o usuário sem disparar o aviso de sessão expirada. */
export function useSignOut() {
  const qc = useQueryClient();
  return async () => {
    // Não confirma logout local enquanto a sessão no servidor ainda puder ser usada.
    await api.post('/auth/logout');
    draftRegistry.discardAll();
    disableGoogleAutoSelect();
    await clearSessionData(qc);
    sessionExpired.clear();
    sessionContext.accept(null, true);
    qc.setQueryData(ME_KEY, null);
  };
}

export function useRefreshMe() {
  const qc = useQueryClient();
  // refetchType 'all': após login/troca de escritório o usuário precisa ser recarregado mesmo sem observador ativo
  // (senão a área autenticada lê o `null` antigo do cache e volta ao login).
  return () => qc.invalidateQueries({ queryKey: ME_KEY, refetchType: 'all' });
}

/** Permissões do vínculo atual (mesma matriz da API — packages/shared/permissions.ts). */
export function usePerms() {
  const me = useMe();
  const m = me.membership;
  return {
    member: m,
    can: (a: OfficeAction) =>
      !!m && Permissions.can(m, a) && (a !== 'honoraries.access' || me.features.billing !== false),
    canCreateActivity: (t: ActivityType) => !!m && Permissions.canCreateActivity(m, t),
    readOnly: !!me.tenant?.readOnly || me.impersonation?.mode === 'READ_ONLY',
    feature: (k: string) => me.features[k] !== false,
  };
}
