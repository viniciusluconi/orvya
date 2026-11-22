import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EDITORIAL_NEWS_CATEGORIES, publicNewsInputSchema, type AdminNewsItem, type PublicNewsInput } from '@orvya/shared';
import { Badge, Card, COLUMN_WIDTH, EmptyState, Field, FormModal, Icon, IconButton, Select, Skeleton, Switch, Textarea, TextInput, useConfirm, useToast, type Column } from '@orvya/ui';
import { AddButton } from '@/components/AddButton';
import { BulkTable } from '@/components/BulkTable';
import { publicNewsKey } from '@/layouts/PublicNews';
import { api, ApiError, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { ErrorCard, useSaPerms } from '../../ui';

const adminNewsKey = ['sa', 'news'];
const endpoint = '/superadmin/news';
const categoryOptions = Object.entries(EDITORIAL_NEWS_CATEGORIES).map(([value, label]) => ({ value, label }));
const columns: Column<AdminNewsItem>[] = [
  { key: 'title', header: 'Título', render: item => (
    <details className="whitespace-normal break-words">
      <summary className="cursor-pointer font-normal text-primary-text">{item.title}</summary>
      <p className="mt-2 whitespace-pre-line text-muted-foreground">{item.body}</p>
    </details>
  ) },
  { key: 'category', header: 'Categoria', render: item => EDITORIAL_NEWS_CATEGORIES[item.category] },
  { key: 'status', header: 'Situação', width: COLUMN_WIDTH.status, render: item => item.publishedAt ? <Badge tone="success">Publicada</Badge> : <Badge tone="neutral">Rascunho</Badge> },
  { key: 'publishedAt', header: 'Publicação', width: COLUMN_WIDTH.date, render: item => item.publishedAt ? dateTime(item.publishedAt) : '—' },
];

export function PublicNewsPanel() {
  const { canWrite } = useSaPerms();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<AdminNewsItem | 'new' | null>(null);
  const news = useQuery({ queryKey: adminNewsKey, queryFn: ({ signal }) => api.get<AdminNewsItem[]>(endpoint, undefined, { signal }) });
  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: adminNewsKey }),
    qc.invalidateQueries({ queryKey: publicNewsKey }),
  ]);
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`${endpoint}/${id}`),
    onSuccess: () => { toast.success('Notícia excluída.'); void refresh(); },
    onError: error => toast.error(errorMessage(error)),
  });
  const confirmRemoval = async (item: AdminNewsItem) => {
    if (await confirm({ title: 'Excluir notícia?', message: item.title, confirmLabel: 'Excluir notícia', danger: true })) remove.mutate(item.id);
  };

  return (
    <Card title="Notícias públicas" meta="As notícias publicadas aparecem nas telas de acesso ao Orvya, começando pelas mais recentes."
      action={canWrite && <AddButton label="Nova notícia" onClick={() => setEditing('new')} />}>
      {news.isError ? <ErrorCard error={news.error} onRetry={news.refetch} /> : !news.data ? <Skeleton count={3} /> : news.data.length === 0 ? (
        <EmptyState compact illustration="inbox" title="Nenhuma notícia cadastrada" />
      ) : (
        <BulkTable caption="Notícias públicas" rows={news.data} columns={columns} rowKey={item => item.id}
          onBulkComplete={refresh} bulkActions={canWrite ? [{ label: 'Excluir notícias', danger: true, run: row => api.del(`${endpoint}/${row.id}`) }] : []}
          actions={canWrite ? item => <>
            <IconButton label={`Editar notícia “${item.title}”`} onClick={() => setEditing(item)}><Icon name="edit" /></IconButton>
            <IconButton label={`Excluir notícia “${item.title}”`} disabled={remove.isPending} onClick={() => void confirmRemoval(item)}><Icon name="delete" /></IconButton>
          </> : undefined} />
      )}
      {editing && <NewsForm item={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void refresh(); }} />}
    </Card>
  );
}

function NewsForm({ item, onClose, onSaved }: { item?: AdminNewsItem; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const run = useSingleFlight();
  const [value, setValue] = useState<PublicNewsInput>({
    title: item?.title ?? '', category: item?.category ?? 'NEWS', body: item?.body ?? '', published: !!item?.publishedAt,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (patch: Partial<PublicNewsInput>) => setValue(current => ({ ...current, ...patch }));
  const save = useMutation({
    mutationFn: (input: PublicNewsInput) => item ? api.put(`${endpoint}/${item.id}`, { ...input, expectedUpdatedAt: item.updatedAt }) : api.post(endpoint, input),
    onSuccess: (_data, input) => { toast.success(input.published ? 'Notícia publicada.' : 'Rascunho salvo.'); onSaved(); },
    onError: error => {
      if (error instanceof ApiError && error.code === 'NEWS_CHANGED') void qc.invalidateQueries({ queryKey: adminNewsKey });
      toast.error(errorMessage(error));
    },
  });
  const submit = () => {
    const parsed = publicNewsInputSchema.safeParse(value);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map(issue => [issue.path.join('.'), issue.message])));
      return;
    }
    setErrors({});
    void run(() => save.mutateAsync(parsed.data).catch(() => undefined));
  };

  return (
    <FormModal open onClose={onClose} title={item ? 'Editar notícia' : 'Nova notícia'} onConfirm={submit}
      confirmLabel={value.published ? 'Salvar e publicar' : 'Salvar rascunho'} loading={save.isPending}>
      <Field label="Título" htmlFor="news-title" required error={errors.title}>
        <TextInput id="news-title" maxLength={120} disabled={save.isPending} value={value.title} onChange={event => set({ title: event.target.value })} />
      </Field>
      <Field label="Categoria" htmlFor="news-category" error={errors.category}>
        <Select id="news-category" disabled={save.isPending} value={value.category} options={categoryOptions} onChange={event => set({ category: event.target.value as PublicNewsInput['category'] })} />
      </Field>
      <Field label="Texto da notícia" htmlFor="news-body" required error={errors.body}>
        <Textarea id="news-body" rows={5} maxLength={1200} disabled={save.isPending} value={value.body} onChange={event => set({ body: event.target.value })} />
      </Field>
      <Switch label="Publicar nas telas de acesso" checked={value.published} disabled={save.isPending} onChange={published => set({ published })} />
    </FormModal>
  );
}
