import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, ButtonRow } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { THIS_DEVICE } from '@/features/perfil/device';
import { storage } from '@/lib/storage';
import { colors, radius, space } from '@/theme';
import { usePushPermission } from './push';
import { useMinute } from './useMinute';

/** Depois de "Agora não", o convite só volta em um mês. */
const QUIET_FOR = 30 * 86_400_000;
const KEY = 'convite-avisos';

const TEXTS = {
  undetermined: {
    title: `Receba os avisos neste ${THIS_DEVICE}`,
    text: 'Prazos, audiências e andamentos chegam mesmo com o app fechado.',
    action: 'Ativar notificações',
  },
  denied: {
    title: `As notificações estão desligadas no ${THIS_DEVICE}.`,
    text: 'Ligue nos Ajustes para ser avisado de prazos e andamentos com o app fechado.',
    action: 'Abrir Ajustes',
  },
} as const;

/**
 * Convite para ligar os avisos, antes da pergunta do sistema, que só aparece uma vez. Fica nas telas em que faz sentido
 * (as Notificações), e nunca na abertura do app. Com os avisos ligados, não ocupa espaço.
 */
export function PushInvite() {
  const { status, request } = usePushPermission();
  const now = useMinute();
  const [dismissedAt, setDismissedAt] = useState(() => storage.get<number>(KEY) ?? 0);
  const [asking, setAsking] = useState(false);
  if ((status !== 'undetermined' && status !== 'denied') || now - dismissedAt < QUIET_FOR) return null;
  const { title, text, action } = TEXTS[status];
  const ask = async () => {
    setAsking(true);
    await request().finally(() => setAsking(false));
  };
  return (
    <View style={styles.card}>
      <Icon name={status === 'denied' ? 'bell-slash' : 'bell'} size={20} color={colors.primary} />
      <View style={styles.content}>
        <Text variant="strong">{title}</Text>
        <Text>{text}</Text>
        <ButtonRow style={styles.buttons}>
          <Button title={action} size="sm" loading={asking} onPress={() => void ask()} />
          <Button
            title="Agora não"
            size="sm"
            variant="link"
            onPress={() => {
              const today = Date.now();
              storage.set(KEY, today);
              setDismissedAt(today);
            }}
          />
        </ButtonRow>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    gap: space.md,
    marginHorizontal: space.lg,
    marginTop: space.md,
    padding: space.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    backgroundColor: colors.background,
  },
  content: { flex: 1, gap: space.xs },
  buttons: { alignItems: 'center', marginTop: space.sm },
});
