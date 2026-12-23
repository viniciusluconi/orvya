import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BackLink,
  Badge,
  Button,
  Card,
  Disclosure,
  EmptyState,
  Field,
  FileDrop,
  FormRow,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  Table,
  CalendarInput,
  TextInput,
  useToast,
  COLUMN_WIDTH,
  type BadgeTone,
  type Column,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, fileErrorMessage } from '@/lib/api';
import { date, dateTime, plural } from '@/lib/format';
import { useSaPerms } from '@/modules/superadmin/ui';
import { integrationPath } from '@/modules/superadmin/paths';
type Job = {
  id: string;
  indexCode: string;
  status: string;
  trigger: string;
  startedAt: string;
  finishedAt: string | null;
  rowsInserted: number;
  rowsRevised: number;
  error: string | null;
};
type Index = {
  code: string;
  label: string;
  source: { name: string };
  periodicity: string;
  firstDate: string;
  coveredThrough: string | null;
  seriesVersion: number;
  autoSync: boolean;
  derivedFrom: string | null;
  lastJob: Job | null;
};
const labels: Record<string, string> = {
  RUNNING: 'Em andamento',
  NO_CHANGE: 'Sem alterações',
  UPDATED: 'Atualizado',
  REVISED: 'Revisado',
  FAILED: 'Falhou',
};
const tones: Record<string, BadgeTone> = {
  RUNNING: 'info',
  NO_CHANGE: 'neutral',
  UPDATED: 'success',
  REVISED: 'success',
  FAILED: 'danger',
};
const PAGE = 25;
type EconomicSeries = { code: string; count: number; firstMonth: string | null; lastMonth: string | null };
type ImportResult = { imported: number; codes: string[]; errors: { line: number; message: string }[] };

const JobStatus = ({ status }: { status: string }) => (
  <Badge tone={tones[status] ?? 'neutral'}>{labels[status] ?? status}</Badge>
);

/** Séries usadas na correção monetária de valores dos processos, carregadas por planilha. */
function EconomicIndexes() {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const [files, setFiles] = useState<File[]>([]);
  const [rejected, setRejected] = useState<ImportResult['errors']>([]);
  const q = useQuery({
    queryKey: ['sa', 'economic-indexes'],
    queryFn: ({ signal }) => api.get<EconomicSeries[]>('/superadmin/economic-indexes', undefined, { signal }),
  });
  const upload = useMutation({
    mutationFn: () => {
      const form = new FormData();
      form.append('file', files[0]);
      return api.upload<ImportResult>('/superadmin/economic-indexes/import', form);
    },
    onMutate: () => toast.loading('Importando a planilha…'),
    onSuccess: (r, _v, id) => {
      setRejected(r.errors);
      setFiles([]);
      const imported = `${plural(r.imported, 'valor importado', 'valores importados')}.`;
      if (r.errors.length)
        toast.warning(
          `${imported} ${plural(r.errors.length, 'linha não pôde ser lida', 'linhas não puderam ser lidas')}.`,
          { id },
        );
      else toast.success(imported, { id });
      void qc.invalidateQueries({ queryKey: ['sa', 'economic-indexes'] });
    },
    onError: (e, _v, id) => toast.error(fileErrorMessage(e), { id }),
  });
  return (
    <Card
      wrapperClassName="xl:flex-1"
      title="Índices de correção monetária"
      meta="CSV com indice;competencia;valor (ex.: IPCA;2026-01;0,45)."
    >
      <div className="space-y-4">
        {q.isError ? (
          <ErrorCard error={q.error} onRetry={q.refetch} />
        ) : !q.data ? (
          <Skeleton count={3} />
        ) : (
          <Table
            caption="Índices de correção monetária"
            columns={[
              {
                key: 'code',
                header: 'Índice',
                render: (r: EconomicSeries) => <span className="list-title">{r.code}</span>,
              },
              {
                key: 'count',
                header: 'Valores',
                width: COLUMN_WIDTH.number,
                align: 'right',
                render: (r: EconomicSeries) => r.count.toLocaleString('pt-BR'),
              },
              {
                key: 'first',
                header: 'Desde',
                width: COLUMN_WIDTH.short,
                render: (r: EconomicSeries) => r.firstMonth ?? '—',
              },
              {
                key: 'last',
                header: 'Até',
                width: COLUMN_WIDTH.short,
                render: (r: EconomicSeries) => r.lastMonth ?? '—',
              },
            ]}
            rows={q.data}
            rowKey={(r) => r.code}
            empty={<EmptyState compact illustration="chart" title="Nenhum índice carregado" />}
          />
        )}
        {perms.canWrite && (
          <>
            <FileDrop
              files={files}
              onChange={setFiles}
              multiple={false}
              accept=".csv,text/csv"
              maxSize={5 * 1024 * 1024}
              buttonLabel="Selecionar planilha"
              label="Arraste a planilha CSV aqui ou clique para selecionar"
            />
            <div className="flex justify-end">
              <Button disabled={!files.length} loading={upload.isPending} onClick={() => upload.mutate()}>
                Importar planilha
              </Button>
            </div>
          </>
        )}
        {rejected.length > 0 && (
          <Disclosure title={plural(rejected.length, 'linha não importada', 'linhas não importadas')}>
            <ul className="m-0 pl-5 text-sm">
              {rejected.map((e) => (
                <li key={e.line}>
                  Linha {e.line}: {e.message}
                </li>
              ))}
            </ul>
          </Disclosure>
        )}
      </div>
    </Card>
  );
}

