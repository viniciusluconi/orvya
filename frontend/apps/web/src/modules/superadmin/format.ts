// Rótulos e formatações comuns às telas do painel.

export const CYCLE_OPTIONS = [
  { value: 'MONTHLY', label: 'Mensal' },
  { value: 'YEARLY', label: 'Anual' },
];

export const cycleLabel = (cycle?: string | null) => (cycle === 'YEARLY' ? 'Anual' : 'Mensal');

/** Perfis de usuário de escritório. */
export const PROFILE_LABEL: Record<string, string> = {
  COLLABORATOR: 'Colaborador',
  SUPERVISED_LAWYER: 'Adv. supervisionado',
  AUTONOMOUS_LAWYER: 'Adv. com autonomia',
  COORDINATOR: 'Coordenador',
};

/** Valor para `<input type="datetime-local">` no fuso do navegador. */
export function localDateTime(value: string | null | undefined) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** `2026-03` → `mar/26`. */
export function monthLabel(ym: string) {
  const [year, month] = ym.split('-');
  const names = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  return `${names[Number(month) - 1] ?? month}/${year?.slice(2)}`;
}

export const pct = (value: number | null | undefined) =>
  `${Number(value ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
