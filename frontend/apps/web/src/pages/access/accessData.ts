import { useQuery } from '@tanstack/react-query';
import { UFS } from '@orvya/shared';
import { api } from '@/lib/api';

/** Condições das telas de acesso (`GET /public/settings`): cadastro aberto, Google e a oferta do teste grátis. */
export type AccessSettings = {
  signupEnabled: boolean;
  googleLoginEnabled?: boolean;
  /** Iniciar sessão com a Apple no web (Services ID configurado na API). */
  appleLoginEnabled?: boolean;
  offer?: { trialEnabled: boolean; trialDays: number; cardRequiredForTrial?: boolean };
  /** Chave do widget do Cloudflare Turnstile (confirmação de humano no cadastro); null quando desligada. */
  turnstileSiteKey?: string | null;
};

export const useAccessSettings = () =>
  useQuery({
    queryKey: ['public', 'settings'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<AccessSettings>('/public/settings', undefined, { signal }),
    retry: false,
    staleTime: 60_000,
  });

/** Teste grátis sem exigência de cartão: só nesse caso as telas falam em "sem cartão" e em nada ser cobrado no fim. */
export const freeTrial = (offer?: AccessSettings['offer']) =>
  offer?.trialEnabled && !offer.cardRequiredForTrial ? offer : null;

/**
 * E-mail levado de uma tela de acesso para outra (cadastro → login, login → recuperar a senha) pelo estado da navegação,
 * nunca pelo endereço: não vai para o histórico, os registros do servidor nem o Referer.
 */
export function carriedEmail(state: unknown): string {
  const value = (state as { email?: unknown } | null)?.email;
  return typeof value === 'string' ? value.trim().slice(0, 254) : '';
}

/**
 * Destino depois de entrar: só as áreas do app (o mesmo contrato do retorno do Google no servidor), sem barras duplas,
 * barras invertidas, espaços, caracteres de controle ou barras codificadas. As rotas conferem o acesso.
 */
export function safeNext(next: string | null, fallback: string): string {
  if (!next || next.length > 512) return fallback;
  if (!/^\/(app|portal|superadmin)(?:[/?#]|$)/.test(next)) return fallback;
  if (/[\\\s\x00-\x1f\x7f]/.test(next) || next.includes('//') || /%(2f|5c)/i.test(next)) return fallback;
  return next;
}

/**
 * Cadastro aguardando o código do e-mail, guardado só nesta aba: quem recarrega a página continua na confirmação. Mesma
 * chave e formato de antes da troca das telas, para quem estava no meio do cadastro seguir de onde parou.
 */
export type PendingSignup = {
  token: string;
  email: string;
  phone?: string | null;
  expiresAt: string;
  resendAt: string;
};
const PENDING_KEY = 'orvya.signup.verification';

export function loadPendingSignup(): PendingSignup | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? 'null') as Partial<PendingSignup> | null;
    if (
      !value ||
      [value.token, value.email, value.expiresAt, value.resendAt].some((field) => typeof field !== 'string')
    )
      return null;
    return value as PendingSignup;
  } catch {
    return null;
  }
}

export function storePendingSignup(value: PendingSignup | null) {
  try {
    if (value) sessionStorage.setItem(PENDING_KEY, JSON.stringify(value));
    else sessionStorage.removeItem(PENDING_KEY);
  } catch {
    /* Sem armazenamento da aba, a confirmação segue enquanto a página estiver aberta. */
  }
}

/**
 * OAB trazida da busca pública do site ("Ver no Orvya" → `/signup?oab=…&uf=…`): fica na aba durante o cadastro (inclusive
 * na ida ao Google e no código) e preenche a etapa de processos da configuração inicial, que a pessoa confirma.
 */
export type SiteOab = { oab: string; uf: string };
const SITE_OAB_KEY = 'orvya.signup.oab';

export function readSiteOab(oab: string | null, uf: string | null): SiteOab | null {
  const number = (oab ?? '').replace(/\D/g, '');
  const state = (uf ?? '').trim().toUpperCase();
  return /^\d{1,7}$/.test(number) && (UFS as readonly string[]).includes(state)
    ? { oab: number, uf: state }
    : null;
}

export function keepSiteOab(search: string) {
  const params = new URLSearchParams(search);
  const value = readSiteOab(params.get('oab'), params.get('uf'));
  if (!value) return;
  try {
    sessionStorage.setItem(SITE_OAB_KEY, JSON.stringify(value));
  } catch {
    /* Sem armazenamento, a etapa abre vazia. */
  }
}

/** Endereço da configuração inicial, com a OAB do site quando houver (e ela sai do armazenamento da aba). */
export function welcomePath(): string {
  let value: SiteOab | null = null;
  try {
    const raw = sessionStorage.getItem(SITE_OAB_KEY);
    sessionStorage.removeItem(SITE_OAB_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<SiteOab>) : null;
    value = parsed ? readSiteOab(parsed.oab ?? null, parsed.uf ?? null) : null;
  } catch {
    /* sem armazenamento */
  }
  return value ? `/boas-vindas?oab=${value.oab}&uf=${value.uf}` : '/boas-vindas';
}
