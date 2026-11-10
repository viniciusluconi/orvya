import { Controller } from 'react-hook-form';
import { useDraftGuard } from '@orvya/ui';
import { useEffect, useMemo, useState, type ReactNode, useId } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Icon, Banner, Button, Checkbox, Field, FormRow, IconButton, Modal, Select, Skeleton, TextInput, useConfirm, useToast, type ToastId } from '@orvya/ui';
import { DockerSpec } from '@orvya/shared';
import { ApiError, api, errorMessage } from '@/lib/api';
import { OPS, dockerBase, type CurrentMetrics, type Violation } from '../api';
import { ChevronDownIcon } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@orvya/ui/shadcn/collapsible';
import { ProtectedConfirmModal, ViolationList, toneClass, violationsOf, type ProtectedConfirm } from '../components';

interface FormValues {
  name: string;
  image: string;
  pull: boolean;
  command: string;
  user: string;
  workingDir: string;
  env: { key: string; value: string; keep: boolean; existing: boolean }[];
  ports: { hostIp: string; hostPort: string; containerPort: string; protocol: 'tcp' | 'udp' }[];
  mounts: { type: 'volume' | 'bind' | 'tmpfs'; source: string; target: string; readOnly: boolean }[];
  networks: string[];
  labels: { key: string; value: string }[];
  restart: 'no' | 'on-failure' | 'unless-stopped' | 'always';
  maxRetry: string;
  memoryMb: string;
  cpus: string;
  pidsLimit: string;
  hcEnabled: boolean;
  hcTest: string;
  hcInterval: string;
  hcTimeout: string;
  hcRetries: string;
}

const EMPTY: FormValues = {
  name: '',
  image: '',
  pull: true,
  command: '',
  user: '',
  workingDir: '',
  env: [],
  ports: [],
  mounts: [],
  networks: [],
  labels: [],
  restart: 'unless-stopped',
  maxRetry: '',
  memoryMb: '512',
  cpus: '',
  pidsLimit: '512',
  hcEnabled: false,
  hcTest: '',
  hcInterval: '30',
  hcTimeout: '5',
  hcRetries: '3',
};

/** Divide "node dist/x.js --a 'b c'" em argumentos (aspas simples/duplas). */
export function splitArgs(s: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}
const joinArgs = (a?: string[] | null) => (a ?? []).map((x) => (/\s/.test(x) ? `"${x}"` : x)).join(' ');
const num = (v: string) => (v.trim() === '' ? undefined : Number(v.replace(',', '.')));

function toSpec(v: FormValues) {
  const spec: Record<string, unknown> = { name: v.name.trim(), image: v.image.trim(), pull: v.pull };
  if (v.command.trim()) spec.command = splitArgs(v.command);
  if (v.user.trim()) spec.user = v.user.trim();
  if (v.workingDir.trim()) spec.workingDir = v.workingDir.trim();
  spec.env = v.env.filter((e) => e.key.trim()).map((e) => (e.existing && e.keep ? { key: e.key.trim(), keep: true } : { key: e.key.trim(), value: e.value }));
  spec.ports = v.ports.filter((p) => p.containerPort.trim()).map((p) => ({ hostIp: p.hostIp, hostPort: num(p.hostPort), containerPort: Number(p.containerPort), protocol: p.protocol, ...(p.hostIp === '0.0.0.0' ? { public: true } : {}) }));
  spec.mounts = v.mounts.filter((m) => m.target.trim()).map((m) => ({ type: m.type, ...(m.type !== 'tmpfs' ? { source: m.source.trim() } : {}), target: m.target.trim(), readOnly: m.readOnly }));
  if (v.networks.length) spec.networks = v.networks;
  const labels = Object.fromEntries(v.labels.filter((l) => l.key.trim()).map((l) => [l.key.trim(), l.value]));
  if (Object.keys(labels).length) spec.labels = labels;
  spec.restartPolicy = { name: v.restart, ...(v.restart === 'on-failure' && v.maxRetry ? { maximumRetryCount: Number(v.maxRetry) } : {}) };
  const res = { memoryMb: num(v.memoryMb), cpus: num(v.cpus), pidsLimit: num(v.pidsLimit) };
  if (Object.values(res).some((x) => x !== undefined)) spec.resources = Object.fromEntries(Object.entries(res).filter(([, x]) => x !== undefined));
  if (v.hcEnabled && v.hcTest.trim()) spec.healthcheck = { test: ['CMD-SHELL', v.hcTest.trim()], intervalSeconds: num(v.hcInterval), timeoutSeconds: num(v.hcTimeout), retries: num(v.hcRetries) };
  return spec;
}

