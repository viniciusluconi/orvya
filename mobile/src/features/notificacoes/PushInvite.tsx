import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, ButtonRow } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Block } from '@/components/Surface';
import { Text } from '@/components/Text';
import { SETTINGS, THIS_DEVICE } from '@/lib/device';
import { storage } from '@/lib/storage';
import { colors, space } from '@/theme';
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
    text: `Ligue ${SETTINGS.inside} para ser avisado de prazos e andamentos com o app fechado.`,
    action: SETTINGS.open,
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
    <Block padded style={styles.block}>
      <Icon name={status === 'denied' ? 'bell-slash' : 'bell'} color={colors.muted} />
      <View style={styles.content}>
        <Text variant="strong">{title}</Text>
        <Text>{text}</Text>
        <ButtonRow style={styles.buttons}>
          <Button title={action} size="sm" loading={asking} onPress={() => void ask()} />
          <Button
            title="Agora não"
            size="sm"
            variant="neutral"
            onPress={() => {
              const today = Date.now();
              storage.set(KEY, today);
              setDismissedAt(today);
            }}
          />
        </ButtonRow>
      </View>
    </Block>
  );
}

const styles = StyleSheet.create({
  block: { flexDirection: 'row', gap: space.md, marginHorizontal: space.lg, marginTop: space.md },
  content: { flex: 1, gap: space.xs },
  buttons: { alignItems: 'center', marginTop: space.sm },
});
