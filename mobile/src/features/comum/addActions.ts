import type { ActivityType } from '@orvya/shared';
import type { MenuAction, MenuContent, MenuIcon } from '@/components/Menu';
import { usePerms, type Perms } from '@/lib/auth';
import { openForm, type RecordContext } from './context';

/** O que dá para adicionar, com o nome e a regra do menu "Adicionar" do web. */
export type AddKind =
  ActivityType | 'MATTER' | 'CONSULTATION' | 'CONTACT' | 'DOCUMENT' | 'HONORARY' | 'EXPENSE';

interface AddOption {
  label: string;
  icon: MenuIcon;
  path: string;
  params?: Record<string, string>;
  allowed?: (perms: Perms) => boolean;
}

const activity = (type: ActivityType, label: string, icon: MenuIcon): AddOption => ({
  label,
  icon,
  path: '/atividades/nova',
  params: { tipo: type },
  allowed: (perms) => perms.canCreateActivity(type),
});

const OPTIONS: Record<AddKind, AddOption> = {
  TASK: activity('TASK', 'Tarefa', 'clipboard-list'),
  EVENT: activity('EVENT', 'Evento', 'calendar-alt'),
  DEADLINE: activity('DEADLINE', 'Prazo', 'stopwatch'),
  HEARING: activity('HEARING', 'Audiência', 'gavel'),
  RECORD: activity('RECORD', 'Registro', 'file-alt'),
  MATTER: { label: 'Processo', icon: 'folder', path: '/processos/novo' },
  CONSULTATION: { label: 'Atendimento', icon: 'user-sound', path: '/atendimentos/novo' },
  CONTACT: { label: 'Contato', icon: 'user', path: '/contatos/novo' },
  DOCUMENT: { label: 'Documento', icon: 'file-alt', path: '/documentos/novo' },
  HONORARY: {
    label: 'Honorário',
    icon: 'money-bill',
    path: '/honorarios/novo',
    params: { tipo: 'honorario' },
    allowed: (perms) => perms.can('honoraries.access'),
  },
  EXPENSE: {
    label: 'Despesa',
    icon: 'receipt',
    path: '/honorarios/novo',
    params: { tipo: 'despesa' },
    allowed: (perms) => perms.can('honoraries.access'),
  },
};

/**
 * Itens de "Adicionar" liberados para a pessoa, na ordem pedida e já ligados ao registro de origem. Em escritório só para
 * consulta a lista vem vazia, e a tela esconde o botão.
 */
export function addActions(
  perms: Perms,
  kinds: AddKind[],
  context: RecordContext = {},
  params: Record<string, string> = {},
): MenuAction[] {
  if (perms.readOnly) return [];
  return kinds
    .map((kind) => OPTIONS[kind])
    .filter((option) => option.allowed?.(perms) ?? true)
    .map((option) => ({
      label: option.label,
      icon: option.icon,
      onPress: () => openForm(option.path, context, { ...option.params, ...params }),
    }));
}

/**
 * Botão "+" das telas: `available` diz se ele aparece, e `button` vai espalhado nele (`<IconButton icon="plus" {...add.button} />`)
 * ou na ação de um estado vazio. Com um item só, o toque já abre o formulário; com vários, o menu do iPhone.
 */
export function useAddMenu(kinds: AddKind[], context: RecordContext = {}) {
  const actions = addActions(usePerms(), kinds, context);
  const button: { onPress?: () => void; menu?: MenuContent } =
    actions.length === 1 ? { onPress: actions[0].onPress } : { menu: { actions } };
  return { available: actions.length > 0, button };
}
