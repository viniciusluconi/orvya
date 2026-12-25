import * as WebBrowser from 'expo-web-browser';
import { API_URL } from './config';
import { ApiError, ProviderError } from './errors';
import { challengeOf, randomToken, type GoogleProof } from './pkce';

/** Para onde o servidor devolve a pessoa depois do Google. */
const RETURN = 'orvya://auth/google';

const FAILED = 'Não foi possível entrar com o Google. Tente novamente.';
/** A volta do navegador traz só o motivo. Os textos são os que o servidor manda ao iPhone. */
const REFUSALS: Record<string, string> = {
  indisponivel: 'O login com Google não está disponível no momento.',
  'sessao-expirada': 'A tentativa de login com Google expirou. Tente novamente.',
  'email-nao-verificado': 'O e-mail da sua conta Google não está verificado.',
  'sem-conta':
    'Não há conta Orvya ligada a esta conta Google. Peça um convite ao administrador do seu escritório.',
  desativado: 'Sua conta está desativada. Procure o administrador do escritório.',
};

/**
 * Entrada com o Google no Android, numa aba do navegador. Quem fala com o Google é o servidor, que devolve ao app um código de
 * uso único; ele só vale com o segredo que ficou aqui. `null` quando a pessoa desiste.
 */
export async function googleProof(): Promise<GoogleProof | null> {
  const verifier = randomToken(48);
  const query = new URLSearchParams({ app: 'android', challenge: await challengeOf(verifier) });
  const result = await WebBrowser.openAuthSessionAsync(`${API_URL}/auth/google/start?${query}`, RETURN);
  if (result.type !== 'success') return null;
  const answer = new URLSearchParams(result.url.split('?')[1]?.split('#')[0] ?? '');
  const refusal = answer.get('erro');
  if (refusal === 'cancelado') return null;
  if (refusal)
    throw new ApiError(422, 'GOOGLE_LOGIN_FAILED', REFUSALS[refusal] ?? FAILED, { reason: refusal });
  const code = answer.get('code');
  if (!code) throw new ProviderError(FAILED);
  return { path: '/auth/google/app/exchange', body: { code, verifier } };
}
