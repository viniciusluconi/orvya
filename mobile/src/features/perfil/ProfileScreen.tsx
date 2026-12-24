import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { MenuGroup, MenuRow } from '@/components/Row';
import { ScrollScreen, TabHeader } from '@/components/Screen';
import { Page } from '@/components/Surface';
import { useAuth } from '@/lib/auth';
import { useSignOut } from '@/lib/useSignOut';
import { space } from '@/theme';
import { AccessGroup } from './AccessGroup';
import { PreferencesGroup } from './PreferencesGroup';
import { PrivacyGroup } from './PrivacyGroup';
import { ProfileHeader } from './ProfileHeader';
import { SecurityGroup } from './SecurityGroup';

/** Aba Meu perfil: tudo sobre a pessoa numa tela só, até a saída da conta. Nada aqui depende do escritório nem do modo de consulta. */
export function ProfileScreen() {
  const { refresh } = useAuth();
  const client = useQueryClient();
  const signOut = useSignOut();
  const reload = () => Promise.all([refresh(), client.invalidateQueries({ queryKey: ['me'] })]);
  return (
    <Page grouped tab>
      <TabHeader title="Meu perfil" />
      <ScrollScreen onRefresh={reload} gap={space.xxl}>
        <ProfileHeader />
        <AccessGroup />
        <SecurityGroup />
        <PreferencesGroup />
        <PrivacyGroup />
        <MenuGroup>
          <MenuRow icon="sign-out" label="Sair" danger last onPress={() => void signOut()} />
        </MenuGroup>
        <MenuGroup>
          <MenuRow
            icon="trash-alt"
            label="Excluir minha conta"
            danger
            last
            onPress={() => router.push('/perfil/excluir-conta')}
          />
        </MenuGroup>
      </ScrollScreen>
    </Page>
  );
}
