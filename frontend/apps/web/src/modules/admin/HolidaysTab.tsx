import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  EmptyState,
  Field,
  FormModal,
  FormRow,
  Icon,
  IconButton,
  Select,
  Table,
  CalendarInput,
  TextInput,
  useConfirm,
  useToast,
  COLUMN_WIDTH,
} from '@orvya/ui';
import { UFS } from '@orvya/shared';
import { AddButton } from '@/components/AddButton';
import { ErrorCard } from '@/components/ErrorCard';
import { api, ApiError, errorMessage } from '@/lib/api';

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
/** Em que processos o feriado adia o prazo sugerido (HolidaysService::appliesTo). */
const SCOPE_HINT: Record<string, string> = {
  FORENSE: 'Sem estado e cidade, vale para os prazos de todos os processos.',
  MUNICIPAL: 'Vale para os prazos dos processos da comarca informada.',
  ESTADUAL: 'Vale para os prazos dos processos do estado informado.',
};
const SCOPE_LABEL: Record<string, string> = {
  NACIONAL: 'Nacional',
  FORENSE: 'Forense',
  MUNICIPAL: 'Municipal',
  ESTADUAL: 'Estadual',
};
const brDate = (iso: string) => iso.split('-').reverse().join('/');

/** Abrangência e local do último cadastro: o próximo feriado da mesma comarca abre já preenchido. */
type HolidayPlace = { scope: string; uf: string; city: string };

/**
 * Configurações › Feriados: os feriados nacionais (calculados) e os do escritório (forenses, municipais e estaduais),
 * que a contagem dos prazos sugeridos (só nos processos do local) e os workflows pulam. Sem eles, a sugestão só conhece os
 * feriados nacionais.
 * O ano e o "Adicionar feriado" ficam no topo da lista; o cadastro abre num modal.
 */
export default function HolidaysTab() {
  const year = new Date().getFullYear();
  const [selected, setSelected] = useState(year);
  const [adding, setAdding] = useState(false);
  const [place, setPlace] = useState<HolidayPlace>({ scope: 'FORENSE', uf: '', city: '' });
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['holidays', selected],
    queryFn: ({ signal }) => api.get<HolidayRow[]>('/holidays', { year: selected }, { signal }),
  });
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
  return (
    <>
      {/* Sem quadro (Card) em volta: barra e lista soltas na página, como em Contatos e Processos. */}
      <>
        <div className="page-toolbar mb-4">
          <Select
            aria-label="Ano"
            value={String(selected)}
            onChange={(e) => setSelected(Number(e.target.value))}
            options={[year - 1, year, year + 1, year + 2].map((y) => ({
              value: String(y),
              label: String(y),
            }))}
          />
          <span className="spacer" />
          <AddButton label="Adicionar feriado" onClick={() => setAdding(true)} />
        </div>
        <Table<HolidayRow>
          caption="Feriados"
          rows={rows}
          loading={q.isLoading}
          error={q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : undefined}
          rowKey={(r) => r.id}
          columns={[
            { key: 'date', header: 'Data', width: COLUMN_WIDTH.date, render: (r) => brDate(r.date) },
            {
              key: 'name',
              header: 'Feriado',
              render: (r) => <span className="font-medium">{r.name}</span>,
            },
            {
              key: 'scope',
              header: 'Abrangência',
              width: COLUMN_WIDTH.short,
              render: (r) => (
                <Badge tone={r.isNational ? 'neutral' : 'info'}>{SCOPE_LABEL[r.scope] ?? r.scope}</Badge>
              ),
            },
            {
              key: 'place',
              width: 160,
              header: 'Local',
              render: (r) => [r.city, r.uf].filter(Boolean).join('/') || '—',
            },
          ]}
          actions={(r) =>
            r.isNational ? null : (
              <IconButton
                label={`Remover ${r.name}`}
                variant="ghost"
                size="icon-sm"
                onClick={async () => {
                  if (
                    await confirm({
                      title: 'Remover feriado',
                      message: `${r.name} (${brDate(r.date)}) deixa de ser pulado nas novas contagens de prazo.`,
                      confirmLabel: 'Remover',
                      danger: true,
                    })
                  )
                    remove.mutate(r);
                }}
              >
                <Icon name="trash-alt" />
              </IconButton>
            )
          }
          empty={<EmptyState compact illustration="calendar" title="Nenhum feriado neste ano" />}
        />
      </>
      {adding && (
        <HolidayModal
          place={place}
          onClose={() => setAdding(false)}
          onSaved={(next) => {
            setPlace(next);
            setAdding(false);
          }}
        />
      )}
    </>
  );
}

