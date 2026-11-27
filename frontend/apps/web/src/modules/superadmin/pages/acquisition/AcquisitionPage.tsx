import { useId, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { conversionsPath } from '../../paths';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, EmptyState, Field, FormRow, MoneyInput, PageHeader, Select, Table, CalendarInput, TextInput, useToast, COLUMN_WIDTH, type Column } from '@orvya/ui';
import { formatBRL } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { CsvButton, ErrorCard, useSaPerms } from '../../ui';
import { PartnersCard } from './PartnersCard';

export const DIMENSIONS = [
  { value: 'source', label: 'Fonte (utm_source)' },
  { value: 'medium', label: 'Meio (utm_medium)' },
  { value: 'campaign', label: 'Campanha' },
  { value: 'landingPage', label: 'Página de entrada' },
  { value: 'referrerDomain', label: 'Domínio de referência' },
  { value: 'clickType', label: 'Clique de anúncio' },
  { value: 'partner', label: 'Convênio' },
  { value: 'channel', label: 'Canal' },
] as const;

export interface AcquisitionRow {
  key: string;
  label: string;
  visits: number;
  clicks: number;
  signups: number;
  trials: number;
  imported: number;
  treated: number;
  paid: number;
  mrrCents: number;
  firstPaidCents: number;
  trialExpired: number;
  canceled: number;
  spendCents: number | null;
  costPerCustomerCents: number | null;
}

export interface AcquisitionReport {
  from: string;
  to: string;
  dimension: string;
  rows: AcquisitionRow[];
  totals: AcquisitionRow;
}

interface SpendItem { month: string; channel: string; label: string; amountCents: number; notes: string | null }

const iso = (d: Date) => d.toISOString().slice(0, 10);
const brl = (cents: number | null) => (cents === null ? '—' : formatBRL(cents / 100));
const rate = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '—');

/**
 * Super Admin › Aquisição: de onde vêm os escritórios, sem cookie nem pixel. Visitas e cliques do site, cadastro, teste,
 * processos importados, primeira publicação tratada, pagamento e receita mensal por fonte, meio, campanha, página de
 * entrada, referência, clique de anúncio, convênio ou canal; com o gasto mensal digitado, o custo por cliente.
 */
export default function AcquisitionPage() {
  const { canClients, canPlatform } = useSaPerms();
  return canClients ? <AcquisitionReportPage canPlatform={canPlatform} /> : <Navigate to={conversionsPath} replace />;
}

function AcquisitionReportPage({ canPlatform }: { canPlatform: boolean }) {
  const today = new Date();
  const [from, setFrom] = useState(iso(new Date(today.getTime() - 29 * 86400000)));
  const [to, setTo] = useState(iso(today));
  const [dimension, setDimension] = useState<string>('source');
  const query = { from, to, dimension };
  const report = useQuery({
    queryKey: ['sa', 'acquisition', query],
    queryFn: ({ signal }) => api.get<AcquisitionReport>('/superadmin/acquisition', query, { signal }),
    placeholderData: keepPreviousData,
  });
  const t = report.data?.totals;
  const columns: Column<AcquisitionRow>[] = [
    { key: 'label', header: DIMENSIONS.find((d) => d.value === dimension)?.label ?? 'Valor', width: COLUMN_WIDTH.secondary, render: (r) => <span className="break-words font-semibold">{r.label}</span> },
    { key: 'visits', header: 'Visitas', width: COLUMN_WIDTH.number, align: 'right', render: (r) => r.visits.toLocaleString('pt-BR') },
    { key: 'clicks', header: 'Cliques', width: COLUMN_WIDTH.number, align: 'right', render: (r) => r.clicks.toLocaleString('pt-BR') },
    { key: 'signups', header: 'Cadastros', width: COLUMN_WIDTH.number, align: 'right', render: (r) => r.signups },
    { key: 'trials', header: 'Testes', width: COLUMN_WIDTH.number, align: 'right', render: (r) => r.trials },
    { key: 'imported', header: 'Importaram', width: COLUMN_WIDTH.number, align: 'right', render: (r) => r.imported },
    { key: 'treated', header: '1ª publicação', width: COLUMN_WIDTH.number, align: 'right', render: (r) => r.treated },
    { key: 'paid', header: 'Pagantes', width: COLUMN_WIDTH.number, align: 'right', render: (r) => r.paid },
    { key: 'conv', header: 'Cadastro → pago', width: COLUMN_WIDTH.number, align: 'right', render: (r) => rate(r.paid, r.signups) },
    { key: 'mrr', header: 'Receita mensal', width: COLUMN_WIDTH.money, align: 'right', render: (r) => brl(r.mrrCents) },
    { key: 'trialExpired', header: 'Testes vencidos', width: COLUMN_WIDTH.number, align: 'right', render: (r) => r.trialExpired },
    { key: 'canceled', header: 'Cancelados', width: COLUMN_WIDTH.number, align: 'right', render: (r) => r.canceled },
    ...(dimension === 'channel'
      ? [
          { key: 'spend', header: 'Gasto', width: COLUMN_WIDTH.money, align: 'right', render: (r: AcquisitionRow) => brl(r.spendCents) },
          { key: 'cac', header: 'Custo por cliente', width: COLUMN_WIDTH.money, align: 'right', render: (r: AcquisitionRow) => brl(r.costPerCustomerCents) },
        ] as Column<AcquisitionRow>[]
      : []),
  ];
  return (
    <>
      <PageHeader title="Aquisição" subtitle="De onde vêm os escritórios." actions={<>
        {canPlatform && <Button asChild variant="outline"><Link to={conversionsPath}>Conversões de anúncios</Link></Button>}
        <CsvButton path="/superadmin/acquisition/export" query={query} name="aquisicao" />
      </>} />
      <Card title="Filtros">
        <FormRow cols={3}>
          <Field label="De" htmlFor="acq-from"><CalendarInput id="acq-from" type="date" value={from} max={to} onChange={setFrom} /></Field>
          <Field label="Até" htmlFor="acq-to"><CalendarInput id="acq-to" type="date" value={to} min={from} onChange={setTo} /></Field>
          <Field label="Agrupar por" htmlFor="acq-dimension"><Select id="acq-dimension" value={dimension} onChange={(e) => setDimension(e.target.value)} options={DIMENSIONS.map((d) => ({ value: d.value, label: d.label }))} /></Field>
        </FormRow>
      </Card>
      {t && (
        <Card title="Resumo do período" meta={`${report.data!.from.split('-').reverse().join('/')} a ${report.data!.to.split('-').reverse().join('/')}`}>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-7">
            {([
              ['Visitas', t.visits.toLocaleString('pt-BR')], ['Cadastros', String(t.signups)], ['Testes', String(t.trials)], ['Importaram', String(t.imported)],
              ['Pagantes', String(t.paid)], ['Receita mensal', brl(t.mrrCents)], ['Custo por cliente', brl(t.costPerCustomerCents)],
            ] as const).map(([label, value]) => (
              <div key={label} className="flex flex-col gap-1"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="m-0 text-lg font-semibold">{value}</dd></div>
            ))}
          </dl>
        </Card>
      )}
      <Card title="Funil por origem">
        <Table<AcquisitionRow>
          caption="Funil de aquisição"
          rows={report.data?.rows ?? []}
          loading={report.isLoading}
          error={report.isError ? <ErrorCard error={report.error} onRetry={() => report.refetch()} /> : undefined}
          rowKey={(r) => r.key || '(vazio)'}
          columns={columns}
          empty={<EmptyState compact illustration="search" title="Nada no período" />}
        />
      </Card>
      <SpendCard />
      <PartnersCard />
    </>
  );
}

