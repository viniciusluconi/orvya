import { BulkTable as Table } from '@/components/BulkTable';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Banner,
  Card,
  EmptyState,
  Field,
  FormModal,
  Icon,
  IconButton,
  Select,
  Skeleton,
  Switch,
  CalendarInput,
  isLocalDateTime,
  TextInput,
  Textarea,
  useToast,
  type Column,
  COLUMN_WIDTH,
} from '@orvya/ui';
import {
  NOTICE_DEFAULTS,
  noticeInputSchema,
  type BlogArticle,
  type BlogArticleDetail,
  type NoticeInput,
  type PlatformNotice,
} from '@orvya/shared';
import { AddButton } from '@/components/AddButton';
import { NewsCard } from '@/layouts/NewsCards';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import { localDateTime } from '../../format';

const QUERY_KEY = ['sa', 'notices', 'cards'];
const NEWS_DEFAULTS = {
  ...NOTICE_DEFAULTS,
  placement: 'CARD',
  icon: 'rocket-launch',
  buttonText: 'Ler mais',
} as const;

/** Some da lista do app ao vencer, ao ser desativada ou ao ser fechada por cada usuário. */
const situation = (item: PlatformNotice) =>
  !item.enabled ? (
    <Badge tone="danger">Desativada</Badge>
  ) : Date.parse(item.expiresAt) <= Date.now() ? (
    <Badge tone="neutral">Expirada</Badge>
  ) : (
    <Badge tone="success">Ativa</Badge>
  );

/**
 * Novidades: cards no fim do menu do app, junto do card do teste grátis, no desenho dos cards de novidades do Chatwoot:
 * título, texto, imagem, "Ler mais" e "Dispensar". Um artigo do blog do site preenche tudo de uma vez. Ficam na tabela
 * dos avisos (`placement` CARD), com o mesmo "Dispensar" por usuário.
 */
