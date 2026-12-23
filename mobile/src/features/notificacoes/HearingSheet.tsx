import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { MODALITY_LABEL, type MovementHearingSuggestion } from '@orvya/shared';
import { Button } from '@/components/Button';
import { Details } from '@/components/Card';
import { SelectField } from '@/components/Select';
import { Sheet } from '@/components/Sheet';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { openActivityForm } from '@/features/atividades/openActivityForm';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { errorMessage } from '@/lib/errors';
import { date } from '@/lib/format';
import { useRefreshAreas } from '@/lib/refresh';
import { space } from '@/theme';
import {
  ACTION_LABEL,
  EVENT_LABEL,
  needsCheck,
  suggestionPath,
  targetsOf,
  type SuggestionOrigin,
} from './hearing';
import { useSuggestionVotes } from './useSuggestionVotes';

/**
 * Revisão de uma sugestão de audiência: o que o tribunal informou, o texto do andamento e o que fazer. Criar e redesignar
 * abrem o formulário já preenchido; cancelar acontece aqui, porque não há o que preencher.
 */
export function HearingSheet({
  open,
  onClose,
  origin,
  suggestion,
}: {
  open: boolean;
  onClose: () => void;
  origin: SuggestionOrigin;
  suggestion: MovementHearingSuggestion;
}) {
  const perms = usePerms();
  const toast = useToast();
  const refresh = useRefreshAreas();
  const { vote, pending } = useSuggestionVotes(origin);
  const targets = targetsOf(suggestion);
  const [chosen, setChosen] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const { action, movementId, feedback } = suggestion;
  const target = chosen ?? (targets.length === 1 ? targets[0].value : null);
  const allowed = suggestion.canApply && !perms.readOnly;
  const changing = allowed && action !== 'CREATE';

  /** Tira a sugestão da notificação. Sem notificação, a própria audiência gravada já a esconde. */
  const settle = async () => {
    if (origin.alertId) await api.post(`${suggestionPath(origin, movementId)}/handled`);
    await refresh('alerts');
  };

  const openForm = () => {
    if (!leaving) return;
    setLeaving(false);
    openActivityForm(
      {
        type: 'HEARING',
        activityId: action === 'RESCHEDULE' ? target : null,
        movementId,
        hearing: suggestion,
        onSaved: () => void settle().catch((error) => toast.error(error)),
      },
      { matter: { id: origin.matter.id, label: origin.matter.title } },
    );
  };

  const cancelHearing = async () => {
    setSaving(true);
    const id = toast.loading('Cancelando audiência…');
    let canceled = false;
    try {
      await api.post(`/activities/${target}/cancel`, { sourceMovementId: movementId });
      canceled = true;
      await settle();
      toast.success('Audiência cancelada.', { id });
      onClose();
    } catch (error) {
      if (canceled)
        toast.warning('Audiência cancelada, mas a sugestão continua na notificação.', {
          id,
          description: errorMessage(error),
        });
      else toast.error(error, { id });
    } finally {
      setSaving(false);
      if (canceled) void refresh('activities');
    }
  };

  const dismiss = async () => {
    setSaving(true);
    try {
      await settle();
      toast.success('Sugestão dispensada.');
      onClose();
    } catch (error) {
      toast.error(error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      onClosed={openForm}
      locked={saving}
      title="Sugestão de audiência"
      footer={
        allowed &&
        (action === 'CANCEL' ? (
          <Button
            title="Confirmar cancelamento"
            variant="danger"
            size="lg"
            style={styles.fill}
            loading={saving}
            disabled={!target}
            onPress={() => void cancelHearing()}
          />
        ) : (
          <Button
            title={ACTION_LABEL[action]}
            size="lg"
            style={styles.fill}
            disabled={saving || (action === 'RESCHEDULE' && !target)}
            onPress={() => {
              setLeaving(true);
              onClose();
            }}
          />
        ))
      }
    >
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.heading}>
          <Text variant="strong">{EVENT_LABEL[suggestion.event]}</Text>
          {!!origin.matter.title && <Text tone="muted">{origin.matter.title}</Text>}
        </View>
        {needsCheck(suggestion) && (
          <Banner tone="warning">Confira a data no andamento antes de salvar.</Banner>
        )}
        <Details
          inline
          items={[
            { label: 'Tipo', value: suggestion.title },
            { label: 'Data', value: date(suggestion.date) || 'Não identificada' },
            { label: 'Horário', value: suggestion.time ?? 'Não identificado' },
            {
              label: 'Modalidade',
              value: suggestion.modality && MODALITY_LABEL[suggestion.modality],
              hidden: !suggestion.modality,
            },
            { label: 'Local', value: suggestion.location, hidden: !suggestion.location },
            { label: 'Link', value: suggestion.meetingUrl, hidden: !suggestion.meetingUrl },
            // A única audiência do processo não é uma escolha: aparece inteira, para conferir antes de mudar.
            { label: 'Audiência ativa', value: targets[0]?.label, hidden: !changing || targets.length !== 1 },
          ]}
        />
        {suggestion.event === 'RESCHEDULED' && action === 'CREATE' && (
          <Text tone="muted">Não há audiência ativa neste processo: a sugestão é criar uma nova.</Text>
        )}
        {changing && targets.length !== 1 && (
          <SelectField
            label="Audiência ativa"
            placeholder="Selecione a audiência"
            value={target}
            options={targets}
            disabled={saving}
            onChange={setChosen}
          />
        )}
        {!allowed && <Text tone="muted">Seu acesso permite consultar esta sugestão.</Text>}
        {!!suggestion.excerpt && <Excerpt text={suggestion.excerpt} />}
        <View style={styles.feedback}>
          <Text variant="small" tone="muted">
            Sua avaliação ajusta as próximas sugestões.
          </Text>
          <View style={styles.votes}>
            <Button
              title="Correta"
              icon="thumbs-up"
              size="sm"
              variant={feedback === 'UP' ? 'primary' : 'neutral'}
              disabled={pending || saving}
              accessibilityLabel="Sugestão correta"
              accessibilityHint={feedback === 'UP' ? 'Desfaz a avaliação' : undefined}
              onPress={() => void vote(suggestion, 'UP')}
            />
            <Button
              title="Incorreta"
              icon="thumbs-down"
              size="sm"
              variant="neutral"
              disabled={pending || saving}
              accessibilityLabel="Sugestão incorreta"
              accessibilityHint="A sugestão deixa de aparecer"
              onPress={() => {
                onClose();
                void vote(suggestion, 'DOWN');
              }}
            />
            {!!origin.alertId && (
              <Button
                title="Dispensar"
                size="sm"
                variant="link"
                disabled={pending || saving}
                accessibilityLabel="Dispensar sugestão"
                onPress={() => void dismiss()}
              />
            )}
          </View>
        </View>
      </ScrollView>
    </Sheet>
  );
}

const LINES = 5;

/** Texto do andamento: é nele que a pessoa confere a data. */
function Excerpt({ text }: { text: string }) {
  const [whole, setWhole] = useState(false);
  const long = text.length > 240 || text.split('\n').length > LINES;
  return (
    <View style={styles.excerpt}>
      <Text variant="small" tone="muted">
        Andamento do tribunal
      </Text>
      <Text selectable numberOfLines={whole || !long ? undefined : LINES}>
        {text}
      </Text>
      {long && (
        <Button
          title={whole ? 'Ler menos' : 'Ler mais'}
          variant="link"
          size="sm"
          style={styles.more}
          onPress={() => setWhole(!whole)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { gap: space.lg, paddingHorizontal: space.lg, paddingBottom: space.sm },
  heading: { gap: 2 },
  excerpt: { gap: space.xs },
  more: { alignSelf: 'flex-start', marginLeft: -space.sm },
  feedback: { gap: space.sm },
  votes: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
});
