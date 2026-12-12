/**
 * Último jeito de entrar neste aparelho, para o login marcar "Usado da última vez" (Clerk, Vercel) e, quando a pessoa
 * pediu para manter a conexão, mostrar "Continuar como …" com o e-mail. Só o método e, nesse caso, o e-mail ficam
 * guardados, nunca a senha; "Trocar" apaga o e-mail.
 */
export type LastLoginMethod = 'password' | 'google' | 'apple';
export type LastLogin = { method: LastLoginMethod; email?: string };

const KEY = 'orvya.access.last-login';
const METHODS: readonly LastLoginMethod[] = ['password', 'google', 'apple'];

export function readLastLogin(): LastLogin | null {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<LastLogin> | null;
    if (!value || !METHODS.includes(value.method as LastLoginMethod)) return null;
    const email = typeof value.email === 'string' ? value.email.trim().slice(0, 254) : '';
    return { method: value.method as LastLoginMethod, ...(email ? { email } : {}) };
  } catch {
    return null;
  }
}

export function rememberLastLogin(method: LastLoginMethod, email?: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify(email ? { method, email } : { method }));
  } catch {
    /* armazenamento indisponível (aba anônima): só não marca */
  }
}

/** "Trocar" no "Continuar como": esquece o e-mail e mantém só o método. */
export function forgetLastEmail() {
  const last = readLastLogin();
  if (last) rememberLastLogin(last.method);
}
