import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/Button';
import { Logo } from '@/components/Logo';
import { MenuGroup, MenuRow } from '@/components/Row';
import { ScrollScreen, StatusBarCover } from '@/components/Screen';
import { Banner, EmptyState } from '@/components/States';
import { Page } from '@/components/Surface';
import { useToast } from '@/components/Toast';
import { useAuth, useMe } from '@/lib/auth';
import { useSignOut } from '@/lib/useSignOut';
import { space } from '@/theme';

/**
 * Quem entrou, mas não tem o que abrir no app: escritório suspenso (para quem não administra), conta sem escritório e
 * conta do Portal do Cliente. A pessoa pode trocar de escritório, sair e excluir a própria conta.
 */
export default function RestrictedScreen() {
  const me = useMe();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const { switchOffice, refresh } = useAuth();
  const signOut = useSignOut();
  const [switching, setSwitching] = useState<string | null>(null);
  const others = me.memberships.filter((office) => office.tenantId !== me.tenant?.id);
  const portal = me.sessionKind === 'PORTAL';

  const open = async (tenantId: string) => {
    setSwitching(tenantId);
    try {
      await switchOffice(tenantId);
    } catch (error) {
      toast.error(error);
    } finally {
      setSwitching(null);
    }
  };

  return (
    <Page grouped>
      {/* O acesso pode ser liberado enquanto a pessoa espera aqui: puxar a tela confere de novo. */}
      <ScrollScreen contentStyle={{ paddingTop: insets.top + space.xxl }} onRefresh={refresh}>
        <View style={styles.logo}>
          <Logo width={104} />
        </View>
        {portal ? (
          <EmptyState
            illustration="portal"
            title="Acesso pelo navegador"
            description="Esta conta é do Portal do Cliente. Para acompanhar seus processos, entre pelo navegador em app.orvya.net."
          />
        ) : me.tenant ? (
          <>
            <EmptyState illustration="lock" title="Acesso bloqueado" />
            <Banner tone="danger">
              O acesso a este escritório está temporariamente suspenso. Procure o administrador do escritório.
            </Banner>
          </>
        ) : (
          <EmptyState
            illustration="team"
            title={others.length ? 'Escolha um escritório' : 'Nenhum escritório disponível'}
            description={
              others.length
                ? 'Selecione o escritório que você quer abrir.'
                : 'Sua conta não participa de nenhum escritório ativo.'
            }
          />
        )}
        {others.length > 0 && !portal && (
          <MenuGroup title={me.tenant ? 'Seus outros escritórios' : 'Seus escritórios'}>
            {others.map((office, index) => (
              <MenuRow
                key={office.tenantId}
                icon="briefcase"
                label={office.tenantName}
                disabled={!!switching}
                value={switching === office.tenantId ? 'Abrindo…' : undefined}
                last={index === others.length - 1}
                onPress={() => void open(office.tenantId)}
              />
            ))}
          </MenuGroup>
        )}
        <View style={styles.actions}>
          <Button title="Sair" size="lg" variant="neutral" block onPress={() => void signOut()} />
          <Button
            title="Excluir minha conta"
            variant="neutral"
            hug
            onPress={() => router.push('/acesso-restrito/excluir-conta')}
          />
        </View>
      </ScrollScreen>
      <StatusBarCover />
    </Page>
  );
}

const styles = StyleSheet.create({
  logo: { alignItems: 'center' },
  actions: { gap: space.sm },
});