/** Cadastro de um feriado do escritório (os nacionais entram sozinhos). */
function HolidayModal({
  place,
  onClose,
  onSaved,
}: {
  place: HolidayPlace;
  onClose: () => void;
  onSaved: (place: HolidayPlace) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [form, setForm] = useState({ date: '', name: '', ...place });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () =>
      api.post('/holidays', {
        date: form.date,
        name: form.name,
        scope: form.scope,
        uf: form.uf || null,
        city: form.city || null,
      }),
    onMutate: () => toast.loading('Cadastrando feriado…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Feriado cadastrado.', { id });
      qc.invalidateQueries({ queryKey: ['holidays'] });
      onSaved({ scope: form.scope, uf: form.uf, city: form.city });
    },
    onError: (e, _v, id) => {
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast.error(errorMessage(e), { id });
    },
  });
  // A cidade sem o estado não diz qual é: há nomes repetidos.
  const needsState = form.scope !== 'FORENSE' || !!form.city.trim();
  const submit = () => {
    const next: Record<string, string> = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) next.date = 'Informe a data';
    if (!form.name.trim()) next.name = 'Obrigatório';
    if (needsState && !form.uf) next.uf = 'Informe o estado';
    if (form.scope === 'MUNICIPAL' && !form.city.trim()) next.city = 'Informe a cidade';
    setErrors(next);
    if (Object.keys(next).length === 0) save.mutate();
  };
  return (
    <FormModal
      open
      onClose={onClose}
      title="Adicionar feriado"
      confirmLabel="Salvar"
      onConfirm={submit}
      loading={save.isPending}
      size="medium"
    >
      <Field label="Nome" required htmlFor="h-name" error={errors.name}>
        <TextInput
          id="h-name"
          value={form.name}
          maxLength={120}
          placeholder="Ex.: Aniversário da cidade"
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          invalid={!!errors.name}
        />
      </Field>
      <FormRow>
        <Field label="Data" required htmlFor="h-date" error={errors.date}>
          <CalendarInput
            id="h-date"
            type="date"
            value={form.date}
            onChange={(next) => setForm({ ...form, date: next })}
            invalid={!!errors.date}
          />
        </Field>
        <Field label="Abrangência" htmlFor="h-scope" hint={SCOPE_HINT[form.scope]}>
          <Select
            id="h-scope"
            value={form.scope}
            onChange={(e) => setForm({ ...form, scope: e.target.value })}
            options={SCOPES}
          />
        </Field>
        <Field label="Estado" required={needsState} htmlFor="h-uf" error={errors.uf}>
          <Select
            id="h-uf"
            value={form.uf}
            onChange={(e) => setForm({ ...form, uf: e.target.value })}
            options={UFS.map((u) => ({ value: u, label: u }))}
            placeholder="UF"
            invalid={!!errors.uf}
          />
        </Field>
        <Field label="Cidade" required={form.scope === 'MUNICIPAL'} htmlFor="h-city" error={errors.city}>
          <TextInput
            id="h-city"
            value={form.city}
            maxLength={120}
            onChange={(e) => setForm({ ...form, city: e.target.value })}
            invalid={!!errors.city}
          />
        </Field>
      </FormRow>
    </FormModal>
  );
}
