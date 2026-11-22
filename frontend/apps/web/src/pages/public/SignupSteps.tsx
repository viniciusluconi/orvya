/** Desafio do cadastro: com o SMS+ ligado o código vai por SMS para o celular (`channel` SMS); senão, por e-mail. */
export type SignupChallenge = { token: string; email: string; phone?: string | null; channel?: 'EMAIL' | 'SMS'; expiresAt: string; resendAt: string };
const STORAGE_KEY = 'orvya.signup.verification';
export function readSignupChallenge(): SignupChallenge | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
    return typeof value?.token === 'string' && typeof value.email === 'string' && typeof value.expiresAt === 'string' && typeof value.resendAt === 'string' ? value : null;
  } catch { return null; }
}
export function saveSignupChallenge(value: SignupChallenge | null) {
  try { if (value) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value)); else sessionStorage.removeItem(STORAGE_KEY); } catch { /* A confirmação também funciona sem armazenamento local. */ }
}
