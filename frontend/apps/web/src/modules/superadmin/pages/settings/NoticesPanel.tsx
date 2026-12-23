import { BulkTable as Table } from '@/components/BulkTable';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Card,
  ColorInput,
  Disclosure,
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
  NOTICE_ICONS,
  noticeInputSchema,
  type NoticeInput,
  type PlatformNotice,
} from '@orvya/shared';
import { NoticeBanner } from '@/components/GlobalNoticeBanner';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ErrorCard, useSaPerms } from '../../ui';
import { localDateTime } from '../../format';

import { AddButton } from '@/components/AddButton';
const QUERY_KEY = ['sa', 'notices'];

/** Avisos aos escritórios: banners acima do cabeçalho do aplicativo, com prazo e botão opcional. */
export function NoticesPanel() {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<PlatformNotice | 'new' | null>(null);
  const [removing, setRemoving] = useState<PlatformNotice | null>(null);
  const q = useQuery({
    queryKey: QUERY_KEY,
    queryFn: ({ signal }) => api.get<PlatformNotice[]>('/superadmin/notices', undefined, { signal }),
    refetchInterval: 30_000,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/superadmin/notices/${id}`),
    onMutate: () => toast.loading('Excluindo aviso…'),
    onSuccess: (_r, _v, toastId) => {
      toast.success('Aviso excluído.', { id: toastId });
      setRemoving(null);
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
      void qc.invalidateQueries({ queryKey: ['notices'] });
    },
    onError: (error, _v, toastId) => toast.error(errorMessage(error), { id: toastId }),
  });
  const columns: Column<PlatformNotice>[] = [
    {
      key: 'text',
      header: 'Aviso',
      render: (item) => (
        <span className="block max-w-lg whitespace-normal break-words font-medium">{item.text}</span>
      ),
    },
    {
      key: 'status',
      header: 'Situação',
      width: COLUMN_WIDTH.status,
      render: (item) =>
        !item.enabled ? (
          <Badge tone="danger">Desativado</Badge>
        ) : Date.parse(item.expiresAt) <= Date.now() ? (
          <Badge tone="neutral">Expirado</Badge>
        ) : (
          <Badge tone="success">Ativo</Badge>
        ),
    },
    {
      key: 'expiresAt',
      header: 'Válido até',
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
          Faixas acima do cabeçalho do app, em todos os escritórios.
        </p>
        {perms.canWrite && <AddButton label="Adicionar aviso" onClick={() => setEditing('new')} />}
      </div>
      {q.isError ? (
        <ErrorCard error={q.error} onRetry={q.refetch} />
      ) : !q.data ? (
        <Card>
          <Skeleton count={4} />
        </Card>
      ) : !q.data.length ? (
        <Card>
          <EmptyState compact illustration="inbox" title="Nenhum aviso cadastrado" />
        </Card>
      ) : (
        <Table
          caption="Avisos da plataforma"
          onBulkComplete={() => {
            void qc.invalidateQueries({ queryKey: QUERY_KEY });
            void qc.invalidateQueries({ queryKey: ['notices'] });
          }}
          bulkActions={
            perms.canWrite
              ? [
                  {
                    label: 'Excluir avisos',
                    one: 'Excluir aviso',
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
                    <IconButton label="Editar aviso" onClick={() => setEditing(item)}>
                      <Icon name="edit" />
                    </IconButton>
                    <IconButton label="Excluir aviso" onClick={() => setRemoving(item)}>
                      <Icon name="trash-alt" />
                    </IconButton>
                  </>
                )
              : undefined
          }
        />
      )}
      {editing && (
        <NoticeForm notice={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />
      )}
      <FormModal
        open={!!removing}
        onClose={() => setRemoving(null)}
        title="Excluir aviso?"
        danger
        confirmLabel="Excluir aviso"
        loading={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing.id)}
      >
        <p>O aviso deixará de aparecer para todos os usuários.</p>
        <p className="break-words text-muted-foreground">{removing?.text}</p>
      </FormModal>
    </>
  );
}

function NoticeForm({ notice, onClose }: { notice?: PlatformNotice; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [value, setValue] = useState<NoticeInput>(
    () => notice ?? { ...NOTICE_DEFAULTS, expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString() },
  );
  const [expires, setExpires] = useState(() => localDateTime(value.expiresAt));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (patch: Partial<NoticeInput>) => setValue((previous) => ({ ...previous, ...patch }));
  const save = useMutation({
    mutationFn: (input: NoticeInput) =>
      notice ? api.put(`/superadmin/notices/${notice.id}`, input) : api.post('/superadmin/notices', input),
    onMutate: () => toast.loading('Salvando aviso…'),
    onSuccess: (_r, _v, id) => {
      toast.success(notice ? 'Aviso atualizado.' : 'Aviso adicionado.', { id });
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
      void qc.invalidateQueries({ queryKey: ['notices'] });
      onClose();
    },
    onError: (error, _v, id) => toast.error(errorMessage(error), { id }),
  });
  const submit = () => {
    if (!isLocalDateTime(expires)) return setErrors({ expiresAt: 'Informe a data e a hora do prazo.' });
    const date = new Date(expires);
    const parsed = noticeInputSchema.safeParse({
      ...value,
      expiresAt: Number.isFinite(date.getTime()) ? date.toISOString() : '',
    });
    if (!parsed.success) {
      setErrors(
        Object.fromEntries(parsed.error.issues.map((issue) => [issue.path.join('.'), issue.message])),
      );
      return;
    }
    if (parsed.data.enabled && date.getTime() <= Date.now()) {
      setErrors({ expiresAt: 'O prazo de um aviso ativo deve estar no futuro.' });
      return;
    }
    setErrors({});
    save.mutate(parsed.data);
  };
  return (
    <FormModal
      open
      onClose={onClose}
      title={notice ? 'Editar aviso' : 'Adicionar aviso'}
      confirmLabel="Salvar aviso"
      loading={save.isPending}
      onConfirm={submit}
      size="wide"
    >
      <Field
        label="Texto do aviso"
        htmlFor="notice-text"
        required
        error={errors.text}
        hint="Até 300 caracteres; prefira uma linha."
      >
        <Textarea
          id="notice-text"
          rows={2}
          maxLength={300}
          value={value.text}
          onChange={(event) => set({ text: event.target.value })}
        />
      </Field>
      <Field label="Aparência">
        <Select
          aria-label="Modelo de aparência"
          value={
            value.textColor === NOTICE_DEFAULTS.textColor &&
            value.backgroundColor === NOTICE_DEFAULTS.backgroundColor
              ? value.icon === 'info-circle'
                ? 'INFO'
                : value.icon === 'bullhorn'
                  ? 'NOTICE'
                  : ''
              : ''
          }
          placeholder="Personalizada"
          onChange={(e) => {
            if (e.target.value === 'INFO')
              set({
                textColor: NOTICE_DEFAULTS.textColor,
                backgroundColor: NOTICE_DEFAULTS.backgroundColor,
                icon: 'info-circle' as NoticeInput['icon'],
              });
            if (e.target.value === 'NOTICE')
              set({
                textColor: NOTICE_DEFAULTS.textColor,
                backgroundColor: NOTICE_DEFAULTS.backgroundColor,
                icon: 'bullhorn' as NoticeInput['icon'],
              });
          }}
          options={[
            { value: 'INFO', label: 'Informação' },
            { value: 'NOTICE', label: 'Comunicado' },
          ]}
        />
      </Field>
      <Disclosure keepMounted title="Cores, ícone e tipografia (opcional)">
        {' '}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Tamanho da fonte" htmlFor="notice-font" error={errors.fontSize}>
            <Select
              id="notice-font"
              value={String(value.fontSize)}
              onChange={(event) => set({ fontSize: Number(event.target.value) })}
              options={Array.from({ length: 7 }, (_, i) => ({
                value: String(i + 12),
                label: `${i + 12} px`,
              }))}
            />
          </Field>
          <Field label="Ícone antes do texto" htmlFor="notice-icon" error={errors.icon}>
            <Select
              id="notice-icon"
              value={value.icon ?? ''}
              onChange={(event) => set({ icon: (event.target.value || null) as NoticeInput['icon'] })}
              options={[
                { value: '', label: 'Sem ícone' },
                ...Object.entries(NOTICE_ICONS).map(([icon, label]) => ({ value: icon, label })),
              ]}
            />
          </Field>
          <Field label="Cor do texto" htmlFor="notice-color" error={errors.textColor}>
            <ColorInput
              id="notice-color"
              value={value.textColor}
              onChange={(event) => set({ textColor: event.target.value })}
            />
          </Field>
          <Field label="Cor de fundo" htmlFor="notice-background" error={errors.backgroundColor}>
            <ColorInput
              id="notice-background"
              value={value.backgroundColor}
              onChange={(event) => set({ backgroundColor: event.target.value })}
            />
          </Field>
        </div>
      </Disclosure>
      <Field
        label="Prazo da notificação"
        htmlFor="notice-expiry"
        required
        error={errors.expiresAt}
        hint="No horário deste dispositivo. O aviso some ao vencer."
      >
        <CalendarInput
          id="notice-expiry"
          type="datetime-local"
          required
          value={expires}
          invalid={!!errors.expiresAt}
          onChange={setExpires}
        />
      </Field>
      <Switch label="Aviso ativo" checked={value.enabled} onChange={(enabled) => set({ enabled })} />
      <Switch
        label="Permitir que os usuários fechem o aviso"
        checked={value.dismissible}
        onChange={(dismissible) => set({ dismissible })}
      />
      <p className="text-sm text-muted-foreground">
        O fechamento vale em todos os escritórios e dispositivos; editar o aviso mantém os fechamentos.
      </p>
      <Switch
        label="Adicionar botão"
        checked={value.hasButton}
        onChange={(hasButton) => set({ hasButton })}
      />
      {value.hasButton && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Texto do botão" htmlFor="notice-button-text" required error={errors.buttonText}>
            <TextInput
              id="notice-button-text"
              required
              maxLength={40}
              value={value.buttonText}
              onChange={(event) => set({ buttonText: event.target.value })}
            />
          </Field>
          <Field label="URL do botão" htmlFor="notice-button-url" required error={errors.buttonUrl}>
            <TextInput
              id="notice-button-url"
              type="url"
              required
              maxLength={2048}
              placeholder="https://"
              value={value.buttonUrl}
              onChange={(event) => set({ buttonUrl: event.target.value })}
            />
          </Field>
        </div>
      )}
      <div className="min-w-0 space-y-2 pt-2">
        <p className="text-sm font-normal">Prévia do banner</p>
        <div className="overflow-hidden rounded-md border">
          <NoticeBanner notice={value} preview />
        </div>
      </div>
    </FormModal>
  );
}
