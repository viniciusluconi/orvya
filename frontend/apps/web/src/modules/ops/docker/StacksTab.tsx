import { AddButton } from '@/components/AddButton';
import { ExpandableSearch } from '@orvya/ui';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon, Badge, Banner, Button, Card, EmptyState, Field, Skeleton, Table, Textarea, TextInput, useConfirm, useToast, type Column, COLUMN_WIDTH } from '@orvya/ui';
import { DockerSpec } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { dockerBase, isAgentDown, useOpsPerms, type ContainerRow, type Violation } from '../api';
import { ErrorCard, LockIcon, StateBadge, ViolationList, toolbarClass, useOperationTracker, violationsOf } from '../components';
import { dateTime } from '../fmt';

interface StackRow {
  project: string;
  containers: number;
  running: number;
  services: string[];
  managed: boolean;
  origin: 'MANAGED' | 'EXTERNAL';
  protected: boolean;
  lastVersion: number | null;
  lastDeployedAt: string | null;
  lastDeployedBy: string | null;
}
interface StackDetail {
  project: string;
  managed: boolean;
  protected: boolean;
  yaml: string | null;
  version: number | null;
  containers: ContainerRow[];
}
interface Version {
  id: string;
  version: number;
  yaml: string;
  deployedAt: string;
  deployedByName: string | null;
}

const SAMPLE = `services:
  web:
    image: nginx:1.27-alpine
    restart: unless-stopped
    ports:
      - "127.0.0.1:8081:80"
    mem_limit: 256m
`;

