import * as WebBrowser from 'expo-web-browser';
import { api } from './api';
import { NetworkError, ProviderError } from './errors';
import { challengeOf, randomToken, type GoogleProof } from './pkce';

const GOOGLE_FAILED = 'Não foi possível entrar com o Google. Tente novamente.';

/** Entrada com o Google no iPhone, na folha do sistema. Devolve o que abre a sessão no servidor, ou `null` na desistência. */
export async function googleProof(): Promise<GoogleProof | null> {
  const { clientId, nonce } = await api.post<{ clientId: string; nonce: string }>('/auth/google/app/start');
  const verifier = randomToken(48);
  const state = randomToken(24);
  const challenge = await challengeOf(verifier);
  const redirectUri = `com.googleusercontent.apps.${clientId.replace(/\.apps\.googleusercontent\.com$/, '')}:/oauth2redirect`;
  const authorization = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    nonce,
    state,
    prompt: 'select_account',
  })}`;
  const result = await WebBrowser.openAuthSessionAsync(authorization, redirectUri);
  if (result.type !== 'success') return null;
  const answer = new URLSearchParams(result.url.split('?')[1]?.split('#')[0] ?? '');
  if (answer.get('error') === 'access_denied') return null;
  const code = answer.get('code');
  if (!code || answer.get('state') !== state) throw new ProviderError(GOOGLE_FAILED);
  return {
    path: '/auth/google/app/token',
    body: { idToken: await googleIdToken({ clientId, code, verifier, redirectUri }) },
  };
}

/** Troca o código pelo token de identidade direto no Google (cliente público, sem segredo). */
async function googleIdToken(input: {
  clientId: string;
  code: string;
  verifier: string;
  redirectUri: string;
}) {
  let response: Response;
  try {
    response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: input.clientId,
        code: input.code,
        code_verifier: input.verifier,
        grant_type: 'authorization_code',
        redirect_uri: input.redirectUri,
      }).toString(),
      credentials: 'omit',
    });
  } catch {
    throw new NetworkError();
  }
  const body = (await response.json().catch(() => null)) as { id_token?: string } | null;
  if (!response.ok || !body?.id_token) throw new ProviderError(GOOGLE_FAILED);
  return body.id_token;
}
