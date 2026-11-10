import { TableHeader as MatrixHeader, TableRow as MatrixRow, TableHead as MatrixHead, TableBody as MatrixBody, TableCell as MatrixCell } from '@orvya/ui/shadcn/table';
import { TableSurface } from '@orvya/ui';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Disclosure, EmptyState, Field, FileDrop, PageHeader, Select, Skeleton, Spinner, Table, TextInput, useToast, COLUMN_WIDTH } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useSaPerms } from '@/modules/superadmin/ui';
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
type EconomicSeries = { code: string; count: number; firstMonth: string | null; lastMonth: string | null };
type ImportResult = { imported: number; codes: string[]; errors: { line: number; message: string }[] };

/** Séries usadas na correção monetária de valores dos processos, carregadas por planilha. */
function EconomicIndexes() {
  const perms = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const [files, setFiles] = useState<File[]>([]);
  const [rejected, setRejected] = useState<ImportResult['errors']>([]);
  const q = useQuery({ queryKey: ['sa', 'economic-indexes'], queryFn: ({ signal }) => api.get<EconomicSeries[]>('/superadmin/economic-indexes', undefined, { signal }) });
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
      if (r.errors.length) toast.warning(`${r.imported} valores importados. ${r.errors.length} linhas não puderam ser lidas.`, { id });
      else toast.success(`${r.imported} valores importados.`, { id });
      void qc.invalidateQueries({ queryKey: ['sa', 'economic-indexes'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return (
    <Card title="Índices de correção monetária" meta="Usados para atualizar os valores dos processos. Envie uma planilha CSV com as colunas indice;competencia;valor (ex.: IPCA;2026-01;0,45).">
      <div className="stack-sm">
        {q.isError ? <ErrorCard error={q.error} onRetry={q.refetch} /> : !q.data ? <Skeleton count={3} /> : (
          <Table
            caption="Índices de correção monetária"
            columns={[
              { key: 'code', header: 'Índice', render: (r: EconomicSeries) => r.code },
              { key: 'count', header: 'Valores', width: COLUMN_WIDTH.number, align: 'right', render: (r: EconomicSeries) => r.count },
              { key: 'first', header: 'Desde', width: COLUMN_WIDTH.short, render: (r: EconomicSeries) => r.firstMonth ?? '—' },
              { key: 'last', header: 'Até', width: COLUMN_WIDTH.short, render: (r: EconomicSeries) => r.lastMonth ?? '—' },
            ]}
            rows={q.data}
            rowKey={(r) => r.code}
            empty={<EmptyState compact illustration="documents" title="Nenhum índice carregado." description="Envie a primeira planilha para disponibilizar a correção monetária." />}
          />
        )}
        {perms.canWrite && (
          <div className="stack-sm">
            <FileDrop files={files} onChange={setFiles} multiple={false} accept=".csv,text/csv" maxSize={5 * 1024 * 1024} buttonLabel="Selecionar planilha" label="Arraste a planilha CSV aqui ou clique para selecionar" />
            <div><Button disabled={!files.length} loading={upload.isPending} onClick={() => upload.mutate()}>Importar planilha</Button></div>
          </div>
        )}
        {rejected.length > 0 && (
          <Disclosure title={`${rejected.length} ${rejected.length === 1 ? 'linha não importada' : 'linhas não importadas'}`}>
            <ul className="m-0 pl-5 text-sm">{rejected.map((e) => <li key={e.line}>Linha {e.line}: {e.message}</li>)}</ul>
          </Disclosure>
        )}
      </div>
    </Card>
  );
}

export default function IndicesPage() {
  const qc = useQueryClient(),
    toast = useToast(),
    perms = useSaPerms();
  const [busy, setBusy] = useState(false),
    [code, setCode] = useState(''),
    [offset, setOffset] = useState(0),
    [competence, setCompetence] = useState(''),
    [value, setValue] = useState('');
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
  return (
    <div className="grid min-w-0 gap-3">
      <PageHeader
        title="Índices dos cálculos"
        subtitle="Fontes, cobertura histórica e atualizações automáticas."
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
      <p>
        Atualização às 06h; CDI e SELIC diários também às 09h30 e 18h (horário de Brasília). A carga histórica
        inicial acontece automaticamente, em segundo plano.
      </p>
      <Card>
        {list.isPending ? (
          <Spinner />
        ) : list.error ? (
          <ErrorCard error={list.error} onRetry={() => list.refetch()} />
        ) : (
          <div className="max-w-full overflow-auto">
            <TableSurface compact className="[&_select]:min-w-[140px] [&_input]:min-w-[140px] [&_th]:bg-muted" caption="Séries de índices">
              <MatrixHeader>
                <MatrixRow>
                  <MatrixHead>Índice</MatrixHead>
                  <MatrixHead>Fonte</MatrixHead>
                  <MatrixHead>Cobertura</MatrixHead>
                  <MatrixHead>Versão</MatrixHead>
                  <MatrixHead>Última execução</MatrixHead>
                  <MatrixHead>Ação</MatrixHead>
                </MatrixRow>
              </MatrixHeader>
              <MatrixBody>
                {list.data?.items.map((i) => (
                  <MatrixRow key={i.code}>
                    <MatrixCell>{i.label}</MatrixCell>
                    <MatrixCell>
                      {i.source.name}
                      {i.derivedFrom ? ` · derivado de ${i.derivedFrom}` : ''}
                    </MatrixCell>
                    <MatrixCell>
                      {i.coveredThrough
                        ? `${i.firstDate.slice(0, 10)} a ${i.coveredThrough.slice(0, 10)}`
                        : i.code === 'IPC_IBGE'
                          ? 'Carga histórica indisponível na origem'
                          : 'Carga inicial pendente'}
                    </MatrixCell>
                    <MatrixCell>{i.seriesVersion}</MatrixCell>
                    <MatrixCell>
                      {i.lastJob ? (
                        <>
                          {labels[i.lastJob.status]}
                          {i.lastJob.error && <p role="status">{i.lastJob.error}</p>}
                        </>
                      ) : (
                        '—'
                      )}
                    </MatrixCell>
                    <MatrixCell>
                      {(i.autoSync || i.derivedFrom) && (
                        <Button
                          variant="outline"
                          disabled={!canWrite || busy}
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
                      )}
                    </MatrixCell>
                  </MatrixRow>
                ))}
              </MatrixBody>
            </TableSurface>
          </div>
        )}
      </Card>
      <Card title="IPC-FIPE — cadastro manual">
        <p>
          Cadastre a competência seguinte à última disponível. A informação será registrada com origem manual.
        </p>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))] items-center gap-3">
          <Field label="Competência" htmlFor="index-month">
            <TextInput
              type="month"
              id="index-month"
              value={competence}
              onChange={(e) => setCompetence(e.target.value)}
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
              onChange={(e) => setValue(e.target.value)}
            />
          </Field>
          <Button
            disabled={!canWrite || busy || !competence || !value}
            onClick={() =>
              action(
                () => api.post('/superadmin/calculation-indices/IPC_FIPE/values', { competence, value }),
                'Competência cadastrada.',
                'Cadastrando competência…',
              )
            }
          >
            Cadastrar competência
          </Button>
        </div>
      </Card>
      {perms.canPlatform && <EconomicIndexes />}
      <Card title="Histórico de sincronizações">
        <Select
          aria-label="Filtrar histórico por índice"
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
        {jobs.error && <ErrorCard error={jobs.error} onRetry={() => jobs.refetch()} />}
        <div className="max-w-full overflow-auto">
          <TableSurface compact className="[&_select]:min-w-[140px] [&_input]:min-w-[140px] [&_th]:bg-muted" caption="Histórico de sincronizações">
            <MatrixHeader>
              <MatrixRow>
                <MatrixHead>Início</MatrixHead>
                <MatrixHead>Índice</MatrixHead>
                <MatrixHead>Situação</MatrixHead>
                <MatrixHead>Inserções / revisões</MatrixHead>
                <MatrixHead>Detalhes</MatrixHead>
              </MatrixRow>
            </MatrixHeader>
            <MatrixBody>
              {jobs.data?.items.map((j) => (
                <MatrixRow key={j.id}>
                  <MatrixCell>{dateTime(j.startedAt)}</MatrixCell>
                  <MatrixCell>{j.indexCode}</MatrixCell>
                  <MatrixCell>{labels[j.status]}</MatrixCell>
                  <MatrixCell>
                    {j.rowsInserted} / {j.rowsRevised}
                  </MatrixCell>
                  <MatrixCell>{j.error ?? '—'}</MatrixCell>
                </MatrixRow>
              ))}
            </MatrixBody>
          </TableSurface>
        </div>
        <div className="my-2 flex flex-wrap items-center gap-2 [&>input]:max-w-[120px]">
          <Button variant="outline" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 25))}>
            Anterior
          </Button>
          <span>{jobs.data?.total ?? 0} execuções</span>
          <Button
            variant="outline"
            disabled={offset + 25 >= (jobs.data?.total ?? 0)}
            onClick={() => setOffset(offset + 25)}
          >
            Próxima
          </Button>
        </div>
      </Card>
    </div>
  );
}
