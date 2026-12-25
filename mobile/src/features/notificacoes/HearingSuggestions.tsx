import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { MovementHearingSuggestion } from '@orvya/shared';
import { Card } from '@/components/Card';
import { GlassPressable } from '@/components/Glass';
import { Icon } from '@/components/Icon';
import { Menu, spokenActions, type MenuContent } from '@/components/Menu';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { size, space } from '@/theme';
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
    <Card title="Sugestões de audiência" icon="calendar-check">
      {chips}
    </Card>
  );
}

/** Uma etiqueta por sugestão. Tocar abre a revisão; segurar, a avaliação. */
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
        const votes: MenuContent = {
          actions: [
            {
              label: 'Sugestão correta',
              icon: 'check-circle',
              onPress: () => void vote(suggestion, 'UP'),
            },
            {
              label: 'Sugestão incorreta',
              icon: 'times-circle',
              onPress: () => void vote(suggestion, 'DOWN'),
            },
          ],
        };
        return (
          <Menu key={suggestion.movementId} menu={votes} trigger="hold" style={styles.chip}>
            <GlassPressable
              height={size.small}
              accessibilityRole="button"
              accessibilityLabel={`Sugestão: ${label}`}
              accessibilityHint={
                needsCheck(suggestion) ? 'Confira a data no andamento antes de salvar.' : 'Abre a revisão'
              }
              accessibilityActions={spokenActions(votes)}
              onAccessibilityAction={({ nativeEvent }) =>
                votes.actions.find((item) => item.label === nativeEvent.actionName)?.onPress()
              }
              onPress={() => {
                setReviewing(suggestion);
                setOpen(true);
              }}
              contentStyle={styles.content}
            >
              <Icon name={needsCheck(suggestion) ? 'calendar-alt' : 'calendar-check'} size="small" />
              <Text variant="small" style={styles.text}>
                {label}
              </Text>
            </GlassPressable>
          </Menu>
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
  chip: { maxWidth: '100%' },
  content: {
    flexDirection: 'row',
    gap: space.sm - 2,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  text: { flexShrink: 1 },
});
