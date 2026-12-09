import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Banner, Card, EmptyState, Pagination, SearchBox, Table, type Column, COLUMN_WIDTH } from '@orvya/ui';
import { BASE, QueryState, useData } from './common';
type Metric = { value: number; sample: number } | null;
type Court = {
  court: string;
  label: string;
  system: string;
  enabled: boolean;
  reader: string;
  capabilities: { parties: string; lawyers: string; movements: string } | null;
  captcha: string | null;
  captchaAuto: boolean;
  captchaApproved: boolean;
  validated: boolean;
  probe: { day: string; ok: boolean; fields: number | null } | null;
};
type Monthly = { court: string; events: number; http: number; captcha: number; successRatio: number | null };
type Coverage = {
  asOf?: string | null;
  indicators: Record<string, Metric>;
  warnings: { code: string; message: string }[];
  courts: Court[];
  monthly: Monthly[];
  series: { day: string; metric: string; value: number; sample: number }[];
};
const indicators: Record<string, string> = {
  completeness: 'Completude',
  monitoringP95: 'Idade da coleta (p95)',
  monitoringP50: 'Idade da coleta (mediana)',
  fresh24h: 'Coletas com até 24 horas',
  oabRecall: 'Cobertura por OAB',
  portfolioRecall: 'Cobertura da carteira',
  unlinked: 'Publicações sem vínculo',
  publicationDelayP50: 'Atraso das publicações (mediana)',
  unknownSecrecy: 'Sigilo sem identificação',
  dailyListOk: 'Lista diária',
};
export default function CoveragePage() {
  const q = useData<Coverage>('/coverage');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(30);
  const d = q.data;
  const rows = (d?.courts ?? []).filter((r) => r.label.toLowerCase().includes(search.toLowerCase()));
  const columns: Column<Court>[] = [
    {
      key: 'court',
      header: 'Tribunal',
      render: (r) => (
        <Link
          to={`${BASE}/tribunais/${r.court.toLowerCase().replace('_', '-')}`}
          className="font-medium text-foreground no-underline hover:underline"
        >
          {r.label}
        </Link>
      ),
    },
    {
      key: 'enabled',
      header: 'Ligado',
      width: COLUMN_WIDTH.short,
      render: (r) => (r.enabled ? 'Sim' : 'Não'),
    },
    { key: 'reader', header: 'Leitura', width: COLUMN_WIDTH.short, render: (r) => r.reader },
    {
      key: 'capabilities',
      header: 'Capacidades',
      render: (r) =>
        r.capabilities
          ? `${r.capabilities.parties}; advogados: ${r.capabilities.lawyers}; andamentos: ${r.capabilities.movements}`
          : 'Sem leitor',
    },
    {
      key: 'captcha',
      header: 'CAPTCHA',
      width: COLUMN_WIDTH.short,
      render: (r) =>
        r.captcha
          ? `${r.captcha} · ${r.captchaAuto ? (r.captchaApproved ? 'Automático aprovado' : 'Sem aprovação') : 'Desligado'}`
          : 'Sem desafio identificado',
    },
    {
      key: 'probe',
      header: 'Validação nesta instalação',
      render: (r) =>
        r.probe ? `${r.probe.day} · ${r.probe.ok ? 'Funcionou' : 'Falhou'}` : 'Sem teste registrado',
    },
  ];
  const monthly: Column<Monthly>[] = [
    { key: 'court', header: 'Tribunal', render: (r) => <span className="font-medium">{r.court}</span> },
    {
      key: 'events',
      header: 'Consultas',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => r.events.toLocaleString('pt-BR'),
    },
    {
      key: 'success',
      header: 'Sucesso',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) =>
        r.successRatio === null
          ? '—'
          : `${(r.successRatio * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`,
    },
    {
      key: 'http',
      header: 'Requisições',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => r.http.toLocaleString('pt-BR'),
    },
    {
      key: 'cost',
      header: 'Custo (US$)',
      width: COLUMN_WIDTH.money,
      align: 'right',
      render: (r) =>
        r.captcha.toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 }),
    },
  ];
  return (
    <QueryState query={q}>
      {d && (
        <>
          {d.warnings.map((w, i) => (
            <Banner key={`${w.code}-${i}`} tone="warning">
              {w.message}
            </Banner>
          ))}
          <Card
            title="Indicadores das buscas"
            rows={Object.entries(d.indicators).map(([key, value]) => [
              indicators[key] ?? key,
              value
                ? `${value.value.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} · amostra ${value.sample.toLocaleString('pt-BR')}`
                : 'Sem medição',
            ])}
          />
          <Card
            title="Matriz de capacidades"
            flush
            action={
              <SearchBox
                inputLabel="Buscar tribunal"
                placeholder="Buscar tribunal"
                value={search}
                onChange={(value) => {
                  setSearch(value);
                  setPage(1);
                }}
              />
            }
          >
            <Table
              caption="Matriz de capacidades"
              columns={columns}
              rows={rows.slice((page - 1) * pageSize, page * pageSize)}
              rowKey={(r) => r.court}
              empty={<EmptyState compact filtered title="Nenhum tribunal encontrado" />}
            />
            <div className="px-5">
              <Pagination
                page={page}
                pageSize={pageSize}
                total={rows.length}
                onPage={setPage}
                onPageSize={(size) => {
                  setPageSize(size);
                  setPage(1);
                }}
              />
            </div>
          </Card>
          <Card title="Custo e resultado dos últimos 30 dias" flush>
            <Table
              caption="Custo e resultado por tribunal"
              columns={monthly}
              rows={d.monthly}
              rowKey={(r) => r.court}
              empty={<EmptyState compact illustration="history" title="Sem consultas nos últimos 30 dias" />}
            />
          </Card>
          <Card title="Medições dos últimos 30 dias" flush>
            <Table
              caption="Medições dos últimos 30 dias"
              columns={[
                {
                  key: 'day',
                  header: 'Dia',
                  width: COLUMN_WIDTH.date,
                  render: (r) => r.day.split('-').reverse().join('/'),
                },
                { key: 'metric', header: 'Indicador', render: (r) => indicators[r.metric] ?? r.metric },
                {
                  key: 'value',
                  header: 'Valor',
                  width: COLUMN_WIDTH.money,
                  align: 'right',
                  render: (r) => r.value.toLocaleString('pt-BR', { maximumFractionDigits: 2 }),
                },
                {
                  key: 'sample',
                  header: 'Amostra',
                  width: COLUMN_WIDTH.number,
                  align: 'right',
                  render: (r) => r.sample.toLocaleString('pt-BR'),
                },
              ]}
              rows={d.series}
              rowKey={(r) => `${r.day}:${r.metric}`}
              empty={<EmptyState compact illustration="history" title="Sem medições nos últimos 30 dias" />}
            />
          </Card>
        </>
      )}
    </QueryState>
  );
}
