import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { MovementHearingSuggestion } from '@orvya/shared';
import { Card } from '@/components/Card';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { showMenu } from '@/lib/dialogs';
import { alpha, colors, radius, space } from '@/theme';
import { needsCheck, suggestionLabel, type SuggestionOrigin } from './hearing';
import { HearingSheet } from './HearingSheet';
import { useSuggestionVotes } from './useSuggestionVotes';

/**
 * Sugestões de audiência lidas nos andamentos de um processo. Sem sugestões, não ocupa espaço. Com `movementId`, só as
 * daquele andamento, para ficar logo abaixo dele; sem, todas num cartão.
 */
export function HearingSuggestions({
  matterId,
  matterTitle,
  movementId,
}: {
  matterId: string;
  /** Nome do processo, para a revisão e o formulário. Sem ele, vale o que o detalhe do processo já carregou. */
  matterTitle?: string;
  movementId?: string;
}) {
  const client = useQueryClient();
  const { data } = useQuery({
    // Em `alerts`: a mesma sugestão aparece na notificação, e as duas mudam juntas.
    queryKey: ['alerts', 'hearing-suggestions', matterId],
    queryFn: ({ signal }) =>
      api.get<{ items: MovementHearingSuggestion[] }>(`/matters/${matterId}/hearing-suggestions`, undefined, {
        signal,
      }),
  });
  const suggestions = (data?.items ?? []).filter((item) => !movementId || item.movementId === movementId);
  if (!suggestions.length) return null;
  const loaded = client.getQueryData<{ matter?: { title?: string } }>(['matters', matterId, 'overview']);
  const chips = (
    <HearingChips
      origin={{ matter: { id: matterId, title: matterTitle ?? loaded?.matter?.title ?? '' } }}
      suggestions={suggestions}
    />
  );
  if (movementId) return chips;
  return (
    <Card title="Sugestões de audiência" icon="calendar-check" compact>
      {chips}
    </Card>
  );
}

/** Uma etiqueta por sugestão. O toque abre a revisão; o toque longo, a avaliação. */
export function HearingChips({
  origin,
  suggestions,
}: {
  origin: SuggestionOrigin;
  suggestions: MovementHearingSuggestion[];
}) {
  const { vote } = useSuggestionVotes(origin);
  const [reviewing, setReviewing] = useState<MovementHearingSuggestion | null>(null);
  const [open, setOpen] = useState(false);
  // Depois de um voto a lista vem de novo: a revisão aberta mostra a versão atual.
  const current = suggestions.find((item) => item.movementId === reviewing?.movementId) ?? reviewing;
  return (
    <View style={styles.chips}>
      {suggestions.map((suggestion) => {
        const label = suggestionLabel(suggestion);
        const votes = [
          { label: 'Sugestão correta', onPress: () => void vote(suggestion, 'UP') },
          { label: 'Sugestão incorreta', onPress: () => void vote(suggestion, 'DOWN') },
        ];
        return (
          <Pressable
            key={suggestion.movementId}
            accessibilityRole="button"
            accessibilityLabel={`Sugestão: ${label}`}
            accessibilityHint={
              needsCheck(suggestion) ? 'Confira a data no andamento antes de salvar.' : 'Abre a revisão'
            }
            accessibilityActions={votes.map((item) => ({ name: item.label, label: item.label }))}
            onAccessibilityAction={({ nativeEvent }) =>
              votes.find((item) => item.label === nativeEvent.actionName)?.onPress()
            }
            hitSlop={6}
            onPress={() => {
              setReviewing(suggestion);
              setOpen(true);
            }}
            onLongPress={() => showMenu(votes, { title: label })}
            style={({ pressed }) => [
              styles.chip,
              needsCheck(suggestion) && styles.dashed,
              pressed && { backgroundColor: colors.primary100 },
            ]}
          >
            <Icon name="calendar-check" size={14} color={colors.primary} />
            <Text variant="tiny" tone="primary" style={styles.text}>
              {label}
            </Text>
          </Pressable>
        );
      })}
      {current && (
        <HearingSheet
          key={current.movementId}
          open={open}
          onClose={() => setOpen(false)}
          origin={origin}
          suggestion={current}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm - 2,
    maxWidth: '100%',
    minHeight: 32,
    paddingHorizontal: space.sm + 2,
    paddingVertical: space.xs,
    borderWidth: 1,
    borderColor: alpha(colors.primary, 0.6),
    borderRadius: radius.chip,
    backgroundColor: colors.background,
  },
  dashed: { borderStyle: 'dashed' },
  text: { flexShrink: 1, textTransform: 'uppercase' },
});
