import { useRef, useState } from 'react';
import { ListHeader, PagedList } from '@/components/Screen';
import { SelectField } from '@/components/Select';
import { EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { confirm } from '@/lib/dialogs';
import { useCursorList, useRefetchOnFocus } from '@/lib/lists';
import { useRefreshAreas, type Area } from '@/lib/refresh';
import { HistoryRow, type HistoryItem } from './HistoryRow';
import { excerpt, valueText } from './values';

/** Fichas com histórico de cada campo. */
export type HistoryEntity = 'CONTACT' | 'MATTER' | 'CONSULTATION' | 'ENTRY';

/** Área da ficha, para o valor restaurado aparecer nela. */
const AREAS: Record<HistoryEntity, Area> = {
  CONTACT: 'contacts',
  MATTER: 'matters',
  CONSULTATION: 'consultations',
  ENTRY: 'financial',
};

const pathOf = (entity: HistoryEntity, id: string) => `/history/${entity}/${encodeURIComponent(id)}`;

/** Uma gravação altera vários campos, e cada um é uma linha. */
const keyOf = (item: HistoryItem) => `${item.auditId} ${item.field ?? ''}`;

/** Alterações de um registro, campo a campo, da mais nova para a mais antiga. Ocupa a área que recebe e rola sozinho. */
export function HistoryPanel({
  entity,
  id,
  title,
}: {
  entity: HistoryEntity;
  id: string;
  /** Nome do registro acima das alterações, quando a tela não o mostra. */
  title?: string;
}) {
  const perms = usePerms();
  const [field, setField] = useState<string | null>(null);
  const list = useCursorList<HistoryItem & { id: string }>({
    queryKey: ['history', entity, id],
    // A API manda todas de uma vez: uma página só, com os mesmos estados das outras listas.
    fetchPage: async (_cursor, signal) => {
      const items = await api.get<HistoryItem[]>(pathOf(entity, id), undefined, { signal });
      return { items: items.map((item) => ({ ...item, id: keyOf(item) })), nextCursor: null };
    },
    keepPrevious: false,
  });
  useRefetchOnFocus(list.query);
  const { restoring, restore } = useRestore(entity, id);

  const { items } = list;
  const labels = new Map(items.flatMap((item) => (item.field ? [[item.field, item.label]] : [])));
  return (
    <PagedList
      list={{ ...list, items: field ? items.filter((item) => item.field === field) : items }}
      header={
        title || labels.size > 1 ? (
          <ListHeader>
            {!!title && (
              <Text variant="heading" accessibilityRole="header" numberOfLines={3}>
                {title}
              </Text>
            )}
            {labels.size > 1 && (
              <SelectField
                label="Campo"
                value={field}
                onChange={setField}
                clearLabel="Todos os campos"
                options={[...labels].map(([value, label]) => ({ value, label }))}
              />
            )}
          </ListHeader>
        ) : undefined
      }
      empty={<EmptyState title="Nenhuma alteração registrada." />}
      renderItem={(item) => (
        <HistoryRow
          item={item}
          restoring={restoring === item.id}
          disabled={!!restoring}
          onRestore={item.restorable && !perms.readOnly ? () => void restore(item) : undefined}
        />
      )}
    />
  );
}

/** "Restaurar": volta o valor de antes de uma alteração. A restauração também fica no histórico. */
function useRestore(entity: HistoryEntity, id: string) {
  const toast = useToast();
  const refresh = useRefreshAreas();
  const [restoring, setRestoring] = useState<string | null>(null);
  const running = useRef(false);
  const restore = async (item: HistoryItem) => {
    const before = excerpt(valueText(item.field, item.beforeText) ?? '(vazio)');
    const agreed = await confirm({
      title: `Restaurar ${item.label.toLowerCase()}?`,
      message: `O campo volta a "${before}". A restauração também fica no histórico.`,
      confirmLabel: 'Restaurar',
    });
    if (!agreed || running.current) return;
    running.current = true;
    setRestoring(keyOf(item));
    const toastId = toast.loading('Restaurando valor…');
    try {
      await api.post(`${pathOf(entity, id)}/restore`, { auditId: item.auditId, field: item.field });
      void refresh('history', AREAS[entity]);
      toast.success(`${item.label} restaurado.`, { id: toastId });
    } catch (error) {
      toast.error(error, { id: toastId });
    } finally {
      running.current = false;
      setRestoring(null);
    }
  };
  return { restoring, restore };
}
