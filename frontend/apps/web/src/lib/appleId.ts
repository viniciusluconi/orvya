/**
 * Iniciar sessão com a Apple no navegador (Apple JS, modo popup). O nonce vem da API (`POST /auth/apple/web/start`, uso
 * único) e volta dentro do identity token; a API confere assinatura, audiência (Services ID) e nonce antes de abrir a
 * sessão ou ligar a conta.
 */
export interface AppleWebStart {
  clientId: string;
  redirectUri: string;
  nonce: string;
}
export interface AppleSignInResponse {
  authorization: { code: string; id_token: string; state?: string };
  user?: { email?: string; name?: { firstName?: string; lastName?: string } };
}
interface AppleIdAuth {
  init(options: {
    clientId: string;
    scope: string;
    redirectURI: string;
    nonce: string;
    state?: string;
    usePopup: boolean;
  }): void;
  signIn(): Promise<AppleSignInResponse>;
}

declare global {
  interface Window {
    AppleID?: { auth: AppleIdAuth };
  }
}

const SDK_URL = 'https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/pt_BR/appleid.auth.js';
let loading: Promise<AppleIdAuth> | undefined;

/** O SDK precisa vir da Apple; uma única carga é compartilhada pelos ciclos do React. */
export function loadAppleId(): Promise<AppleIdAuth> {
  if (window.AppleID?.auth) return Promise.resolve(window.AppleID.auth);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SDK_URL;
    script.async = true;
    script.referrerPolicy = 'strict-origin-when-cross-origin';
    const fail = () => {
      clearTimeout(timeout);
      script.remove();
      loading = undefined;
      reject(new Error('Não foi possível carregar a Apple. Tente novamente.'));
    };
    const timeout = window.setTimeout(fail, 15_000);
    script.onload = () => {
      clearTimeout(timeout);
      if (window.AppleID?.auth) resolve(window.AppleID.auth);
      else fail();
    };
    script.onerror = fail;
    document.head.append(script);
  });
  return loading;
}

/**
 * Abre o popup da Apple. Precisa ser chamado direto no clique (sem `await` antes), senão o Safari bloqueia a janela.
 * Devolve null quando a pessoa fecha o popup ou cancela.
 */
export async function appleSignIn(
  auth: AppleIdAuth,
  start: AppleWebStart,
  scope = 'email',
): Promise<AppleSignInResponse | null> {
  auth.init({
    clientId: start.clientId,
    scope,
    redirectURI: start.redirectUri,
    nonce: start.nonce,
    usePopup: true,
  });
  try {
    return await auth.signIn();
  } catch (cause) {
    const code = (cause as { error?: string } | null)?.error;
    if (
      code === 'popup_closed_by_user' ||
      code === 'user_cancelled_authorize' ||
      code === 'user_trigger_new_signin_flow'
    )
      return null;
    if (code === 'popup_blocked_by_browser')
      throw new Error(
        'O navegador bloqueou a janela da Apple. Permita pop-ups para app.orvya.net e tente de novo.',
      );
    throw new Error('Não foi possível entrar com a Apple. Tente novamente.');
  }
}
