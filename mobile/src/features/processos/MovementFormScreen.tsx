import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useToday } from '@/components/Calendar';
import { DateField, TimeField } from '@/components/DateFields';
import { FormScreen, useForm } from '@/components/FormScreen';
import { HeaderButton } from '@/components/Header';
import { SkeletonCards } from '@/components/Loading';
import { RichTextField } from '@/components/RichTextField';
import { MenuGroup, SwitchRow } from '@/components/Row';
import { ErrorState } from '@/components/States';
import { useToast } from '@/components/Toast';
import { MemberField } from '@/features/comum/fields';
import { api } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import { unconfirmed } from '@/lib/errors';
import { isEmptyHtml } from '@/lib/html';
import type { CursorPage } from '@/lib/lists';
import { goBack } from '@/lib/navigation';
import { useRefreshAreas } from '@/lib/refresh';
import { space } from '@/theme';
import { movementClock, toStoredClock } from './movements';
import { movementKey, offsetCursor, useMatterOverview } from './queries';
import type { MatterDetail, Movement } from './types';

/** Andamento manual: novo ou, com `andamento` no endereço, a edição de um. */
export function MovementFormScreen() {
  const { id, andamento } = useLocalSearchParams<{ id: string; andamento?: string }>();
  const overview = useMatterOverview(id);
  const movement = useQuery({
    // A lista guarda o andamento aqui ao abrir a edição; num endereço de fora, ele é achado pela posição.
    queryKey: movementKey(id, andamento ?? 'novo'),
    queryFn: async ({ signal }) => {
      const path = `/matters/${id}/movements`;
      const { position } = await api.get<{ position: number }>(`${path}/${andamento}/position`, undefined, {
        signal,
      });
      const page = await api.get<CursorPage<Movement>>(
        path,
        { limit: 1, cursor: offsetCursor(position) },
        { signal },
      );
      return page.items[0];
    },
    enabled: !!andamento,
  });
  const matter = overview.data?.matter;
  if (matter && (!andamento || movement.data))
    return <MovementForm matter={matter} movement={andamento ? movement.data : undefined} />;
  const failed = overview.error ? overview : movement.error ? movement : null;
  return (
    <>
      <Stack.Screen
        options={{
          title: andamento ? 'Editar andamento' : 'Adicionar andamento',
          headerLeft: () => <HeaderButton title="Cancelar" onPress={goBack} />,
        }}
      />
      {failed ? (
        <ErrorState error={failed.error} onRetry={() => void failed.refetch()} />
      ) : (
        <View style={styles.loading}>
          <SkeletonCards cards={2} />
        </View>
      )}
    </>
  );
}

const LABELS: Record<string, string> = {
  contentHtml: 'Andamento',
  responsibleId: 'Responsável',
  date: 'Data',
  time: 'Hora',
};

function MovementForm({ matter, movement }: { matter: MatterDetail; movement?: Movement }) {
  const me = useMe();
  const perms = usePerms();
  const today = useToday();
  const toast = useToast();
  const refresh = useRefreshAreas();
  const clock = movement ? movementClock(movement.occurredAt) : { date: today, time: null };
  const form = useForm({
    contentHtml: movement?.contentHtml ?? '',
    responsibleId: movement ? movement.responsibleId : (me.user.id as string | null),
    date: clock.date as string | null,
    time: clock.time,
    shareWithClient: movement?.shareWithClient ?? false,
  });
  const { values, errors, set } = form;
  // Mostrar ao cliente é um ato sobre o processo: só quem pode editá-lo. Quem edita um já compartilhado pode recolher.
  const canShare =
    (matter.permissions.canEdit && perms.feature('customerPortal')) || !!movement?.shareWithClient;

  const validate = () => {
    const found: Record<string, string> = {};
    if (isEmptyHtml(values.contentHtml)) found.contentHtml = 'Obrigatório';
    if (!values.date) found.date = 'Informe uma data válida';
    return found;
  };
  const save = () =>
    form.submit(validate, async () => {
      const body = {
        ...values,
        ...toStoredClock({ date: values.date ?? today, time: values.time }),
        // Volta sempre: sem ela, o servidor levaria o andamento de um recurso para o processo principal.
        instanceId: movement?.instanceId ?? null,
      };
      const path = `/matters/${matter.id}/movements`;
      try {
        if (movement) await api.put(`${path}/${movement.id}`, body);
        else await api.post(path, body);
      } catch (error) {
        throw movement ? error : unconfirmed(error);
      } finally {
        // Também sem resposta: é na lista que a pessoa confere se entrou.
        void refresh('matters');
      }
      toast.success(movement ? 'O andamento foi atualizado.' : 'O andamento foi adicionado.');
    });

  return (
    <FormScreen
      title={movement ? 'Editar andamento' : 'Adicionar andamento'}
      onSubmit={save}
      submitting={form.submitting}
      dirty={form.dirty}
      // Um erro sem campo na tela (a instância, por exemplo) aparece com o próprio texto.
      invalid={Object.entries(errors).map(([field, message]) => LABELS[field] ?? message)}
    >
      <RichTextField
        label="Andamento"
        required
        value={values.contentHtml}
        error={errors.contentHtml}
        onChange={(contentHtml) => set({ contentHtml })}
      />
      <MemberField
        label="Responsável"
        value={values.responsibleId}
        error={errors.responsibleId}
        onChange={(responsibleId) => set({ responsibleId })}
      />
      <View style={styles.when}>
        <DateField
          label="Data"
          required
          value={values.date}
          error={errors.date}
          onChange={(date) => set({ date })}
          style={styles.half}
        />
        <TimeField
          label="Hora"
          clearable
          value={values.time}
          error={errors.time}
          onChange={(time) => set({ time })}
          style={styles.half}
        />
      </View>
      {canShare && (
        <MenuGroup>
          <SwitchRow
            label="Compartilhar com o cliente no portal"
            value={values.shareWithClient}
            onChange={(shareWithClient) => set({ shareWithClient })}
            last
          />
        </MenuGroup>
      )}
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  loading: { padding: space.lg },
  when: { flexDirection: 'row', flexWrap: 'wrap', gap: space.lg },
  half: { flexGrow: 1, flexBasis: 140 },
});
