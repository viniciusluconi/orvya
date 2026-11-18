import { UFS } from '@orvya/shared';

/**
 * OAB que veio da busca pública do site ("Ver no Orvya" → `/signup?oab=…&uf=…`): guardada só durante o cadastro, no
 * armazenamento da aba (sobrevive à ida ao Google e ao código), e entregue à janela de boas-vindas, que importa logo
 * depois do cadastro. Sai do navegador assim que é usada.
 */
const KEY = 'orvya.signup.oab';

export type WelcomeOab = { oab: string; uf: string };

export function parseWelcomeOab(oab: string | null, uf: string | null): WelcomeOab | null {
  const number = (oab ?? '').replace(/\D/g, '');
  const state = (uf ?? '').toUpperCase();
  return /^\d{1,7}$/.test(number) && (UFS as readonly string[]).includes(state) ? { oab: number, uf: state } : null;
}

export function rememberWelcomeOab(search: string): void {
  const params = new URLSearchParams(search);
  const value = parseWelcomeOab(params.get('oab'), params.get('uf'));
  if (!value) return;
  try { sessionStorage.setItem(KEY, JSON.stringify(value)); } catch { /* sem armazenamento: a janela abre vazia */ }
}

/** Destino depois do cadastro com a OAB guardada (e a remove). */
export function withWelcomeOab(path: string): string {
  let value: WelcomeOab | null = null;
  try {
    const raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    value = parsed ? parseWelcomeOab(parsed.oab, parsed.uf) : null;
  } catch { /* sem armazenamento */ }
  if (!value) return path;
  return `${path}${path.includes('?') ? '&' : '?'}oab=${value.oab}&uf=${value.uf}`;
}
