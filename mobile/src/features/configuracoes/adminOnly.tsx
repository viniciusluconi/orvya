import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { EmptyState } from '@/components/States';
import { usePerms } from '@/lib/auth';

/** As configurações são de quem administra o escritório. Os demais veem o aviso do web, e nada é pedido ao servidor. */
export function adminOnly(title: string, Screen: ComponentType) {
  return function AdminScreen() {
    const perms = usePerms();
    if (perms.can('admin.access')) return <Screen />;
    return (
      <>
        <Stack.Screen options={{ title }} />
        <EmptyState
          illustration="lock"
          title="Acesso restrito"
          description="Somente administradores do escritório acessam esta área."
        />
      </>
    );
  };
}
