import { Stack } from 'expo-router';
import type { ComponentProps, ReactNode } from 'react';
import { HeaderButton } from '@/components/Header';
import { EmptyState } from '@/components/States';
import { usePerms } from '@/lib/auth';
import { goBack } from '@/lib/navigation';

/** O escritório tem Publicações e o perfil da pessoa pode vê-las: a mesma regra da aba. */
export function useCanSeePublications(): boolean {
  const perms = usePerms();
  return perms.feature('publications') && perms.can('publications.access');
}

/** Telas de Publicações abertas por um link ou aviso: sem acesso, explica o motivo e nenhum pedido sai. */
export function PublicationsGate({
  header,
  children,
}: {
  /** Acima da explicação, na tela que não tem a barra do sistema. */
  header?: ReactNode;
  children: ReactNode;
}) {
  const perms = usePerms();
  const allowed = useCanSeePublications();
  if (allowed) return children;
  return (
    <>
      {header}
      {perms.feature('publications') ? (
        <EmptyState
          illustration="lock"
          title="Você não tem acesso às publicações"
          description="Seu perfil não permite ver publicações. Fale com o administrador do escritório."
        />
      ) : (
        <EmptyState
          illustration="lock"
          title="Função não disponível"
          description="Esta função não está disponível para o seu escritório."
        />
      )}
    </>
  );
}

/** Barra de um formulário que não abriu: o título e como fechar a folha. */
const ClosedBar = ({ title }: { title: string }) => (
  <Stack.Screen options={{ title, headerLeft: () => <HeaderButton title="Fechar" onPress={goBack} /> }} />
);

/** O mesmo para os formulários, que abrem em folha. */
export const PublicationsFormGate = ({ title, children }: { title: string; children: ReactNode }) => (
  <PublicationsGate header={<ClosedBar title={title} />}>{children}</PublicationsGate>
);

/** Formulário de algo que mudou ou saiu do app antes de ele abrir: no lugar dos campos, o motivo. */
export function ClosedForm({
  form,
  ...reason
}: ComponentProps<typeof EmptyState> & {
  /** Título do formulário. */
  form: string;
}) {
  return (
    <>
      <ClosedBar title={form} />
      <EmptyState {...reason} />
    </>
  );
}
