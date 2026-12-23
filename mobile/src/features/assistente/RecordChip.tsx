import { StyleSheet, View } from 'react-native';
import { GlassPressable } from '@/components/Glass';
import { Icon, type IconName } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, space } from '@/theme';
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
  revisar: 'pen-to-square',
  prazo: 'calculator',
  tarefas: 'tasks',
  financeiro: 'dollar-sign',
  cobranca: 'hand-holding-usd',
  assinatura: 'file-signature',
};
export const skillIcon = (id: Skill['id']): IconName => SKILL_ICONS[id] ?? 'sparkles';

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
  const color = highlighted ? colors.primaryPressed : colors.text;
  const content = (
    <>
      <Icon name={icon} size={14} color={color} />
      <Text variant="small" numberOfLines={1} style={[styles.label, { color }]}>
        {label}
      </Text>
      {onRemove && <Icon name="times" size={14} color={colors.muted} />}
    </>
  );
  const act = onRemove ?? onPress;
  if (!act)
    return (
      <View
        accessible
        accessibilityLabel={label}
        style={[styles.still, styles.content, highlighted && styles.highlighted]}
      >
        {content}
      </View>
    );
  return (
    <GlassPressable
      height={HEIGHT}
      selected={highlighted}
      accessibilityRole={onRemove ? 'button' : 'link'}
      accessibilityLabel={onRemove ? removeLabel : label}
      hitSlop={8}
      onPress={act}
      style={styles.chip}
      contentStyle={styles.content}
    >
      {content}
    </GlassPressable>
  );
}

const HEIGHT = 30;

const styles = StyleSheet.create({
  chip: { maxWidth: '100%' },
  content: { flexDirection: 'row', gap: space.sm - 2, paddingHorizontal: space.md },
  still: {
    alignItems: 'center',
    maxWidth: '100%',
    minHeight: HEIGHT,
    borderRadius: HEIGHT / 2,
    backgroundColor: colors.neutral,
  },
  highlighted: { backgroundColor: colors.primarySoft },
  label: { flexShrink: 1, maxWidth: 240 },
});
