import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { HeaderButton } from '@/components/Header';
import { EmptyState } from '@/components/States';
import { Page } from '@/components/Surface';
import { READ_ONLY } from '@/features/comum/readOnly';
import { usePerms } from '@/lib/auth';
import { goBack } from '@/lib/navigation';

const NOT_ADMIN = {
  title: 'Acesso restrito',
  description: 'Somente administradores do escritório acessam esta área.',
};

/** As configurações são de quem administra o escritório. Os demais veem o aviso do web, e nada é pedido ao servidor. */
export function adminOnly(title: string, Screen: ComponentType) {
  return function AdminScreen() {
    const perms = usePerms();
    if (perms.can('admin.access')) return <Screen />;
    return (
      <Page grouped>
        <Stack.Screen options={{ title }} />
        <EmptyState illustration="lock" {...NOT_ADMIN} />
      </Page>
    );
  };
}

const Cancel = () => <HeaderButton title="Cancelar" onPress={goBack} />;

/** Os formulários também não abrem num escritório só para consulta. A folha não tem "Voltar": o aviso traz o "Cancelar". */
export function adminForm(title: string, Form: ComponentType) {
  return function AdminForm() {
    const perms = usePerms();
    const admin = perms.can('admin.access');
    if (admin && !perms.readOnly) return <Form />;
    return (
      <>
        <Stack.Screen options={{ title, headerLeft: Cancel }} />
        <EmptyState illustration="lock" {...(admin ? READ_ONLY : NOT_ADMIN)} />
      </>
    );
  };
}
