import type { ActivityType } from '@orvya/shared';

/**
 * Cor de cada tipo (faixa, fundo claro na agenda, cartões e gráficos), com matizes distintos para
 * diferenciar tarefa, evento, prazo e audiência; textos usam o tom com contraste adequado.
 */
export const TYPE_COLOR: Record<ActivityType, string> = {
  TASK: 'var(--color-blue-600)',
  EVENT: 'var(--color-emerald-600)',
  DEADLINE: 'var(--destructive)',
  HEARING: 'var(--color-violet-600)',
  RECORD: 'var(--muted-foreground)',
};
export const TYPE_TEXT_COLOR: Record<ActivityType, string> = {
  TASK: 'var(--foreground)',
  EVENT: 'var(--foreground)',
  DEADLINE: 'var(--destructive)',
  HEARING: 'var(--foreground)',
  RECORD: 'var(--foreground)',
};
