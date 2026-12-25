import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth, useAuthState } from '@/lib/auth';
import { biometricLabel, biometricLock, confirmIdentity, type BiometricLabel } from '@/lib/biometrics';
import { hideFromRecents } from '@/lib/recents';
import { useSignOut } from '@/lib/useSignOut';
import { colors, space } from '@/theme';
import { Button } from './Button';
import { CoverLayer, HIDDEN_BY_SYSTEM } from './CoverLayer';
import { LogoSymbol } from './Logo';
import { Text } from './Text';

/**
 * Bloqueio por Face ID ou Touch ID: cobre tudo, inclusive as folhas abertas, na abertura e na volta depois de um tempo
 * fora. Enquanto o app está em segundo plano, a mesma capa esconde os dados do escritório na lista de apps.
 */
export function LockScreen() {
  const { status } = useAuthState();
  const { locked, unlock } = useAuth();
  const signOut = useSignOut();
  const [away, setAway] = useState(false);
  const [label, setLabel] = useState<BiometricLabel | null>(null);
  const asked = useRef(false);
  const confirming = useRef(false);

  useEffect(() => {
    void biometricLabel().then(setLabel);
    hideFromRecents(biometricLock.enabled());
    const subscription = AppState.addEventListener('change', (next) => {
      setAway(next !== 'active' && !HIDDEN_BY_SYSTEM && biometricLock.enabled());
      // O código do aparelho pode ser outra tela do sistema: sair para ela ainda é a mesma pergunta.
      if (next === 'background' && !confirming.current) asked.current = false;
    });
    return () => subscription.remove();
  }, []);

  const ask = useCallback(async () => {
    // Sem rosto nem digital cadastrados (removidos depois), o próprio iPhone pede o código do aparelho.
    confirming.current = true;
    const confirmed = await confirmIdentity('Confirme que é você para abrir o Orvya').finally(() => {
      confirming.current = false;
    });
    if (confirmed) unlock();
  }, [unlock]);

  const asking = locked && !away;
  useEffect(() => {
    if (!locked) asked.current = false;
    // Uma vez por bloqueio: a pergunta tira o app da frente e o devolve. Perguntar de novo a cada volta prenderia quem
    // cancelou, que nunca chegaria aos botões.
    if (!asking || asked.current) return;
    asked.current = true;
    // O teclado do iPhone fica acima de qualquer camada, e o que se digita iria para o campo de baixo.
    Keyboard.dismiss();
    void ask();
  }, [locked, asking, ask]);

  if (status === 'signedOut' || (!locked && !away)) return null;
  return (
    <CoverLayer>
      <Cover asking={asking} label={label} onUnlock={() => void ask()} onLeave={() => void signOut()} />
    </CoverLayer>
  );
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
          <Button title="Sair da conta" variant="neutral" hug onPress={onLeave} />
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
