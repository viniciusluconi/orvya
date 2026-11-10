import { BRAZIL_STATES } from './states';
import { onlyDigits, toNameKey } from './text';

/**
 * Número CNJ `NNNNNNN-DD.AAAA.J.TR.OOOO`: validação pelo ISO 7064 módulo 97 e
 * tabela `J.TR` → sigla do tribunal. Reutilizado pelos cadastros e pela importação.
 */

export const CNJ_INVALID_MESSAGE = 'Número CNJ inválido. Confira os dígitos.';

export type CnjParts = {
  sequence: string;
  checkDigits: string;
  year: string;
  segment: string;
  court: string;
  origin: string;
};

/** Partes de um número com 20 dígitos (com ou sem máscara); `null` se não tiver 20 dígitos. */
export function parseCnjNumber(value: string): CnjParts | null {
  const digits = onlyDigits(value);
  if (digits.length !== 20) return null;
  return {
    sequence: digits.slice(0, 7),
    checkDigits: digits.slice(7, 9),
    year: digits.slice(9, 13),
    segment: digits.slice(13, 14),
    court: digits.slice(14, 16),
    origin: digits.slice(16, 20),
  };
}

/** Válido quando `BigInt(NNNNNNN + AAAA + J + TR + OOOO + DD) % 97n === 1n`. */
export { isValidCnj as isValidCnjNumber } from '@orvya/shared';
/** Máscara de exibição `0000000-00.0000.0.00.0000` (só com 20 dígitos). */
export { formatCnj as formatCnjNumber } from '@orvya/shared';
const STATE_BY_CODE = new Map(BRAZIL_STATES.map((state) => [state.code, state.uf.toLowerCase()]));

/**
 * Sigla do tribunal em minúsculas pelo `J.TR`; `null` = "Tribunal não
 * disponível".
 */
export function courtAliasFromCnj(value: string): string | null {
  const parts = parseCnjNumber(value);
  if (!parts) return null;
  const tr = parts.court;
  const trNumber = Number(tr);
  switch (parts.segment) {
    case '3':
      return 'stj';
    case '4':
      return trNumber >= 1 && trNumber <= 6 ? `trf${trNumber}` : null;
    case '5':
      if (tr === '00') return 'tst';
      return trNumber >= 1 && trNumber <= 24 ? `trt${trNumber}` : null;
    case '6': {
      if (tr === '00') return 'tse';
      if (tr === '07') return 'tre-dft';
      const uf = STATE_BY_CODE.get(tr);
      return uf ? `tre-${uf}` : null;
    }
    case '7':
      return 'stm';
    case '8': {
      if (tr === '07') return 'tjdft';
      const uf = STATE_BY_CODE.get(tr);
      return uf ? `tj${uf}` : null;
    }
    case '9':
      if (tr === '13') return 'tjmmg';
      if (tr === '21') return 'tjmrs';
      if (tr === '26') return 'tjmsp';
      return null;
    default:
      return null;
  }
}

// ---------- Grau ----------

/** Graus judiciais que aparecem na tela: "1º grau", "2º grau", "Tribunal Superior". */
export type DegreeCode = 'G1' | 'G2' | 'SUP';

/** Tribunais em que todo processo é de Tribunal Superior. */
const SUPERIOR_COURTS = new Set(['STF', 'STJ', 'TST', 'TSE', 'STM']);

const SECOND_DEGREE =
  /(^|[^A-Z0-9])(G2|TR|TRU|TEU|TNU)([^A-Z0-9]|$)|TURMA|RECURSAL|UNIFORMIZACAO|(^|[^0-9])2\S*\s*(GRAU|INSTANCIA)|SEGUND/;
const SUPERIOR_DEGREE = /(^|[^A-Z0-9])(SUP|CJF|CSJT)([^A-Z0-9]|$)|SUPERIOR|CONSELHO/;
const FIRST_DEGREE =
  /(^|[^A-Z0-9])(G1|JE)([^A-Z0-9]|$)|JUIZADO|ESTADUAL|(^|[^0-9])1\S*\s*(GRAU|INSTANCIA)|PRIMEIR/;

/**
 * Grau normalizado a partir do `grau` e do `tribunal` (sigla) informados pela fonte:
 * tribunais superiores → SUP; G2, TR, TRU, TEU, TNU, turma, recursal, uniformização ou 2º grau →
 * G2; SUP → SUP; G1, JE, Justiça Estadual ou 1ª instância → G1. Valor desconhecido → G1, com um
 * aviso no log.
 */
export function normalizeDegree(
  grau: string | null | undefined,
  tribunal: string | null | undefined,
): DegreeCode {
  const court = toNameKey(tribunal ?? '').replace(/[^A-Z]/g, '');
  if (SUPERIOR_COURTS.has(court)) return 'SUP';
  const key = toNameKey(grau ?? '');
  if (SECOND_DEGREE.test(key)) return 'G2';
  if (SUPERIOR_DEGREE.test(key)) return 'SUP';
  if (FIRST_DEGREE.test(key)) return 'G1';
  console.warn(`[cnj] Grau desconhecido "${grau ?? ''}" (tribunal "${tribunal ?? ''}"): usado 1º grau.`);
  return 'G1';
}
