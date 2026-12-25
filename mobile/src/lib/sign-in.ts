import * as AppleAuthentication from 'expo-apple-authentication';
import { api } from './api';
import { NetworkError, ProviderError } from './errors';
import { googleProof } from './google';
import { session } from './session';
import { sessionCookie } from './transport';

/**
 * Entradas que o servidor oferece ao app: e-mail e senha, Google e, no iPhone, Apple. Nenhuma cria escritório: entra só
 * quem já tem conta (as contas da Apple e do Google precisam estar conectadas a ela).
 */

export { ProviderError };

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

/** Entra com o Google, na folha de entrada do sistema. Devolve `false` se a pessoa desistiu. */
export async function signInWithGoogle(keep: boolean): Promise<boolean> {
  const proof = await googleProof();
  if (!proof) return false;
  await openSession(proof.path, proof.body, keep);
  return true;
}
