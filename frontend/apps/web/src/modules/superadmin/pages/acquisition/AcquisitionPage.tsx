import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { conversionsPath } from '../../paths';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  Card,
  EmptyState,
  Field,
  FormRow,
  Select,
  Table,
  CalendarInput,
  COLUMN_WIDTH,
  type Column,
} from '@orvya/ui';
import { formatBRL } from '@orvya/shared';
import { api } from '@/lib/api';
import { CsvButton, ErrorCard, useSaPerms } from '../../ui';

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
  oab: number;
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

const iso = (d: Date) => d.toISOString().slice(0, 10);
const brl = (cents: number | null) => (cents === null ? '—' : formatBRL(cents / 100));
const rate = (part: number, whole: number) =>
  whole > 0 ? `${((part / whole) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '—';

/**
 * Super Admin › Aquisição: de onde vêm os escritórios, sem cookie nem pixel. Visitas e cliques do site, cadastro, teste,
 * OAB informada, processos importados, primeira publicação tratada, pagamento e receita mensal por fonte, meio, campanha, página de
 * entrada, referência, clique de anúncio, convênio ou canal; com o gasto mensal digitado, o custo por cliente.
 */
export default function AcquisitionPage() {
  const { canClients } = useSaPerms();
  return canClients ? <AcquisitionReportPage /> : <Navigate to={conversionsPath} replace />;
}

function AcquisitionReportPage() {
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
    {
      key: 'label',
      header: DIMENSIONS.find((d) => d.value === dimension)?.label ?? 'Valor',
      width: COLUMN_WIDTH.secondary,
      render: (r) => <span className="break-words font-medium">{r.label}</span>,
    },
    {
      key: 'visits',
      header: 'Visitas',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => r.visits.toLocaleString('pt-BR'),
    },
    {
      key: 'clicks',
      header: 'Cliques',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => r.clicks.toLocaleString('pt-BR'),
    },
    {
      key: 'signups',
      header: 'Cadastros',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => r.signups,
    },
    { key: 'trials', header: 'Testes', width: COLUMN_WIDTH.number, align: 'right', render: (r) => r.trials },
    {
      key: 'oab',
      header: 'OAB informada',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => r.oab ?? 0,
    },
    {
      key: 'imported',
      header: 'Importaram',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => r.imported,
    },
    {
      key: 'treated',
      header: '1ª publicação',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => r.treated,
    },
    { key: 'paid', header: 'Pagantes', width: COLUMN_WIDTH.number, align: 'right', render: (r) => r.paid },
    {
      key: 'conv',
      header: 'Cadastro → pago',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => rate(r.paid, r.signups),
    },
    {
      key: 'mrr',
      header: 'Receita mensal',
      width: COLUMN_WIDTH.money,
      align: 'right',
      render: (r) => brl(r.mrrCents),
    },
    {
      key: 'trialExpired',
      header: 'Testes vencidos',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => r.trialExpired,
    },
    {
      key: 'canceled',
      header: 'Cancelados',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => r.canceled,
    },
    ...(dimension === 'channel'
      ? ([
          {
            key: 'spend',
            header: 'Gasto',
            width: COLUMN_WIDTH.money,
            align: 'right',
            render: (r: AcquisitionRow) => brl(r.spendCents),
          },
          {
            key: 'cac',
            header: 'Custo por cliente',
            width: COLUMN_WIDTH.money,
            align: 'right',
            render: (r: AcquisitionRow) => brl(r.costPerCustomerCents),
          },
        ] as Column<AcquisitionRow>[])
      : []),
  ];
  const period = report.data
    ? `${report.data.from.split('-').reverse().join('/')} a ${report.data.to.split('-').reverse().join('/')}`
    : undefined;
  return (
    // Os cartões não têm margem própria: o espaço entre os blocos vem daqui, igual ao das abas (mb-5).
    <div className="flex flex-col gap-5">
      {/* Período e resumo juntos: as datas mudam os números logo abaixo. */}
      <Card title="Resumo do período" meta={period}>
        <div className="flex flex-col gap-5">
          <FormRow cols={2} className="max-w-xl">
            <Field label="De" htmlFor="acq-from">
              <CalendarInput id="acq-from" type="date" value={from} max={to} onChange={setFrom} />
            </Field>
            <Field label="Até" htmlFor="acq-to">
              <CalendarInput id="acq-to" type="date" value={to} min={from} onChange={setTo} />
            </Field>
          </FormRow>
          {t && (
            <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-5 border-t border-border pt-5 sm:grid-cols-4 xl:grid-cols-8">
              {(
                [
                  ['Visitas', t.visits.toLocaleString('pt-BR')],
                  ['Cadastros', String(t.signups)],
                  ['Testes', String(t.trials)],
                  ['OAB informada', String(t.oab ?? 0)],
                  ['Importaram', String(t.imported)],
                  ['Pagantes', String(t.paid)],
                  ['Receita mensal', brl(t.mrrCents)],
                  ['Custo por cliente', brl(t.costPerCustomerCents)],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="flex min-w-0 flex-col gap-1">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="m-0 font-heading text-xl font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </Card>
      <Card
        title="Funil por origem"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="acq-dimension" className="text-sm text-muted-foreground">
              Agrupar por
            </label>
            <Select
              id="acq-dimension"
              className="w-56"
              value={dimension}
              onChange={(e) => setDimension(e.target.value)}
              options={DIMENSIONS.map((d) => ({ value: d.value, label: d.label }))}
            />
            <CsvButton path="/superadmin/acquisition/export" query={query} name="aquisicao" />
          </div>
        }
      >
        <Table<AcquisitionRow>
          caption="Funil de aquisição"
          rows={report.data?.rows ?? []}
          loading={report.isLoading}
          error={
            report.isError ? <ErrorCard error={report.error} onRetry={() => report.refetch()} /> : undefined
          }
          rowKey={(r) => r.key || '(vazio)'}
          columns={columns}
          empty={<EmptyState compact illustration="search" title="Nada no período" />}
        />
      </Card>
    </div>
  );
}
