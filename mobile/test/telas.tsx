import { act, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import type { ComponentType } from 'react';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { ToastProvider } from '@/components/Toast';
import { AuthProvider, useAuthState } from '@/lib/auth';
import type { Me } from '@/lib/me';
import { goBack } from '@/lib/navigation';
import { secureStore } from '@/lib/secure-store';
import { storage } from '@/lib/storage';
import { server, type ServerAnswer } from './servidor';

export { act, fireEvent, screen, testRouter, userEvent, waitFor, within } from 'expo-router/testing-library';
export { onTablet } from './janela';
export { Refusal, server, type ServerRequest } from './servidor';

/** Coordenadora de um escritório fictício, com tudo liberado. Troque o que o teste precisar com `person(...)`. */
export const ME: Me = {
  sessionKind: 'APP',
  user: {
    id: 'u-carla',
    name: 'Carla Mendes',
    nickname: null,
    email: 'carla@exemplo.com.br',
    platformRole: 'NONE',
    hasPhoto: false,
    hasPassword: true,
    phone: null,
    google: null,
    apple: null,
  },
  tenant: { id: 't-silva', name: 'Silva Advocacia', status: 'ACTIVE', readOnly: false },
  membership: {
    id: 'm-carla',
    tenantId: 't-silva',
    userId: 'u-carla',
    profile: 'COORDINATOR',
    isAdmin: true,
    canAccessFinancial: true,
    canAccessPublications: true,
    canAccessHonoraries: true,
    canEditOthersActivities: true,
    teamIds: [],
  } as unknown as NonNullable<Me['membership']>,
  memberships: [{ tenantId: 't-silva', tenantName: 'Silva Advocacia', tenantStatus: 'ACTIVE' }],
  impersonation: null,
  features: {
    lawsuitSearch: true,
    publications: true,
    customerPortal: true,
    reports: true,
    documents: true,
    billing: true,
    financial: true,
    odsign: true,
  },
  preferences: { timezone: 'America/Sao_Paulo', notificationPrefs: {}, widgetsConfig: {} },
};

/** Pessoa do teste com outro perfil, vínculo, escritório ou recursos. */
export const person = (changes: {
  membership?: Partial<NonNullable<Me['membership']>>;
  tenant?: Partial<NonNullable<Me['tenant']>>;
  features?: Me['features'];
  user?: Partial<Me['user']>;
}): Me => ({
  ...ME,
  user: { ...ME.user, ...changes.user },
  tenant: { ...ME.tenant!, ...changes.tenant },
  membership: { ...ME.membership!, ...changes.membership },
  features: { ...ME.features, ...changes.features },
});

/** As telas de dentro do app só existem com a sessão aberta. */
function SignedIn({ children }: { children: React.ReactNode }) {
  return useAuthState().status === 'signedIn' ? children : null;
}

function Wrapper({ children }: { children: React.ReactNode }) {
  return (
    // Como na raiz do app: sem ela, as linhas com ações ao arrastar não se desenham.
    <GestureHandlerRootView style={{ flex: 1 }}>
      <AuthProvider>
        <ToastProvider>
          <SignedIn>{children}</SignedIn>
        </ToastProvider>
      </AuthProvider>
    </GestureHandlerRootView>
  );
}

const Blank = () => <View />;

/** Arrasta a folha para baixo. No iPhone, o gesto sai pela navegação, como o "voltar": é ali que a pergunta acontece. */
export const swipeDown = () => act(async () => goBack());

/**
 * Abre uma tela com o roteador, a sessão, os avisos e o cliente da API de verdade.
 *
 *   await openScreen('/processos/p1', { 'processos/[id]': MatterScreen }, {
 *     'GET /matters/p1/overview': overview,
 *   });
 *
 * `routes` são os arquivos de rota (sem as pastas entre parênteses) que o teste usa; os outros destinos ficam em branco
 * em `others`, para conferir a navegação com `expect(screen).toHavePathname(...)`.
 */
export async function openScreen(
  url: string,
  routes: Record<string, ComponentType>,
  answers: Record<string, ServerAnswer> = {},
  { me = ME, others = [] }: { me?: Me; others?: string[] } = {},
) {
  server.on({
    'GET /auth/me': me,
    'GET /alerts/counts': { unread: 0 },
    // Peças comuns de Notificações que a Agenda e o processo mostram: aviso da plataforma e sugestões de audiência.
    'GET /notices': [],
    'GET /matters/:id/hearing-suggestions': { items: [] },
    // Os menus "…" dos registros perguntam se o escritório tem o Assistente.
    'GET /captain/status': { available: false },
    'GET /lookups/members': [],
    'GET /lookups/teams': [],
    ...answers,
  });
  storage.set('instalado', true);
  await secureStore.set('sessao', 'sessao-ficticia-para-os-testes-123');
  const result = await renderRouter(
    { index: Blank, ...Object.fromEntries(others.map((name) => [name, Blank])), ...routes },
    { initialUrl: url, wrapper: Wrapper },
  );
  await waitFor(() => expect(screen.root).toBeTruthy());
  return result;
}
