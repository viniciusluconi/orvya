import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { EmptyState } from '@/components/States';
import { Page } from '@/components/Surface';
import { READ_ONLY } from '@/features/comum/readOnly';
import { usePerms } from '@/lib/auth';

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

/** Os formulários também não abrem num escritório só para consulta. */
export function adminForm(title: string, Form: ComponentType) {
  return function AdminForm() {
    const perms = usePerms();
    const admin = perms.can('admin.access');
    if (admin && !perms.readOnly) return <Form />;
    return (
      <>
        <Stack.Screen options={{ title }} />
        <EmptyState illustration="lock" {...(admin ? READ_ONLY : NOT_ADMIN)} />
      </>
    );
  };
}