/** Gasto mensal por canal, digitado à mão a partir das faturas de cada plataforma, para o custo por cliente. */
function SpendCard() {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const formId = useId();
  const spend = useQuery({ queryKey: ['sa', 'acquisition', 'spend'], queryFn: ({ signal }) => api.get<{ items: SpendItem[]; channels: { value: string; label: string }[] }>('/superadmin/acquisition/spend', undefined, { signal }) });
  const [form, setForm] = useState<{ month: string; channel: string; amount: string | null; notes: string }>({ month: new Date().toISOString().slice(0, 7), channel: 'GOOGLE_ADS', amount: null, notes: '' });
  const save = useMutation({
    mutationFn: () => api.put('/superadmin/acquisition/spend', { month: form.month, channel: form.channel, amount: Number(form.amount ?? 0), notes: form.notes || null }),
    onMutate: () => toast.loading('Salvando o gasto…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Gasto salvo.', { id });
      qc.invalidateQueries({ queryKey: ['sa', 'acquisition'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const canWrite = perms.canWrite;
  return (
    <Card title="Gasto mensal por canal" meta="Copie das faturas de cada plataforma. Um valor por mês e canal; salvar de novo substitui.">
      {canWrite && (
        <form id={formId} onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="mb-4">
          <FormRow cols={4}>
            <Field label="Mês" htmlFor="sp-month"><CalendarInput id="sp-month" type="month" value={form.month} onChange={next => setForm({ ...form, month: next })} /></Field>
            <Field label="Canal" htmlFor="sp-channel"><Select id="sp-channel" value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })} options={spend.data?.channels ?? []} /></Field>
            <Field label="Valor" htmlFor="sp-amount"><MoneyInput id="sp-amount" value={form.amount} onChange={(amount) => setForm({ ...form, amount })} /></Field>
            <Field label="Observação" htmlFor="sp-notes"><TextInput id="sp-notes" maxLength={300} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          </FormRow>
          <Button type="submit" form={formId} size="sm" loading={save.isPending}>Salvar gasto</Button>
        </form>
      )}
      <Table<SpendItem>
        caption="Gastos"
        rows={spend.data?.items ?? []}
        loading={spend.isLoading}
        error={spend.isError ? <ErrorCard error={spend.error} onRetry={() => spend.refetch()} /> : undefined}
        rowKey={(r) => `${r.month}:${r.channel}`}
        columns={[
          { key: 'month', header: 'Mês', width: COLUMN_WIDTH.date, render: (r) => r.month.split('-').reverse().join('/') },
          { key: 'channel', header: 'Canal', width: COLUMN_WIDTH.secondary, render: (r) => r.label },
          { key: 'amount', header: 'Valor', width: COLUMN_WIDTH.money, align: 'right', render: (r) => brl(r.amountCents) },
          { key: 'notes', header: 'Observação', render: (r) => r.notes ?? '—' },
        ]}
        empty={<EmptyState compact illustration="search" title="Nenhum gasto informado" />}
      />
    </Card>
  );
}
