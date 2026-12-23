import { StyleSheet, View } from 'react-native';
import { Badge } from '@/components/Badge';
import { GlassPressable } from '@/components/Glass';
import { Icon, type IconName } from '@/components/Icon';
import { Text } from '@/components/Text';
import { TagChips } from '@/features/etiquetas/Tags';
import { date } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import { colors, size, space } from '@/theme';
import { KindIcon } from './KindIcon';
import { KIND_LABEL } from './labels';
import type { Contact } from './types';
import { useContactActions } from './useContactActions';

/** Quem é o contato, as etiquetas dele e os atalhos para falar com ele. */
export function ContactHeader({ contact }: { contact: Contact }) {
  const { name, kind, isClient, createdAt, createdByName, tags } = contact;
  return (
    <View style={styles.header}>
      <View style={styles.identity}>
        <KindIcon kind={kind} size={56} />
        <View style={styles.texts}>
          <Text variant="record" accessibilityRole="header">
            {name}
          </Text>
          <View style={styles.line}>
            <Badge tone={isClient ? 'info' : 'neutral'}>{isClient ? 'Cliente' : 'Contato'}</Badge>
            <Text tone="muted">{KIND_LABEL[kind]}</Text>
          </View>
          <Text variant="small" tone="muted">
            {`Criado em ${date(createdAt)}${createdByName ? ` por ${createdByName}` : ''}`}
          </Text>
          <TagChips tags={tags} />
        </View>
      </View>
      <QuickActions contact={contact} />
    </View>
  );
}

/** Falar com o contato num toque. Sem o dado no cadastro, o botão fica apagado. */
function QuickActions({ contact }: { contact: Contact }) {
  const { call, whatsapp, email, message } = useContactActions(contact);
  return (
    <View style={styles.actions}>
      <QuickAction icon="phone" label="Ligar" onPress={call} missing="Sem telefone no cadastro" />
      <QuickAction
        icon="whatsapp"
        label="WhatsApp"
        onPress={whatsapp}
        missing="Sem celular com DDD no cadastro"
      />
      <QuickAction icon="envelope" label="E-mail" onPress={email} missing="Sem e-mail no cadastro" />
      {message && <QuickAction icon="paper-plane" label="Mensagem" onPress={message} />}
    </View>
  );
}

function QuickAction({
  icon,
  label,
  missing,
  onPress,
}: {
  icon: IconName;
  label: string;
  /** Por que o botão está apagado, para o VoiceOver. */
  missing?: string;
  onPress?: () => void;
}) {
  return (
    <View style={styles.action}>
      <GlassPressable
        height={CIRCLE}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={onPress ? undefined : missing}
        accessibilityState={{ disabled: !onPress }}
        disabled={!onPress}
        // O nome embaixo também conta como botão.
        hitSlop={{ bottom: 24, left: space.sm, right: space.sm }}
        onPress={() => {
          haptics.tap();
          onPress?.();
        }}
        style={styles.circle}
      >
        <Icon name={icon} size={22} color={colors.primary} />
      </GlassPressable>
      <Text
        aria-hidden
        variant="small"
        numberOfLines={1}
        maxFontSizeMultiplier={1.2}
        style={!onPress && styles.disabled}
      >
        {label}
      </Text>
    </View>
  );
}

const CIRCLE = size.touch + 4;

const styles = StyleSheet.create({
  header: { gap: space.xl },
  identity: { flexDirection: 'row', gap: space.lg },
  texts: { flex: 1, gap: space.xs + 2 },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  actions: { flexDirection: 'row' },
  action: { flex: 1, alignItems: 'center', gap: space.xs + 2 },
  circle: { width: CIRCLE },
  disabled: { opacity: 0.4 },
});
