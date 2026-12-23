import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { Share, StyleSheet, View } from 'react-native';
import { RECURRENCE_LABEL } from '@orvya/shared';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { SectionTitle } from '@/components/Card';
import { HeaderIcons } from '@/components/Header';
import { Icon } from '@/components/Icon';
import { Skeleton, SkeletonRows } from '@/components/Loading';
import { RichTextView } from '@/components/RichText';
import { ScrollScreen } from '@/components/Screen';
import { EmptyState, ErrorState } from '@/components/States';
import { Text } from '@/components/Text';
import { useAskAssistant } from '@/features/assistente/open';
import { useMembers } from '@/features/comum/lookups';
import { usePerms } from '@/lib/auth';
import { confirmDiscard, showMenu } from '@/lib/dialogs';
import { isNotFound } from '@/lib/errors';
import { date } from '@/lib/format';
import { activityColors, colors, space } from '@/theme';
import { ActivityAttachments } from './ActivityAttachments';
import { ActivityFacts } from './ActivityFacts';
import { ActivityNotes, TextBlock, useNotes } from './ActivityNotes';
import { useActivity } from './queries';
import { reminderText } from './reminder';
import { activityPermissions, nounOf, resultOf, signature } from './rules';
import type { ActivityDetail } from './types';
import { pause, useActivityActions } from './useActivityActions';

/** Tempo da saída da tela, ou da passagem para a próxima da fila. */
const LEAVING = 600;

/** O que encerra a passagem pela atividade: concluir, cancelar, excluir ou reagendar. */
export type AdvanceReason = 'complete' | 'cancel' | 'delete' | 'reschedule';

interface ActivityDetailContentProps {
  id: string;
  /**
   * Depois de concluir, cancelar, excluir ou reagendar. A tela da atividade fecha (menos ao reagendar); a fila de prazos
   * passa à próxima.
   */
  onAdvance: (reason: AdvanceReason) => void;
  /** Põe "Compartilhar" e "Mais ações" à direita da barra da tela. Desligue nas páginas fora da vista. */
  header?: boolean;
  /** Observações escritas e ainda não salvas: recebe como descartá-las, ou `null` quando não há nenhuma. */
  onDraft?: (discard: (() => void) | null) => void;
}

/**
 * Atividade aberta: dados, observações, resultado, anexos e as ações, com a principal fixa embaixo. Serve à tela da
 * atividade e à fila de prazos, uma a uma.
 */
export function ActivityDetailContent(props: ActivityDetailContentProps) {
  // Outra atividade começa do zero, sem o rascunho da anterior.
  return <Content key={props.id} {...props} />;
}

