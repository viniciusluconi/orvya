import { useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { MODALITY_LABEL, type HearingSuggestionVote, type MovementHearingSuggestion } from '@orvya/shared';
import { ActionChip, ActionChipButton, Field, Icon, Modal, ModalActions, Select, useToast } from '@orvya/ui';
import { useQuickAdd } from '@/app/quickAdd';
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { invalidateActivities } from '../activities/api';
import type { AlertRow } from './types';

const ACTION = {
  CREATE: 'Criar audiência',
  RESCHEDULE: 'Redesignar audiência',
  CANCEL: 'Cancelar audiência',
} as const;
const EVENT = {
  SCHEDULED: 'Audiência agendada',
  RESCHEDULED: 'Audiência redesignada',
  CANCELED: 'Audiência cancelada',
} as const;
const dateLabel = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;

export function hearingSuggestionLabel(suggestion: MovementHearingSuggestion) {
  return [
    ACTION[suggestion.action],
    suggestion.date ? dateLabel(suggestion.date) : null,
    suggestion.time,
    suggestion.modality ? MODALITY_LABEL[suggestion.modality] : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

type QuickAdd = ReturnType<typeof useQuickAdd>;

/** Onde a sugestão foi aberta: no aviso (`id`) ou na lista de andamentos do processo, que não depende de aviso. */
export type HearingSuggestionOrigin = Pick<AlertRow, 'matter'> & { id?: string };

const suggestionPath = (origin: HearingSuggestionOrigin, movementId: string) =>
  `${origin.id ? `/alerts/${origin.id}` : `/matters/${origin.matter!.id}`}/hearing-suggestions/${movementId}`;

/** A mesma sugestão aparece nas notificações e na lista de andamentos: as duas são atualizadas juntas. */
const refreshSuggestions = (qc: QueryClient, origin: HearingSuggestionOrigin) =>
  Promise.all([
    qc.invalidateQueries({ queryKey: ['alerts'] }),
    qc.invalidateQueries({ queryKey: ['matters', origin.matter!.id, 'hearing-suggestions'] }),
  ]);

/** Sem aviso não há o que marcar: a audiência gravada já traz o andamento de origem e oculta a sugestão. */
async function markHandled(qc: QueryClient, origin: HearingSuggestionOrigin, movementId: string) {
  if (origin.id) await api.post(`${suggestionPath(origin, movementId)}/handled`);
  await refreshSuggestions(qc, origin);
}

/** Formulário da audiência já preenchido com o que o andamento trouxe; ao salvar, a sugestão deixa de aparecer. */
async function openHearingForm(
  quickAdd: QuickAdd,
  qc: QueryClient,
  onError: (error: unknown) => void,
  origin: HearingSuggestionOrigin,
  suggestion: MovementHearingSuggestion,
  activityId?: string,
) {
  await quickAdd('HEARING', {
    matterId: origin.matter!.id,
    matterLabel: origin.matter!.title,
    movementId: suggestion.movementId,
    editId: suggestion.action === 'RESCHEDULE' ? activityId : undefined,
    hearingSuggestion: suggestion,
    onSaved: () => {
      void markHandled(qc, origin, suggestion.movementId).catch(onError);
    },
  });
}

/**
 * Ação da badge: criar (ou redesignar a única audiência ativa) abre direto o formulário preenchido; cancelar,
 * escolher entre várias audiências ou só consultar passa pela revisão. `element` deve ficar fora de gavetas
 * que fecham ao abrir o formulário (o painel de alertas), para a revisão não sumir junto.
 */
export function useHearingSuggestionAction() {
  const quickAdd = useQuickAdd();
  const perms = usePerms();
  const qc = useQueryClient();
  const toast = useToast();
  const [review, setReview] = useState<{
    origin: HearingSuggestionOrigin;
    suggestion: MovementHearingSuggestion;
  } | null>(null);
  const open = (origin: HearingSuggestionOrigin, suggestion: MovementHearingSuggestion) => {
    if (!origin.matter) return;
    const candidates = suggestion.activities.filter((activity) => activity.canApply);
    const direct =
      suggestion.canApply &&
      !perms.readOnly &&
      (suggestion.action === 'CREATE' || (suggestion.action === 'RESCHEDULE' && candidates.length === 1));
    if (direct)
      void openHearingForm(
        quickAdd,
        qc,
        (error) => toast.error(errorMessage(error)),
        origin,
        suggestion,
        candidates[0]?.id,
      );
    else setReview({ origin, suggestion });
  };
  const element = review ? (
    <HearingSuggestionReview
      origin={review.origin}
      suggestion={review.suggestion}
      onClose={() => setReview(null)}
    />
  ) : null;
  return { open, element };
}

/** Abaixo desta confiança (extração ajustada pelo histórico de votos) a badge pede conferência. */
const LOW_CONFIDENCE = 0.5;

/**
 * Polegar para cima/baixo: o voto ajuda a ajustar as próximas sugestões (docs/SUGESTOES_AUDIENCIA.md).
 * Repetir o mesmo voto o desfaz; o negativo oculta a sugestão, com opção de desfazer.
 */
function useHearingFeedback(origin: HearingSuggestionOrigin) {
  const qc = useQueryClient();
  const toast = useToast();
  const [pending, setPending] = useState<string | null>(null);
  const path = (movementId: string) => `${suggestionPath(origin, movementId)}/feedback`;
  const refresh = () => refreshSuggestions(qc, origin);
  const undo = (movementId: string) =>
    api
      .del(path(movementId))
      .then(refresh)
      .catch((error) => toast.error(errorMessage(error)));
  const vote = async (suggestion: MovementHearingSuggestion, value: HearingSuggestionVote) => {
    if (pending) return;
    setPending(suggestion.movementId);
    try {
      if (suggestion.feedback === value) await api.del(path(suggestion.movementId));
      else await api.post(path(suggestion.movementId), { vote: value });
      await refresh();
      if (value === 'DOWN' && suggestion.feedback !== 'DOWN')
        toast.success('Sugestão marcada como incorreta. Ela não será exibida novamente.', {
          action: { label: 'Desfazer', onClick: () => void undo(suggestion.movementId) },
        });
      else if (value === 'UP' && suggestion.feedback !== 'UP')
        toast.success('Obrigado! A sugestão foi marcada como correta.');
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(null);
    }
  };
  return { vote, pending };
}

/** Chips curtos das sugestões de audiência do alerta. `onSelect` substitui a ação padrão (ex.: fechar a gaveta antes). */
export function HearingSuggestions({
  alert,
  onSelect,
}: {
  alert: AlertRow;
  onSelect?: (suggestion: MovementHearingSuggestion) => void;
}) {
  return (
    <HearingSuggestionBadges
      origin={alert}
      suggestions={alert.hearingSuggestions ?? []}
      onSelect={onSelect}
    />
  );
}

export function HearingSuggestionBadges({
  origin,
  suggestions,
  onSelect,
}: {
  origin: HearingSuggestionOrigin;
  suggestions: MovementHearingSuggestion[];
  onSelect?: (suggestion: MovementHearingSuggestion) => void;
}) {
  const action = useHearingSuggestionAction();
  const feedback = useHearingFeedback(origin);
  if (!origin.matter || !suggestions.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2" aria-label="Sugestões para audiências">
      {suggestions.map((suggestion) => {
        const label = hearingSuggestionLabel(suggestion);
        const low = suggestion.confidence < LOW_CONFIDENCE && suggestion.feedback !== 'UP';
        const busy = feedback.pending === suggestion.movementId;
        return (
          // O chip de ação do design system: 24 px de altura, o rótulo e os
          // polegares ocupando toda a altura, e o tracejado quando a sugestão pede conferência.
          <ActionChip
            key={suggestion.movementId}
            dashed={low}
            groupLabel={`Sugestão de audiência: ${label}`}
            icon={<Icon name="calendar-check" aria-hidden />}
            aria-label={`Sugestão: ${label}`}
            title={low ? 'Sugestão com baixa confiança: confira a data no andamento.' : undefined}
            onClick={() => (onSelect ? onSelect(suggestion) : action.open(origin, suggestion))}
            actions={
              <>
                <ActionChipButton
                  label="Sugestão correta"
                  disabled={busy}
                  className="aria-pressed:bg-primary/15 aria-pressed:text-primary-text"
                  aria-pressed={suggestion.feedback === 'UP'}
                  onClick={() => void feedback.vote(suggestion, 'UP')}
                >
                  <Icon name="thumbs-up" aria-hidden />
                </ActionChipButton>
                <ActionChipButton
                  label="Sugestão incorreta"
                  disabled={busy}
                  className="aria-pressed:bg-primary/15 aria-pressed:text-primary-text"
                  aria-pressed={suggestion.feedback === 'DOWN'}
                  onClick={() => void feedback.vote(suggestion, 'DOWN')}
                >
                  <Icon name="thumbs-down" aria-hidden />
                </ActionChipButton>
              </>
            }
          >
            {label}
          </ActionChip>
        );
      })}
      {action.element}
    </div>
  );
}

function HearingSuggestionReview({
  origin,
  suggestion,
  onClose,
}: {
  origin: HearingSuggestionOrigin;
  suggestion: MovementHearingSuggestion;
  onClose: () => void;
}) {
  const quickAdd = useQuickAdd();
  const perms = usePerms();
  const qc = useQueryClient();
  const toast = useToast();
  const candidates = suggestion.activities.filter((activity) => activity.canApply);
  const [activityId, setActivityId] = useState(candidates.length === 1 ? candidates[0].id : '');
  const [saving, setSaving] = useState(false);
  const canApply = suggestion.canApply && !perms.readOnly && (suggestion.action === 'CREATE' || !!activityId);
  const apply = async () => {
    if (!canApply || saving) return;
    if (suggestion.action !== 'CANCEL') {
      await openHearingForm(
        quickAdd,
        qc,
        (error) => toast.error(errorMessage(error)),
        origin,
        suggestion,
        activityId,
      );
      onClose();
      return;
    }
    setSaving(true);
    const toastId = toast.loading('Cancelando audiência…');
    let canceled = false;
    try {
      await api.post(`/activities/${activityId}/cancel`, { sourceMovementId: suggestion.movementId });
      canceled = true;
      await markHandled(qc, origin, suggestion.movementId);
      invalidateActivities(qc);
      toast.success('Audiência cancelada.', { id: toastId });
      onClose();
    } catch (error) {
      // Cancelada, mas a sugestão não saiu do alerta: resultado parcial.
      if (canceled) {
        invalidateActivities(qc);
        toast.warning('Audiência cancelada, mas a sugestão continua na notificação.', {
          id: toastId,
          description: errorMessage(error),
        });
      } else toast.error(errorMessage(error), { id: toastId });
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Revisar sugestão de audiência"
      footer={
        <ModalActions
          onCancel={onClose}
          cancelLabel="Fechar"
          cancelDisabled={saving}
          onConfirm={apply}
          disabled={!canApply || saving}
          loading={saving}
          danger={suggestion.action === 'CANCEL'}
          confirmLabel={suggestion.action === 'CANCEL' ? 'Confirmar cancelamento' : 'Revisar atividade'}
        />
      }
    >
      <div className="space-y-4 text-sm font-normal text-foreground">
        <p>
          <strong>{EVENT[suggestion.event]}</strong>
          <br />
          {origin.matter!.title}
        </p>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 [&_dd]:[overflow-wrap:anywhere]">
          <dt>Tipo</dt>
          <dd>{suggestion.title}</dd>
          <dt>Data</dt>
          <dd>{suggestion.date ? dateLabel(suggestion.date) : 'Não identificada'}</dd>
          <dt>Horário</dt>
          <dd>{suggestion.time ?? 'Não identificado'}</dd>
          {suggestion.modality && (
            <>
              <dt>Modalidade</dt>
              <dd>{MODALITY_LABEL[suggestion.modality]}</dd>
            </>
          )}
          {suggestion.location && (
            <>
              <dt>Local</dt>
              <dd className="break-words">{suggestion.location}</dd>
            </>
          )}
          {suggestion.meetingUrl && (
            <>
              <dt>Link</dt>
              <dd className="break-all">{suggestion.meetingUrl}</dd>
            </>
          )}
        </dl>
        {suggestion.event === 'RESCHEDULED' && suggestion.action === 'CREATE' && (
          <p>Não há audiência ativa neste processo: a sugestão é criar uma nova.</p>
        )}
        {suggestion.action !== 'CREATE' && (
          <Field label="Audiência ativa" htmlFor="hearing-suggestion-activity">
            <Select
              id="hearing-suggestion-activity"
              value={activityId}
              onChange={(event) => setActivityId(event.target.value)}
              placeholder="Selecione a audiência"
              options={candidates.map((activity) => ({
                value: activity.id,
                label: `${activity.title}${activity.startAt ? ` · ${dateTime(activity.startAt)}` : ''}`,
              }))}
            />
          </Field>
        )}
        {(!suggestion.canApply || perms.readOnly) && (
          <p className="text-muted-foreground">Seu acesso permite consultar esta sugestão.</p>
        )}
      </div>
    </Modal>
  );
}
