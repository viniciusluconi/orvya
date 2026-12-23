import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import { api } from './api';
import { NetworkError } from './errors';
import { session } from './session';
import { sessionCookie } from './transport';

/**
 * Entradas que o servidor oferece ao app do iPhone: e-mail e senha, Apple e Google. Nenhuma cria escritório: entra só
 * quem já tem conta (as contas da Apple e do Google precisam estar conectadas a ela).
 */

/** Falha do lado do Google ou da Apple, antes de chegar ao servidor do Orvya. */
export class ProviderError extends Error {}

/** Abre a sessão com a resposta de uma entrada: o cookie vai para o Keychain (ou só para a memória). */
async function openSession(path: string, body: unknown, keep: boolean) {
  const response = await api.response('POST', path, body);
  const id = sessionCookie(response);
  if (!id) throw new NetworkError();
  await session.start(id, keep);
}

export const signInWithPassword = (email: string, password: string, keep: boolean) =>
  openSession('/auth/login', { email: email.trim().toLowerCase(), password, remember: keep }, keep);

/**
 * O login com a Apple depende de o perfil de assinatura do app incluir a capacidade: o workflow de build escreve
 * EXPO_PUBLIC_APPLE_SIGN_IN conforme o perfil, e sem ela o botão não aparece.
 */
export const appleSignInAvailable = async () =>
  process.env.EXPO_PUBLIC_APPLE_SIGN_IN === '1' && (await AppleAuthentication.isAvailableAsync());

/** Credencial da Apple com o número de uso único do servidor; `null` quando a pessoa desiste. */
export async function requestAppleCredential() {
  const { nonce } = await api.post<{ nonce: string; clientId: string }>('/auth/apple/app/start');
  try {
    // O número segue como veio: o servidor compara o valor literal gravado no token.
    const credential = await AppleAuthentication.signInAsync({
      requestedScopes: [AppleAuthentication.AppleAuthenticationScope.EMAIL],
      nonce,
    });
    if (!credential.identityToken)
      throw new ProviderError('Não foi possível entrar com a Apple. Tente novamente.');
    return { identityToken: credential.identityToken, authorizationCode: credential.authorizationCode };
  } catch (error) {
    if ((error as { code?: string })?.code === 'ERR_REQUEST_CANCELED') return null;
    if (error instanceof ProviderError) throw error;
    throw new ProviderError('Não foi possível entrar com a Apple. Tente novamente.');
  }
}

/** Entra com a Apple. Devolve `false` se a pessoa desistiu na folha da Apple. */
export async function signInWithApple(keep: boolean): Promise<boolean> {
  const credential = await requestAppleCredential();
  if (!credential) return false;
  await openSession('/auth/apple/app/token', { identityToken: credential.identityToken }, keep);
  return true;
}

const GOOGLE_FAILED = 'Não foi possível entrar com o Google. Tente novamente.';
const base64Url = (value: string) => value.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const randomToken = (bytes: number) => base64Url(btoa(String.fromCharCode(...Crypto.getRandomBytes(bytes))));

/** Entra com o Google, na folha de entrada do sistema. Devolve `false` se a pessoa desistiu. */
export async function signInWithGoogle(keep: boolean): Promise<boolean> {
  const { clientId, nonce } = await api.post<{ clientId: string; nonce: string }>('/auth/google/app/start');
  const verifier = randomToken(48);
  const state = randomToken(24);
  const challenge = base64Url(
    await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, {
      encoding: Crypto.CryptoEncoding.BASE64,
    }),
  );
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
  if (result.type !== 'success') return false;
  const answer = new URLSearchParams(result.url.split('?')[1]?.split('#')[0] ?? '');
  if (answer.get('error') === 'access_denied') return false;
  const code = answer.get('code');
  if (!code || answer.get('state') !== state) throw new ProviderError(GOOGLE_FAILED);
  await openSession(
    '/auth/google/app/token',
    { idToken: await googleIdToken({ clientId, code, verifier, redirectUri }) },
    keep,
  );
  return true;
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
