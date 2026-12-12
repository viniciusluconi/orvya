import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Banner, ErrorState, Spinner } from '@orvya/ui';
import { api } from '@/lib/api';
import { useRefreshMe } from '@/lib/auth';
import {
  GOOGLE_IDENTITY_LOGIN_URI,
  clearGoogleSignedOut,
  googleAutoSelectEnabled,
  loadGoogleIdentityServices,
  type GoogleCredentialResponse,
} from '@/lib/googleIdentity';
import { googleErrorMessage } from './GoogleSignIn';
import { rememberLastLogin } from '@/pages/access/lastLogin';

/**
 * Entrar com o Google no login: o botão renderizado pelo Google ("Continuar com o Google") e o One Tap, configurados como
 * no configurador do Google Identity Services: popup, seleção automática da credencial quando possível (fora das 24 h
 * seguintes a um logout voluntário e depois de uma recusa), o One Tap some se a pessoa clicar ou tocar fora dele, e a UX
 * atualizada do One Tap nos navegadores com ITP (Safari, Firefox e Chrome no iOS). O callback entrega o JWT à API antes de
 * abrir a sessão; o `login_uri` só valeria no modo de redirecionamento.
 */
export function GoogleIdentityButton({
  next,
  remember = false,
  signup = false,
}: {
  next?: string | null;
  remember?: boolean;
  /**
   * No cadastro: o mesmo botão, sem One Tap. Quem ainda não tem conta segue para o cadastro pelo Google
   * (`/signup?google=1`), sem o aviso de "conta não encontrada", que só faz sentido para quem tentou entrar.
   */
  signup?: boolean;
}) {
  const navigate = useNavigate();
  const refresh = useRefreshMe();
  const target = useRef<HTMLDivElement>(null);
  const handling = useRef(false);
  const mounted = useRef(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const sdk = useQuery({
    queryKey: ['google', 'identity', 'sdk'],
    queryFn: loadGoogleIdentityServices,
    staleTime: Infinity,
    retry: false,
  });
  const challenge = useQuery({
    queryKey: ['google', 'identity', 'challenge', next, remember],
    queryFn: () =>
      api.post<{ clientId: string; nonce: string }>('/auth/google/identity/start', {
        next: next || undefined,
        remember,
      }),
    staleTime: 8 * 60_000,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: busy ? false : 8 * 60_000,
  });
  const signupRef = useRef(signup);
  signupRef.current = signup;
  const actions = useRef({ navigate, refresh, refetch: challenge.refetch });
  actions.current = { navigate, refresh, refetch: challenge.refetch };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const id = sdk.data;
    const state = challenge.data;
    const element = target.current;
    if (!id || !state || !element) return;
    let active = true;
    const receive = async ({ credential }: GoogleCredentialResponse) => {
      if (!active || handling.current) return;
      handling.current = true;
      setBusy(true);
      setError('');
      try {
        const { redirectTo } = await api.post<{ redirectTo: string }>('/auth/google/callback', {
          credential,
        });
        if (!active) return;
        const code = new URL(redirectTo, window.location.origin).searchParams.get('erroGoogle');
        if (code) throw new Error(googleErrorMessage(code));
        clearGoogleSignedOut();
        await actions.current.refresh();
        if (active && !signupRef.current && !redirectTo.startsWith('/signup')) rememberLastLogin('google');
        if (active)
          actions.current.navigate(
            signupRef.current
              ? redirectTo.replace(/([?&])aviso=sem-conta(&|$)/, (_, lead: string, tail: string) =>
                  tail ? lead : '',
                )
              : redirectTo,
            { replace: true },
          );
      } catch (cause) {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : googleErrorMessage('falhou'));
        setFailed(true);
        // O nonce foi consumido; uma nova tentativa recebe outro, sem repetir o One Tap automaticamente.
        await actions.current.refetch();
      } finally {
        handling.current = false;
        if (mounted.current) setBusy(false);
      }
    };
    id.initialize({
      client_id: state.clientId,
      nonce: state.nonce,
      context: 'signin',
      ux_mode: 'popup',
      login_uri: GOOGLE_IDENTITY_LOGIN_URI,
      auto_select: !failed && googleAutoSelectEnabled(),
      cancel_on_tap_outside: true,
      itp_support: true,
      callback: (response) => {
        void receive(response);
      },
    });
    let width = 0;
    const render = () => {
      const measured = Math.min(400, Math.floor(element.getBoundingClientRect().width));
      if (!measured || measured === width) return;
      width = measured;
      element.replaceChildren();
      id.renderButton(element, {
        type: 'standard',
        shape: 'rectangular',
        theme: 'outline',
        text: 'continue_with',
        size: 'large',
        locale: 'pt-BR',
        logo_alignment: 'left',
        width,
      });
    };
    render();
    const observer = new ResizeObserver(render);
    observer.observe(element);
    // One Tap ligado no login: aparece ao abrir a tela; depois de uma recusa, só pelo botão, sem repetir sozinho.
    if (!failed && !signupRef.current) id.prompt();
    return () => {
      active = false;
      observer.disconnect();
      id.cancel();
      element.replaceChildren();
    };
  }, [sdk.data, challenge.data, failed]);

  const loadError = sdk.error || challenge.error;
  const ready = !!sdk.data && !!challenge.data;
  return (
    <div className="flex w-full flex-col gap-2" aria-busy={busy || (!ready && !loadError)}>
      {ready && (
        <>
          {/* O SDK já carregou antes de montar estes elementos; a inicialização explícita também cobre navegação SPA. */}
          <div
            id="g_id_onload"
            data-client_id={challenge.data!.clientId}
            data-context="signin"
            data-ux_mode="popup"
            data-login_uri={GOOGLE_IDENTITY_LOGIN_URI}
            data-auto_select={!failed && googleAutoSelectEnabled() ? 'true' : 'false'}
            data-cancel_on_tap_outside="true"
            data-itp_support="true"
            data-auto_prompt="false"
            data-nonce={challenge.data!.nonce}
          />
          <div
            ref={target}
            className={`g_id_signin w-full ${busy ? 'pointer-events-none opacity-50' : ''}`}
            data-type="standard"
            data-shape="rectangular"
            data-theme="outline"
            data-text="continue_with"
            data-size="large"
            data-locale="pt-BR"
            data-logo_alignment="left"
          />
        </>
      )}
      {!ready && !loadError && <Spinner compact label="Carregando Google…" />}
      {loadError ? (
        <ErrorState
          title="Não foi possível carregar o login com Google."
          description={error || loadError.message}
          onRetry={() => {
            void sdk.refetch();
            void challenge.refetch();
          }}
        />
      ) : (
        error && <Banner tone="danger">{error}</Banner>
      )}
    </div>
  );
}
