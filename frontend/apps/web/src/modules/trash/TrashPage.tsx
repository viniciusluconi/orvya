import { useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Dropdown, EmptyState, Icon, PageHeader, Pagination, Skeleton, useToast } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, ApiError, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { date, dateTime } from '@/lib/format';
import { toCursorPage, usePagedQuery, type CursorPage } from '@/lib/usePagedQuery';

export type TrashType = 'CONTACT' | 'MATTER' | 'CONSULTATION' | 'DOCUMENT';
interface TrashItem {
  id: string;
  type: TrashType;
  title: string;
  subtitle: string | null;
  deletedAt: string;
  /** `null` no documento excluído antes de existir a lixeira de documentos: a rotina diária não o apaga. */
  purgeAt: string | null;
  deletedByName: string | null;
}

const TABS: { key: TrashType; label: string }[] = [
  { key: 'CONTACT', label: 'Contatos' },
  { key: 'MATTER', label: 'Processos' },
  { key: 'CONSULTATION', label: 'Atendimentos' },
  { key: 'DOCUMENT', label: 'Documentos' },
];
const LIST_KEY: Record<TrashType, string> = {
  CONTACT: 'contacts',
  MATTER: 'matters',
  CONSULTATION: 'consultations',
  DOCUMENT: 'documents',
};

/**
 * Lixeira de contatos, processos, atendimentos e documentos: o que foi excluído nos últimos 30 dias, com "Restaurar". Depois de 30
 * dias, a rotina diária apaga de vez.
 */
export default function TrashPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const perms = usePerms();
  const [sp, setSp] = useSearchParams();
  const type = (TABS.find((t) => t.key === sp.get('type'))?.key ?? 'CONTACT') as TrashType;
  const {
    query: q,
    rows: items,
    pagination,
  } = usePagedQuery({
    queryKey: ['trash', type],
    queryFn: async (page, signal, offset) =>
      toCursorPage(
        await api.get<TrashItem[] | CursorPage<TrashItem>>('/trash', { type, ...page }, { signal }),
        offset,
        page.limit,
      ),
  });
  const restore = useMutation({
    mutationFn: (item: TrashItem) =>
      api.post<{ wasMonitored?: boolean }>(`/trash/${item.type}/${item.id}/restore`),
    onMutate: () => toast.loading('Restaurando…'),
    onSuccess: (out, item, id) => {
      void qc.invalidateQueries({ queryKey: ['trash'] });
      void qc.invalidateQueries({ queryKey: [LIST_KEY[item.type]] });
      toast.success(
        out.wasMonitored
          ? `"${item.title}" foi restaurado. Vincule de novo ao tribunal na ficha para voltar a monitorar.`
          : `"${item.title}" foi restaurado.`,
        { id },
      );
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <>
      <PageHeader
        title="Lixeira"
        subtitle="Contatos, processos, atendimentos e documentos excluídos ficam aqui por 30 dias. Depois, são apagados de vez."
      />
      {/* Tipo de registro numa lista suspensa, no formato dos filtros com lista (desde 16/12/2026; antes, abas). */}
      <Dropdown
        trigger={(p) => (
          <Button
            variant="outline"
            iconRight={<Icon name="angle-down" />}
            aria-label={`Tipo de registro: ${TABS.find((t) => t.key === type)?.label ?? ''}`}
            {...p}
          >
            {TABS.find((t) => t.key === type)?.label}
          </Button>
        )}
        items={TABS.map((t) => ({
          label: t.label,
          icon: <Icon name="check" className={t.key === type ? undefined : 'invisible'} />,
          onClick: () => setSp({ type: t.key }, { replace: true }),
        }))}
      />
      <div className="pt-4">
        {q.isLoading ? (
          <Skeleton height={56} count={4} />
        ) : type === 'DOCUMENT' && q.error instanceof ApiError && q.error.status === 422 ? (
          // A tela pode entrar no ar antes da API, que ainda recusa este tipo. A exclusão já fica registrada.
          <EmptyState
            compact
            illustration="empty"
            title="A lixeira de documentos ainda não está disponível"
            description="Os documentos excluídos estão guardados e aparecerão aqui em breve."
          />
        ) : q.isError ? (
          <ErrorCard error={q.error} onRetry={() => q.refetch()} />
        ) : !items.length ? (
          <EmptyState compact illustration="empty" title="Nada na lixeira." />
        ) : (
          <>
            <ul
              className="m-0 flex list-none flex-col divide-y divide-border p-0"
              aria-label="Itens na lixeira"
            >
              {items.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <strong className="font-medium">{item.title}</strong>
                    <span className="text-sm text-muted-foreground">
                      {[
                        item.subtitle,
                        `Excluído em ${dateTime(item.deletedAt)}${item.deletedByName ? ` por ${item.deletedByName}` : ''}`,
                        item.purgeAt && `apagado de vez em ${date(item.purgeAt)}`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </div>
                  {!perms.readOnly && (
                    <Button
                      variant="outline"
                      size="sm"
                      icon={<Icon name="undo" />}
                      disabled={restore.isPending}
                      aria-label={`Restaurar ${item.title}`}
                      onClick={() => restore.mutate(item)}
                    >
                      Restaurar
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            <Pagination {...pagination} />
          </>
        )}
      </div>
    </>
  );
}
