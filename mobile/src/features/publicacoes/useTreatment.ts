import { useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { confirm } from '@/lib/dialogs';
import { errorMessage, isStale } from '@/lib/errors';
import { refreshAreas } from '@/lib/refresh';
import { detailKey, LISTS } from './queries';
import { isTaken, publicationError, publicationsCount } from './rules';
import type { Publication, PublicationDetail, PublicationsPage } from './types';

export type Treatment = 'complete' | 'discard' | 'restore' | 'exclude';

const TEXTS: Record<
  Treatment,
  { running: (what: string) => string; one: string; many: string; done: string }
> = {
  complete: {
    running: (what) => `Concluindo ${what}`,
    one: 'concluída',
    many: 'concluídas',
    done: 'A publicação foi concluída.',
  },
  discard: {
    running: (what) => `Dispensando ${what}`,
    one: 'dispensada',
    many: 'dispensadas',
    done: 'A publicação foi dispensada.',
  },
  restore: {
    running: (what) => `Restaurando ${what}`,
    one: 'restaurada',
    many: 'restauradas',
    done: 'A publicação voltou para Recebidas.',
  },
  exclude: {
    running: (what) => `Excluindo ${what} do aplicativo`,
    one: 'excluída do aplicativo',
    many: 'excluídas do aplicativo',
    done: 'A publicação foi excluída do aplicativo.',
  },
};

/**
 * Pergunta antes de dispensar e de excluir, e antes de concluir quando o texto indica um prazo que não foi para a agenda
 * (`warning`, de `pendingWarning`). O resto segue direto.
 */
export async function confirmTreatment(
  action: Treatment,
  { count = 1, warning = null }: { count?: number; warning?: string | null } = {},
): Promise<boolean> {
  const several = count > 1;
  if (warning)
    return confirm({
      title: 'Concluir sem criar atividades?',
      message: warning,
      confirmLabel: 'Concluir sem atividades',
      cancelLabel: 'Voltar',
    });
  if (action === 'discard')
    return confirm({
      title: several ? `Dispensar ${count} publicações?` : 'Dispensar publicação?',
      message: several
        ? 'Elas ficarão em Dispensadas e poderão ser restauradas.'
        : 'Ela ficará em Dispensadas e poderá ser restaurada.',
      confirmLabel: 'Dispensar',
    });
  if (action === 'exclude')
    return confirm({
      title: several
        ? `Estas ${count} publicações não são do escritório?`
        : 'Esta publicação não é do escritório?',
      message: several
        ? 'Use quando elas chegaram por engano (homônimo ou outro advogado). As publicações serão excluídas do aplicativo e não voltarão nas próximas buscas. Esta ação não pode ser desfeita.'
        : 'Use quando ela chegou por engano (homônimo ou outro advogado). A publicação será excluída do aplicativo e não voltará nas próximas buscas. Esta ação não pode ser desfeita.',
      confirmLabel: 'Excluir do aplicativo',
      destructive: true,
    });
  return true;
}

/** Sem rota em lote no servidor: um pedido por publicação, poucos por vez. */
const PARALLEL = 5;

/** Tira a publicação das listas e acerta a tela dela na hora, sem esperar as consultas se atualizarem. */
export function settle(client: QueryClient, id: string, updated: Publication | null) {
  client.setQueriesData<InfiniteData<PublicationsPage>>({ queryKey: LISTS }, (data) => {
    if (!data?.pages.some((page) => page.items.some((item) => item.id === id))) return data;
    return {
      ...data,
      pages: data.pages.map((page) => ({
        ...page,
        items: page.items.filter((item) => item.id !== id),
        total: page.total - 1,
      })),
    };
  });
  if (updated)
    client.setQueryData<PublicationDetail>(
      detailKey(id),
      (detail) =>
        detail && {
          ...detail,
          ...updated,
          // A resposta traz a contagem nova, mas não as atividades: as de antes não servem mais.
          activities: updated.activitiesCount === detail.activitiesCount ? detail.activities : undefined,
        },
    );
  else client.removeQueries({ queryKey: detailKey(id), type: 'inactive' });
}

async function send(client: QueryClient, id: string, action: Treatment) {
  const updated = await api.post<Publication>(`/publications/${id}/${action}`);
  settle(client, id, action === 'exclude' ? null : updated);
}

/** Concluir, dispensar, restaurar e excluir, com os avisos do web. Quem chama pergunta antes (`confirmTreatment`). */
export function useTreatment() {
  const client = useQueryClient();
  const toast = useToast();

  /** Trata uma publicação. `page`: os textos da tela da publicação, no lugar dos da lista. */
  const treat = async (id: string, action: Treatment, page = false): Promise<boolean> => {
    const { running, one, done } = TEXTS[action];
    const notice = toast.loading(`${running(page ? 'publicação' : publicationsCount(1))}…`);
    try {
      await send(client, id, action);
      toast.success(page ? done : `Publicação ${one} com sucesso.`, { id: notice });
      void refreshAreas(client, 'publications');
      // A publicação excluída não existe mais no servidor: a tela aberta não a busca de novo enquanto se fecha.
      if (action === 'exclude') void client.cancelQueries({ queryKey: detailKey(id) });
      return true;
    } catch (error) {
      toast.error(publicationError(error), { id: notice });
      if (isTaken(error)) void refreshAreas(client, 'publications');
      return false;
    }
  };

  /** Trata várias. Devolve as que falharam e ainda podem ser tratadas, para continuarem selecionadas. */
  const treatMany = async (ids: string[], action: Treatment): Promise<string[]> => {
    const { running, one, many } = TEXTS[action];
    const label = running(publicationsCount(ids.length));
    const notice = toast.loading(`${label}…`);
    const failures: { id: string; error: unknown }[] = [];
    for (let start = 0; start < ids.length; start += PARALLEL) {
      await Promise.all(
        ids
          .slice(start, start + PARALLEL)
          .map((id) => send(client, id, action).catch((error: unknown) => void failures.push({ id, error }))),
      );
      const done = Math.min(ids.length, start + PARALLEL);
      if (done < ids.length) toast.loading(`${label}… ${done} de ${ids.length}`, { id: notice });
    }
    const succeeded = ids.length - failures.length;
    const again = failures.filter(({ error }) => !isTaken(error)).map(({ id }) => id);
    if (!failures.length)
      toast.success(`${publicationsCount(succeeded)} ${succeeded === 1 ? one : many} com sucesso.`, {
        id: notice,
      });
    else if (failures.some(({ error }) => isStale(error))) toast.dismiss(notice);
    else {
      const problem = publicationError(failures[0].error);
      const reason = typeof problem === 'string' ? problem : errorMessage(problem);
      if (succeeded)
        toast.warning(
          `${succeeded} de ${ids.length} publicações ${many}. ${failures.length} não ${failures.length === 1 ? 'pôde ser alterada' : 'puderam ser alteradas'}.`,
          {
            id: notice,
            description: again.length ? `${reason} As que falharam permanecem selecionadas.` : reason,
          },
        );
      else
        toast.error(
          failures.length === 1
            ? 'A publicação não foi alterada.'
            : `Nenhuma das ${failures.length} publicações foi alterada.`,
          { id: notice, description: reason },
        );
    }
    void refreshAreas(client, 'publications');
    return again;
  };

  return { treat, treatMany };
}