export function NewsPanel() {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<PlatformNotice | 'new' | null>(null);
  const [removing, setRemoving] = useState<PlatformNotice | null>(null);
  const q = useQuery({
    queryKey: QUERY_KEY,
    queryFn: ({ signal }) =>
      api.get<PlatformNotice[]>('/superadmin/notices', { placement: 'CARD' }, { signal }),
    refetchInterval: 30_000,
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: QUERY_KEY });
    void qc.invalidateQueries({ queryKey: ['notices'] });
  };
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/superadmin/notices/${id}`),
    onMutate: () => toast.loading('Excluindo novidade…'),
    onSuccess: (_r, _v, toastId) => {
      toast.success('Novidade excluída.', { id: toastId });
      setRemoving(null);
      refresh();
    },
    onError: (error, _v, toastId) => toast.error(errorMessage(error), { id: toastId }),
  });
  const columns: Column<PlatformNotice>[] = [
    {
      key: 'title',
      header: 'Novidade',
      render: (item) => (
        <span className="block max-w-lg whitespace-normal break-words">
          <span className="font-medium">{item.title}</span>
          {item.text && <span className="block text-sm text-muted-foreground">{item.text}</span>}
        </span>
      ),
    },
    { key: 'status', header: 'Situação', width: COLUMN_WIDTH.status, render: situation },
    {
      key: 'expiresAt',
      header: 'Válida até',
      width: COLUMN_WIDTH.date,
      render: (item) => dateTime(item.expiresAt),
    },
    {
      key: 'dismissible',
      header: 'Pode fechar',
      width: COLUMN_WIDTH.short,
      render: (item) => (item.dismissible ? 'Sim' : 'Não'),
    },
    {
      key: 'hasButton',
      header: 'Botão',
      width: COLUMN_WIDTH.short,
      render: (item) => (item.hasButton ? item.buttonText : 'Sem botão'),
    },
  ];
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-sm text-muted-foreground">
          Cards no fim do menu do app, junto do card do teste grátis. Aparecem até 3, as mais novas primeiro.
        </p>
        {perms.canWrite && <AddButton label="Adicionar novidade" onClick={() => setEditing('new')} />}
      </div>
      {q.isError ? (
        <ErrorCard error={q.error} onRetry={q.refetch} />
      ) : !q.data ? (
        <Card>
          <Skeleton count={4} />
        </Card>
      ) : !q.data.length ? (
        <Card>
          <EmptyState compact illustration="inbox" title="Nenhuma novidade cadastrada" />
        </Card>
      ) : (
        <Table
          caption="Novidades do menu do app"
          onBulkComplete={refresh}
          bulkActions={
            perms.canWrite
              ? [
                  {
                    label: 'Excluir novidades',
                    one: 'Excluir novidade',
                    danger: true,
                    run: (row) => api.del(`/superadmin/notices/${row.id}`),
                  },
                ]
              : []
          }
          columns={columns}
          rows={q.data}
          rowKey={(item) => item.id}
          actions={
            perms.canWrite
              ? (item) => (
                  <>
                    <IconButton label="Editar novidade" onClick={() => setEditing(item)}>
                      <Icon name="edit" />
                    </IconButton>
                    <IconButton label="Excluir novidade" onClick={() => setRemoving(item)}>
                      <Icon name="trash-alt" />
                    </IconButton>
                  </>
                )
              : undefined
          }
        />
      )}
      {editing && (
        <NewsForm
          notice={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      )}
      <FormModal
        open={!!removing}
        onClose={() => setRemoving(null)}
        title="Excluir novidade?"
        danger
        confirmLabel="Excluir novidade"
        loading={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing.id)}
      >
        <p>A novidade deixará de aparecer para todos os usuários.</p>
        <p className="break-words text-muted-foreground">{removing?.title}</p>
      </FormModal>
    </>
  );
}

function NewsForm({
  notice,
  onClose,
  onSaved,
}: {
  notice?: PlatformNotice;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [value, setValue] = useState<NoticeInput>(
    () =>
      notice ?? {
        ...NEWS_DEFAULTS,
        hasButton: true,
        expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      },
  );
  const [expires, setExpires] = useState(() => localDateTime(value.expiresAt));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [article, setArticle] = useState('');
  const set = (patch: Partial<NoticeInput>) => setValue((previous) => ({ ...previous, ...patch }));
  const blog = useQuery({
    queryKey: ['sa', 'notices', 'blog'],
    queryFn: ({ signal }) => api.get<BlogArticle[]>('/superadmin/notices/blog', undefined, { signal }),
    staleTime: 5 * 60_000,
  });
  // O artigo escolhido preenche o card: título, resumo, a imagem da página e o "Ler mais" com o endereço do artigo.
  const pick = useMutation({
    mutationFn: (item: BlogArticle) =>
      api.get<BlogArticleDetail>('/superadmin/notices/blog/article', { url: item.url }),
    onSuccess: (detail, item) => {
      set({
        title: item.title || detail.title,
        text: item.excerpt || detail.excerpt,
        imageUrl: detail.imageUrl,
        hasButton: true,
        buttonText: value.buttonText || 'Ler mais',
        buttonUrl: detail.url,
      });
      setErrors({});
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const save = useMutation({
    mutationFn: (input: NoticeInput) =>
      notice ? api.put(`/superadmin/notices/${notice.id}`, input) : api.post('/superadmin/notices', input),
    onMutate: () => toast.loading('Salvando novidade…'),
    onSuccess: (_r, _v, id) => {
      toast.success(notice ? 'Novidade atualizada.' : 'Novidade adicionada.', { id });
      onSaved();
      onClose();
    },
    onError: (error, _v, id) => toast.error(errorMessage(error), { id }),
  });
  const submit = () => {
    if (!isLocalDateTime(expires)) return setErrors({ expiresAt: 'Informe a data e a hora do prazo.' });
    const date = new Date(expires);
    const parsed = noticeInputSchema.safeParse({
      ...value,
      placement: 'CARD',
      expiresAt: Number.isFinite(date.getTime()) ? date.toISOString() : '',
    });
    if (!parsed.success) {
      setErrors(
        Object.fromEntries(parsed.error.issues.map((issue) => [issue.path.join('.'), issue.message])),
      );
      return;
    }
    if (parsed.data.enabled && date.getTime() <= Date.now()) {
      setErrors({ expiresAt: 'O prazo de uma novidade ativa deve estar no futuro.' });
      return;
    }
    setErrors({});
    save.mutate(parsed.data);
  };
  const preview: PlatformNotice = { ...value, id: 'preview', createdAt: '', updatedAt: '' };
  return (
    <FormModal
      open
      onClose={onClose}
      title={notice ? 'Editar novidade' : 'Adicionar novidade'}
      confirmLabel="Salvar novidade"
      loading={save.isPending}
      onConfirm={submit}
      size="wide"
    >
      <Field
        label="Artigo do blog"
        htmlFor="news-article"
        hint="Opcional. Preenche o título, o texto, a imagem e o “Ler mais” com o artigo; dá para ajustar depois."
      >
        <Select
          id="news-article"
          value={article}
          disabled={!blog.data?.length || pick.isPending}
          placeholder={
            blog.isError
              ? 'Não foi possível ler o blog'
              : !blog.data
                ? 'Lendo os artigos do blog…'
                : 'Escolha um artigo'
          }
          onChange={(event) => {
            setArticle(event.target.value);
            const item = blog.data?.find((candidate) => candidate.url === event.target.value);
            if (item) pick.mutate(item);
          }}
          options={(blog.data ?? []).map((item) => ({
            value: item.url,
            label: item.category ? `${item.title} · ${item.category}` : item.title,
          }))}
        />
      </Field>
      {pick.isPending && <Banner tone="info">Lendo o artigo…</Banner>}
      <Field
        label="Título"
        htmlFor="news-title"
        required
        error={errors.title}
        hint="Aparece numa linha; o resto termina em reticências."
      >
        <TextInput
          id="news-title"
          required
          maxLength={120}
          value={value.title}
          onChange={(event) => set({ title: event.target.value })}
        />
      </Field>
      <Field
        label="Texto"
        htmlFor="news-text"
        error={errors.text}
        hint="Opcional. Aparece em até duas linhas."
      >
        <Textarea
          id="news-text"
          rows={2}
          maxLength={300}
          value={value.text}
          onChange={(event) => set({ text: event.target.value })}
        />
      </Field>
      <Field
        label="Imagem"
        htmlFor="news-image"
        error={errors.imageUrl}
        hint="Opcional. Endereço com https://; aparece em 5:2, cortada para caber."
      >
        <TextInput
          id="news-image"
          type="url"
          maxLength={2048}
          placeholder="https://"
          value={value.imageUrl}
          onChange={(event) => set({ imageUrl: event.target.value })}
        />
      </Field>
      <Switch
        label="Mostrar o “Ler mais”"
        checked={value.hasButton}
        onChange={(hasButton) => set({ hasButton })}
      />
      {value.hasButton && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Texto do link" htmlFor="news-button-text" required error={errors.buttonText}>
            <TextInput
              id="news-button-text"
              required
              maxLength={40}
              value={value.buttonText}
              onChange={(event) => set({ buttonText: event.target.value })}
            />
          </Field>
          <Field
            label="Endereço do link"
            htmlFor="news-button-url"
            required
            error={errors.buttonUrl}
            hint="Uma tela do app (/app/…) abre na mesma aba; um site (https://…), em outra."
          >
            <TextInput
              id="news-button-url"
              required
              maxLength={2048}
              placeholder="/app/agenda ou https://"
              value={value.buttonUrl}
              onChange={(event) => set({ buttonUrl: event.target.value })}
            />
          </Field>
        </div>
      )}
      <Field
        label="Prazo"
        htmlFor="news-expiry"
        required
        error={errors.expiresAt}
        hint="No horário deste dispositivo. A novidade some ao vencer."
      >
        <CalendarInput
          id="news-expiry"
          type="datetime-local"
          required
          value={expires}
          invalid={!!errors.expiresAt}
          onChange={setExpires}
        />
      </Field>
      <Switch label="Novidade ativa" checked={value.enabled} onChange={(enabled) => set({ enabled })} />
      <Switch
        label="Mostrar o “Dispensar”"
        checked={value.dismissible}
        onChange={(dismissible) => set({ dismissible })}
      />
      <div className="min-w-0 space-y-2 pt-2">
        <p className="text-sm font-normal">Prévia do card</p>
        <div className="w-[212px] max-w-full rounded-lg bg-sidebar py-1" inert>
          <NewsCard notice={preview} />
        </div>
      </div>
    </FormModal>
  );
}
