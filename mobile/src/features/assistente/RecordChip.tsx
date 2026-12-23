import { Pressable, StyleSheet, View } from 'react-native';
import { Icon, type IconName } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, radius, space } from '@/theme';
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
  return (
    <View style={[styles.chip, highlighted && styles.highlighted]}>
      <Pressable
        accessible
        accessibilityRole={onPress ? 'link' : undefined}
        accessibilityLabel={label}
        disabled={!onPress}
        hitSlop={8}
        onPress={onPress}
        style={styles.main}
      >
        <Icon name={icon} size={14} color={color} />
        <Text variant="small" numberOfLines={1} style={[styles.label, { color }]}>
          {label}
        </Text>
      </Pressable>
      {onRemove && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={removeLabel}
          hitSlop={{ top: 10, bottom: 10, left: 4, right: 10 }}
          onPress={onRemove}
        >
          <Icon name="times" size={14} color={colors.muted} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm - 2,
    maxWidth: '100%',
    minHeight: 26,
    paddingHorizontal: space.sm + 2,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    backgroundColor: colors.background,
  },
  highlighted: { borderColor: colors.primary200, backgroundColor: colors.primarySoft },
  main: { flexDirection: 'row', alignItems: 'center', gap: space.sm - 2, flexShrink: 1 },
  label: { flexShrink: 1, maxWidth: 240 },
});
