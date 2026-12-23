import { ACTIVITY_TYPE_LABEL } from '@orvya/shared';
import type { UseQueryResult } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { Button, IconButton } from '@/components/Button';
import { Card } from '@/components/Card';
import { Skeleton } from '@/components/Loading';
import { Text } from '@/components/Text';
import { addActions } from '@/features/comum/addActions';
import { usePerms } from '@/lib/auth';
import { showMenu } from '@/lib/dialogs';
import { colors, hairline, space } from '@/theme';
import { ActivityTypeBadge } from './ActivityTypeBadge';
import { activityWhen, assignHref, originNote, publicationName } from './rules';
import type { PublicationActivity, PublicationDetail, PublicationSuggestion } from './types';

/**
 * Atividades da publicação: enquanto ela está recebida, o que o texto indica, para revisar no formulário que também a
 * conclui; em todas, as que já foram criadas e o "+" para uma avulsa, que não muda a situação.
 */
export function PublicationActivitiesCard({
  publication: p,
  suggestions,
}: {
  publication: PublicationDetail;
  suggestions: UseQueryResult<PublicationSuggestion[]>;
}) {
  const perms = usePerms();
  const received = p.status === 'RECEIVED';
  const add =
    p.status === 'REJECTED'
      ? []
      : addActions(
          perms,
          ['DEADLINE', 'HEARING', 'TASK', 'EVENT'],
          { matter: p.matter, publication: { id: p.id, label: publicationName(p) } },
          { descricao: originNote(p) },
        );
  const addLabel = received ? 'Adicionar atividade sem concluir a publicação' : 'Adicionar atividade';
  // Sem resposta (ou com falha), o cartão só oferece criar as atividades à mão.
  const found = suggestions.data ?? [];
  const reading = received && suggestions.isLoading;
  const { activities } = p;
  const hidden = activities ? p.activitiesCount - activities.length : 0;
  // Quem só consulta não tem o botão de criar: sem sugestões, o cartão ficaria vazio.
  const nothing = p.activitiesCount === 0 && (!received || (perms.readOnly && !reading && !found.length));

  return (
    <Card
      title="Atividades"
      action={
        add.length > 0 && (
          <IconButton
            icon="plus"
            label={addLabel}
            color={colors.primary}
            onPress={() => showMenu(add, { title: addLabel })}
          />
        )
      }
    >
      <View style={styles.content}>
        {received && (
          <View style={styles.section}>
            {(reading || found.length > 0) && <SectionLabel>Sugestões a partir do texto</SectionLabel>}
            {reading ? (
              <>
                <Skeleton height={36} />
                <Skeleton height={36} />
              </>
            ) : (
              found.map((suggestion, index) => (
                <SuggestionRow key={index} suggestion={suggestion} divided={index > 0} />
              ))
            )}
            {!perms.readOnly && (
              <Button
                title={
                  found.length > 1
                    ? `Revisar e criar as ${found.length} atividades`
                    : found.length
                      ? 'Revisar e criar a atividade'
                      : 'Criar atividades'
                }
                variant={found.length ? 'primary' : 'neutral'}
                block
                disabled={reading}
                onPress={() => router.push(assignHref(p.id))}
                style={styles.review}
              />
            )}
          </View>
        )}
        {!activities && p.activitiesCount > 0 && <Skeleton height={36} />}
        {!!activities?.length && (
          <View style={[styles.section, received && styles.created]}>
            {received && <SectionLabel>Já criadas</SectionLabel>}
            {activities.map((activity, index) => (
              <ActivityLine key={activity.id} activity={activity} divided={index > 0} />
            ))}
          </View>
        )}
        {nothing && <Text tone="muted">Nenhuma atividade criada a partir desta publicação.</Text>}
        {hidden > 0 && (
          <Text variant="small" tone="muted">
            {hidden === 1
              ? 'Mais 1 atividade que você não tem acesso para ver.'
              : `Mais ${hidden} atividades que você não tem acesso para ver.`}
          </Text>
        )}
      </View>
    </Card>
  );
}

function SectionLabel({ children }: { children: string }) {
  return (
    <Text variant="smallStrong" tone="muted" accessibilityRole="header" style={styles.label}>
      {children}
    </Text>
  );
}

function SuggestionRow({ suggestion, divided }: { suggestion: PublicationSuggestion; divided: boolean }) {
  return (
    <View accessible style={[styles.row, divided && styles.divided]}>
      <ActivityTypeBadge type={suggestion.type} />
      <View style={styles.rowText}>
        <Text>{suggestion.title}</Text>
        <Text variant="small" tone={suggestion.type === 'DEADLINE' ? 'danger' : 'muted'}>
          {`${ACTIVITY_TYPE_LABEL[suggestion.type]} · ${activityWhen(suggestion)}`}
        </Text>
        {/* Inteiro: é por ele que se confere a contagem do prazo. O web corta e mostra o resto com o mouse em cima. */}
        {!!suggestion.reason && (
          <Text variant="small" tone="muted">
            {suggestion.reason}
          </Text>
        )}
      </View>
    </View>
  );
}

const CLOSED: Partial<Record<PublicationActivity['status'], ReactNode>> = {
  DONE: <Badge tone="success">Concluída</Badge>,
  CANCELED: <Badge tone="danger">Cancelada</Badge>,
};

function ActivityLine({ activity, divided }: { activity: PublicationActivity; divided: boolean }) {
  const details = [activityWhen(activity), activity.responsibleName].filter(Boolean).join(' · ');
  const open = activity.status === 'OPEN';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        `${ACTIVITY_TYPE_LABEL[activity.type]}: ${activity.title}`,
        !open && (activity.status === 'DONE' ? 'concluída' : 'cancelada'),
        details,
      ]
        .filter(Boolean)
        .join(', ')}
      onPress={() => router.push(`/atividades/${activity.id}` as Href)}
      style={({ pressed }) => [styles.row, divided && styles.divided, pressed && styles.pressed]}
    >
      <ActivityTypeBadge type={activity.type} />
      <View style={styles.rowText}>
        <Text tone="primary" style={!open && styles.done}>
          {activity.title}
        </Text>
        <Text variant="small" tone="muted">
          {details}
        </Text>
      </View>
      {CLOSED[activity.status]}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { gap: space.lg },
  section: { gap: space.sm },
  created: { paddingTop: space.lg, borderTopWidth: hairline, borderTopColor: colors.border },
  label: { textTransform: 'uppercase', letterSpacing: 0.4 },
  review: { marginTop: space.xs },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingVertical: space.xs },
  divided: {
    marginTop: space.xs,
    paddingTop: space.md,
    borderTopWidth: hairline,
    borderTopColor: colors.border,
  },
  pressed: { opacity: 0.6 },
  rowText: { flex: 1, gap: 2 },
  done: { textDecorationLine: 'line-through' },
});
