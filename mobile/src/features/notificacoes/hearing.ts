import { MODALITY_LABEL, type MovementHearingSuggestion } from '@orvya/shared';
import { date, dateTime } from '@/lib/format';

/** Sugestões de audiência que o servidor lê nos andamentos do tribunal. */

export const ACTION_LABEL = {
  CREATE: 'Criar audiência',
  RESCHEDULE: 'Redesignar audiência',
  CANCEL: 'Cancelar audiência',
} as const;

export const EVENT_LABEL = {
  SCHEDULED: 'Audiência agendada',
  RESCHEDULED: 'Audiência redesignada',
  CANCELED: 'Audiência cancelada',
} as const;

/** "Criar audiência · 14/01/2027 · 14:00 · Virtual": só o que o andamento informou. */
export const suggestionLabel = (suggestion: MovementHearingSuggestion) =>
  [
    ACTION_LABEL[suggestion.action],
    date(suggestion.date),
    suggestion.time,
    suggestion.modality && MODALITY_LABEL[suggestion.modality],
  ]
    .filter(Boolean)
    .join(' · ');

/** Leitura com baixa confiança, até alguém dizer que está certa. */
export const needsCheck = ({ confidence, feedback }: MovementHearingSuggestion) =>
  confidence < 0.5 && feedback !== 'UP';

/** Audiências do processo em que a pessoa pode aplicar a sugestão. A data vem antes: num campo estreito, ela não some. */
export const targetsOf = ({ activities }: MovementHearingSuggestion) =>
  activities
    .filter((activity) => activity.canApply)
    .map(({ id, title, startAt }) => ({
      value: id,
      label: startAt ? `${dateTime(startAt)} · ${title}` : title,
    }));

/** De onde a sugestão foi aberta: uma notificação ou os andamentos do processo, que não dependem dela. */
export interface SuggestionOrigin {
  matter: { id: string; title: string };
  alertId?: string;
}

export const suggestionPath = ({ matter, alertId }: SuggestionOrigin, movementId: string) =>
  `${alertId ? `/alerts/${alertId}` : `/matters/${matter.id}`}/hearing-suggestions/${movementId}`;
