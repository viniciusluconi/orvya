import { api } from '@/lib/api';
import { useCursorList, type CursorPage } from '@/lib/lists';
import type { Activity } from '../types';

const PAGE = 50;

/** Tarefas de uma fila ou de uma lista de tarefas, na ordem do servidor. */
export const useListTasks = (listId: string) =>
  useCursorList<Activity>({
    queryKey: ['activities', 'list', listId],
    fetchPage: (cursor, signal) =>
      api.get<CursorPage<Activity>>(
        '/activities',
        { types: 'TASK', taskListId: listId, limit: PAGE, cursor },
        { signal },
      ),
    keepPrevious: false,
  });
