import { useCallback, useEffect, useState } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';
import { useAuth, useAuthState } from '@/lib/auth';
import { biometricLabel, biometricLock, confirmIdentity, type BiometricLabel } from '@/lib/biometrics';
import { colors, space } from '@/theme';
import { Button } from './Button';
import { LogoSymbol } from './Logo';
import { Text } from './Text';

/**
 * Bloqueio por Face ID ou Touch ID: cobre tudo, inclusive as folhas abertas, na abertura e na volta depois de um tempo
 * fora. Enquanto o app está em segundo plano, a mesma capa esconde os dados do escritório na lista de apps.
 */
export function LockScreen() {
  const { status } = useAuthState();
  const { locked, unlock, forget } = useAuth();
  const [away, setAway] = useState(false);
  const [label, setLabel] = useState<BiometricLabel | null>(null);
  const protectedNow = status !== 'signedOut';

  useEffect(() => {
    void biometricLabel().then(setLabel);
    const subscription = AppState.addEventListener('change', (next) =>
      setAway(next !== 'active' && biometricLock.enabled()),
    );
    return () => subscription.remove();
  }, []);

  const ask = useCallback(async () => {
    // Sem rosto nem digital cadastrados (removidos depois), o próprio iPhone pede o código do aparelho.
    if (await confirmIdentity('Confirme que é você para abrir o Orvya')) unlock();
  }, [unlock]);

  const asking = locked && protectedNow && !away;
  useEffect(() => {
    if (asking) void ask();
  }, [asking, ask]);

  if (!protectedNow || (!locked && !away)) return null;
  const cover = (
    <Cover asking={asking} label={label} onUnlock={() => void ask()} onLeave={() => void forget()} />
  );
  return Platform.OS === 'ios' ? <FullWindowOverlay>{cover}</FullWindowOverlay> : cover;
}

function Cover({
  asking,
  label,
  onUnlock,
  onLeave,
}: {
  asking: boolean;
  label: BiometricLabel | null;
  onUnlock: () => void;
  onLeave: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.cover, { paddingBottom: insets.bottom + space.xxl }]} accessibilityViewIsModal>
      <View style={styles.center}>
        <LogoSymbol size={64} />
        {asking && <Text tone="muted">O Orvya está bloqueado</Text>}
      </View>
      {asking && (
        <View style={styles.actions}>
          <Button
            title={label ? `Desbloquear com ${label}` : 'Desbloquear'}
            size="lg"
            block
            onPress={onUnlock}
          />
          <Button title="Sair da conta" variant="link" onPress={onLeave} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { position: 'absolute', inset: 0, backgroundColor: colors.background, paddingHorizontal: space.xxl },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.lg },
  actions: { gap: space.sm, alignSelf: 'center', width: '100%', maxWidth: 360 },
});