function fromInspect(c: any): FormValues {
  const cfg = c.Config ?? {};
  const hc = c.HostConfig ?? {};
  const ports: FormValues['ports'] = [];
  for (const [k, binds] of Object.entries<any[]>(hc.PortBindings ?? {})) {
    const [cp, proto] = k.split('/');
    for (const b of binds ?? []) ports.push({ hostIp: b.HostIp === '' || b.HostIp === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1', hostPort: b.HostPort ?? '', containerPort: cp, protocol: (proto as 'tcp') ?? 'tcp' });
  }
  const labels = Object.entries<string>(cfg.Labels ?? {}).filter(([k]) => !/^(orvya\.|com\.docker\.compose\.)/.test(k));
  return {
    ...EMPTY,
    name: String(c.name ?? c.Name ?? '').replace(/^\//, ''),
    image: cfg.Image ?? '',
    pull: false,
    command: joinArgs(cfg.Cmd),
    user: cfg.User ?? '',
    workingDir: cfg.WorkingDir ?? '',
    env: (cfg.Env ?? []).map((e: string) => ({ key: e.split('=')[0], value: '', keep: true, existing: true })),
    ports,
    mounts: (c.Mounts ?? []).map((m: any) => ({ type: m.Type === 'bind' ? 'bind' : m.Type === 'tmpfs' ? 'tmpfs' : 'volume', source: m.Type === 'volume' ? m.Name : m.Source, target: m.Destination, readOnly: !m.RW })),
    networks: Object.keys(c.NetworkSettings?.Networks ?? {}),
    labels: labels.map(([key, value]) => ({ key, value })),
    restart: (hc.RestartPolicy?.Name || 'no') as FormValues['restart'],
    maxRetry: hc.RestartPolicy?.MaximumRetryCount ? String(hc.RestartPolicy.MaximumRetryCount) : '',
    memoryMb: hc.Memory ? String(Math.round(hc.Memory / 1024 / 1024)) : '',
    cpus: hc.NanoCpus ? String(hc.NanoCpus / 1e9) : '',
    pidsLimit: hc.PidsLimit ? String(hc.PidsLimit) : '',
    hcEnabled: !!cfg.Healthcheck?.Test?.length && cfg.Healthcheck.Test[0] !== 'NONE',
    hcTest: cfg.Healthcheck?.Test ? cfg.Healthcheck.Test.slice(1).join(' ') : '',
    hcInterval: cfg.Healthcheck?.Interval ? String(cfg.Healthcheck.Interval / 1e9) : '30',
    hcTimeout: cfg.Healthcheck?.Timeout ? String(cfg.Healthcheck.Timeout / 1e9) : '5',
    hcRetries: cfg.Healthcheck?.Retries ? String(cfg.Healthcheck.Retries) : '3',
  };
}

function Section({ title, children, open = true }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    // O conteúdo recolhido continua montado (como no <details>), para manter os campos registrados no formulário.
    <Collapsible defaultOpen={open} className="border-t border-border pt-2">
      <CollapsibleTrigger asChild>
        <ShadButton variant="ghost" className="mt-1 mb-3 text-[length:var(--text-xs)]">
          <ChevronDownIcon className="size-5" aria-hidden />
          {title}
        </ShadButton>
      </CollapsibleTrigger>
      <CollapsibleContent forceMount className="data-[state=closed]:hidden">
        <div className="stack-sm">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function ContainerForm({ serverId, containerId, onClose, onStarted }: { serverId: string; containerId?: string; onClose: () => void; onStarted: (operationId: string, toastId: ToastId) => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const editing = !!containerId;
  const inspect = useQuery({ queryKey: ['ops', 'docker', serverId, 'inspect', containerId], enabled: editing, queryFn: ({ signal }: { signal: AbortSignal }) => api.get<any>(`${dockerBase(serverId)}/containers/${encodeURIComponent(containerId!)}`, undefined, { signal }) });
  const nets = useQuery({ queryKey: ['ops', 'docker', serverId, 'networks'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ name: string; protected: boolean }[]>(`${dockerBase(serverId)}/networks`, undefined, { signal }) });
  const cur = useQuery({ queryKey: ['ops', 'current', serverId], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<CurrentMetrics>(`${OPS}/servers/${serverId}/metrics/current`, undefined, { signal }), retry: false, staleTime: 60_000 });
  const f = useForm<FormValues>({ defaultValues: EMPTY });
  const env = useFieldArray({ control: f.control, name: 'env' });
  const ports = useFieldArray({ control: f.control, name: 'ports' });
  const mounts = useFieldArray({ control: f.control, name: 'mounts' });
  const labels = useFieldArray({ control: f.control, name: 'labels' });
  const [viol, setViol] = useState<Violation[]>([]);
  const [warnings, setWarnings] = useState<Violation[]>([]);
  const [protectedReq, setProtectedReq] = useState<ProtectedConfirm | null>(null);
  useEffect(() => {
    if (inspect.data && !f.formState.isDirty) f.reset(fromInspect(inspect.data));
  }, [inspect.data, f]);
  const w = f.watch();
  const err = (path: string) => viol.find((v) => v.path === path)?.message;
  const ctx = useMemo(
    () => ({
      hostMemBytes: cur.data?.mem.total ?? 64 * 1024 ** 3,
      cpuCount: cur.data?.cpuCount ?? 64,
      bindMountAllowlist: ['/srv/orvya/apps/'],
      // Recursos da plataforma vêm das regras de DockerSpec; aqui ficam só acréscimos.
      protectedVolumes: [],
      protectedNetworks: [],
      allowedRegistries: ['docker.io', 'ghcr.io', 'quay.io', 'cgr.dev'],
      allowedImagePatterns: [],
      allowedCapAdd: ['NET_BIND_SERVICE', 'CHOWN', 'SETUID', 'SETGID', 'FOWNER', 'DAC_OVERRIDE', 'KILL'],
      protectedProject: !!inspect.data?.protected,
    }),
    [cur.data, inspect.data],
  );

  const validate = useMutation({
    mutationFn: async () => {
      const spec = toSpec(f.getValues());
      const local = DockerSpec.validateContainerSpec(spec, ctx);
      if (local.violations.length) return { valid: false, violations: local.violations, warnings: local.warnings };
      return api.post<{ valid: boolean; violations: Violation[]; warnings: Violation[] }>(`${dockerBase(serverId)}/containers/validate`, { spec });
    },
    onMutate: () => toast.loading('Validando especificação…'),
    onSuccess: (r, _v, id) => {
      setViol(r.violations);
      setWarnings(r.warnings ?? []);
      if (r.valid) toast.success('Especificação válida.', { id });
      else toast.error('Revise os campos indicados', { id });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });

  const save = useMutation({
    mutationFn: (extra: Record<string, unknown>) => {
      const spec = toSpec(f.getValues());
      return editing
        ? api.put<{ operationId: string }>(`${dockerBase(serverId)}/containers/${encodeURIComponent(containerId!)}`, { spec, ...extra })
        : api.post<{ operationId: string }>(`${dockerBase(serverId)}/containers`, { spec });
    },
    onMutate: () => toast.loading(editing ? 'Enviando recriação do contêiner…' : 'Enviando criação do contêiner…'),
    // A criação/recriação roda em segundo plano: o acompanhamento da operação conclui o mesmo aviso.
    onSuccess: (r, _v, id) => {
      draft.commit();
      onStarted(r.operationId, id);
    },
    onError: (e, _v, id) => {
      const v = violationsOf(e);
      if (v) {
        setViol(v);
        toast.error(e instanceof ApiError ? e.message : 'Revise os campos indicados', { id });
      } else toast.error(errorMessage(e), { id });
    },
  });

  const draft = useDraftGuard(f.formState.isDirty, save.isPending);
  const requestClose = () => draft.close(onClose);
  const submit = async () => {
    const spec = toSpec(f.getValues());
    const local = DockerSpec.validateContainerSpec(spec, ctx);
    setViol(local.violations);
    setWarnings(local.warnings);
    if (local.violations.length) return toast.error('Revise os campos indicados');
    if (!editing) return save.mutate({});
    const msg = 'O contêiner será recriado; haverá alguns segundos de indisponibilidade. Em caso de falha, a versão anterior é restaurada.';
    if (inspect.data?.protected) {
      const name = String(inspect.data.name ?? '').replace(/^\//, '');
      setProtectedReq({ title: `Salvar e recriar ${name}?`, name, message: `${msg} Este é um contêiner protegido da plataforma.`, confirmLabel: 'Salvar e recriar', onConfirm: (b) => save.mutateAsync(b) });
      return;
    }
    if (await confirm({ title: 'Salvar e recriar o contêiner?', message: msg, confirmLabel: 'Salvar e recriar' })) save.mutate({});
  };

  const netOptions = (nets.data ?? []).filter((n) => !n.protected || w.networks.includes(n.name));
  const formId = useId();
  return (
    <Modal
      open
      onClose={requestClose}
      title={editing ? `Editar contêiner${inspect.data ? ` — ${String(inspect.data.name ?? '').replace(/^\//, '')}` : ''}` : 'Adicionar contêiner'}
      width={860}
      footer={
        <>
          <Button variant="outline" onClick={requestClose}>
            Cancelar
          </Button>
          <Button variant="outline" loading={validate.isPending} onClick={() => validate.mutate()}>
            Validar
          </Button>
          <Button loading={save.isPending} type="submit" form={formId}>
            {editing ? 'Salvar e recriar' : 'Criar'}
          </Button>
        </>
      }
    >
      {editing && inspect.isLoading ? (
        <Skeleton height={20} count={8} />
      ) : (
        <form
          id={formId}
          className="stack-sm"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <ViolationList violations={viol} />
          {warnings.length > 0 && (
            <Banner tone="warning" title="Avisos">
              {warnings.map((x, i) => (
                <div key={i}>{x.message}</div>
              ))}
            </Banner>
          )}
          <Section title="Básico">
            <FormRow cols={2}>
              <Field label="Nome" required error={err('name')} htmlFor="cf-name">
                <TextInput id="cf-name" {...f.register('name')} disabled={editing} invalid={!!err('name')} />
              </Field>
              <Field label="Imagem" required error={err('image')} hint="Ex.: ghcr.io/empresa/app:1.2.3 (registries: docker.io, ghcr.io, quay.io)" htmlFor="cf-image">
                <TextInput id="cf-image" {...f.register('image')} invalid={!!err('image')} />
              </Field>
            </FormRow>
            <Controller control={f.control} name={'pull'} render={({ field }) => <Checkbox name={field.name} ref={field.ref} checked={!!field.value} onCheckedChange={(checked) => field.onChange(checked === true)} onBlur={field.onBlur} label="Baixar a imagem (pull) antes de criar" />} />
            <FormRow cols={3}>
              <Field label="Comando" error={err('command')} hint="Argumentos separados por espaço" htmlFor="cf-cmd">
                <TextInput id="cf-cmd" {...f.register('command')} />
              </Field>
              <Field label="Usuário" error={err('user')} htmlFor="cf-user">
                <TextInput id="cf-user" {...f.register('user')} placeholder="ex.: 1000:1000" />
              </Field>
              <Field label="Diretório de trabalho" error={err('workingDir')} htmlFor="cf-wd">
                <TextInput id="cf-wd" {...f.register('workingDir')} placeholder="/app" />
              </Field>
            </FormRow>
          </Section>

          <Section title={`Variáveis (${env.fields.length})`} open={!editing}>
            {env.fields.map((row, i) => (
              <FormRow key={row.id} className="grid items-end gap-2" style={{ gridTemplateColumns: '1fr 1.4fr auto' }}>
                <Field label={i === 0 ? 'Chave' : undefined} error={err(`env[${i}].key`)}>
                  <TextInput aria-label="Chave" {...f.register(`env.${i}.key`)} disabled={w.env[i]?.existing} invalid={!!err(`env[${i}].key`)} />
                </Field>
                <Field label={i === 0 ? 'Valor' : undefined} error={err(`env[${i}].value`)}>
                  {w.env[i]?.existing && w.env[i]?.keep ? (
                    <div className="row flex-nowrap">
                      <TextInput aria-label="Valor" value="••••" disabled />
                      <Button size="sm" variant="outline" onClick={() => f.setValue(`env.${i}.keep`, false)}>
                        Substituir
                      </Button>
                    </div>
                  ) : (
                    <TextInput aria-label="Valor" {...f.register(`env.${i}.value`)} />
                  )}
                </Field>
                <IconButton label="Remover variável" icon={<Icon name="delete" size={15} />} onClick={() => env.remove(i)} />
              </FormRow>
            ))}
            <div>
              <Button size="sm" variant="link" icon={<Icon name="add" size={14} />} onClick={() => env.append({ key: '', value: '', keep: false, existing: false })}>
                Adicionar variável
              </Button>
            </div>
          </Section>

          <Section title={`Portas (${ports.fields.length})`}>
            {ports.fields.map((row, i) => (
              <FormRow key={row.id} className="grid items-end gap-2" style={{ gridTemplateColumns: '1.4fr 1fr 1fr 0.8fr auto' }}>
                <Field label={i === 0 ? 'IP do host' : undefined} error={err(`ports[${i}].hostIp`)}>
                  <Select aria-label="IP do host" {...f.register(`ports.${i}.hostIp`)} options={[{ value: '127.0.0.1', label: '127.0.0.1 (local)' }, { value: '0.0.0.0', label: '0.0.0.0 — Expor publicamente' }]} />
                </Field>
                <Field label={i === 0 ? 'Porta do host' : undefined} error={err(`ports[${i}].hostPort`)}>
                  <TextInput aria-label="Porta do host" type="number" placeholder="1024–65535" {...f.register(`ports.${i}.hostPort`)} invalid={!!err(`ports[${i}].hostPort`)} />
                </Field>
                <Field label={i === 0 ? 'Porta do container' : undefined} required={i === 0} error={err(`ports[${i}].containerPort`)}>
                  <TextInput aria-label="Porta do contêiner" type="number" {...f.register(`ports.${i}.containerPort`)} invalid={!!err(`ports[${i}].containerPort`)} />
                </Field>
                <Field label={i === 0 ? 'Protocolo' : undefined}>
                  <Select aria-label="Protocolo" {...f.register(`ports.${i}.protocol`)} options={[{ value: 'tcp', label: 'tcp' }, { value: 'udp', label: 'udp' }]} />
                </Field>
                <IconButton label="Remover porta" icon={<Icon name="delete" size={15} />} onClick={() => ports.remove(i)} />
              </FormRow>
            ))}
            {w.ports.some((p) => p.hostIp === '0.0.0.0') && <Banner tone="warning">Portas em 0.0.0.0 ficam acessíveis publicamente (fora do proxy).</Banner>}
            <div>
              <Button size="sm" variant="link" icon={<Icon name="add" size={14} />} onClick={() => ports.append({ hostIp: '127.0.0.1', hostPort: '', containerPort: '', protocol: 'tcp' })}>
                Adicionar porta
              </Button>
            </div>
          </Section>

          <Section title={`Armazenamento (${mounts.fields.length})`}>
            {mounts.fields.map((row, i) => (
              <FormRow key={row.id} className="grid items-end gap-2" style={{ gridTemplateColumns: '0.8fr 1.4fr 1.2fr auto auto' }}>
                <Field label={i === 0 ? 'Tipo' : undefined} error={err(`mounts[${i}].type`)}>
                  <Select aria-label="Tipo" {...f.register(`mounts.${i}.type`)} options={[{ value: 'volume', label: 'Volume' }, { value: 'bind', label: 'Bind (pasta do host)' }, { value: 'tmpfs', label: 'tmpfs' }]} />
                </Field>
                <Field label={i === 0 ? 'Origem' : undefined} error={err(`mounts[${i}].source`)}>
                  <TextInput aria-label="Origem" disabled={w.mounts[i]?.type === 'tmpfs'} placeholder={w.mounts[i]?.type === 'bind' ? '/srv/orvya/apps/...' : 'nome_do_volume'} {...f.register(`mounts.${i}.source`)} invalid={!!err(`mounts[${i}].source`)} />
                </Field>
                <Field label={i === 0 ? 'Destino' : undefined} required={i === 0} error={err(`mounts[${i}].target`)}>
                  <TextInput aria-label="Destino" placeholder="/data" {...f.register(`mounts.${i}.target`)} invalid={!!err(`mounts[${i}].target`)} />
                </Field>
                <Controller control={f.control} name={`mounts.${i}.readOnly`} render={({ field }) => <Checkbox name={field.name} ref={field.ref} checked={!!field.value} onCheckedChange={(checked) => field.onChange(checked === true)} onBlur={field.onBlur} label="Somente leitura" />} />
                <IconButton label="Remover montagem" icon={<Icon name="delete" size={15} />} onClick={() => mounts.remove(i)} />
              </FormRow>
            ))}
            <p className="muted small">Bind mounts só são aceitos dentro de /srv/orvya/apps/.</p>
            <div>
              <Button size="sm" variant="link" icon={<Icon name="add" size={14} />} onClick={() => mounts.append({ type: 'volume', source: '', target: '', readOnly: false })}>
                Adicionar montagem
              </Button>
            </div>
          </Section>

          <Section title="Redes" open={false}>
            {nets.isLoading ? (
              <Skeleton height={16} count={2} />
            ) : !netOptions.length ? (
              <p className="muted small">Nenhuma rede disponível (crie uma na aba Redes). Sem rede, o contêiner usa a rede bridge padrão.</p>
            ) : (
              <div className="row">
                {netOptions.map((n) => (
                  <Checkbox
                    key={n.name}
                    checked={w.networks.includes(n.name)}
                    onCheckedChange={(checked) => f.setValue('networks', (checked === true) ? [...w.networks, n.name] : w.networks.filter((x) => x !== n.name))}
                    label={n.name}
                  />
                ))}
              </div>
            )}
            {viol.filter((v) => v.path.startsWith('networks')).map((v, i) => (
              <span key={i} className={cn(toneClass.bad, 'small')}>
                {v.message}
              </span>
            ))}
          </Section>

          <Section title={`Labels (${labels.fields.length})`} open={false}>
            {labels.fields.map((row, i) => (
              <FormRow key={row.id} className="grid items-end gap-2" style={{ gridTemplateColumns: '1fr 1fr auto' }}>
                <TextInput aria-label="Chave da label" placeholder="traefik.enable" {...f.register(`labels.${i}.key`)} invalid={!!err(`labels.${w.labels[i]?.key}`)} />
                <TextInput aria-label="Valor da label" {...f.register(`labels.${i}.value`)} />
                <IconButton label="Remover label" icon={<Icon name="delete" size={15} />} onClick={() => labels.remove(i)} />
              </FormRow>
            ))}
            <div>
              <Button size="sm" variant="link" icon={<Icon name="add" size={14} />} onClick={() => labels.append({ key: '', value: '' })}>
                Adicionar label
              </Button>
            </div>
          </Section>

          <Section title="Política de reinício e recursos">
            <FormRow cols={2}>
              <Field label="Política de reinício" error={err('restartPolicy.name')} htmlFor="cf-restart">
                <Select
                  id="cf-restart"
                  {...f.register('restart')}
                  options={[
                    { value: 'no', label: 'Não reiniciar (no)' },
                    { value: 'on-failure', label: 'Em caso de falha (on-failure)' },
                    { value: 'unless-stopped', label: 'Sempre, exceto se parado (unless-stopped)' },
                    { value: 'always', label: 'Sempre (always)' },
                  ]}
                />
              </Field>
              {w.restart === 'on-failure' && (
                <Field label="Máximo de tentativas" htmlFor="cf-retry">
                  <TextInput id="cf-retry" type="number" {...f.register('maxRetry')} />
                </Field>
              )}
            </FormRow>
            <FormRow cols={3}>
              <Field label="Memória (MB)" error={err('resources.memory')} hint="Padrão 1024 MB; máx. 80% da RAM" htmlFor="cf-mem">
                <TextInput id="cf-mem" type="number" {...f.register('memoryMb')} invalid={!!err('resources.memory')} />
              </Field>
              <Field label="CPUs" error={err('resources.cpus')} hint="Ex.: 0,5" htmlFor="cf-cpus">
                <TextInput id="cf-cpus" {...f.register('cpus')} invalid={!!err('resources.cpus')} />
              </Field>
              <Field label="Limite de PIDs" error={err('resources.pidsLimit')} hint="Padrão 512 (máx. 4096)" htmlFor="cf-pids">
                <TextInput id="cf-pids" type="number" {...f.register('pidsLimit')} invalid={!!err('resources.pidsLimit')} />
              </Field>
            </FormRow>
          </Section>

          <Section title="Healthcheck (opcional)" open={false}>
            <Controller control={f.control} name={'hcEnabled'} render={({ field }) => <Checkbox name={field.name} ref={field.ref} checked={!!field.value} onCheckedChange={(checked) => field.onChange(checked === true)} onBlur={field.onBlur} label="Ativar healthcheck" />} />
            {w.hcEnabled && (
              <>
                <Field label="Comando de teste" error={err('healthcheck.test')} hint="Executado com CMD-SHELL dentro do contêiner" htmlFor="cf-hc">
                  <TextInput id="cf-hc" {...f.register('hcTest')} placeholder="wget -qO- http://localhost:8080/health || exit 1" />
                </Field>
                <FormRow cols={3}>
                  <Field label="Intervalo (s)" htmlFor="cf-hci">
                    <TextInput id="cf-hci" type="number" {...f.register('hcInterval')} />
                  </Field>
                  <Field label="Timeout (s)" htmlFor="cf-hct">
                    <TextInput id="cf-hct" type="number" {...f.register('hcTimeout')} />
                  </Field>
                  <Field label="Tentativas" htmlFor="cf-hcr">
                    <TextInput id="cf-hcr" type="number" {...f.register('hcRetries')} />
                  </Field>
                </FormRow>
              </>
            )}
          </Section>
        </form>
      )}
      <ProtectedConfirmModal req={protectedReq} onClose={() => setProtectedReq(null)} />
    </Modal>
  );
}
