import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Field, FormStack, Modal, ModalActions, RadioGroup, Select, TextInput, useToast } from '@orvya/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import { useTeams } from '@/lib/lookups';
import {
  savedViewsKey,
  VISIBILITY_LABEL,
  type SavedView,
  type ViewModule,
  type ViewParams,
  type ViewVisibility,
} from './api';

/**
 * Criar uma visão com os filtros atuais, ou renomear e mudar quem vê uma visão própria. Compartilhar com o escritório
 * todo é do administrador; com a equipe, de quem faz parte dela.
 */
export function SavedViewModal({
  module,
  view,
  params,
  onClose,
  onSaved,
}: {
  module: ViewModule;
  /** Visão em edição; sem ela, cria uma nova com `params`. */
  view?: SavedView;
  params: ViewParams;
  onClose: () => void;
  onSaved: (view: SavedView) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const me = useMe();
  const perms = usePerms();
  const { teams } = useTeams();
  const userId = me.user?.id ?? '';
  const admin = perms.can('admin.access');
  const myTeams = teams.filter((team) => admin || team.memberIds.includes(userId));
  const [name, setName] = useState(view?.name ?? '');
  const [visibility, setVisibility] = useState<ViewVisibility>(view?.visibility ?? 'PERSONAL');
  const [chosenTeam, setTeamId] = useState(view?.teamId ?? '');
  // As equipes podem chegar depois de o modal abrir: sem escolha, vale a primeira da lista carregada.
  const teamId = chosenTeam || myTeams[0]?.id || '';
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const save = useMutation({
    mutationFn: () => {
      const audience = { visibility, teamId: visibility === 'TEAM' ? teamId : null };
      return view
        ? api.put<SavedView>(`/saved-views/${view.id}`, { name, ...audience })
        : api.post<SavedView>('/saved-views', { module, name, ...audience, config: { params } });
    },
    onMutate: () => toast.loading(view ? 'Salvando visão…' : 'Criando visão…'),
    onSuccess: (saved, _v, id) => {
      void qc.invalidateQueries({ queryKey: savedViewsKey(module) });
      toast.success(view ? 'Visão atualizada.' : 'Visão criada.', { id });
      onSaved(saved);
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(errorMessage(e), { id });
    },
  });
  const submit = () => {
    if (save.isPending) return;
    if (!name.trim()) return setErrors({ name: 'Obrigatório' });
    if (visibility === 'TEAM' && !teamId) return setErrors({ teamId: 'Escolha a equipe' });
    setErrors({});
    save.mutate();
  };
  const options = (['PERSONAL', 'TEAM', 'OFFICE'] as const)
    .filter((value) => value !== 'TEAM' || myTeams.length > 0)
    .filter((value) => value !== 'OFFICE' || admin || view?.visibility === 'OFFICE')
    .map((value) => ({ value, label: VISIBILITY_LABEL[value] }));
  return (
    <Modal
      open
      size="narrow"
      dividers={false}
      onClose={onClose}
      title={view ? 'Editar visão' : 'Nova visão'}
      footer={
        <ModalActions
          onCancel={onClose}
          cancelDisabled={save.isPending}
          confirmLabel="Salvar"
          onConfirm={submit}
          loading={save.isPending}
        />
      }
    >
      <FormStack>
        <Field
          label="Nome"
          required
          htmlFor="view-name"
          error={errors.name}
          hint={view ? undefined : 'Guarda os filtros, as colunas e a ordem atuais.'}
        >
          <TextInput
            id="view-name"
            value={name}
            maxLength={40}
            invalid={!!errors.name}
            disabled={save.isPending}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submit();
              }
            }}
          />
        </Field>
        <Field label="Quem vê" error={errors.visibility}>
          <RadioGroup<ViewVisibility>
            ariaLabel="Quem vê"
            value={visibility}
            onChange={setVisibility}
            disabled={save.isPending}
            options={options}
          />
        </Field>
        {visibility === 'TEAM' && (
          <Field label="Equipe" required htmlFor="view-team" error={errors.teamId}>
            <Select
              id="view-team"
              value={teamId}
              invalid={!!errors.teamId}
              disabled={save.isPending}
              onChange={(e) => setTeamId(e.target.value)}
              options={myTeams.map((team) => ({ value: team.id, label: team.name }))}
            />
          </Field>
        )}
      </FormStack>
    </Modal>
  );
}
