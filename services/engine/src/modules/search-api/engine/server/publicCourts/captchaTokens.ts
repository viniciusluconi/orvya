import type { PublicCourt } from '@prisma/client';

/**
 * Reaproveitamento do token de acesso do PJe-JT. Depois de um CAPTCHA aceito, a API devolve o
 * cabeçalho `captchaToken`; o frontend oficial o guarda por 1 hora e o reenvia como `tokenCaptcha`
 * nas consultas seguintes. Aqui ele fica:
 * - só em memória, um por regional e por processo do Node (app e worker têm o seu): nunca vai ao
 *   banco, ao log nem ao `PublicCollection`;
 * - por no máximo `CAPTCHA_TOKEN_TIMING.ttlMs` (5 min, a validade relatada no servidor) e
 *   `maxUses` consultas (`captchaTokenMaxUses` do conector), sem mudar o ritmo nem o teto diário;
 * - descartado quando a API volta a pedir o desafio (token vencido ou que não vale para outro
 *   processo). Três recusas seguidas de tokens novos pausam o reaproveitamento no regional por 6 h:
 *   o token, então, só vale para o próprio processo e a tentativa seria uma chamada perdida.
 */

export const CAPTCHA_TOKEN_TIMING = { ttlMs: 5 * 60_000, pauseMs: 6 * 3_600_000, pauseAfterFailures: 3 };

type Entry = { token: string; expiresAt: number; uses: number };

const tokens = new Map<PublicCourt, Entry>();
const failures = new Map<PublicCourt, { count: number; pausedUntil: number }>();

/** Formato aceito do cabeçalho (texto opaco, sem espaços nem quebras). */
const TOKEN_FORMAT = /^[A-Za-z0-9._~+/=-]{8,4096}$/;

/** Token válido do regional, contando o uso; `null` sem token, vencido, esgotado ou em pausa. */
export function takeCaptchaToken(court: PublicCourt, maxUses: number, now = Date.now()): string | null {
  const pause = failures.get(court);
  if (pause && pause.pausedUntil > now) return null;
  const entry = tokens.get(court);
  if (!entry) return null;
  if (entry.expiresAt <= now || entry.uses >= maxUses) {
    tokens.delete(court);
    return null;
  }
  entry.uses += 1;
  return entry.token;
}

/** Guarda o token devolvido depois de um desafio aceito (ou renovado numa consulta reaproveitada). */
export function storeCaptchaToken(
  court: PublicCourt,
  token: string | null | undefined,
  now = Date.now(),
): void {
  const value = token?.trim();
  if (!value || !TOKEN_FORMAT.test(value)) return;
  const current = tokens.get(court);
  // A API pode devolver o mesmo token a cada consulta: mantém a contagem e a validade originais.
  if (current?.token === value) return;
  tokens.set(court, { token: value, expiresAt: now + CAPTCHA_TOKEN_TIMING.ttlMs, uses: 0 });
}

/** O reaproveitamento funcionou: zera a contagem de recusas seguidas. */
export function captchaTokenAccepted(court: PublicCourt): void {
  failures.delete(court);
}

/** A API recusou o token: descarta e, depois de recusas seguidas, pausa o reaproveitamento. */
export function captchaTokenRefused(court: PublicCourt, token: string, now = Date.now()): void {
  if (tokens.get(court)?.token === token) tokens.delete(court);
  const current = failures.get(court);
  const count = (current && current.pausedUntil <= now ? current.count : 0) + 1;
  failures.set(
    court,
    count >= CAPTCHA_TOKEN_TIMING.pauseAfterFailures
      ? { count: 0, pausedUntil: now + CAPTCHA_TOKEN_TIMING.pauseMs }
      : { count, pausedUntil: 0 },
  );
}
