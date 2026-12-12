import { useCallback, useEffect, useMemo, type MouseEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMe, type Me } from '@/lib/auth';
import { AuthCtx } from '@/lib/authContext';
import NotFoundPage from '@/pages/NotFoundPage';
import { useAccessSettings } from './accessData';
import {
  AccessPreviewCtx,
  isAccessPreviewMessage,
  isAccessPreviewScreen,
  type AccessPreviewMessage,
  type AccessPreviewScreen,
} from './accessPreview';
import LoginPage from './LoginPage';
import { PasswordPreview } from './PasswordPages';
import { SignupPreview } from './SignupPage';
import { WelcomeFlow } from './WelcomePage';

/**
 * Prévia das telas de acesso, do cadastro e da configuração inicial (`/previa-do-cadastro?tela=…`), aberta no iframe de
 * Super Admin › Configurações › Cadastro › Telas de acesso. Renderiza os próprios componentes das telas, então reflete sempre o
 * layout atual do app. Só o Super Admin abre; nada vai para a API e os links não saem da prévia.
 */
export default function AccessPreviewPage() {
  const me = useMe();
  if (me.user.platformRole === 'NONE' || me.impersonation) return <NotFoundPage />;
  return <AccessPreviewFrame me={me} />;
}

function AccessPreviewFrame({ me }: { me: Me }) {
  const [params, setParams] = useSearchParams();
  const requested = params.get('tela');
  const screen: AccessPreviewScreen = isAccessPreviewScreen(requested) ? requested : 'login';
  const offer = useAccessSettings().data?.offer;
  const embedded = window.parent !== window;

  const show = useCallback(
    (next: AccessPreviewScreen) => {
      setParams({ tela: next }, { replace: true });
      window.scrollTo(0, 0);
    },
    [setParams],
  );
  // Botões das telas: avisa a página do Super Admin, que marca a tela na lista.
  const go = useCallback(
    (next: AccessPreviewScreen) => {
      show(next);
      if (embedded)
        window.parent.postMessage(
          { type: 'orvya:access-preview', screen: next } satisfies AccessPreviewMessage,
          window.location.origin,
        );
    },
    [embedded, show],
  );
  // Lista da página do Super Admin: troca a tela sem recarregar o iframe.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent) return;
      if (isAccessPreviewMessage(event.data)) show(event.data.screen);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [show]);

  const preview = useMemo(() => ({ screen, go }), [screen, go]);
  const welcomeMe = useMemo(() => previewMe(me, offer), [me, offer]);

  return (
    <AccessPreviewCtx.Provider value={preview}>
      <div className="contents" onClickCapture={keepInsidePreview}>
        {screen === 'login' ? (
          <LoginPage />
        ) : screen.startsWith('forgot-') || screen === 'reset-link' ? (
          <PasswordPreview screen={screen} />
        ) : screen.startsWith('welcome-') ? (
          <AuthCtx.Provider value={welcomeMe}>
            <WelcomeFlow />
          </AuthCtx.Provider>
        ) : (
          <SignupPreview />
        )}
      </div>
    </AccessPreviewCtx.Provider>
  );
}

/** Links das telas (entrar, logotipo, planos) não saem da prévia; os que abrem em outra aba (Termos) e as âncoras seguem. */
function keepInsidePreview(event: MouseEvent<HTMLDivElement>) {
  const link = (event.target as Element | null)?.closest?.('a[href]');
  if (!link || link.getAttribute('target') === '_blank' || link.getAttribute('href')?.startsWith('#')) return;
  event.preventDefault();
}

/**
 * Sessão de exemplo da configuração inicial: uma advogada recém-cadastrada, administradora do escritório, com a busca
 * pela OAB pendente e os dias do teste grátis atual. Só existe dentro da prévia.
 */
function previewMe(me: Me, offer?: { trialEnabled: boolean; trialDays: number }): Me {
  return {
    ...me,
    sessionKind: 'APP',
    impersonation: null,
    user: {
      ...me.user,
      id: 'previa',
      name: 'Maria Silva',
      nickname: null,
      email: 'maria@escritorio.com.br',
      welcomeOabPending: true,
      platformRole: 'NONE',
      platformAreas: [],
      isPrimarySuperAdmin: false,
    },
    tenant: {
      id: 'previa',
      name: 'Silva Advocacia',
      status: offer?.trialEnabled ? 'TRIAL' : 'ACTIVE',
      trialEndsAt: null,
      trialDaysLeft: offer?.trialEnabled ? offer.trialDays : null,
      readOnly: false,
      subscriptionStatus: null,
    },
    membership: {
      userId: 'previa',
      profile: 'AUTONOMOUS_LAWYER',
      isAdmin: true,
      canAccessFinancial: true,
      canAccessHonoraries: true,
    },
    memberships: [],
    plan: {
      limits: {
        planCode: null,
        planName: null,
        features: {},
        maxUsers: 0,
        monitoredLawsuits: 100,
        publicationNames: 1,
      },
      usage: { users: 1, monitoredLawsuits: 0, publicationNames: 0 },
    },
    features: {},
  };
}
