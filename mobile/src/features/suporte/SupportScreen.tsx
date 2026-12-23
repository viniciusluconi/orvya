import * as Application from 'expo-application';
import * as Device from 'expo-device';
import { Stack } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { Icon, type IconName } from '@/components/Icon';
import { MenuGroup } from '@/components/Row';
import { ScrollScreen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { useOpenOrCopy } from '@/features/configuracoes/useOpenOrCopy';
import { SITE_LINKS } from '@/lib/config';
import { openExternalLink } from '@/lib/links';
import { colors, hairline, space } from '@/theme';
import { HELP_TOPICS } from './topics';

const SUPPORT_EMAIL = 'suporte@orvya.net';

/** Mensagem nova para o suporte, já com a versão do app e do iPhone. Nada do escritório nem dos clientes entra. */
function supportMail(): string {
  const about = `Orvya ${Application.nativeApplicationVersion ?? ''} · ${Device.modelName ?? 'iPhone'} · iOS ${Device.osVersion ?? ''}`;
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Suporte Orvya')}&body=${encodeURIComponent(`\n\n${about}`)}`;
}

/** Um segundo toque, com a página já se abrindo, é recusado pelo navegador e não pede aviso. */
const openTopic = (path: string) => void openExternalLink(`${SITE_LINKS.help}${path}`).catch(() => undefined);

/** Contato com o suporte e os assuntos da central de ajuda, que abrem no navegador do iPhone. */
export function SupportScreen() {
  const openOrCopy = useOpenOrCopy();
  return (
    <>
      <Stack.Screen options={{ title: 'Suporte' }} />
      <ScrollScreen>
        <MenuGroup>
          <TopicRow
            icon="envelope"
            title="Falar com o suporte"
            text={SUPPORT_EMAIL}
            hint="Abre uma mensagem de email"
            last
            onPress={() => void openOrCopy(supportMail(), SUPPORT_EMAIL, 'Endereço do suporte copiado')}
          />
        </MenuGroup>
        <MenuGroup title="Central de ajuda">
          {HELP_TOPICS.map((topic, index) => (
            <TopicRow
              key={topic.path}
              icon={topic.icon}
              title={topic.title}
              text={topic.text}
              hint="Abre os artigos no navegador"
              last={index === HELP_TOPICS.length - 1}
              onPress={() => openTopic(topic.path)}
            />
          ))}
        </MenuGroup>
      </ScrollScreen>
    </>
  );
}

function TopicRow({
  icon,
  title,
  text,
  hint,
  last,
  onPress,
}: {
  icon: IconName;
  title: string;
  text: string;
  hint: string;
  last?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${title}, ${text}`}
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed }) => [
        styles.topic,
        !last && styles.divided,
        pressed && { backgroundColor: colors.pressed },
      ]}
    >
      <View style={styles.icon}>
        <Icon name={icon} size={26} color={colors.primary} strokeWidth={2} />
      </View>
      <View style={styles.text}>
        <Text variant="strong">{title}</Text>
        <Text tone="muted">{text}</Text>
      </View>
      <Icon name="angle-right" size={16} color={colors.subtle} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  topic: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  divided: { borderBottomWidth: hairline, borderBottomColor: colors.border },
  // Quadro dos assuntos no site e no web.
  icon: {
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    backgroundColor: colors.neutral,
  },
  text: { flex: 1, gap: 2 },
});
