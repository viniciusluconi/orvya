import { Stack, useLocalSearchParams } from 'expo-router';
import { ACTIVITY_TYPE_LABEL } from '@orvya/shared';
import { goBack } from '@/lib/navigation';
import { ActivityDetailContent } from './ActivityDetailContent';
import { useActivity } from './queries';

/** Tela da atividade. Fecha ao concluir, cancelar ou excluir; ao reagendar, reabrir ou editar, continua aberta. */
export function ActivityScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data } = useActivity(id);
  return (
    <>
      <Stack.Screen options={{ title: data ? ACTIVITY_TYPE_LABEL[data.type] : 'Atividade' }} />
      <ActivityDetailContent
        id={id}
        onAdvance={(reason) => {
          if (reason !== 'reschedule') goBack();
        }}
      />
    </>
  );
}
