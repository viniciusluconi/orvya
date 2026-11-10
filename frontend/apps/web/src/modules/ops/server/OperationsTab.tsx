import { Badge, DescriptionList, Disclosure, Tooltip, COLUMN_WIDTH } from '@orvya/ui';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon, Button, Card, EmptyState, Field, IconButton, Modal, Pagination, RadioGroup, Select, Skeleton, Table, useConfirm, useToast, type Column } from '@orvya/ui';
import { OPS_OPERATION_KIND_LABEL, OPS_OPERATION_STATUS_LABEL } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { bytes, relative } from '@/lib/format';
import { OPS, useOpsPerms, type OperationRow, type Page, type ServerRow } from '../api';
import { ErrorCard, OpStatusBadge, toolbarClass, useOperationTracker } from '../components';
import { dateTime, ms } from '../fmt';

interface BackupRow {
  file: string;
  sizeBytes: number;
  createdAt: string;
  kind: string;
}

const BACKUP_MAX_AGE_MS = 48 * 3600_000;

/** Backups guardados neste servidor; o aviso de idade ajuda a notar quando a rotina parou. */
function BackupsCard({ server }: { server: ServerRow }) {
  const q = useQuery({
    queryKey: ['ops', 'backups', server.id],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<BackupRow[]>(`${OPS}/servers/${server.id}/backups`, undefined, { signal }),
    retry: false,
  });
  const rows = q.data ?? [];
  const latest = rows[0];
  const stale = !!latest && Date.now() - new Date(latest.createdAt).getTime() > BACKUP_MAX_AGE_MS;
  return (
    <Card title="Backups" meta="Cópias de segurança gravadas neste servidor, da mais recente para a mais antiga." action={latest ? <Badge tone={stale ? 'warning' : 'success'}>Último: {relative(latest.createdAt)}</Badge> : undefined}>
      {q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} /> : q.isLoading ? <Skeleton count={3} /> : !rows.length ? (
        <EmptyState compact illustration="documents" title="Nenhum backup encontrado neste servidor." description="Use Executar backup agora para gerar o primeiro." />
      ) : (
        <div className="stack-sm">
          <DescriptionList items={[['Último backup', `${dateTime(latest.createdAt)} (${bytes(latest.sizeBytes)})`], ['Backups guardados', rows.length]]} />
          <Disclosure title="Ver todos os backups">
            <Table
              caption="Backups do servidor"
              columns={[
                { key: 'at', header: 'Data', width: COLUMN_WIDTH.dateTime, render: (b: BackupRow) => dateTime(b.createdAt) },
                { key: 'file', header: 'Arquivo', render: (b: BackupRow) => <code className="break-all">{b.file}</code> },
                { key: 'size', header: 'Tamanho', width: COLUMN_WIDTH.number, align: 'right', render: (b: BackupRow) => bytes(b.sizeBytes) },
              ]}
              rows={rows}
              rowKey={(b) => b.file}
            />
          </Disclosure>
        </div>
      )}
    </Card>
  );
}

