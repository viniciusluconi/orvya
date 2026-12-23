import { router, type Href } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import ReanimatedSwipeable, {
  SwipeDirection,
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { ACTIVITY_TYPE_LABEL } from '@orvya/shared';
import { AvatarStack } from '@/components/Avatar';
import { Badge } from '@/components/Badge';
import { useToday } from '@/components/Calendar';
import { Icon, type IconName } from '@/components/Icon';
import { Row, RowMeta, RowText } from '@/components/Row';
import { Text } from '@/components/Text';
import { useMembers } from '@/features/comum/lookups';
import { useMe, usePerms } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { activityColors, colors, fonts, size, space } from '@/theme';
import {
  activityPermissions,
  completionLabel,
  dayLabel,
  matterLine,
  responsibleName,
  resultOf,
  scheduleOf,
  timeLabel,
  TYPE_ICON,
} from './rules';
import type { Activity, ActivityStatus } from './types';
import { pause, useActivityActions, type ActivityChange } from './useActivityActions';

/** O riscado do título aparece antes de a linha se recolher. */
const SHOWN_FOR = 700;
const COLLAPSE = { duration: 280, easing: Easing.in(Easing.ease) };
const NEXT_STATUS: Partial<Record<ActivityChange, ActivityStatus>> = {
  complete: 'DONE',
  cancel: 'CANCELED',
  reopen: 'OPEN',
};

/** Só uma linha fica com as ações à mostra: abrir outra fecha a anterior, como no Mail. */
let openRow: SwipeableMethods | null = null;

/**
 * Atividade numa lista: concluir no círculo, abrir ao tocar, e reagendar, trocar responsável, editar e excluir por gesto ou
 * toque longo, conforme as permissões. Usada na Agenda, no Início, nas filas e no processo.
 */
export function ActivityRow({
  activity,
  hideRecord,
  last,
  hideDay,
  stays,
}: {
  activity: Activity;
  /** Dentro do próprio processo, o nome dele não se repete em cada linha. */
  hideRecord?: boolean;
  last?: boolean;
  /** Numa lista já dividida por dia: no lugar da data, o tipo da atividade e o horário. */
  hideDay?: boolean;
  /** A lista mostra todas as situações: a linha não se recolhe ao concluir ou reabrir. */
  stays?: boolean;
}) {
  const me = useMe();
  const perms = usePerms();
  const { nameOf } = useMembers();
  const today = useToday();
  const reducedMotion = useReducedMotion();
  const swipe = useRef<SwipeableMethods>(null);
  const height = useSharedValue(0);
  const collapse = useSharedValue(0);
  /** Situação já confirmada, mostrada até os dados novos chegarem. */
  const [settled, setSettled] = useState<{ status: ActivityStatus; version: number } | null>(null);
  if (settled && settled.version !== activity.version) setSettled(null);
  const version = activity.version;
  useEffect(() => {
    // Dados novos: a linha que continua na lista volta a se abrir.
    collapse.set(0);
  }, [version, collapse]);

  const actions = useActivityActions({
    onChange: async (change) => {
      const status = NEXT_STATUS[change];
      if (!status && change !== 'delete') return;
      if (status) {
        setSettled({ status, version });
        await pause(reducedMotion ? 0 : SHOWN_FOR);
      }
      if (stays && change !== 'delete') return;
      collapse.set(withTiming(1, reducedMotion ? { duration: 0 } : COLLAPSE));
      await pause(reducedMotion ? 0 : COLLAPSE.duration);
    },
  });
  const collapsing = useAnimatedStyle(() =>
    collapse.get() === 0
      ? { height: 'auto', opacity: 1 }
      : { height: height.get() * (1 - collapse.get()), opacity: 1 - collapse.get() },
  );

  const shown: Activity = settled ? { ...activity, status: settled.status } : activity;
  const can = activityPermissions(activity, perms);
  const record = activity.type === 'RECORD';
  const closed = shown.status !== 'OPEN';
  const late = activity.overdue && !closed;
  const { day } = scheduleOf(activity);
  const time = timeLabel(activity) || (activity.allDay ? 'Dia inteiro' : '');
  const type = ACTIVITY_TYPE_LABEL[activity.type];
  const when = [hideDay ? type : dayLabel(day, today), time].filter(Boolean).join(' · ');
  const responsible = responsibleName(activity, nameOf);
  const author = nameOf(activity.createdById);
  const matter = hideRecord ? null : activity.matter;
  const result = settled ? null : resultOf(activity, nameOf);
  const locked = !!settled || actions.busy;
  const options = locked ? [] : actions.actionsOf(activity);

  const people = [
    ...activity.participantIds
      .filter((id) => id !== activity.responsibleId)
      .slice(0, 1)
      .map((id) => ({ id, name: nameOf(id), me: id === me.user.id })),
    ...(activity.responsibleTeam
      ? [{ id: activity.responsibleTeam.id, name: responsible, icon: 'users' as const }]
      : activity.responsibleId
        ? [{ id: activity.responsibleId, name: responsible, me: activity.responsibleId === me.user.id }]
        : []),
  ];

  const label = [
    `${type}: ${activity.title}`,
    closed && (shown.status === 'DONE' ? 'concluída' : 'cancelada'),
    late && 'atrasada',
    hideDay ? time : when,
    matter?.title,
    responsible !== '—' && `responsável: ${responsible}`,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <Animated.View
      onLayout={(event) => {
        if (collapse.get() === 0) height.set(event.nativeEvent.layout.height);
      }}
      style={[styles.clip, collapsing]}
    >
      <ReanimatedSwipeable
        ref={swipe}
        friction={1.5}
        overshootFriction={8}
        // A borda da tela fica para o gesto de voltar do iPhone.
        hitSlop={{ left: -24 }}
        enabled={!locked && (can.canComplete || can.canEdit || can.canDelete)}
        renderLeftActions={
          can.canComplete
            ? (progress) => (
                <SwipePanel progress={progress}>
                  <SwipeAction
                    icon={closed ? 'undo' : 'check'}
                    label={closed ? 'Reabrir' : 'Concluir'}
                    color={colors.success}
                  />
                </SwipePanel>
              )
            : undefined
        }
        renderRightActions={
          can.canEdit || can.canDelete
            ? (progress, _translation, row) => (
                <SwipePanel progress={progress} reverse>
                  {can.canDelete && (
                    <SwipeAction
                      icon="trash-alt"
                      label="Excluir"
                      color={colors.danger}
                      onPress={() => {
                        row.close();
                        void actions.remove(activity);
                      }}
                    />
                  )}
                  {can.canEdit && !record && (
                    <>
                      <SwipeAction
                        icon="user"
                        label="Responsável"
                        color={colors.muted}
                        onPress={() => {
                          row.close();
                          actions.changeResponsible(activity);
                        }}
                      />
                      <SwipeAction
                        icon="calendar-alt"
                        label="Reagendar"
                        color={colors.primary}
                        onPress={() => {
                          row.close();
                          actions.reschedule(activity);
                        }}
                      />
                    </>
                  )}
                </SwipePanel>
              )
            : undefined
        }
        onSwipeableWillOpen={(direction) => {
          if (openRow !== swipe.current) openRow?.close();
          openRow = swipe.current;
          // Arrastar para a direita já é a ação: a folha (ou a pergunta) confirma em seguida.
          if (direction !== SwipeDirection.RIGHT) return;
          swipe.current?.close();
          actions.toggle(activity);
        }}
      >
        <View>
          <View style={[styles.stripe, { backgroundColor: activityColors[activity.type] }]} />
          <Row
            last={last}
            onPress={() => router.push(`/atividades/${activity.id}` as Href)}
            onLongPress={options.length ? () => actions.menu(activity) : undefined}
            accessibilityLabel={label}
            accessibilityActions={options.map((option) => ({ name: option.label, label: option.label }))}
            onAccessibilityAction={(name) => options.find((option) => option.label === name)?.onPress()}
            leading={<View style={styles.circleSpace} />}
          >
            <View style={styles.titleLine}>
              <Text
                variant="strong"
                tone={closed ? 'muted' : 'primary'}
                numberOfLines={2}
                style={[styles.title, closed && styles.struck]}
              >
                {activity.title}
              </Text>
              {closed && (
                <Badge solid tone={shown.status === 'DONE' ? 'success' : 'danger'} style={styles.badge}>
                  {shown.status === 'DONE' ? 'Concluída' : 'Cancelada'}
                </Badge>
              )}
            </View>
            {record && (
              <Text variant="small" tone="muted">
                {`Registrado${author === '—' ? '' : ` por ${author}`} em ${dateTime(activity.createdAt).replace(', ', ' às ')}`}
              </Text>
            )}
            {matter && <RowText>{matter.title}</RowText>}
            {!!matterLine(matter) && (
              <Text variant="small" tone="muted" numberOfLines={1}>
                {matterLine(matter)}
              </Text>
            )}
            <View style={styles.whenLine}>
              <View style={styles.when}>
                <RowMeta
                  icon={hideDay ? TYPE_ICON[activity.type] : 'calendar-alt'}
                  tone={late ? 'danger' : 'muted'}
                >
                  {when}
                </RowMeta>
              </View>
              {people.length > 0 && <AvatarStack people={people} />}
            </View>
            {result && (
              <Text variant="small" tone="muted" numberOfLines={3}>
                <Text variant="small" style={styles.resultLabel}>
                  {result.text ? `${result.label}:` : result.label}
                </Text>
                {` ${[result.text, result.by].filter(Boolean).join(' ')}`}
              </Text>
            )}
          </Row>
          {record ? (
            <View style={styles.circleArea} pointerEvents="none">
              <Icon name={TYPE_ICON.RECORD} size={20} color={colors.muted} />
            </View>
          ) : can.canComplete ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={completionLabel(shown)}
              accessibilityState={{ disabled: locked, busy: locked }}
              disabled={locked}
              onPress={() => actions.toggle(activity)}
              style={({ pressed }) => [styles.circleArea, pressed && styles.pressed]}
            >
              <Circle closed={closed} />
            </Pressable>
          ) : (
            <View style={[styles.circleArea, styles.pressed]} pointerEvents="none">
              <Circle closed={closed} />
            </View>
          )}
        </View>
      </ReanimatedSwipeable>
      {actions.sheets}
    </Animated.View>
  );
}

