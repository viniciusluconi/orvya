import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, EmptyState, Field, FormRow, Icon, IconButton, Select, Table, CalendarInput, TextInput, useConfirm, useToast, COLUMN_WIDTH } from '@orvya/ui';
import { UFS } from '@orvya/shared';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';

export interface HolidayRow {
  id: string;
  date: string;
  name: string;
  scope: 'NACIONAL' | 'FORENSE' | 'MUNICIPAL' | 'ESTADUAL' | string;
  uf: string | null;
  city: string | null;
  isNational: boolean;
}

const SCOPES = [
  { value: 'FORENSE', label: 'Forense (tribunal ou comarca)' },
  { value: 'MUNICIPAL', label: 'Municipal' },
  { value: 'ESTADUAL', label: 'Estadual' },
];
const SCOPE_LABEL: Record<string, string> = { NACIONAL: 'Nacional', FORENSE: 'Forense', MUNICIPAL: 'Municipal', ESTADUAL: 'Estadual' };
const brDate = (iso: string) => iso.split('-').reverse().join('/');

/**
 * Configurações › Feriados: os feriados nacionais (calculados) e os do escritório (forenses, municipais e estaduais),
 * que a contagem dos prazos sugeridos e os workflows pulam. Sem eles, a sugestão só conhece os feriados nacionais.
 */
export default function HolidaysTab() {
  const year = new Date().getFullYear();
  const [selected, setSelected] = useState(year);
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['holidays', selected], queryFn: ({ signal }) => api.get<HolidayRow[]>('/holidays', { year: selected }, { signal }) });
  const remove = useMutation({
    mutationFn: (h: HolidayRow) => api.del(`/holidays/${h.id}`),
    onMutate: () => toast.loading('Removendo feriado…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Feriado removido.', { id });
      qc.invalidateQueries({ queryKey: ['holidays'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const rows = q.data ?? [];
  const own = rows.filter((r) => !r.isNational).length;
  return (
    <>
      <HolidayForm />
      <Card
        title="Feriados considerados nos prazos"
        meta={q.data ? `${rows.length} feriado(s) em ${selected}, ${own} do escritório` : undefined}
        action={
          <Select
            aria-label="Ano"
            value={String(selected)}
            onChange={(e) => setSelected(Number(e.target.value))}
            options={[year - 1, year, year + 1, year + 2].map((y) => ({ value: String(y), label: String(y) }))}
          />
        }
      >
        <Table<HolidayRow>
          caption="Feriados"
          rows={rows}
          loading={q.isLoading}
          error={q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : undefined}
          rowKey={(r) => r.id}
          columns={[
            { key: 'date', header: 'Data', width: COLUMN_WIDTH.date, render: (r) => brDate(r.date) },
            { key: 'name', header: 'Feriado', width: COLUMN_WIDTH.primary, render: (r) => r.name },
            { key: 'scope', header: 'Abrangência', width: COLUMN_WIDTH.short, render: (r) => <Badge tone={r.isNational ? 'neutral' : 'info'}>{SCOPE_LABEL[r.scope] ?? r.scope}</Badge> },
            { key: 'place', header: 'Local', render: (r) => [r.city, r.uf].filter(Boolean).join('/') || '—' },
          ]}
          actions={(r) =>
            r.isNational ? null : (
              <IconButton
                label={`Remover ${r.name}`}
                variant="ghost"
                size="icon-sm"
                onClick={async () => {
                  if (await confirm({ title: 'Remover feriado', message: `${r.name} (${brDate(r.date)}) deixa de ser pulado nas novas contagens de prazo.`, confirmLabel: 'Remover', danger: true })) remove.mutate(r);
                }}
              >
                <Icon name="delete" />
              </IconButton>
            )
          }
          empty={<EmptyState compact illustration="calendar" title="Nenhum feriado neste ano" />}
        />
      </Card>
    </>
  );
}

function HolidayForm() {
  const toast = useToast();
  const qc = useQueryClient();
  const formId = useId();
  const [form, setForm] = useState({ date: '', name: '', scope: 'FORENSE', uf: '', city: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => api.post('/holidays', { date: form.date, name: form.name, scope: form.scope, uf: form.uf || null, city: form.city || null }),
    onMutate: () => toast.loading('Cadastrando feriado…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Feriado cadastrado. As próximas contagens de prazo já o consideram.', { id });
      setForm({ date: '', name: '', scope: form.scope, uf: form.uf, city: form.city });
      setErrors({});
      qc.invalidateQueries({ queryKey: ['holidays'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) next.date = 'Informe a data';
    if (!form.name.trim()) next.name = 'Obrigatório';
    setErrors(next);
    if (Object.keys(next).length === 0) save.mutate();
  };
  return (
    <Card
      title="Cadastrar feriado do escritório"
      meta="Feriados locais e suspensões do tribunal ou da comarca. Os nacionais já entram sozinhos."
      action={<Button type="submit" form={formId} size="sm" icon={<Icon name="add" />} loading={save.isPending}>Cadastrar</Button>}
    >
      <form id={formId} onSubmit={submit} noValidate>
        <FormRow cols={3}>
          <Field label="Data" required htmlFor="h-date" error={errors.date}>
            <CalendarInput id="h-date" type="date" value={form.date} onChange={next => setForm({ ...form, date: next })} invalid={!!errors.date} />
          </Field>
          <Field label="Nome" required htmlFor="h-name" error={errors.name}>
            <TextInput id="h-name" value={form.name} maxLength={120} placeholder="Ex.: Aniversário da cidade" onChange={(e) => setForm({ ...form, name: e.target.value })} invalid={!!errors.name} />
          </Field>
          <Field label="Abrangência" htmlFor="h-scope">
            <Select id="h-scope" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })} options={SCOPES} />
          </Field>
          <Field label="Estado" htmlFor="h-uf" error={errors.uf}>
            <Select id="h-uf" value={form.uf} onChange={(e) => setForm({ ...form, uf: e.target.value })} options={UFS.map((u) => ({ value: u, label: u }))} placeholder="UF" />
          </Field>
          <Field label="Cidade" htmlFor="h-city" error={errors.city}>
            <TextInput id="h-city" value={form.city} maxLength={120} onChange={(e) => setForm({ ...form, city: e.target.value })} />
          </Field>
        </FormRow>
      </form>
    </Card>
  );
}
