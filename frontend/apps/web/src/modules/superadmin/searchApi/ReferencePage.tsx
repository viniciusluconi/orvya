import { ExpandableSearch } from '@orvya/ui';
import { useState } from 'react';
import { Banner, Card, Field, Pagination, Select, Table, type Column, COLUMN_WIDTH } from '@orvya/ui';
import { QueryState, useData } from './common';
const coverage: Record<string, string> = {
  OWN: 'Leitura própria',
  OWN_OTHER_SYSTEM: 'Própria por outro sistema',
  JUSBR: 'JUS.BR',
  NONE: 'Sem equivalente',
};
const segments: Record<string, string> = {
  STATE: 'Justiça Estadual',
  FEDERAL: 'Justiça Federal',
  LABOR: 'Justiça do Trabalho',
  ELECTORAL: 'Justiça Eleitoral',
  MILITARY: 'Justiça Militar',
  SUPERIOR: 'Superiores e conselhos',
  OTHER: 'Outros órgãos',
};
type Modality = {
  id: string;
  label: string;
  active: boolean;
  country: string;
  grade: string | null;
  system: string;
  login: boolean;
  twoFactor: boolean;
  extraFields: boolean;
  host: string | null;
  coverage: string;
  notes: string[];
  orvya: string | null;
};
type Organ = {
  code: string;
  name: string;
  acronym: string;
  segment: string;
  coverage: string;
  modalities: Modality[];
};
type Reference = {
  capturedAt: string;
  organs: Organ[];
  totals: {
    organs: number;
    modalities: number;
    OWN: number;
    OWN_OTHER_SYSTEM: number;
    JUSBR: number;
    NONE: number;
  };
};
export default function ReferencePage() {
  const q = useData<Reference>('/reference');
  const [search, setSearch] = useState('');
  const [segment, setSegment] = useState('ALL');
  const [equivalent, setEquivalent] = useState('ALL');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(30);
  const rows = (q.data?.organs ?? [])
    .filter((o) => segment === 'ALL' || o.segment === segment)
    .flatMap((o) => o.modalities.map((m) => ({ ...m, organ: o.acronym, name: o.name })))
    .filter(
      (m) =>
        (equivalent === 'ALL' || m.coverage === equivalent) &&
        `${m.organ} ${m.name} ${m.label}`.toLowerCase().includes(search.toLowerCase()),
    );
  const columns: Column<Modality & { organ: string; name: string }>[] = [
    { key: 'organ', header: 'Órgão', render: (r) => <span data-tooltip={r.name}>{r.organ}</span> },
    { key: 'label', header: 'Modalidade de referência', render: (r) => r.label },
    { key: 'system', header: 'Sistema', width: COLUMN_WIDTH.short, render: (r) => r.system },
    { key: 'grade', header: 'Grau', width: COLUMN_WIDTH.short, render: (r) => r.grade ?? '—' },
    {
      key: 'access',
      header: 'Acesso', width: COLUMN_WIDTH.short,
      render: (r) => (r.login ? `Conta${r.twoFactor ? ' e TOTP' : ''}` : 'Público'),
    },
    {
      key: 'coverage',
      header: 'Equivalente Orvya',
      render: (r) => (
        <>
          {coverage[r.coverage]}
          {r.orvya && <div>{r.orvya}</div>}
        </>
      ),
    },
    { key: 'host', header: 'Host de referência', render: (r) => r.host ?? '—' },
  ];
  return (
    <>
      <Banner tone="gray">
        Catálogo externo{q.data?.capturedAt ? ` capturado em ${q.data.capturedAt}` : ''}, usado para identificar lacunas. A
        comparação não comprova disponibilidade nem habilita modalidades de consulta.
      </Banner>
      <Card title="Referência de mercado">
        <QueryState query={q}>
          {q.data && (
            <>
              <p>
                {q.data.totals.organs} órgãos · {q.data.totals.modalities} modalidades · {q.data.totals.OWN}{' '}
                com leitura própria · {q.data.totals.NONE} sem equivalente
              </p>
              <div className="mb-3 flex flex-wrap items-end gap-3 [&>[data-slot=field]]:w-auto">
                <ExpandableSearch inputLabel="Pesquisar órgão ou modalidade" value={search} onChange={(value) => {
                      setSearch(value);
                      setPage(1);
                    }} />
                <Field label="Segmento">
                  <Select
                    value={segment}
                    onChange={(e) => {
                      setSegment(e.target.value);
                      setPage(1);
                    }}
                    options={[
                      { value: 'ALL', label: 'Todos' },
                      ...Object.entries(segments).map(([value, label]) => ({ value, label })),
                    ]}
                  />
                </Field>
                <Field label="Equivalente">
                  <Select
                    value={equivalent}
                    onChange={(e) => {
                      setEquivalent(e.target.value);
                      setPage(1);
                    }}
                    options={[
                      { value: 'ALL', label: 'Todos' },
                      ...Object.entries(coverage).map(([value, label]) => ({ value, label })),
                    ]}
                  />
                </Field>
              </div>
              <Table caption="Modalidades de referência" columns={columns} rows={rows.slice((page - 1) * pageSize, page * pageSize)} rowKey={(r) => r.id} />
              <Pagination page={page} pageSize={pageSize} total={rows.length} onPage={setPage} onPageSize={(size) => { setPageSize(size); setPage(1); }} />
            </>
          )}
        </QueryState>
      </Card>
    </>
  );
}
