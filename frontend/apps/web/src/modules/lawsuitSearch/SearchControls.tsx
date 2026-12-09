import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Icon, IconButton, useConfirm, useToast, type IconName } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { canManageSearch, canPauseSearch, canResumeSearch, SEARCH_KEY, type LawsuitSearch } from './api';

export const REMOVE_SEARCH_MESSAGE =
  'A busca será interrompida e seu histórico será removido. Processos já importados continuam cadastrados e monitorados.';

/** As mesmas ações na linha e no detalhe, para todos os tipos de busca. */
export function SearchControls({
  search,
  canCreate,
  compact,
  onRemoved,
}: {
  search: LawsuitSearch;
  canCreate: boolean;
  compact?: boolean;
  onRemoved: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const perms = usePerms();
  const action = useMutation({
    mutationFn: (operation: 'pause' | 'resume' | 'remove') =>
      operation === 'remove'
        ? api.del(`/lawsuit-monitors/${search.id}`)
        : api.post(`/lawsuit-monitors/${search.id}/${operation}`),
    onMutate: (operation) =>
      toast.loading(
        operation === 'pause'
          ? 'Pausando busca…'
          : operation === 'resume'
            ? 'Retomando busca…'
            : 'Removendo busca…',
      ),
    onSuccess: (_result, operation, id) => {
      toast.success(
        operation === 'pause'
          ? 'Busca pausada.'
          : operation === 'resume'
            ? 'Busca retomada.'
            : 'Busca removida.',
        { id },
      );
      if (operation === 'remove') onRemoved();
      void qc.invalidateQueries({ queryKey: SEARCH_KEY });
      void qc.invalidateQueries({ queryKey: ['onboarding', 'welcome-oab'] });
    },
    onError: (error, _operation, id) => toast.error(errorMessage(error), { id }),
  });
  const remove = async () => {
    if (
      await confirm({
        title: 'Remover busca?',
        message: REMOVE_SEARCH_MESSAGE,
        confirmLabel: 'Remover',
        danger: true,
      })
    )
      action.mutate('remove');
  };
  const button = (operation: 'pause' | 'resume' | 'remove', label: string, icon: IconName) => {
    const disabled =
      action.isPending ||
      perms.readOnly ||
      !canManageSearch(search) ||
      (operation !== 'remove' && !canCreate);
    const onClick = () => (operation === 'remove' ? void remove() : action.mutate(operation));
    return compact ? (
      <IconButton label={label} variant="ghost" size="icon-sm" disabled={disabled} onClick={onClick}>
        <Icon name={icon} />
      </IconButton>
    ) : (
      <Button variant="outline" icon={<Icon name={icon} />} disabled={disabled} onClick={onClick}>
        {label}
      </Button>
    );
  };
  if (search.mode === 'LINK') return null;
  return (
    <div className="inline-flex flex-wrap items-center gap-1">
      {canPauseSearch(search) && button('pause', 'Pausar busca', 'pause')}
      {canResumeSearch(search) && button('resume', 'Retomar busca', 'play')}
      {button('remove', 'Remover busca', 'trash-alt')}
    </div>
  );
}
