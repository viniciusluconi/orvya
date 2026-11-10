/** CPF: 11 dígitos com dígitos verificadores pelo módulo 11. */
export { isValidCpf } from '@orvya/shared';

/** CNPJ sem máscara, em maiúsculas (aceita o formato alfanumérico). */
export function normalizeCnpj(value: string): string {
  return value.toUpperCase().replace(/[^0-9A-Z]/g, '');
}
