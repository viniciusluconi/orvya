import { INSTANCE_LABEL, INSTANCES } from '@orvya/shared';
import { useState } from 'react';
import type { MenuAction } from '@/components/Menu';
import { OptionSheet } from '@/components/Select';
import { useAskAssistant } from '@/features/assistente/open';
import { useFollow } from '@/features/comentarios/useFollow';
import { addActions } from '@/features/comum/addActions';
import { TagsSheet } from '@/features/etiquetas/Tags';
import { usePerms } from '@/lib/auth';
import { AttachSheet } from './AttachSheet';
import { contextOf, editMatter, instanceActions, openHistory, openMovementForm } from './links';
import { isFollowedInCourt } from './rules';
import type { MatterDetail } from './types';
import { useMatterCommands } from './useMatterCommands';

const INSTANCE_OPTIONS = INSTANCES.map((value) => ({ value, label: INSTANCE_LABEL[value] }));

/**
 * Menus "Adicionar ao processo" e "Mais ações" do detalhe, com as regras do web. As folhas que eles abrem (`sheets`) ficam
 * na tela, para aparecer em qualquer seção.
 */
export function useMatterMenus(matter: MatterDetail, onRemoved: () => void) {
  const perms = usePerms();
  const commands = useMatterCommands();
  const follow = useFollow('MATTER', matter.id);
  const askAssistant = useAskAssistant();
  const [sheet, setSheet] = useState<'tags' | 'instance' | 'attach' | null>(null);
  const [attachAs, setAttachAs] = useState<'child' | 'parent'>('child');

  const canEdit = matter.permissions.canEdit && !perms.readOnly;
  const canEditLawsuit = canEdit && matter.type === 'LAWSUIT';
  const context = contextOf(matter);
  const openAttach = (as: 'child' | 'parent') => {
    setAttachAs(as);
    setSheet('attach');
  };

  const add: MenuAction[] = [
    // Prazos e audiências primeiro: são o que mais se lança a partir de um processo.
    ...addActions(perms, ['DEADLINE', 'HEARING', 'TASK', 'EVENT'], context),
    {
      label: 'Andamento',
      icon: 'history',
      onPress: () => openMovementForm(matter.id),
      hidden: perms.readOnly,
    },
    ...addActions(perms, ['CONSULTATION', 'DOCUMENT'], context),
    ...(canEditLawsuit ? instanceActions(matter.id) : []),
  ];

  const more: MenuAction[] = [
    {
      ...askAssistant({ type: 'matter', id: matter.id, label: matter.title }),
      // Em segredo de justiça, o Assistente não lê o processo.
      ...(matter.judicialSecrecy && { hidden: true }),
    },
    {
      label: matter.isImportant ? 'Desmarcar como importante' : 'Marcar como importante',
      icon: 'star',
      onPress: () => void commands.toggleImportant(matter),
      hidden: !canEdit,
    },
    {
      label: follow.label,
      icon: follow.following ? 'bell-slash' : 'bell',
      onPress: follow.toggle,
      hidden: !follow.available,
    },
    { label: 'Etiquetas', icon: 'tag', onPress: () => setSheet('tags'), hidden: perms.readOnly },
    { label: 'Editar', icon: 'edit', onPress: () => editMatter(matter.id, 'process'), hidden: !canEdit },
    { label: 'Histórico de alterações', icon: 'history', onPress: () => openHistory(matter) },
    {
      label: matter.status === 'ACTIVE' ? 'Encerrar' : 'Ativar',
      icon: matter.status === 'ACTIVE' ? 'archive' : 'undo',
      onPress: () => void commands.changeStatus(matter),
      hidden: !canEdit,
    },
    {
      label: matter.isMonitored ? 'Tentar vincular novamente' : 'Vincular ao tribunal',
      icon: matter.isMonitored ? 'sync-alt' : 'landmark',
      onPress: () => void commands.linkCourt(matter),
      hidden:
        !canEditLawsuit ||
        // Sem a busca nos tribunais no escritório, o vínculo seria gravado e nunca atualizado.
        !perms.feature('lawsuitSearch') ||
        (matter.isMonitored && matter.monitorStatus !== 'FAILED'),
    },
    {
      label: 'Desvincular do tribunal',
      icon: 'ban',
      onPress: () => void commands.unlinkCourt(matter),
      hidden: !canEditLawsuit || !isFollowedInCourt(matter),
    },
    {
      label: 'Alterar instância atual',
      icon: 'exchange',
      onPress: () => setSheet('instance'),
      hidden: !canEditLawsuit,
    },
    {
      label: 'Apensar outro processo a este',
      icon: 'link',
      onPress: () => openAttach('child'),
      hidden: !canEdit,
    },
    {
      label: 'Apensar este processo a outro',
      icon: 'code-merge',
      onPress: () => openAttach('parent'),
      hidden: !canEdit || !!matter.parentMatter,
    },
    {
      label: 'Desapensar este processo',
      icon: 'times-circle',
      onPress: () => void commands.detach(matter.id),
      hidden: !canEdit || !matter.parentMatter,
    },
    {
      label: 'Excluir',
      icon: 'trash-alt',
      destructive: true,
      onPress: () => void commands.remove(matter, onRemoved),
      hidden: !matter.permissions.canDelete || perms.readOnly,
    },
  ];

  const sheets = (
    <>
      <TagsSheet
        open={sheet === 'tags'}
        onClose={() => setSheet(null)}
        entity="MATTER"
        id={matter.id}
        value={matter.tagIds}
      />
      <OptionSheet
        open={sheet === 'instance'}
        onClose={() => setSheet(null)}
        title="Alterar instância atual"
        options={INSTANCE_OPTIONS}
        value={matter.instance}
        onSelect={(instance) => {
          if (instance && instance !== matter.instance) void commands.changeInstance(matter.id, instance);
        }}
      />
      <AttachSheet
        open={sheet === 'attach'}
        as={attachAs}
        matterId={matter.id}
        onClose={() => setSheet(null)}
        onAttach={(otherId) => commands.attach(matter.id, otherId, attachAs)}
      />
    </>
  );

  return {
    canEdit,
    commands,
    follow,
    add: add.filter((action) => !action.hidden),
    more: more.filter((action) => !action.hidden),
    openTags: perms.readOnly ? undefined : () => setSheet('tags'),
    sheets,
  };
}

export type MatterMenus = ReturnType<typeof useMatterMenus>;
