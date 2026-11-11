import type { ActivityType } from '@orvya/shared';

/**
 * Cor de cada tipo (faixa, fundo claro na agenda, cartões e gráficos), da paleta da marca: tarefa em Azul Orvya, evento
 * em verde, prazo em vermelho e audiência em Marinho (tons claros no tema escuro, definidos em styles/shadcn.css).
 * Textos usam o tom com contraste adequado.
 */
export const TYPE_COLOR: Record<ActivityType, string> = {
  TASK: 'var(--activity-task)',
  EVENT: 'var(--activity-event)',
  DEADLINE: 'var(--activity-deadline)',
  HEARING: 'var(--activity-hearing)',
  RECORD: 'var(--muted-foreground)',
};
export const TYPE_TEXT_COLOR: Record<ActivityType, string> = {
  TASK: 'var(--foreground)',
  EVENT: 'var(--foreground)',
  DEADLINE: 'var(--destructive)',
  HEARING: 'var(--foreground)',
  RECORD: 'var(--foreground)',
};