/**
 * Índices dos cálculos (Integrações › Índices): séries de cada fonte com a cobertura e a última execução, o cadastro
 * manual do IPC-FIPE, os índices de correção por planilha e o histórico das sincronizações.
 */
export default function IndicesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const perms = useSaPerms();
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [offset, setOffset] = useState(0);
  const [competence, setCompetence] = useState('');
  const [value, setValue] = useState('');
  const list = useQuery({
    queryKey: ['sa-calculation-indices'],
    queryFn: ({ signal }) =>
      api.get<{ items: Index[] }>('/superadmin/calculation-indices', undefined, { signal }),
    refetchInterval: 10000,
  });
  const jobs = useQuery({
    queryKey: ['sa-calculation-jobs', code, offset],
    queryFn: ({ signal }) =>
      api.get<{ items: Job[]; total: number }>(
        '/superadmin/calculation-indices/jobs',
        { code, offset },
        { signal },
      ),
    refetchInterval: 10000,
  });
  const action = async (fn: () => Promise<unknown>, message: string, loading: string) => {
    setBusy(true);
    try {
      await toast.promise(fn, { loading, success: message });
      await qc.invalidateQueries({ queryKey: ['sa-calculation-indices'] });
      await qc.invalidateQueries({ queryKey: ['sa-calculation-jobs'] });
    } catch {
      /* o erro já foi avisado */
    } finally {
      setBusy(false);
    }
  };
  const canWrite = perms.canWrite;
  const series: Column<Index>[] = [
    {
      key: 'index',
      header: 'Índice',
      render: (i) => (
        <span className="block lg:min-w-48">
          <span className="list-title block">{i.label}</span>
          <span className="block text-xs text-muted-foreground">{i.code}</span>
        </span>
      ),
    },
    {
      key: 'source',
      header: 'Fonte',
      render: (i) => (
        <span className="block">
          {i.source.name}
          {i.derivedFrom && (
            <span className="block text-xs text-muted-foreground">derivado de {i.derivedFrom}</span>
          )}
        </span>
      ),
    },
    {
      key: 'coverage',
      header: 'Cobertura',
      width: 208,
      render: (i) =>
        i.coveredThrough ? (
          <span className="whitespace-nowrap">
            {date(i.firstDate)} a {date(i.coveredThrough)}
          </span>
        ) : (
          <span className="text-muted-foreground">
            {i.code === 'IPC_IBGE' ? 'Carga histórica indisponível na origem' : 'Carga inicial pendente'}
          </span>
        ),
    },
    {
      key: 'version',
      header: 'Versão',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (i) => i.seriesVersion,
    },
    {
      key: 'last',
      header: 'Última execução',
      width: COLUMN_WIDTH.dateTime,
      render: (i) =>
        i.lastJob ? (
          <span className="block">
            <JobStatus status={i.lastJob.status} />
            {i.lastJob.error && (
              <span role="status" className="mt-0.5 block text-xs text-destructive">
                {i.lastJob.error}
              </span>
            )}
          </span>
        ) : (
          '—'
        ),
    },
  ];
  const history: Column<Job>[] = [
    {
      key: 'start',
      header: 'Início',
      width: COLUMN_WIDTH.dateTime,
      render: (j) => <span className="whitespace-nowrap">{dateTime(j.startedAt)}</span>,
    },
    { key: 'index', header: 'Índice', width: COLUMN_WIDTH.short, render: (j) => j.indexCode },
    {
      key: 'status',
      header: 'Situação',
      width: COLUMN_WIDTH.status,
      render: (j) => <JobStatus status={j.status} />,
    },
    {
      key: 'rows',
      header: 'Inserções / revisões',
      width: 168,
      align: 'right',
      render: (j) => `${j.rowsInserted.toLocaleString('pt-BR')} / ${j.rowsRevised.toLocaleString('pt-BR')}`,
    },
    { key: 'detail', header: 'Detalhes', render: (j) => j.error ?? '—' },
  ];
  return (
    <>
      <PageHeader
        back={<BackLink to={integrationPath()} label="Integrações" />}
        title="Índices dos cálculos"
        subtitle="Atualização diária às 6h; CDI e SELIC também às 9h30 e 18h."
        actions={
          <Button
            disabled={!canWrite || busy}
            onClick={() =>
              action(
                () => api.post('/superadmin/calculation-indices/sync'),
                'Atualização solicitada. Acompanhe o histórico.',
                'Solicitando a atualização de todos os índices…',
              )
            }
          >
            Atualizar todas
          </Button>
        }
      />
      <div className="stack">
        <Card title="Séries" flush>
          {list.isError ? (
            <div className="px-5">
              <ErrorCard error={list.error} onRetry={() => list.refetch()} />
            </div>
          ) : (
            <Table
              caption="Séries de índices"
              columns={series}
              rows={list.data?.items ?? []}
              rowKey={(i) => i.code}
              loading={list.isPending}
              actionsVisibility="always"
              actions={(i) =>
                (i.autoSync || i.derivedFrom) && canWrite ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      action(
                        () => api.post(`/superadmin/calculation-indices/${i.code}/sync`),
                        'Atualização solicitada.',
                        `Solicitando a atualização de ${i.label}…`,
                      )
                    }
                  >
                    Atualizar
                  </Button>
                ) : null
              }
              empty={<EmptyState compact illustration="chart" title="Nenhuma série cadastrada" />}
            />
          )}
        </Card>
        {/* As duas cargas manuais, curtas, lado a lado a partir de 1280 px. */}
        <div className="flex flex-col gap-6 xl:flex-row xl:items-start">
          <Card
            wrapperClassName="xl:flex-1"
            title="IPC-FIPE — cadastro manual"
            meta="Cadastre a competência seguinte à última."
          >
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void action(
                  () => api.post('/superadmin/calculation-indices/IPC_FIPE/values', { competence, value }),
                  'Competência cadastrada.',
                  'Cadastrando competência…',
                );
              }}
            >
              <FormRow cols={2}>
                <Field label="Competência" htmlFor="index-month">
                  <CalendarInput
                    type="month"
                    id="index-month"
                    value={competence}
                    disabled={!canWrite}
                    onChange={setCompetence}
                  />
                </Field>
                <Field label="Variação (%)" htmlFor="index-value">
                  <TextInput
                    type="number"
                    step="0.0001"
                    min={-30}
                    max={30}
                    id="index-value"
                    value={value}
                    disabled={!canWrite}
                    onChange={(e) => setValue(e.target.value)}
                  />
                </Field>
              </FormRow>
              {canWrite && (
                <div className="form-actions">
                  <Button type="submit" disabled={busy || !competence || !value}>
                    Cadastrar competência
                  </Button>
                </div>
              )}
            </form>
          </Card>
          {perms.canPlatform && <EconomicIndexes />}
        </div>
        <Card
          title="Histórico de sincronizações"
          flush
          action={
            <Select
              aria-label="Filtrar histórico por índice"
              style={{ width: 'auto' }}
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                setOffset(0);
              }}
              options={[
                { value: '', label: 'Todos os índices' },
                ...(list.data?.items ?? []).map((i) => ({ value: i.code, label: i.label })),
              ]}
            />
          }
        >
          {jobs.isError ? (
            <div className="px-5">
              <ErrorCard error={jobs.error} onRetry={() => jobs.refetch()} />
            </div>
          ) : (
            <>
              <Table
                caption="Histórico de sincronizações"
                columns={history}
                rows={jobs.data?.items ?? []}
                rowKey={(j) => j.id}
                loading={jobs.isPending}
                empty={<EmptyState compact illustration="history" title="Nenhuma sincronização registrada" />}
              />
              <div className="px-5">
                <Pagination
                  page={Math.floor(offset / PAGE) + 1}
                  pageSize={PAGE}
                  total={jobs.data?.total ?? 0}
                  onPage={(page) => setOffset((page - 1) * PAGE)}
                />
              </div>
            </>
          )}
        </Card>
      </div>
    </>
  );
}