const Circle = ({ closed }: { closed: boolean }) => (
  <View style={[styles.circle, closed && styles.circleClosed]} />
);

/**
 * Ações atrás da linha. Fora do gesto elas somem: numa altura quebrada, a cor delas apareceria na divisa das linhas. O
 * VoiceOver, que não arrasta a linha, tem as mesmas ações na própria linha.
 */
function SwipePanel({
  progress,
  reverse,
  children,
}: {
  progress: SharedValue<number>;
  reverse?: boolean;
  children: ReactNode;
}) {
  const visible = useAnimatedStyle(() => ({ opacity: progress.get() > 0 ? 1 : 0 }));
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.panel, reverse && styles.panelReverse, visible]}
    >
      {children}
    </Animated.View>
  );
}

function SwipeAction({
  icon,
  label,
  color,
  onPress,
}: {
  icon: IconName;
  label: string;
  color: string;
  onPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={[styles.action, { backgroundColor: color }]}
    >
      <Icon name={icon} size={20} color={colors.inverse} />
      <Text variant="tiny" tone="inverse" numberOfLines={1} maxFontSizeMultiplier={1.1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  stripe: { position: 'absolute', top: 0, bottom: 0, left: 0, width: 3, zIndex: 1 },
  circleSpace: { width: 24 },
  circleArea: {
    position: 'absolute',
    top: 0,
    left: space.lg + 12 - size.touch / 2,
    width: size.touch,
    height: size.touch,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circle: { width: 18, height: 18, borderWidth: 1.5, borderRadius: 9, borderColor: colors.muted },
  circleClosed: { borderColor: colors.border, backgroundColor: colors.border },
  pressed: { opacity: 0.5 },
  titleLine: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  title: { flexShrink: 1 },
  struck: { textDecorationLine: 'line-through' },
  badge: { marginTop: 1 },
  whenLine: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 26 },
  when: { flex: 1 },
  resultLabel: { fontFamily: fonts.medium, color: colors.muted },
  panel: { flexDirection: 'row' },
  panelReverse: { flexDirection: 'row-reverse' },
  action: { width: 84, alignItems: 'center', justifyContent: 'center', gap: space.xs },
});