export function StacksTab({ serverId, offline }: { serverId: string; offline: boolean }) {
  const { canWrite } = useOpsPerms();
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const [q, setQ] = useState('');
  const list = useQuery({ queryKey: ['ops', 'docker', serverId, 'stacks'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<StackRow[]>(`${dockerBase(serverId)}/stacks`, undefined, { signal }), retry: (n, e) => !isAgentDown(e) && n < 2, refetchInterval: 15_000 });
  if (open) return <StackEditor serverId={serverId} project={open === 'new' ? null : open} offline={offline} onBack={() => setOpen(null)} onCreated={(p) => setOpen(p)} />;
  if (list.isError && !isAgentDown(list.error)) return <ErrorCard error={list.error} onRetry={list.refetch} />;
  const rows = (list.data ?? []).filter((x) => !q.trim() || x.project.includes(q.trim().toLowerCase()));
  const managed = (list.data ?? []).filter((x) => x.managed).length;
  const cols: Column<StackRow>[] = [
    { key: 'project', header: 'Projeto', width: COLUMN_WIDTH.primary, render: (x) => <span className="row flex-nowrap gap-[var(--space-compact)]">{x.protected && <LockIcon />}<strong>{x.project}</strong></span> },
    { key: 'origin', header: 'Origem', render: (x) => (x.managed ? <Badge tone="info">Gerenciada pelo painel</Badge> : <Badge tone="neutral">Externa</Badge>) },
    { key: 'containers', header: 'Contêineres', width: COLUMN_WIDTH.number, render: (x) => `${x.running} / ${x.containers}` },
    { key: 'last', header: 'Última implantação', width: COLUMN_WIDTH.dateTime, render: (x) => (x.lastDeployedAt ? `${dateTime(x.lastDeployedAt)} (v${x.lastVersion})` : '—') },
    { key: 'by', header: 'Por', width: COLUMN_WIDTH.person, render: (x) => x.lastDeployedBy ?? '—' },
  ];
  return (
    <Card
      title="Stacks (Compose)"
      action={
        canWrite && (
          <AddButton label="Adicionar stack" disabled={offline} onClick={() => setOpen('new')} />
        )
      }
    >
      <div className={toolbarClass}>
        <ExpandableSearch inputLabel="Pesquisar stacks" id="st-q" value={q} onChange={(value) => setQ(value)} />
      </div>
      {list.isLoading ? (
        <Skeleton height={20} count={4} />
      ) : (
        <>
          {!managed && (
            <EmptyState
              compact
              illustration={null}
              title="Nenhuma stack gerenciada. Crie uma a partir de um docker-compose.yml."
              action={canWrite ? <AddButton label="Adicionar stack" disabled={offline} onClick={() => setOpen('new')} /> : undefined}
            />
          )}
          {rows.length > 0 && (
            <Table
              columns={cols}
              rows={rows}
              rowKey={(x) => x.project}
              onRowClick={(x) => setOpen(x.project)}
              actions={(x) => (
                <Button size="sm" variant="outline" onClick={() => setOpen(x.project)}>
                  Abrir
                </Button>
              )}
            />
          )}
        </>
      )}
    </Card>
  );
}

function StackEditor({ serverId, project, offline, onBack, onCreated }: { serverId: string; project: string | null; offline: boolean; onBack: () => void; onCreated: (p: string) => void }) {
  const { canWrite } = useOpsPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [name, setName] = useState(project ?? '');
  const [yaml, setYaml] = useState(project ? '' : SAMPLE);
  const [viol, setViol] = useState<Violation[]>([]);
  const [warnings, setWarnings] = useState<Violation[]>([]);
  const [valid, setValid] = useState<boolean | null>(null);
  const ops = useOperationTracker((op) => {
    if (op.status === 'SUCCEEDED' && !project) onCreated(name);
    qc.invalidateQueries({ queryKey: ['ops', 'docker', serverId] });
  });
  const detail = useQuery({ queryKey: ['ops', 'docker', serverId, 'stack', project], enabled: !!project, queryFn: ({ signal }: { signal: AbortSignal }) => api.get<StackDetail>(`${dockerBase(serverId)}/stacks/${encodeURIComponent(project!)}`, undefined, { signal }), refetchInterval: 15_000 });
  const versions = useQuery({ queryKey: ['ops', 'docker', serverId, 'stackVersions', project], enabled: !!project, queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Version[]>(`${dockerBase(serverId)}/stacks/${encodeURIComponent(project!)}/versions`, undefined, { signal }) });
  useEffect(() => {
    if (detail.data?.yaml && !yaml && !editor.dirty) { editor.hydrate(); setYaml(detail.data.yaml); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.data?.yaml]);
  const d = detail.data;
  const readOnly = !canWrite || !!d?.protected || (!!project && !!d && !d.managed);
  const nameErr = name && !DockerSpec.PROJECT_RE.test(name) ? 'Use minúsculas, números, _ e - (2–41 caracteres).' : undefined;

  const signature = JSON.stringify({ serverId, name, yaml });
  const currentSignature = useRef(signature); currentSignature.current = signature;
  const [validatedSignature, setValidatedSignature] = useState('');
  const validate = useMutation({
    mutationFn: (input: { serverId: string; name: string; yaml: string; signature: string }) => api.post<{ valid: boolean; violations: Violation[]; warnings: Violation[] }>(`${dockerBase(input.serverId)}/stacks/validate`, { project: input.name, yaml: input.yaml }),
    onMutate: () => toast.loading('Validando configuração…'),
    onSuccess: (r, input, id) => {
      // O YAML mudou durante a validação: o resultado não vale para o conteúdo atual.
      if (input.signature !== currentSignature.current) return toast.dismiss(id);
      setValidatedSignature(input.signature);
      setViol(r.violations);
      setWarnings(r.warnings ?? []);
      setValid(r.valid);
      if (!r.valid) toast.error('Revise os erros da configuração.', { id });
      else if (r.warnings?.length) toast.warning('Configuração válida com alertas. Revise os avisos antes de aplicar.', { id });
      else toast.success('Configuração validada.', { id });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const deploy = useMutation({
    mutationFn: (v?: number) =>
      v ? api.post<{ operationId: string }>(`${dockerBase(serverId)}/stacks/${encodeURIComponent(name)}/rollback`, { version: v }) : api.put<{ operationId: string }>(`${dockerBase(serverId)}/stacks/${encodeURIComponent(name)}`, { yaml }),
    onMutate: (v) => toast.loading(v ? `Enviando reimplantação da versão ${v}…` : 'Enviando implantação da stack…'),
    // A implantação roda em segundo plano: o acompanhamento da operação conclui o mesmo aviso.
    onSuccess: (r, _v, id) => {
      setViol([]);
      editor.commit();
      ops.track(r.operationId, id);
    },
    onError: (e, _v, id) => {
      const v = violationsOf(e);
      if (v) {
        setViol(v);
        setValid(false);
        toast.error('A stack contém configurações não permitidas.', { id });
      } else toast.error(errorMessage(e), { id });
    },
  });
  const down = useMutation({
    mutationFn: () => api.post<{ operationId: string }>(`${dockerBase(serverId)}/stacks/${encodeURIComponent(name)}/down`),
    onMutate: () => toast.loading('Enviando parada da stack…'),
    onSuccess: (r, _v, id) => ops.track(r.operationId, id),
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });

  const editor = useEditorGuard({ name, yaml }, deploy.isPending || down.isPending);
  const closeEditor = () => editor.close(onBack);
  const cols: Column<ContainerRow>[] = [
    { key: 'name', header: 'Contêiner', render: (c) => c.name },
    { key: 'svc', header: 'Serviço', render: (c) => c.service ?? '—' },
    { key: 'image', header: 'Imagem', render: (c) => <span className="small">{c.image}</span> },
    { key: 'state', header: 'Estado', width: COLUMN_WIDTH.status, render: (c) => <StateBadge state={c.state} /> },
    { key: 'status', header: 'Status', width: COLUMN_WIDTH.status, render: (c) => <span className="small">{c.status}</span> },
  ];
  return (
    <div className="stack">
      <div className="row">
        <Button variant="link" icon={<Icon name="arrow_back" size={14} />} onClick={closeEditor}>
          Voltar às stacks
        </Button>
        <span className="spacer" />
        {project && canWrite && !d?.protected && d?.managed && (
          <Button
            variant="outline"
            icon={<Icon name="stop" size={14} />}
            disabled={offline}
            loading={down.isPending}
            onClick={async () => {
              if (await confirm({ title: `Derrubar a stack ${name}?`, message: 'Os contêineres da stack serão parados e removidos. Volumes são preservados.', danger: true, confirmLabel: 'Down' })) down.mutate();
            }}
          >
            Down
          </Button>
        )}
      </div>
      {d?.protected && <Banner tone="warning">Projeto protegido da plataforma: deploy e down pelo painel estão bloqueados (use o script de deploy).</Banner>}
      {project && d && !d.managed && !d.protected && <Banner tone="gray">Stack externa (não criada pelo painel): somente leitura. Contêineres podem ser iniciados/parados individualmente.</Banner>}
      <Card title={project ? `Stack ${project}${d?.version ? ` · versão ${d.version}` : ''}` : 'Nova stack'}>
        <div className="stack-sm">
          {!project && (
            <Field label="Projeto" required error={nameErr} htmlFor="st-name" hint="Nome do projeto Compose">
              <TextInput id="st-name" value={name} onChange={(e) => setName(e.target.value.toLowerCase())} invalid={!!nameErr} />
            </Field>
          )}
          <ViolationList violations={viol} title="A stack contém configurações não permitidas:" />
          {warnings.length > 0 && (
            <Banner tone="warning" title="Avisos">
              {warnings.map((w, i) => (
                <div key={i}>
                  {w.path && <code>{w.path}</code>} {w.message}
                </div>
              ))}
            </Banner>
          )}
          {project && detail.isLoading ? (
            <Skeleton height={300} />
          ) : (
            <Field label="docker-compose.yml" htmlFor="st-yaml" hint="Máx. 256 KB, até 30 serviços. Proibidos: build, privileged, network_mode host, binds fora de /srv/orvya/apps/, env_file.">
              <Textarea
                id="st-yaml"
                className="w-full resize-y [tab-size:2]"
                spellCheck={false}
                value={yaml}
                readOnly={readOnly}
                aria-invalid={viol.length > 0 || undefined}
                onChange={(e) => {
                  setYaml(e.target.value);
                  setValid(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Tab' && !readOnly) {
                    e.preventDefault();
                    const t = e.currentTarget;
                    const a = t.selectionStart;
                    setYaml(`${yaml.slice(0, a)}  ${yaml.slice(t.selectionEnd)}`);
                    requestAnimationFrame(() => t.setSelectionRange(a + 2, a + 2));
                  }
                }}
              />
            </Field>
          )}
          {!readOnly && (
            <div className="row">
              <Button variant="outline" loading={validate.isPending} disabled={!name || !!nameErr || !yaml.trim() || offline} onClick={() => validate.mutate({ serverId, name, yaml, signature })}>
                Validar
              </Button>
              <Button
                icon={<Icon name="rocket_launch" size={14} />}
                loading={deploy.isPending && deploy.variables === undefined}
                disabled={!name || !!nameErr || !yaml.trim() || offline || !valid || validatedSignature !== signature || validate.isPending}
                onClick={async () => {
                  const reviewed = signature;
                  if (!await confirm({ title: `Implantar a stack ${name}?`, message: 'Executa docker compose up -d com o YAML informado; uma nova versão é registrada no histórico.', confirmLabel: 'Implantar' })) return;
                  // O YAML ou o nome mudou com a confirmação aberta: nada é implantado sem nova validação, e o motivo aparece.
                  if (reviewed !== currentSignature.current) return void toast.warning('O YAML mudou depois da validação. Valide novamente antes de implantar.');
                  deploy.mutate(undefined);
                }}
              >
                Implantar
              </Button>
            </div>
          )}
        </div>
      </Card>
      {project && (
        <div className="grid-main-side">
          <Card title="Contêineres da stack">
            {detail.isError ? <ErrorCard error={detail.error} onRetry={detail.refetch} /> : <Table columns={cols} rows={d?.containers ?? []} rowKey={(c) => c.id} empty="Nenhum contêiner em execução." />}
          </Card>
          <Card title="Histórico de versões" icon={<Icon name="history" size={16} />}>
            {versions.isLoading ? (
              <Skeleton height={16} count={4} />
            ) : !versions.data?.length ? (
              <p className="muted small">Nenhuma versão implantada pelo painel.</p>
            ) : (
              <div className="stack-sm">
                {versions.data.map((v) => (
                  <div key={v.id} className="row justify-between">
                    <span className="small">
                      <strong>v{v.version}</strong> · {dateTime(v.deployedAt)} · {v.deployedByName ?? '—'}
                      {d?.version === v.version && ' (atual)'}
                    </span>
                    <span className="row">
                      <Button size="sm" variant="link" onClick={() => setYaml(v.yaml)}>
                        Ver YAML
                      </Button>
                      {canWrite && !d?.protected && d?.version !== v.version && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={offline}
                          onClick={async () => {
                            if (await confirm({ title: `Reimplantar a versão ${v.version}?`, message: 'O YAML desta versão será implantado e registrado como uma nova versão.', confirmLabel: 'Reimplantar' })) deploy.mutate(v.version);
                          }}
                        >
                          Reimplantar
                        </Button>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
      {ops.node}
    </div>
  );
}
