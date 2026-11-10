/** Remove acentos (diacríticos) mantendo as letras base. */
export function removeAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** Tira espaços das pontas e junta espaços repetidos. */
export function collapseSpaces(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/**
 * Chave de comparação de nomes: sem espaços nas pontas nem repetidos,
 * em MAIÚSCULAS e sem acentos.
 */
export function toNameKey(value: string): string {
  return removeAccents(collapseSpaces(value)).toUpperCase();
}

export { onlyDigits } from "@orvya/shared";

/** Concorda o número: plural("dia", "dias", 2) → "dias". */
export function plural(singular: string, pluralForm: string, count: number): string {
  return count === 1 ? singular : pluralForm;
}
