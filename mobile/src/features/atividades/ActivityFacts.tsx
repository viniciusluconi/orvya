import { router, type Href } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Linking, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import {
  ACTIVITY_STATUS_LABEL,
  formatCnj,
  MODALITIES,
  MODALITY_LABEL,
  PRIORITY_LABEL,
  PRIORITY_LEVELS,
} from '@orvya/shared';
import { Icon } from '@/components/Icon';
import { MenuGroup } from '@/components/Row';
import { OptionSheet } from '@/components/Select';
import { Text, type TextTone } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { useMembers } from '@/features/comum/lookups';
import { confirm } from '@/lib/dialogs';
import { dateTime } from '@/lib/format';
import { colors, hairline, size, space } from '@/theme';
import { alertLabel, isOnline, placeLabel, responsibleName, whenLabel } from './rules';
import type { ActivityDetail, AlertUnit, Modality } from './types';

const DAYS: [number, AlertUnit][] = [
  [1, 'DAYS'],
  [2, 'DAYS'],
  [3, 'DAYS'],
  [5, 'DAYS'],
  [7, 'DAYS'],
];
const HOURS_AND_DAYS: [number, AlertUnit][] = [
  [1, 'HOURS'],
  [2, 'HOURS'],
  [1, 'DAYS'],
  [2, 'DAYS'],
  [7, 'DAYS'],
];

/** Dados da atividade em "rótulo e valor", na ordem do web. O que a pessoa pode mudar abre a escolha ao tocar. */
export function ActivityFacts({
  activity,
  canEdit,
  onReschedule,
  onResponsible,
  onQuick,
  onEdit,
}: {
  activity: ActivityDetail;
  canEdit: boolean;
  onReschedule: () => void;
  onResponsible: () => void;
  onQuick: (body: { priority: number }) => void;
  onEdit: (body: Partial<Pick<ActivityDetail, 'modality' | 'alertAmount' | 'alertUnit'>>) => void;
}) {
  const { nameOf } = useMembers();
  const toast = useToast();
  const [choosing, setChoosing] = useState<'priority' | 'modality' | 'alert' | null>(null);
  const close = () => setChoosing(null);
  const { matter, consultation, type } = activity;
  const placed = type === 'EVENT' || type === 'HEARING';
  const when = whenLabel(activity) || 'Sem data';
  const responsible = responsibleName(activity, nameOf);

  const facts: (FactProps | false | null | undefined)[] =
    type === 'RECORD'
      ? [
          matterFact(matter),
          { label: 'Data', value: when },
          { label: 'Responsável', value: responsible },
          { label: 'Registrado por', value: nameOf(activity.createdById) },
          { label: 'Registrado em', value: dateTime(activity.createdAt).replace(', ', ' às ') },
        ]
      : [
          matterFact(matter),
          !!matter?.courtDivision && { label: 'Juízo', value: matter.courtDivision },
          !!matter?.cnjNumber && { label: 'Partes', value: matter.title },
          consultation && {
            label: 'Atendimento',
            value: consultation.subject,
            link: true,
            onPress: () => router.push(`/atendimentos/${consultation.id}` as Href),
          },
          {
            label: 'Data',
            value: when,
            tone: activity.overdue ? 'danger' : 'default',
            onPress: canEdit ? onReschedule : undefined,
          },
          { label: 'Criado por', value: nameOf(activity.createdById) },
          { label: 'Responsável', value: responsible, onPress: canEdit ? onResponsible : undefined },
          {
            label: 'Status',
            value: activity.overdue ? 'Atrasada' : ACTIVITY_STATUS_LABEL[activity.status],
          },
          {
            label: 'Prioridade',
            value: PRIORITY_LABEL[activity.priority] ?? PRIORITY_LABEL[0],
            onPress: canEdit ? () => setChoosing('priority') : undefined,
          },
          activity.participantIds.length > 0 && {
            label: 'Envolvidos',
            value: activity.participantIds.map(nameOf).join(', '),
          },
          placed &&
            (canEdit || !!activity.location || !!activity.modality) && {
              label: 'Local',
              value: placeLabel(activity),
              onPress: canEdit ? () => setChoosing('modality') : undefined,
            },
          !!activity.meetingUrl && {
            label: 'Sala virtual',
            value: 'Acessar sala virtual',
            link: true,
            onPress: () => void openRoom(activity.meetingUrl!),
          },
          type !== 'TASK' &&
            (canEdit || !!activity.alertAmount) && {
              label: 'Aviso',
              value: alertLabel(activity.alertAmount, activity.alertUnit),
              onPress: canEdit ? () => setChoosing('alert') : undefined,
            },
        ];
  const visible = facts.filter((fact): fact is FactProps => !!fact);

  /** Pelo sistema, e não no navegador do app: o aplicativo da reunião abre quando está instalado. */
  const openRoom = (url: string) =>
    Linking.openURL(url).catch(() => toast.error('Não foi possível abrir o link.'));

  const chooseModality = async (modality: Modality | null) => {
    if (!modality || modality === activity.modality) return;
    // O servidor guarda o endereço ou o link, nunca os dois: a troca apaga o outro sem avisar.
    const lost = isOnline(modality)
      ? activity.location && 'O endereço informado será apagado.'
      : activity.meetingUrl && 'O link da sala virtual será apagado.';
    if (
      lost &&
      !(await confirm({
        title: `Mudar para ${MODALITY_LABEL[modality]}?`,
        message: lost,
        confirmLabel: 'Mudar',
      }))
    )
      return;
    onEdit({ modality });
  };
  const alerts = type === 'DEADLINE' ? DAYS : HOURS_AND_DAYS;
  const alertKey = (amount: number | null, unit: AlertUnit | null) => (amount ? `${amount} ${unit}` : 'none');

  return (
    <>
      <MenuGroup>
        {visible.map((fact, index) => (
          <Fact
            key={fact.label}
            {...fact}
            // Largura do maior rótulo de cada lista: "Responsável" ou "Registrado por".
            labelWidth={type === 'RECORD' ? 104 : 90}
            last={index === visible.length - 1}
          />
        ))}
      </MenuGroup>
      {canEdit && (
        <>
          <OptionSheet
            open={choosing === 'priority'}
            onClose={close}
            title="Prioridade"
            value={String(activity.priority)}
            options={PRIORITY_LEVELS.map((level) => ({ value: String(level), label: PRIORITY_LABEL[level] }))}
            onSelect={(level) => {
              if (level !== String(activity.priority)) onQuick({ priority: Number(level) });
            }}
          />
          <OptionSheet
            open={choosing === 'modality'}
            onClose={close}
            title="Local"
            value={activity.modality}
            options={MODALITIES.map((modality) => ({ value: modality, label: MODALITY_LABEL[modality] }))}
            onSelect={(modality) => void chooseModality(modality)}
          />
          <OptionSheet
            open={choosing === 'alert'}
            onClose={close}
            title="Avisar com antecedência"
            value={alertKey(activity.alertAmount, activity.alertUnit)}
            options={[
              { value: 'none', label: alertLabel(null, null) },
              ...alerts.map(([amount, unit]) => ({
                value: alertKey(amount, unit),
                label: alertLabel(amount, unit),
              })),
            ]}
            onSelect={(key) => {
              if (!key || key === alertKey(activity.alertAmount, activity.alertUnit)) return;
              const chosen = alerts.find(([amount, unit]) => alertKey(amount, unit) === key);
              onEdit({ alertAmount: chosen?.[0] ?? null, alertUnit: chosen?.[1] ?? null });
            }}
          />
        </>
      )}
    </>
  );
}

