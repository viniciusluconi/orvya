import { createHmac } from 'node:crypto';

/**
 * TOTP do segundo fator do usuário (RFC 6238: HMAC-SHA1, janela de 30 s, 6 dígitos). Sem dependência externa;
 * conferido com os vetores do apêndice B do RFC (T = 59 s → 287082 em 6 dígitos).
 */

export const TOTP_STEP_SECONDS = 30;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export class TotpSecretError extends Error {
  constructor() {
    super('Chave TOTP inválida.');
    this.name = 'TotpSecretError';
  }
}

/** Chave base32 (espaços, hífens e `=` ignorados; maiúsculas ou minúsculas) → bytes. */
export function decodeBase32(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/[\s=-]/g, '');
  if (!clean) throw new TotpSecretError();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) throw new TotpSecretError();
    value = ((value << 5) | index) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  if (out.length < 10) throw new TotpSecretError();
  return Buffer.from(out);
}

/** HOTP (RFC 4226) do contador informado. */
export function hotp(key: Buffer, counter: number, digits = 6): string {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac('sha1', key).update(buffer).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = (hmac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits;
  return String(code).padStart(digits, '0');
}

/** Janela TOTP do instante (contador do RFC 6238). */
export function totpStep(nowMs = Date.now()): number {
  return Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
}

/** Código de 6 dígitos da janela `step`. */
export function totpCode(secret: string, step: number): string {
  return hotp(decodeBase32(secret), step);
}

/** Milissegundos até a próxima janela TOTP (renovação do login nos tribunais). */
export function msUntilNextStep(nowMs = Date.now()): number {
  return (totpStep(nowMs) + 1) * TOTP_STEP_SECONDS * 1000 - nowMs;
}
