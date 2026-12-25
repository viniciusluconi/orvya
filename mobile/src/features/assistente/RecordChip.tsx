import { StyleSheet, View } from 'react-native';
import { Icon, type IconName } from '@/components/Icon';
import { PressScale } from '@/components/PressScale';
import { useFill } from '@/components/Surface';
import { Text } from '@/components/Text';
import { colors, radius, size, space } from '@/theme';
import type { MentionType, Skill } from './types';

/** Tipos de registro citados com @, com os ícones do menu do app. */
export const MENTIONS: Record<MentionType, { label: string; plural: string; icon: IconName }> = {
  matter: { label: 'Processo', plural: 'Processos', icon: 'folder' },
  contact: { label: 'Contato', plural: 'Contatos', icon: 'user' },
  activity: { label: 'Atividade', plural: 'Atividades', icon: 'calendar-alt' },
  document: { label: 'Documento', plural: 'Documentos', icon: 'file-alt' },
  publication: { label: 'Publicação', plural: 'Publicações', icon: 'bullhorn' },
};

/** Tipo que esta versão do app conhece: o servidor pode ganhar outros depois dela. */
export const isKnownType = (type: string): type is MentionType => type in MENTIONS;

const SKILL_ICONS: Record<string, IconName> = {
  resumo: 'folder',
  agenda: 'calendar-alt',
  publicacoes: 'bullhorn',
  audiencia: 'gavel',
  cliente: 'user',
  explicar: 'comment-dot',
  minuta: 'file-alt',
  email: 'envelope',
  revisar: 'edit',
  prazo: 'calculator',
  tarefas: 'tasks',
  financeiro: 'dollar-sign',
  cobranca: 'hand-holding-usd',
  assinatura: 'file-signature',
};
export const skillIcon = (id: Skill['id']): IconName => SKILL_ICONS[id] ?? 'assistant';

/** Selo de uma habilidade (azul) ou de um registro citado: na caixa, com o X; na pergunta enviada, abre o registro. */
export function RecordChip({
  icon,
  label,
  highlighted,
  onPress,
  onRemove,
  removeLabel,
}: {
  icon: IconName;
  label: string;
  highlighted?: boolean;
  onPress?: () => void;
  onRemove?: () => void;
  removeLabel?: string;
}) {
  const look = [styles.chip, { backgroundColor: useFill() }, highlighted && styles.highlighted];
  const color = highlighted ? colors.primaryText : colors.action;
  const content = (
    <>
      <Icon name={icon} size="small" color={color} />
      <Text variant="small" numberOfLines={1} style={[styles.label, { color }]}>
        {label}
      </Text>
      {onRemove && <Icon name="times" size="small" color={color} />}
    </>
  );
  const act = onRemove ?? onPress;
  if (!act)
    return (
      <View accessible accessibilityLabel={label} style={look}>
        {content}
      </View>
    );
  return (
    <PressScale
      accessibilityRole={onRemove ? 'button' : 'link'}
      accessibilityLabel={onRemove ? removeLabel : label}
      hitSlop={(size.touch - size.small) / 2}
      onPress={act}
      style={look}
      pressedStyle={{ backgroundColor: colors.neutralPressed }}
    >
      {content}
    </PressScale>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm - 2,
    maxWidth: '100%',
    minHeight: size.small,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
  },
  highlighted: { backgroundColor: colors.primary100 },
  label: { flexShrink: 1, maxWidth: 240 },
});
