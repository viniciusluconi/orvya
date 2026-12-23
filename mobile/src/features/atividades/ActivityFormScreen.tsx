import { Stack, useLocalSearchParams } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { ActivityType } from '@orvya/shared';
import { HeaderButton } from '@/components/Header';
import { SkeletonRows } from '@/components/Loading';
import { EmptyState, QueryView } from '@/components/States';
import { usePerms } from '@/lib/auth';
import { goBack } from '@/lib/navigation';
import { colors } from '@/theme';
import { ActivityForm } from './ActivityForm';
import { useActivityDraft } from './openActivityForm';
import { useActivity } from './queries';
import { RecordForm } from './RecordForm';
import { activityPermissions, nounOf } from './rules';
import type { ActivityDetail } from './types';

const formOf = (type: ActivityType, existing: ActivityDetail | null) =>
  type === 'RECORD' ? <RecordForm existing={existing} /> : <ActivityForm type={type} existing={existing} />;

/** "Adicionar tarefa", "evento", "prazo", "audiência" ou "registro": o tipo vem no endereço (`?tipo=`). */
export function NewActivityScreen() {
  const perms = usePerms();
  const { type } = useActivityDraft();
  if (perms.readOnly)
    return (
      <Blocked
        title={`Adicionar ${nounOf(type)}`}
        reason="O escritório está em modo somente leitura. No momento, só é possível consultar."
      />
    );
  if (!perms.canCreateActivity(type))
    return (
      <Blocked
        title={`Adicionar ${nounOf(type)}`}
        reason="Seu perfil não permite criar prazos e audiências."
      />
    );
  return formOf(type, null);
}

/** Edição de uma atividade. O tipo não muda. */
export function EditActivityScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const perms = usePerms();
  const query = useActivity(id);
  const activity = query.data;
  // Aberto, o formulário não sai da tela se a permissão acabar (o prazo passou a outra pessoa): apagaria o que foi escrito.
  // Ao salvar, o servidor recusa e explica.
  const [allowed, setAllowed] = useState(false);
  if (activity && !allowed && activityPermissions(activity, perms).canEdit) setAllowed(true);
  if (!activity)
    return (
      <Shell title="Editar atividade">
        <QueryView query={query} loading={<SkeletonRows rows={6} />}>
          {() => null}
        </QueryView>
      </Shell>
    );
  if (!allowed)
    return (
      <Blocked title={`Editar ${nounOf(activity.type)}`} reason="Você não tem permissão para esta ação." />
    );
  return formOf(activity.type, activity);
}

const Blocked = ({ title, reason }: { title: string; reason: string }) => (
  <Shell title={title}>
    <EmptyState illustration="lock" title="Sem acesso" description={reason} />
  </Shell>
);

/** Folha sem formulário: carregando, com falha ou sem acesso, com o "Cancelar" no mesmo lugar. */
function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{ title, headerLeft: () => <HeaderButton title="Cancelar" onPress={goBack} /> }}
      />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: colors.background } });
