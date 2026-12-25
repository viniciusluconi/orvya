import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type ReactElement } from 'react';
import type { MenuAction, MenuContent } from '@/components/Menu';
import { useToast } from '@/components/Toast';
import { openForm } from '@/features/comum/context';
import { api, ApiError } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { ask, confirm } from '@/lib/dialogs';
import { combineDateTime, plural } from '@/lib/format';
import { useRefreshAreas } from '@/lib/refresh';
import { CompletionSheet } from './CompletionSheet';
import { activityKey } from './queries';
import { toastRefusal } from './refusal';
import { RescheduleSheet } from './RescheduleSheet';
import { ResponsibleSheet } from './ResponsibleSheet';
import { activityPermissions, completionLabel, endingOf, inSeries, nounOf } from './rules';
import type { Activity, ActivityDetail } from './types';

/** O que mudou na atividade, para a tela decidir o que fazer em seguida. */
export type ActivityChange = 'complete' | 'cancel' | 'reopen' | 'reschedule' | 'update' | 'delete';

type AnyActivity = Activity | ActivityDetail;
/** O menu do iPhone com as ações liberadas para a pessoa numa atividade. */
export type ActivityMenu = (activity: AnyActivity) => MenuContent;
type SheetKind = 'complete' | 'cancel' | 'reschedule' | 'responsible';

/** Tempo da folha que se fecha: a tela não sai nem se mexe debaixo dela. */
const SHEET_EXIT = 240;
export const pause = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

/**
 * Ações de uma atividade, com as confirmações, os avisos e as folhas do web. Quem usa desenha `sheets` em qualquer lugar da
 * própria tela; as permissões valem para o que `menuOf` oferece.
 *
 *   const actions = useActivityActions({ onChange: (change) => …  });
 *   <Row onPress={…} menu={actions.menuOf(activity)} /> {actions.sheets}
 */