export function OperationsTab({ server }: { server: ServerRow }) {
  const navigate = useNavigate();
  const { canWrite } = useOpsPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const ops = useOperationTracker();
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(30);
  const [prune, setPrune] = useState(false);
  const [mode, setMode] = useState<'dangling' | 'unused'>('dangling');
  const q = useQuery({
    queryKey: ['ops', 'operations', server.id, kind, status, page, pageSize],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Page<OperationRow>>(`${OPS}/operations`, { serverId: server.id, kind: kind || undefined, status: status || undefined, page, pageSize }, { signal }),
    refetchInterval: 10_000,
    placeholderData: (p) => p,
  });
  const act = useMutation({
    mutationFn: (v: { path: string; body?: unknown }) => api.post<{ operationId: string }>(`${OPS}/servers/${server.id}/ops/${v.path}`, v.body ?? {}),
    onMutate: (v) => toast.loading(v.path === 'backup' ? 'Enviando backup…' : v.path === 'logrotate' ? 'Enviando rotação de logs…' : 'Enviando limpeza de recursos Docker…'),
    // A operação roda no agente: o acompanhamento conclui o mesmo aviso.
    onSuccess: (r, _v, id) => {
      setPrune(false);
      ops.track(r.operationId, id);
      qc.invalidateQueries({ queryKey: ['ops', 'operations'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });

  const cols: Column<OperationRow>[] = [
    { key: 'date', header: 'Data', width: COLUMN_WIDTH.date, render: (o) => dateTime(o.createdAt) },
    { key: 'kind', header: 'Tipo', width: COLUMN_WIDTH.short, render: (o) => OPS_OPERATION_KIND_LABEL[o.kind] ?? o.kind },
    { key: 'target', header: 'Alvo', render: (o) => <span className="small">{o.target}</span> },
    { key: 'actor', header: 'Quem fez', width: COLUMN_WIDTH.person, render: (o) => o.actorName ?? o.actorId },
    { key: 'status', header: 'Status', width: COLUMN_WIDTH.status, render: (o) => <Tooltip content={o.error ?? ''}><span><OpStatusBadge status={o.status} /></span></Tooltip> },
    { key: 'dur', header: 'Duração', width: COLUMN_WIDTH.number, align: 'right', render: (o) => ms(o.durationMs) },
  ];

  return (
    <div className="stack">
      {canWrite && (
        <Card title="Operações administrativas" meta="Manutenções executadas neste servidor.">
          <div className="row">
            {server.isPrimary && <Button variant="outline" icon={<Icon name="terminal" size={14} />} onClick={() => navigate('/superadmin/ops/cli')}>Abrir CLI</Button>}
            <Button variant="outline" icon={<Icon name="ink_eraser" size={14} />} onClick={() => setPrune(true)}>
              Limpar recursos Docker sem uso
            </Button>
            <Button
              variant="outline"
              icon={<Icon name="history" size={14} />}
              loading={act.isPending && act.variables?.path === 'logrotate'}
              onClick={async () => {
                if (await confirm({ title: 'Rotacionar logs agora?', message: 'Executa a rotação de logs do servidor (logrotate).', confirmLabel: 'Rotacionar' })) act.mutate({ path: 'logrotate' });
              }}
            >
              Rotacionar logs
            </Button>
            <Button
              variant="outline"
              icon={<Icon name="archive" size={14} />}
              loading={act.isPending && act.variables?.path === 'backup'}
              onClick={async () => {
                if (await confirm({ title: 'Executar backup agora?', message: 'Gera um dump do banco e uma cópia do armazenamento de arquivos. Pode levar alguns minutos.', confirmLabel: 'Executar backup' })) act.mutate({ path: 'backup' });
              }}
            >
              Executar backup agora
            </Button>
          </div>
        </Card>
      )}
      <BackupsCard server={server} />
      <Card title="Histórico de operações">
        <div className={toolbarClass}>
          <Field label="Tipo" htmlFor="op-kind">
            <Select
              id="op-kind"
              value={kind}
              onChange={(e) => {
                setKind(e.target.value);
                setPage(1);
              }}
              placeholder="Todos"
              options={[{ value: 'docker.*', label: 'Docker (todas)' }, ...Object.entries(OPS_OPERATION_KIND_LABEL).map(([value, label]) => ({ value, label }))]}
            />
          </Field>
          <Field label="Status" htmlFor="op-status">
            <Select
              id="op-status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              placeholder="Todos"
              options={Object.entries(OPS_OPERATION_STATUS_LABEL).map(([value, label]) => ({ value, label }))}
            />
          </Field>
          {(kind || status) && (
            <Button variant="link" onClick={() => (setKind(''), setStatus(''), setPage(1))}>
              Limpar filtros
            </Button>
          )}
        </div>
        {q.isError ? (
          <ErrorCard error={q.error} onRetry={q.refetch} />
        ) : q.isLoading || !q.data ? (
          <Skeleton height={20} count={6} />
        ) : !q.data.data.length ? (
          <EmptyState compact title={kind || status ? 'Nenhum resultado para os filtros aplicados.' : 'Nenhuma operação registrada.'} illustration={null} />
        ) : (
          <>
            <Table columns={cols} rows={q.data.data} rowKey={(o) => o.id} onRowClick={(o) => ops.track(o.id)} actions={(o) => <IconButton label="Ver saída" icon={<Icon name="visibility" size={15} />} onClick={() => ops.track(o.id)} />} />
            <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} onPageSize={(n) => (setPageSize(n), setPage(1))} />
          </>
        )}
      </Card>
      <Modal
        open={prune}
        onClose={() => setPrune(false)}
        title="Limpar recursos Docker sem uso?"
        footer={
          <>
            <Button variant="outline" onClick={() => setPrune(false)}>
              Cancelar
            </Button>
            <Button variant="destructive" loading={act.isPending} onClick={() => act.mutate({ path: 'docker-prune', body: { images: mode, containers: true, networks: true } })}>
              Limpar
            </Button>
          </>
        }
      >
        <p>Remove contêineres parados (exceto protegidos), redes sem uso e imagens conforme a opção. O build cache não é limpo.</p>
        <RadioGroup<'dangling' | 'unused'>
          vertical
          value={mode}
          onChange={setMode}
          options={[
            { value: 'dangling', label: 'Somente imagens órfãs (dangling)' },
            { value: 'unused', label: 'Todas as imagens não usadas por contêineres (libera mais espaço)' },
          ]}
        />
      </Modal>
      {ops.node}
    </div>
  );
}