function Content({ id, onAdvance, header = true, onDraft }: ActivityDetailContentProps) {
  const perms = usePerms();
  const { nameOf } = useMembers();
  const askAssistant = useAskAssistant();
  const query = useActivity(id);
  const activity = query.data;
  const notes = useNotes(activity);
  const { dirty, clear } = notes;
  useEffect(() => {
    if (header) onDraft?.(dirty ? clear : null);
  }, [header, dirty, clear, onDraft]);
  /** Excluída aqui agora: os dados continuam à vista enquanto a tela sai ou a fila passa à próxima. */
  const [removed, setRemoved] = useState(false);
  const actions = useActivityActions({
    onChange: (change) => {
      if (change === 'reopen' || change === 'update') return;
      if (change === 'delete') {
        setRemoved(true);
        void pause(LEAVING).then(() => setRemoved(false));
      }
      onAdvance(change);
    },
  });

  // Excluída por outra pessoa, ou fora do alcance desta: o que estava guardado no aparelho não vale mais.
  const missing = isNotFound(query.error) && !removed;
  if (!activity || missing) {
    if (!query.error) return <DetailSkeleton />;
    return missing ? (
      <EmptyState
        illustration="not-found"
        title="Atividade não encontrada"
        description="Ela pode ter sido excluída ou você não tem acesso a ela."
      />
    ) : (
      <ErrorState error={query.error} onRetry={() => void query.refetch()} />
    );
  }

  const can = activityPermissions(activity, perms);
  const record = activity.type === 'RECORD';
  const opened = activity.status === 'OPEN';
  const result = resultOf(activity, nameOf);

  /** O que sai da tela ou troca as observações pergunta antes de perder o que foi escrito. */
  const leaving = (action: () => void) => async () => {
    if (notes.dirty && !(await confirmDiscard())) return;
    notes.clear();
    action();
  };
  /** Quem passa a atividade a outra pessoa pode deixar de editá-la: o que foi escrito é salvo antes. */
  const delegate = async () => {
    if (await notes.save()) actions.changeResponsible(activity);
  };
  const ask = askAssistant({ type: 'activity', id: activity.id, label: activity.title });
  const more = () =>
    showMenu(
      [
        { ...ask, onPress: () => void leaving(ask.onPress)() },
        {
          label: 'Editar',
          hidden: !can.canEdit,
          onPress: () => void leaving(() => actions.edit(activity))(),
        },
        {
          label: `Cancelar ${nounOf(activity.type)}`,
          hidden: !can.canComplete || activity.status === 'CANCELED',
          onPress: () => void leaving(() => actions.cancel(activity))(),
        },
        {
          label: 'Excluir',
          hidden: !can.canDelete,
          destructive: true,
          onPress: () => void leaving(() => void actions.remove(activity))(),
        },
      ],
      { title: activity.title },
    );

  return (
    <>
      {header && (
        <Stack.Screen
          options={{
            headerRight: () => (
              <HeaderIcons
                items={[
                  {
                    icon: 'share-alt',
                    label: 'Compartilhar lembrete',
                    hidden: record,
                    onPress: () =>
                      void Share.share({ message: reminderText(activity) }).catch(() => undefined),
                  },
                  {
                    icon: 'ellipsis-h',
                    label: 'Mais ações',
                    hidden: ask.hidden && !can.canEdit && !can.canComplete && !can.canDelete,
                    onPress: more,
                  },
                ]}
              />
            ),
          }}
        />
      )}
      <ScrollScreen
        gap={space.xl}
        onRefresh={() => query.refetch()}
        footer={
          record ? (
            can.canEdit && (
              <Button
                title="Editar"
                icon="pen-to-square"
                size="lg"
                style={styles.fill}
                onPress={() => actions.edit(activity)}
              />
            )
          ) : notes.dirty ? (
            <Button
              title="Salvar"
              icon="check"
              size="lg"
              style={styles.fill}
              loading={notes.saving}
              haptic
              onPress={() => void notes.save()}
            />
          ) : (
            (can.canComplete || (can.canEdit && opened)) && (
              <>
                {can.canEdit && opened && (
                  <Button
                    title="Reagendar"
                    icon="calendar-alt"
                    variant="neutral"
                    size="lg"
                    style={styles.action}
                    disabled={actions.busy}
                    onPress={() => actions.reschedule(activity)}
                  />
                )}
                {can.canComplete && (
                  <Button
                    title={opened ? 'Concluir' : 'Reabrir'}
                    icon={opened ? 'check' : 'undo'}
                    size="lg"
                    style={styles.action}
                    disabled={actions.busy}
                    haptic
                    onPress={() => actions.toggle(activity)}
                  />
                )}
              </>
            )
          )
        }
      >
        <Heading activity={activity} />
        <ActivityFacts
          activity={activity}
          canEdit={can.canEdit}
          onReschedule={() => actions.reschedule(activity)}
          onResponsible={() => void delegate()}
          onQuick={(body) => void actions.quick(activity, body)}
          onEdit={(body) => void actions.update(activity, body)}
        />
        {record ? (
          <RichTextView html={activity.description} selectable />
        ) : (
          <ActivityNotes
            notes={notes}
            canEdit={can.canEdit}
            signature={signature(activity.descriptionUpdatedById, activity.descriptionUpdatedAt, nameOf)}
          />
        )}
        {result && <TextBlock label={result.label} text={result.text} signature={result.by} />}
        {(can.canEdit || activity.attachments.length > 0 || activity.documents.length > 0) && (
          <View>
            <SectionTitle title="Anexos" />
            <ActivityAttachments activity={activity} canEdit={can.canEdit} />
          </View>
        )}
      </ScrollScreen>
      {actions.sheets}
    </>
  );
}

/** Título com a faixa na cor do tipo, a situação e a repetição. */
function Heading({ activity }: { activity: ActivityDetail }) {
  const { status, overdue, recurrenceRule, recurrenceUntil } = activity;
  return (
    <View style={styles.heading}>
      <View style={[styles.stripe, { backgroundColor: activityColors[activity.type] }]} />
      <View style={styles.headingText}>
        <Text
          variant="record"
          accessibilityRole="header"
          // O título do registro é o começo do próprio texto, que aparece inteiro embaixo.
          numberOfLines={activity.type === 'RECORD' ? 2 : undefined}
          style={status === 'DONE' && styles.struck}
        >
          {activity.title}
        </Text>
        {(overdue || status !== 'OPEN') && (
          <Badge solid tone={status === 'DONE' ? 'success' : 'danger'}>
            {status === 'DONE' ? 'Concluída' : status === 'CANCELED' ? 'Cancelada' : 'Atrasada'}
          </Badge>
        )}
        {recurrenceRule && (
          <View style={styles.recurrence}>
            <Icon name="repeat" size={14} color={colors.muted} style={styles.recurrenceIcon} />
            <Text tone="muted" style={styles.fill}>
              {`${RECURRENCE_LABEL[recurrenceRule]}${recurrenceUntil ? ` até ${date(recurrenceUntil)}` : ''}. As próximas datas aparecem até 90 dias à frente.`}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

const DetailSkeleton = () => (
  <View style={styles.skeleton}>
    <View style={styles.skeletonTitle}>
      <Skeleton width="78%" height={26} />
    </View>
    <SkeletonRows rows={6} />
  </View>
);

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // Cada botão parte do tamanho do texto: numa tela estreita, nenhum dos dois é cortado.
  action: { flexGrow: 1, flexShrink: 1 },
  heading: { flexDirection: 'row', gap: space.md },
  stripe: { width: 4, borderRadius: 2 },
  headingText: { flex: 1, gap: space.sm },
  struck: { textDecorationLine: 'line-through' },
  recurrence: { flexDirection: 'row', gap: space.sm - 2 },
  recurrenceIcon: { marginTop: 3 },
  skeleton: { flex: 1, backgroundColor: colors.background },
  skeletonTitle: { padding: space.lg },
});