interface FactProps {
  label: string;
  value: string;
  tone?: TextTone;
  /** Leva a outro lugar: azul, como os links do web. */
  link?: boolean;
  onPress?: () => void;
}

const matterFact = (matter: ActivityDetail['matter']): FactProps | null =>
  matter && {
    label: 'Processo',
    value: matter.cnjNumber ? formatCnj(matter.cnjNumber) : matter.title,
    link: true,
    onPress: () => router.push(`/processos/${matter.id}` as Href),
  };

function Fact({
  label,
  value,
  tone = 'default',
  link,
  labelWidth,
  last,
  onPress,
}: FactProps & { labelWidth: number; last: boolean }) {
  // Acompanha o tamanho de letra do iPhone até o limite do app.
  const width = labelWidth * Math.min(useWindowDimensions().fontScale, 1.4);
  const content: ReactNode = (
    <>
      <Text tone="muted" style={{ width }}>
        {label}
      </Text>
      <Text tone={link ? 'primary' : tone} selectable={!onPress} style={styles.value}>
        {value}
      </Text>
      {onPress && !link && <Icon name="angle-down" size={16} color={colors.muted} style={styles.arrow} />}
    </>
  );
  if (!onPress)
    return (
      <View
        accessible
        accessibilityLabel={`${label}: ${value}`}
        style={[styles.fact, !last && styles.divided]}
      >
        {content}
      </View>
    );
  return (
    <Pressable
      accessibilityRole={link ? 'link' : 'button'}
      accessibilityLabel={`${label}: ${value}`}
      accessibilityHint={link ? undefined : 'Alterar'}
      onPress={onPress}
      style={({ pressed }) => [
        styles.fact,
        !last && styles.divided,
        pressed && { backgroundColor: colors.pressed },
      ]}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fact: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    minHeight: size.touch,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  divided: { borderBottomWidth: hairline, borderBottomColor: colors.border },
  value: { flex: 1 },
  arrow: { marginTop: 2 },
});
