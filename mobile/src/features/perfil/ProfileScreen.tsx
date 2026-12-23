import { useQueryClient } from '@tanstack/react-query';
import { router, Stack } from 'expo-router';
import { MenuGroup, MenuRow } from '@/components/Row';
import { ScrollScreen } from '@/components/Screen';
import { useAuth } from '@/lib/auth';
import { space } from '@/theme';
import { AccessGroup } from './AccessGroup';
import { PreferencesGroup } from './PreferencesGroup';
import { PrivacyGroup } from './PrivacyGroup';
import { ProfileHeader } from './ProfileHeader';
import { SecurityGroup } from './SecurityGroup';

/** Meu perfil: tudo sobre a pessoa numa tela só. Nada aqui depende do escritório nem do modo de consulta. */
export function ProfileScreen() {
  const { refresh } = useAuth();
  const client = useQueryClient();
  const reload = () => Promise.all([refresh(), client.invalidateQueries({ queryKey: ['me'] })]);
  return (
    <>
      <Stack.Screen options={{ title: 'Meu perfil' }} />
      <ScrollScreen onRefresh={reload} gap={space.xxl}>
        <ProfileHeader />
        <AccessGroup />
        <SecurityGroup />
        <PreferencesGroup />
        <PrivacyGroup />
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
    </>
  );
}