export function useActivityActions({
  onChange,
}: {
  /**
   * Chamado quando o servidor confirma, antes de as listas se atualizarem. A promessa devolvida segura a atualização: a
   * linha termina a animação, e o detalhe sai da tela, antes de os dados mudarem.
   */
  onChange?: (change: ActivityChange) => void | Promise<void>;
} = {}) {
  const perms = usePerms();
  const toast = useToast();
  const client = useQueryClient();
  const refresh = useRefreshAreas();
  const [sheet, setSheet] = useState<{
    kind: SheetKind;
    activity: AnyActivity;
    open: boolean;
    /** Cada abertura começa do zero, sem o texto nem a data da anterior. */
    opening: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const openSheet = (kind: SheetKind) => (activity: AnyActivity) =>
    setSheet((current) => ({ kind, activity, open: true, opening: (current?.opening ?? 0) + 1 }));
  const closeSheet = () => setSheet((current) => current && { ...current, open: false });

  const settle = async (change: ActivityChange, detail?: ActivityDetail) => {
    if (detail) client.setQueryData(activityKey(detail.id), detail);
    await onChange?.(change);
    void refresh('activities');
  };

  /** A recusa do servidor quase sempre quer dizer que a tela está atrasada: além do aviso, os dados se atualizam. */
  const failed = (error: unknown, activity: AnyActivity, id: number) => {
    toastRefusal(toast, error, activity, id);
    if (error instanceof ApiError) void refresh('activities');
  };

  /** Uma gravação por vez: toques repetidos enquanto o servidor responde não contam. */
  const run = async (
    activity: AnyActivity,
    change: ActivityChange,
    texts: { loading: string; done: string },
    send: () => Promise<ActivityDetail>,
  ) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    const id = toast.loading(texts.loading);
    try {
      const [detail] = await Promise.all([send(), pause(SHEET_EXIT)]);
      toast.success(texts.done, { id });
      await settle(change, detail);
    } catch (error) {
      failed(error, activity, id);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  /** Edição rápida: responsável, prioridade, data ou início. */
  const quick = (activity: AnyActivity, body: Record<string, unknown>) =>
    run(activity, 'update', { loading: 'Atualizando atividade…', done: 'Atividade atualizada.' }, () =>
      api.patch<ActivityDetail>(`/activities/${activity.id}/quick`, body),
    );

  /** Edição de campos que a rápida não aceita (local, aviso), só desta data de uma série. */
  const update = (activity: ActivityDetail, body: Partial<ActivityDetail>) =>
    run(activity, 'update', { loading: 'Atualizando atividade…', done: 'Atividade atualizada.' }, () =>
      api.put<ActivityDetail>(`/activities/${activity.id}`, body, {
        query: { scope: 'this' },
        headers: { 'If-Match': String(activity.version) },
      }),
    );

  const reschedule = (activity: AnyActivity, day: string | null, time?: string) =>
    run(activity, 'reschedule', { loading: 'Reagendando atividade…', done: 'Atividade atualizada.' }, () => {
      const path = `/activities/${activity.id}`;
      if (day && time)
        return api.patch<ActivityDetail>(`${path}/quick`, { startAt: combineDateTime(day, time) });
      return api.post<ActivityDetail>(
        `${path}/reschedule`,
        day ? { preset: 'DATE', date: day } : { preset: 'NONE' },
      );
    });

  const reopen = async (activity: AnyActivity) => {
    const confirmed = await confirm({
      title: `Deseja reabrir est${endingOf(activity.type) === 'a' ? 'a' : 'e'} ${nounOf(activity.type)}?`,
      message: `"${activity.title}" voltará para as atividades em aberto.`,
      confirmLabel: 'Reabrir',
    });
    if (confirmed)
      await run(activity, 'reopen', { loading: 'Reabrindo atividade…', done: 'Atividade reaberta.' }, () =>
        api.post<ActivityDetail>(`/activities/${activity.id}/reopen`),
      );
  };

  const restore = async (activityId: string) => {
    const id = toast.loading('Desfazendo…');
    try {
      await api.post(`/activities/${activityId}/restore`);
      toast.success('Ação desfeita.', { id });
      void refresh('activities');
    } catch (error) {
      toast.error(error, { id });
    }
  };

  const erase = async (activity: AnyActivity, scope: 'this' | 'following') => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    const noun = activity.type === 'TASK' ? 'tarefa' : 'atividade';
    const id = toast.loading(`Excluindo ${noun}…`);
    try {
      const { deleted } = await api.del<{ deleted: number }>(`/activities/${activity.id}`, undefined, {
        query: { scope: scope === 'following' ? scope : null },
      });
      if (deleted > 1)
        toast.success(`${plural(deleted, 'atividade foi excluída', 'atividades foram excluídas')}.`, { id });
      else
        toast.success(`A ${noun} foi excluída.`, {
          id,
          // Com as próximas, a série também foi encerrada: devolver só esta data não a retomaria.
          action:
            scope === 'this' ? { label: 'Desfazer', onPress: () => void restore(activity.id) } : undefined,
        });
      await settle('delete');
    } catch (error) {
      failed(error, activity, id);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const remove = async (activity: AnyActivity) => {
    const title = 'Deseja excluir esta atividade?';
    if (inSeries(activity)) {
      const scope = await ask({
        title,
        // O servidor cria as datas seguintes a partir do primeiro evento.
        message: `O que for excluído ficará na lixeira por 30 dias.${
          activity.recurrenceParentId
            ? ''
            : ' Este é o primeiro evento da série: excluindo somente ele, as datas que já estão na agenda continuam, mas não aparecem novas.'
        }`,
        answers: [
          { value: 'this' as const, label: 'Excluir somente esta', destructive: true },
          { value: 'following' as const, label: 'Excluir esta e as próximas', destructive: true },
        ],
      });
      if (scope) await erase(activity, scope);
      return;
    }
    const confirmed = await confirm({
      title,
      message: 'A atividade ficará na lixeira por 30 dias e poderá ser restaurada.',
      confirmLabel: 'Excluir mesmo assim',
      destructive: true,
    });
    if (confirmed) await erase(activity, 'this');
  };

  const toggle = (activity: AnyActivity) =>
    activity.status === 'OPEN' ? openSheet('complete')(activity) : void reopen(activity);
  const edit = (activity: AnyActivity) => openForm(`/atividades/${activity.id}/editar`);

  /** Ações liberadas para a pessoa nesta atividade, na ordem do menu. */
  const actionsOf = (activity: AnyActivity): MenuAction[] => {
    const can = activityPermissions(activity, perms);
    const planned = can.canEdit && activity.type !== 'RECORD';
    return [
      {
        label: completionLabel(activity),
        icon: activity.status === 'OPEN' ? 'check' : 'undo',
        hidden: !can.canComplete,
        onPress: () => toggle(activity),
      },
      {
        label: 'Reagendar',
        icon: 'calendar-alt',
        hidden: !planned,
        onPress: () => openSheet('reschedule')(activity),
      },
      {
        label: 'Alterar responsável',
        icon: 'user',
        hidden: !planned,
        onPress: () => openSheet('responsible')(activity),
      },
      { label: 'Editar', icon: 'edit', hidden: !can.canEdit, onPress: () => edit(activity) },
      {
        label: `Cancelar ${nounOf(activity.type)}`,
        icon: 'times-circle',
        hidden: !can.canComplete || activity.status === 'CANCELED',
        onPress: () => openSheet('cancel')(activity),
      },
      {
        label: 'Excluir',
        icon: 'trash-alt',
        hidden: !can.canDelete,
        destructive: true,
        onPress: () => void remove(activity),
      },
    ];
  };
  const menuOf: ActivityMenu = (activity) => ({ actions: actionsOf(activity) });

  let sheets: ReactElement | null = null;
  if (sheet) {
    const { kind, activity, open, opening } = sheet;
    if (kind === 'complete' || kind === 'cancel')
      sheets = (
        <CompletionSheet
          key={opening}
          open={open}
          mode={kind}
          activity={activity}
          onClose={closeSheet}
          onDone={(detail) => {
            closeSheet();
            toast.success(kind === 'complete' ? 'Atividade concluída.' : 'Atividade cancelada.');
            void pause(SHEET_EXIT).then(() => settle(kind, detail));
          }}
          // A tela fica na atividade: é onde a pessoa pode guardar o texto que não foi salvo.
          onUnsaved={(detail) => {
            closeSheet();
            void pause(SHEET_EXIT).then(() => settle('update', detail));
          }}
        />
      );
    else if (kind === 'reschedule')
      sheets = (
        <RescheduleSheet
          key={opening}
          open={open}
          activity={activity}
          onClose={closeSheet}
          onApply={(day, time) => void reschedule(activity, day, time)}
        />
      );
    else
      sheets = (
        <ResponsibleSheet
          key={opening}
          open={open}
          title="Alterar responsável"
          value={
            activity.responsibleTeamId
              ? { id: activity.responsibleTeamId, kind: 'TEAM' }
              : activity.responsibleId
                ? { id: activity.responsibleId, kind: 'USER' }
                : null
          }
          onClose={closeSheet}
          onSelect={({ id, kind: chosen }) =>
            void quick(activity, chosen === 'TEAM' ? { responsibleTeamId: id } : { responsibleId: id })
          }
        />
      );
  }

  return {
    /** Folha de conclusão, com resultado e arquivos opcionais. */
    complete: openSheet('complete'),
    cancel: openSheet('cancel'),
    reopen,
    /** Conclui a que está em aberto e reabre a encerrada. */
    toggle,
    reschedule: openSheet('reschedule'),
    changeResponsible: openSheet('responsible'),
    quick,
    update,
    remove,
    edit,
    menuOf,
    /** Há uma gravação em andamento. */
    busy,
    sheets,
  };
}
