// Dinheiro (string decimal na API) e retenções de faturamento (doc 01 §5.5).

export const toCents = (v: string | number | null | undefined): number => {
  if (v === null || v === undefined || v === '') return 0;
  return Math.round(Number(v) * 100);
};
export const fromCents = (c: number): string => (c / 100).toFixed(2);

export function formatBRL(v: string | number | null | undefined): string {
  const n = typeof v === 'string' ? Number(v) : v ?? 0;
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number.isFinite(n) ? n : 0);
}

/** Converte "1.234,56" ou "1234.56" em "1234.56". */
export function parseBRL(input: string): string {
  const s = (input ?? '').trim().replace(/[R$\s]/g, '');
  if (!s) return '0.00';
  const normalized = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
  const n = Number(normalized);
  return Number.isFinite(n) ? n.toFixed(2) : '0.00';
}

export interface TaxRule {
  name: string;
  pct: number;
  minRetention: number;
}

export interface TaxResult {
  name: string;
  pct: number;
  base: string;
  value: string;
  applied: boolean;
}

/**
 * Calcula retenções sobre a base tributável (honorários; reembolso de despesas não entra — HIP 6 do doc 08).
 * Retenção só é aplicada quando o valor calculado atinge o mínimo; Simples Nacional isenta.
 */
export function computeRetentions(taxableCents: number, rules: TaxRule[], simplesNacional: boolean): {
  taxes: TaxResult[];
  totalRetainedCents: number;
} {
  let total = 0;
  const taxes = rules.map((r) => {
    const value = Math.round((taxableCents * r.pct) / 100);
    const applied = !simplesNacional && value >= Math.round(r.minRetention * 100);
    if (applied) total += value;
    return { name: r.name, pct: r.pct, base: fromCents(taxableCents), value: fromCents(applied ? value : 0), applied };
  });
  return { taxes, totalRetainedCents: total };
}

export const DEFAULT_TAX_RULES: TaxRule[] = [
  { name: 'PCC', pct: 4.65, minRetention: 10 },
  { name: 'IRRF', pct: 1.5, minRetention: 10 },
];
