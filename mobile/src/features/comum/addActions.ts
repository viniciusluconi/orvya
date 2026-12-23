import { useCallback } from 'react';
import type { ActivityType } from '@orvya/shared';
import { usePerms, type Perms } from '@/lib/auth';
import { showMenu, type MenuAction } from '@/lib/dialogs';
import { openForm, type RecordContext } from './context';

/** O que dá para adicionar, com o nome e a regra do menu "Adicionar" do web. */
export type AddKind =
  ActivityType | 'MATTER' | 'CONSULTATION' | 'CONTACT' | 'DOCUMENT' | 'HONORARY' | 'EXPENSE';

interface AddOption {
  label: string;
  path: string;
  params?: Record<string, string>;
  allowed?: (perms: Perms) => boolean;
}

const activity = (type: ActivityType, label: string): AddOption => ({
  label,
  path: '/atividades/nova',
  params: { tipo: type },
  allowed: (perms) => perms.canCreateActivity(type),
});

const OPTIONS: Record<AddKind, AddOption> = {
  TASK: activity('TASK', 'Tarefa'),
  EVENT: activity('EVENT', 'Evento'),
  DEADLINE: activity('DEADLINE', 'Prazo'),
  HEARING: activity('HEARING', 'Audiência'),
  RECORD: activity('RECORD', 'Registro'),
  MATTER: { label: 'Processo', path: '/processos/novo' },
  CONSULTATION: { label: 'Atendimento', path: '/atendimentos/novo' },
  CONTACT: { label: 'Contato', path: '/contatos/novo' },
  DOCUMENT: { label: 'Documento', path: '/documentos/novo' },
  HONORARY: {
    label: 'Honorário',
    path: '/honorarios/novo',
    params: { tipo: 'honorario' },
    allowed: (perms) => perms.can('honoraries.access'),
  },
  EXPENSE: {
    label: 'Despesa',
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
      onPress: () => openForm(option.path, context, { ...option.params, ...params }),
    }));
}

/** Botão "+" das telas: `available` diz se ele aparece e `open` mostra o menu (com um item só, abre direto). */
export function useAddMenu(kinds: AddKind[], context: RecordContext = {}, title = 'Adicionar') {
  const perms = usePerms();
  const actions = addActions(perms, kinds, context);
  const open = useCallback(() => {
    if (actions.length === 1) actions[0].onPress();
    else showMenu(actions, { title });
  }, [actions, title]);
  return { available: actions.length > 0, open };
}
