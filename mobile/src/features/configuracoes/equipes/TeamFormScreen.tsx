import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { Button } from '@/components/Button';
import { TextField } from '@/components/Field';
import { FormScreen, useForm } from '@/components/FormScreen';
import { useToast } from '@/components/Toast';
import { RecordsField } from '@/features/comum/fields';
import { api } from '@/lib/api';
import { useRefreshAreas } from '@/lib/refresh';
import { problemsOf } from '@/lib/validation';
import { adminOnly } from '../adminOnly';
import { FormQuery } from '../FormQuery';
import { byId, invalidLabels } from '../records';
import { useFormRemoval } from '../useFormRemoval';
import { parseTeam, teamsQuery, teamValues, type OfficeTeam } from './teams';
import { useTeamRemoval } from './useTeamRemoval';

const NEW_TITLE = 'Adicionar equipe';
const EDIT_TITLE = 'Editar equipe';
const LABELS = { name: 'Nome', memberIds: 'Envolvidos' };

function NewTeam() {
  return <TeamForm />;
}

function TeamEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const team = useQuery({ ...teamsQuery, select: byId<OfficeTeam>(id) });
  return (
    <FormQuery title={EDIT_TITLE} query={team}>
      {(data) => <TeamForm team={data} />}
    </FormQuery>
  );
}

function TeamForm({ team }: { team?: OfficeTeam }) {
  const toast = useToast();
  const refresh = useRefreshAreas();
  const form = useForm(teamValues(team));
  const { values, set, errors } = form;
  const { busy, remove } = useTeamRemoval();
  const removal = useFormRemoval(async () => !!team && remove(team));

  const submit = () => {
    const parsed = parseTeam(values);
    return form.submit(
      () => problemsOf(parsed),
      async () => {
        if (team) await api.put(`/office/teams/${team.id}`, parsed.data);
        else await api.post('/office/teams', parsed.data);
        toast.success(team ? 'Equipe atualizada.' : 'Equipe adicionada.');
        void refresh('office', 'lookups');
      },
    );
  };

  return (
    <FormScreen
      title={team ? EDIT_TITLE : NEW_TITLE}
      onSubmit={submit}
      submitting={form.submitting}
      dirty={form.dirty && !removal.removed}
      disabled={busy || removal.removed}
      invalid={invalidLabels(errors, LABELS)}
    >
      <TextField
        label={LABELS.name}
        required
        value={values.name}
        onChangeText={(name) => set({ name })}
        error={errors.name}
        placeholder="Ex.: Equipe Trabalhista"
        maxLength={80}
      />
      <RecordsField
        type="user"
        label={LABELS.memberIds}
        required
        value={values.memberIds}
        onChange={(memberIds) => set({ memberIds })}
        error={errors.memberIds}
        placeholder="Adicionar pessoa"
      />
      {team && (
        <Button
          title="Excluir equipe"
          icon="trash-alt"
          variant="dangerSoft"
          block
          loading={busy}
          disabled={form.submitting || removal.removed}
          onPress={removal.start}
        />
      )}
    </FormScreen>
  );
}

export const NewTeamScreen = adminOnly(NEW_TITLE, NewTeam);
export const TeamFormScreen = adminOnly(EDIT_TITLE, TeamEditor);
