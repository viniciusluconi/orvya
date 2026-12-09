export interface GoogleCredentialResponse {
  credential: string;
}
export const GOOGLE_IDENTITY_LOGIN_URI = 'https://app.orvya.net/api/v1/auth/google/callback';
export interface GoogleIdentityServices {
  initialize(options: {
    client_id: string;
    nonce: string;
    context: 'signin';
    ux_mode: 'popup';
    login_uri: string;
    auto_select: boolean;
    cancel_on_tap_outside: boolean;
    itp_support: boolean;
    callback: (response: GoogleCredentialResponse) => void;
  }): void;
  renderButton(
    element: HTMLElement,
    options: {
      type: 'standard';
      shape: 'rectangular';
      theme: 'outline';
      text: 'continue_with';
      size: 'large';
      locale: 'pt-BR';
      logo_alignment: 'left';
      width: number;
    },
  ): void;
  prompt(): void;
  cancel(): void;
  disableAutoSelect(): void;
}

declare global {
  interface Window {
    google?: { accounts: { id: GoogleIdentityServices } };
  }
}

const SIGNED_OUT = 'orvya:google-signed-out-at';
let loading: Promise<GoogleIdentityServices> | undefined;

/** O SDK precisa vir do Google; uma única carga é compartilhada pelos ciclos do React. */
export function loadGoogleIdentityServices(): Promise<GoogleIdentityServices> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.referrerPolicy = 'strict-origin-when-cross-origin';
    const fail = () => {
      clearTimeout(timeout);
      script.remove();
      loading = undefined;
      reject(new Error('Não foi possível carregar o Google. Tente novamente.'));
    };
    const timeout = window.setTimeout(fail, 15_000);
    script.onload = () => {
      clearTimeout(timeout);
      if (window.google?.accounts?.id) resolve(window.google.accounts.id);
      else fail();
    };
    script.onerror = fail;
    document.head.append(script);
  });
  return loading;
}

export function googleAutoSelectEnabled() {
  try {
    return Date.now() - Number(localStorage.getItem(SIGNED_OUT) || 0) > 86_400_000;
  } catch {
    return false;
  }
}

/**
 * Depois de um logout voluntário (inclusive em outra aba), o One Tap continua aparecendo, mas sem entrar sozinho: o
 * `disableAutoSelect` grava o estado nos cookies do Google, como ele recomenda para evitar o ciclo de sair e entrar.
 */
export function disableGoogleAutoSelect() {
  try {
    window.google?.accounts?.id?.disableAutoSelect();
  } catch {
    /* O logout da API já foi concluído. */
  }
  try {
    localStorage.setItem(SIGNED_OUT, String(Date.now()));
  } catch {
    /* Armazenamento indisponível. */
  }
}

export function clearGoogleSignedOut() {
  try {
    localStorage.removeItem(SIGNED_OUT);
  } catch {
    /* Armazenamento indisponível. */
  }
}
