import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import type { AgentConfig } from './config';
import { computeStats, DockerClient, demux, engineError, redactEnv, splitTs } from './docker';
import { E } from './errors';
import { run } from './exec';
import type { JobContext, JobRegistry } from './jobs';
import { checkImage, composeResourceName, containerView, hasPlatformLabels, isProtectedNetwork, isProtectedVolume, NAME_RE, parseImage, PROJECT_RE, PROTECTED_PROJECTS, toEngineCreate, validateCompose, validateContainerSpec, type ContainerSpec, type SpecContext, type Violation } from './spec';

export interface Actor {
  actor: string;
  operationId: string;
}

const cname = (c: any) => String(c?.Names?.[0] ?? c?.Name ?? '').replace(/^\//, '');

/** Operações Docker do agente (doc 06 §C.4/§C.5) com proteção de recursos e validação de spec. */
export class DockerOps {
  private statsCache = new Map<string, { at: number; stats: ReturnType<typeof computeStats> }>();
  private refreshing: Promise<void> | null = null;

  constructor(
    readonly docker: DockerClient,
    private readonly cfg: AgentConfig,
    private readonly jobs: JobRegistry,
    private readonly host: { memBytes: number; cpuCount: number } = { memBytes: os.totalmem(), cpuCount: os.cpus().length },
  ) {}

  get stacksDir() {
    return join(this.cfg.stateDir, 'stacks');
  }

  specContext(protectedProject = false): SpecContext {
    return {
      hostMemBytes: this.host.memBytes,
      cpuCount: this.host.cpuCount,
      bindMountAllowlist: this.cfg.bindMountAllowlist,
      protectedVolumes: this.cfg.protectedVolumes,
      protectedNetworks: this.cfg.protectedNetworks,
      allowedRegistries: this.cfg.allowedRegistries,
      allowedImagePatterns: this.cfg.allowedImagePatterns,
      allowedCapAdd: this.cfg.allowedCapAdd,
      protectedProject,
      realpath: (p) => realpathSync(p),
    };
  }

  // ---------------------------------------------------------------- proteção
  classify(labels: Record<string, string> | null | undefined, name: string) {
    const l = labels ?? {};
    const project = l['com.docker.compose.project'] ?? null;
    return {
      project,
      protected: hasPlatformLabels(l, this.cfg.protectedProjects),
      proxy: l['orvya.role'] === 'docker-proxy',
      role: l['orvya.role'] ?? null,
      managed: l['orvya.managed'] === 'true',
      name,
    };
  }

  private protectedProject(project: string) {
    return PROTECTED_PROJECTS.includes(project) || this.cfg.protectedProjects.includes(project);
  }

  private protectedVolume(v: { Name?: string; Labels?: Record<string, string> | null }) {
    return isProtectedVolume(String(v.Name ?? ''), this.cfg.protectedVolumes) || hasPlatformLabels(v.Labels, this.cfg.protectedProjects);
  }

  private protectedNetwork(n: { Name?: string; Labels?: Record<string, string> | null }) {
    return isProtectedNetwork(String(n.Name ?? ''), this.cfg.protectedNetworks) || hasPlatformLabels(n.Labels, this.cfg.protectedProjects);
  }

  /** O Engine aceita rede por ID ou prefixo: a decisão usa o nome e as labels que ele devolve, não o texto recebido. */
  private async engineResource(path: string): Promise<any | null> {
    const res = await this.docker.request('GET', path);
    if (res.status === 404) return null;
    const text = await res.text();
    if (!res.ok) throw engineError(res.status, text);
    return JSON.parse(text);
  }

  private async assertResources(networks: [string, string][], volumes: [string, string][]) {
    const out: Violation[] = [];
    for (const [path, name] of networks) {
      if (name === 'none' || name === 'bridge') continue;
      const n = await this.engineResource(`/networks/${encodeURIComponent(name)}`);
      if (n && n.Name !== 'bridge' && this.protectedNetwork(n)) out.push({ path, rule: 'NETWORK_PROTECTED', message: `A rede ${n.Name} é exclusiva da plataforma.` });
    }
    for (const [path, name] of volumes) {
      const vol = await this.engineResource(`/volumes/${encodeURIComponent(name)}`);
      if (vol && this.protectedVolume(vol)) out.push({ path, rule: 'VOLUME_PROTECTED', message: `O volume ${vol.Name} é exclusivo da plataforma.` });
    }
    if (out.length) throw E.spec(out);
  }

  /** Confirmação reforçada: `confirm` = nome do recurso e `acknowledgeProtected: true`. */
  requireConfirm(kind: string, name: string, body: any) {
    if (body?.confirm !== name || body?.acknowledgeProtected !== true)
      throw E.confirm(`Recurso protegido: digite o nome "${name}" e confirme o aceite para ${kind}.`, { confirmName: name });
  }

  async inspectRaw(id: string) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(id)) throw E.notFound('Container não encontrado.');
    return this.docker.json('GET', `/containers/${encodeURIComponent(id)}/json`);
  }

  // ---------------------------------------------------------------- containers
  async listContainers(all = true) {
    const list = await this.docker.json<any[]>('GET', '/containers/json', { query: { all: all ? 1 : 0 } });
    await this.refreshStats(list.filter((c) => c.State === 'running').map((c) => c.Id));
    return list.map((c) => {
      const name = cname(c);
      const cls = this.classify(c.Labels, name);
      const st = this.statsCache.get(c.Id)?.stats;
      return {
        id: c.Id,
        shortId: String(c.Id).slice(0, 12),
        name,
        image: c.Image,
        imageId: c.ImageID,
        state: c.State,
        status: c.Status,
        created: new Date(c.Created * 1000).toISOString(),
        project: cls.project,
        service: c.Labels?.['com.docker.compose.service'] ?? null,
        protected: cls.protected,
        role: cls.role,
        managed: cls.managed,
        ports: (c.Ports ?? []).map((p: any) => ({ ip: p.IP ?? null, publicPort: p.PublicPort ?? null, privatePort: p.PrivatePort, type: p.Type })),
        networks: Object.keys(c.NetworkSettings?.Networks ?? {}),
        mounts: (c.Mounts ?? []).map((m: any) => ({ type: m.Type, name: m.Name ?? null, source: m.Source, destination: m.Destination })),
        cpuPct: st?.cpuPct ?? null,
        memUsage: st?.memUsage ?? null,
        memLimit: st?.memLimit ?? null,
      };
    });
  }

  /** Atualiza o cache de stats (5 s) com concorrência 8; espera no máx. 3 s. */
  private async refreshStats(ids: string[]) {
    const now = Date.now();
    const stale = ids.filter((id) => (this.statsCache.get(id)?.at ?? 0) < now - 5000);
    if (!stale.length) return;
    if (!this.refreshing) {
      this.refreshing = (async () => {
        const queue = [...stale];
        await Promise.all(
          Array.from({ length: Math.min(8, queue.length) }, async () => {
            for (let id = queue.shift(); id; id = queue.shift()) {
              try {
                const s = await this.docker.json('GET', `/containers/${id}/stats`, { query: { stream: 'false' }, timeoutMs: 10_000 });
                this.statsCache.set(id, { at: Date.now(), stats: computeStats(s) });
              } catch {
                /* container parou */
              }
            }
          }),
        );
      })().finally(() => (this.refreshing = null));
    }
    await Promise.race([this.refreshing, new Promise((r) => setTimeout(r, 3000))]);
  }

  async containerStats(id: string) {
    const c = await this.inspectRaw(id);
    if (!c.State?.Running) return { ...computeStats({}), running: false };
    const s = await this.docker.json('GET', `/containers/${c.Id}/stats`, { query: { stream: 'false' }, timeoutMs: 10_000 });
    const st = computeStats(s);
    this.statsCache.set(c.Id, { at: Date.now(), stats: st });
    return { ...st, running: true };
  }

  async allStats() {
    const list = await this.docker.json<any[]>('GET', '/containers/json', { query: { all: 0 } });
    await this.refreshStats(list.map((c) => c.Id));
    return list.map((c) => ({ id: c.Id, name: cname(c), ...(this.statsCache.get(c.Id)?.stats ?? computeStats({})) }));
  }

  async inspect(id: string, maskAll = false) {
    const c = await this.inspectRaw(id);
    const name = cname(c);
    const cls = this.classify(c.Config?.Labels, name);
    if (c.Config) c.Config.Env = redactEnv(c.Config.Env, maskAll);
    return containerView({ ...c, protected: cls.protected, project: cls.project, role: cls.role, managed: cls.managed, name }, maskAll);
  }

  async containerAction(id: string, action: 'start' | 'stop' | 'restart', body: any) {
    const c = await this.inspectRaw(id);
    const name = cname(c);
    const cls = this.classify(c.Config?.Labels, name);
    if (action === 'stop') {
      if (cls.proxy) throw E.protected('O proxy do Docker não pode ser parado pelo painel.');
      if (cls.protected) this.requireConfirm('parar', name, body);
    }
    const res = await this.docker.request('POST', `/containers/${c.Id}/${action}`, { query: action === 'start' ? {} : { t: 10 }, timeoutMs: 60_000 });
    if (!res.ok && res.status !== 304) {
      throw engineError(res.status, await res.text());
    }
    const after = await this.inspectRaw(c.Id);
    return { ok: true, id: c.Id, name, state: after.State?.Status ?? null, protected: cls.protected };
  }

  async removeContainer(id: string, body: any) {
    const c = await this.inspectRaw(id);
    const name = cname(c);
    const cls = this.classify(c.Config?.Labels, name);
    if (cls.proxy) throw E.protected('O proxy do Docker não pode ser removido pelo painel.');
    if (cls.protected) throw E.protected('Containers protegidos da plataforma não podem ser removidos pelo painel.');
    if (c.State?.Running && body?.force !== true) throw E.conflict('CONTAINER_RUNNING', 'O container está em execução. Pare-o antes ou use a remoção forçada.');
    await this.docker.json('DELETE', `/containers/${c.Id}`, { query: { force: c.State?.Running ? 1 : 0, v: 'false' } });
    return { ok: true, id: c.Id, name };
  }

  /** Portas do host já publicadas por outros containers. */
  private async usedPorts(exceptId?: string) {
    const list = await this.docker.json<any[]>('GET', '/containers/json', { query: { all: 1 } });
    const used = new Set<string>();
    for (const c of list) {
      if (c.Id === exceptId) continue;
      for (const p of c.Ports ?? []) if (p.PublicPort) used.add(`${p.PublicPort}/${p.Type}`);
    }
    return used;
  }

  async validateSpec(spec: unknown) {
    return validateContainerSpec(spec, this.specContext(false));
  }

  private async assertSpec(spec: unknown, exceptId?: string) {
    const r = validateContainerSpec(spec, this.specContext(false));
    if (r.violations.length) throw E.spec(r.violations);
    const s = spec as ContainerSpec;
    await this.assertResources(
      (s.networks ?? []).map((n, i) => [`networks[${i}]`, n]),
      (s.mounts ?? []).flatMap((m, i) => (m.type === 'volume' && m.source ? [[`mounts[${i}].source`, m.source] as [string, string]] : [])),
    );
    const used = await this.usedPorts(exceptId);
    const clash = (s.ports ?? []).find((p) => p.hostPort && used.has(`${p.hostPort}/${p.protocol ?? 'tcp'}`));
    if (clash) throw E.conflict('PORT_IN_USE', `A porta ${clash.hostPort} do host já está em uso.`, { violations: [{ path: `ports[${(s.ports ?? []).indexOf(clash)}].hostPort`, rule: 'PORT_IN_USE', message: 'Porta já em uso.' }] });
    return { spec: s, warnings: r.warnings };
  }

  private async pull(image: string, log: (l: string) => void) {
    const p = parseImage(image);
    if (!p) throw E.invalid('Imagem inválida.');
    const from = image.split('@')[0].replace(/:[\w][\w.-]*$/, '');
    const res = await this.docker.request('POST', '/images/create', { query: { fromImage: from, tag: image.includes('@') ? image.split('@')[1] : p.tag }, timeoutMs: 10 * 60_000 });
    if (!res.ok) {
      throw engineError(res.status, await res.text());
    }
    const text = await res.text();
    let last = '';
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const j = JSON.parse(line);
        if (j.error) throw E.conflict('PULL_FAILED', String(j.error));
        const msg = [j.id, j.status].filter(Boolean).join(': ');
        if (msg && msg !== last && !j.progressDetail?.current) log(msg);
        last = msg;
      } catch (e) {
        if ((e as any)?.code === 'PULL_FAILED') throw e;
      }
    }
  }

  private async imageId(ref: string): Promise<string | null> {
    try {
      return (await this.docker.json('GET', `/images/${encodeURIComponent(ref)}/json`)).Id;
    } catch {
      return null;
    }
  }

  /**
   * Resolve cada rede pelo Engine no instante da criação e usa o ID completo: entre a checagem (assertSpec) e o
   * create há um pull, e o mesmo texto pode passar a resolver outra rede por prefixo de ID (REV-OPS-02).
   */
  private async pinNetworks(spec: ContainerSpec): Promise<ContainerSpec> {
    if (!spec.networks?.length) return spec;
    const networks: string[] = [];
    for (const [i, name] of spec.networks.entries()) {
      if (name === 'none' || name === 'bridge') { networks.push(name); continue; }
      const n = await this.engineResource(`/networks/${encodeURIComponent(name)}`);
      if (!n) throw E.spec([{ path: `networks[${i}]`, rule: 'NETWORK_NOT_FOUND', message: `A rede ${name} não existe.` }]);
      if (n.Name !== 'bridge' && this.protectedNetwork(n)) throw E.spec([{ path: `networks[${i}]`, rule: 'NETWORK_PROTECTED', message: `A rede ${n.Name} é exclusiva da plataforma.` }]);
      networks.push(String(n.Id));
    }
    return { ...spec, networks };
  }

  private async createAndStart(spec: ContainerSpec, labels: Record<string, string>, currentEnv: Record<string, string>, log: (l: string) => void) {
    spec = await this.pinNetworks(spec);
    const body = toEngineCreate(spec, labels, currentEnv);
    const created = await this.docker.json('POST', '/containers/create', { query: { name: spec.name }, body });
    log(`Container criado: ${String(created.Id).slice(0, 12)}`);
    for (const net of (spec.networks ?? []).slice(1)) await this.docker.json('POST', `/networks/${encodeURIComponent(net)}/connect`, { body: { Container: created.Id } });
    await this.docker.json('POST', `/containers/${created.Id}/start`);
    return created.Id as string;
  }

  /** Aguarda running e (se houver) healthcheck saudável. */
  private async waitHealthy(id: string, timeoutMs: number) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const c = await this.inspectRaw(id);
      const st = c.State ?? {};
      if (!st.Running && ['exited', 'dead'].includes(st.Status)) throw E.conflict('CONTAINER_FAILED', `O container terminou (código ${st.ExitCode}).`);
      if (st.Running && (!st.Health || st.Health.Status === 'healthy')) {
        if (!st.Health) {
          await new Promise((r) => setTimeout(r, Math.min(2000, timeoutMs)));
          const again = await this.inspectRaw(id);
          if (!again.State?.Running) throw E.conflict('CONTAINER_FAILED', `O container terminou (código ${again.State?.ExitCode}).`);
        }
        return;
      }
      if (st.Health?.Status === 'unhealthy') throw E.conflict('HEALTHCHECK_FAILED', 'O healthcheck falhou.');
      if (Date.now() > end) throw E.timeout('O container não ficou saudável a tempo.');
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  async logsText(id: string, tail = 50) {
    try {
      const r = await this.logs(id, { tail: String(tail) });
      return r.lines.map((l) => `[${l.stream}] ${l.message}`).join('\n');
    } catch {
      return '';
    }
  }

  async createContainer(spec: unknown, a: Actor) {
    const { spec: s, warnings } = await this.assertSpec(spec);
    const existing = await this.docker.request('GET', `/containers/${encodeURIComponent(s.name)}/json`);
    if (existing.ok) throw E.conflict('CONFLICT', `Já existe um container chamado ${s.name}.`);
    const job = this.jobs.start('container.create', s.name, a, async ({ log }) => {
      if (s.pull !== false || !(await this.imageId(s.image))) {
        log(`Baixando ${s.image}...`);
        await this.pull(s.image, log);
      }
      const id = await this.createAndStart(s, { 'orvya.managed': 'true', 'orvya.createdBy': a.actor }, {}, log);
      await this.waitHealthy(id, 60_000).catch(async (e) => {
        log(await this.logsText(id));
        throw e;
      });
      log('Container em execução.');
      return { id, name: s.name };
    });
    return { jobId: job.id, warnings };
  }

  /** Editar = recriar com rollback (doc 06 §C.4.1). */
  async recreateContainer(id: string, body: any, a: Actor, opts: { updateImage?: boolean } = {}) {
    const cur = await this.inspectRaw(id);
    const name = cname(cur);
    const cls = this.classify(cur.Config?.Labels, name);
    if (cls.proxy) throw E.protected('O proxy do Docker não pode ser recriado pelo painel.');
    // O ContainerSpec não representa aliases, ExtraHosts, CapDrop e outros: recriar quebraria a plataforma sem erro.
    if (cls.protected) throw E.protected('Containers protegidos da plataforma são atualizados apenas pelo script de deploy.');
    const curEnv: Record<string, string> = Object.fromEntries((cur.Config?.Env ?? []).map((e: string) => [e.split('=')[0], e.split('=').slice(1).join('=')]));
    let spec: ContainerSpec;
    let warnings: unknown[] = [];
    if (opts.updateImage) {
      spec = specFromInspect(cur);
      const lost = unsupportedConfig(cur);
      if (lost.length) warnings = [{ path: '', rule: 'CONFIG_NOT_PRESERVED', message: `A recriação não preserva: ${lost.join(', ')}.` }];
    } else {
      const r = await this.assertSpec({ ...body?.spec, name: body?.spec?.name ?? name }, cur.Id);
      spec = r.spec;
      warnings = r.warnings;
      if (spec.name !== name) throw E.invalid('O nome do container não pode ser alterado na edição.');
    }
    const kind = opts.updateImage ? 'container.update-image' : 'container.recreate';
    if (this.jobs.running(kind, name)) throw E.conflict('JOB_RUNNING', 'Já existe uma operação em andamento para este container.');
    const labels: Record<string, string> = Object.fromEntries(Object.entries<string>(cur.Config?.Labels ?? {}).filter(([k]) => /^(orvya\.|com\.docker\.compose\.)/.test(k)));
    labels['orvya.managed'] = labels['orvya.managed'] ?? 'true';
    const job = this.jobs.start(kind, name, a, async (c) => {
      for (const w of warnings as Violation[]) if (w.rule === 'CONFIG_NOT_PRESERVED') c.log(`Atenção: ${w.message}`);
      return this.doRecreate(cur, spec, labels, curEnv, c, opts);
    });
    return { jobId: job.id, warnings };
  }

  private async doRecreate(cur: any, spec: ContainerSpec, labels: Record<string, string>, curEnv: Record<string, string>, { log }: JobContext, opts: { updateImage?: boolean }) {
    const name = cname(cur);
    if (opts.updateImage || spec.pull) {
      const before = cur.Image;
      log(`Baixando ${spec.image}...`);
      await this.pull(spec.image, log);
      const after = await this.imageId(spec.image);
      if (opts.updateImage && after === before) {
        log('Já está na versão mais recente.');
        return { id: cur.Id, name, unchanged: true, message: 'Já está na versão mais recente.' };
      }
    }
    const wasRunning = !!cur.State?.Running;
    const oldName = `${name}__old_${Date.now()}`;
    log('Parando o container atual...');
    if (wasRunning) await this.docker.request('POST', `/containers/${cur.Id}/stop`, { query: { t: 10 }, timeoutMs: 60_000 });
    await this.docker.json('POST', `/containers/${cur.Id}/rename`, { query: { name: oldName } });
    let newId: string | null = null;
    try {
      newId = await this.createAndStart(spec, labels, curEnv, log);
      log('Aguardando o container ficar saudável (até 60 s)...');
      await this.waitHealthy(newId, 60_000);
      await this.docker.json('DELETE', `/containers/${cur.Id}`, { query: { force: 1, v: 'false' } });
      log('Recriação concluída.');
      return { id: newId, name };
    } catch (e) {
      log(`Falha: ${(e as Error).message}. Restaurando a versão anterior...`);
      if (newId) {
        log('--- logs do novo container ---');
        log(await this.logsText(newId));
        await this.docker.request('DELETE', `/containers/${newId}`, { query: { force: 1, v: 'false' } });
      } else {
        await this.docker.request('DELETE', `/containers/${encodeURIComponent(name)}`, { query: { force: 1, v: 'false' } });
      }
      await this.docker.json('POST', `/containers/${cur.Id}/rename`, { query: { name } });
      if (wasRunning) await this.docker.request('POST', `/containers/${cur.Id}/start`);
      log('Rollback concluído: a versão anterior voltou a rodar.');
      throw e;
    }
  }

  async logs(id: string, q: Record<string, string | undefined>) {
    const c = await this.inspectRaw(id);
    const tail = Math.min(5000, Math.max(1, Number(q.tail ?? 200) || 200));
    const res = await this.docker.request('GET', `/containers/${c.Id}/logs`, {
      query: {
        stdout: q.stdout === 'false' ? 0 : 1,
        stderr: q.stderr === 'false' ? 0 : 1,
        timestamps: 1,
        tail,
        since: q.since ? Math.floor(Date.parse(q.since) / 1000) || undefined : undefined,
        until: q.until ? Math.floor(Date.parse(q.until) / 1000) || undefined : undefined,
      },
    });
    if (!res.ok) {
      throw engineError(res.status, await res.text());
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > this.cfg.limits.maxLogBytesPerRequest) throw E.tooLarge('Logs maiores que o limite; reduza o período.');
    const needle = (q.q ?? '').slice(0, 200).toLowerCase();
    const lines: { ts: string | null; stream: string; message: string }[] = [];
    for (const frame of demux(buf, !!c.Config?.Tty)) {
      for (const raw of frame.text.split('\n')) {
        if (!raw) continue;
        const { ts, message } = splitTs(raw);
        if (needle && !message.toLowerCase().includes(needle)) continue;
        lines.push({ ts, stream: frame.stream, message });
      }
    }
    return { lines, tty: !!c.Config?.Tty };
  }

  // ---------------------------------------------------------------- imagens
  async listImages() {
    const [imgs, containers] = await Promise.all([this.docker.json<any[]>('GET', '/images/json'), this.docker.json<any[]>('GET', '/containers/json', { query: { all: 1 } })]);
    return imgs.map((i) => {
      const users = containers.filter((c) => c.ImageID === i.Id).map(cname);
      return { id: i.Id, shortId: String(i.Id).replace('sha256:', '').slice(0, 12), tags: i.RepoTags ?? [], size: i.Size, created: new Date(i.Created * 1000).toISOString(), usedBy: users, dangling: !(i.RepoTags ?? []).some((t: string) => t !== '<none>:<none>') };
    });
  }

  pullImage(image: string, tag: string | undefined, a: Actor) {
    const ref = tag ? `${image}:${tag}` : image;
    const out: { path: string; rule: string; message: string }[] = [];
    checkImage('image', ref, this.specContext(), out);
    if (out.length) throw E.spec(out);
    const job = this.jobs.start('image.pull', ref, a, async ({ log }) => {
      await this.pull(ref, log);
      log(`Imagem ${ref} atualizada.`);
      return { image: ref, id: await this.imageId(ref) };
    });
    return { jobId: job.id };
  }

  async removeImage(id: string) {
    if (!/^(sha256:)?[a-zA-Z0-9][a-zA-Z0-9_.:/@-]{0,200}$/.test(id)) throw E.notFound('Imagem não encontrada.');
    const img = await this.docker.json('GET', `/images/${encodeURIComponent(id)}/json`);
    const containers = await this.docker.json<any[]>('GET', '/containers/json', { query: { all: 1 } });
    const users = containers.filter((c) => c.ImageID === img.Id);
    if (users.length) throw E.conflict('IMAGE_IN_USE', 'A imagem está em uso por um container.', { usedBy: users.map(cname) });
    await this.docker.json('DELETE', `/images/${encodeURIComponent(img.Id)}`);
    return { ok: true, id: img.Id };
  }

  /**
   * `unused` sem filtro apagaria toda imagem sem container, inclusive `orvya/*:rollback-*` (rollback do
   * redeploy.sh) e as versões antigas da API que os manifestos de backup usam como cliente do pg_restore.
   * O prune do Engine não filtra por referência; imagens `orvya/` saem só pela remoção individual.
   */
  private async pruneImageSet(mode: 'dangling' | 'unused'): Promise<{ ImagesDeleted: unknown[]; SpaceReclaimed: number }> {
    if (mode === 'dangling') return this.docker.json('POST', '/images/prune', { query: { filters: JSON.stringify({ dangling: ['true'] }) }, timeoutMs: 10 * 60_000 });
    const [imgs, containers] = await Promise.all([this.docker.json<any[]>('GET', '/images/json'), this.docker.json<any[]>('GET', '/containers/json', { query: { all: 1 } })]);
    const used = new Set(containers.map((c) => c.ImageID));
    const deleted: unknown[] = [];
    let space = 0;
    for (const img of imgs) {
      if (used.has(img.Id) || (img.RepoTags ?? []).some((t: string) => t.startsWith('orvya/'))) continue;
      try {
        const r = await this.docker.json<unknown[]>('DELETE', `/images/${encodeURIComponent(img.Id)}`, { timeoutMs: 5 * 60_000 });
        deleted.push(...(r ?? []));
        space += Number(img.Size) || 0;
      } catch {
        // Em uso por imagem filha ou removida em paralelo: segue para as demais.
      }
    }
    return { ImagesDeleted: deleted, SpaceReclaimed: space };
  }

  pruneImages(mode: 'dangling' | 'unused', a: Actor) {
    const job = this.jobs.start('image.prune', mode, a, async ({ log }) => {
      const r = await this.pruneImageSet(mode);
      log(`Imagens removidas: ${(r.ImagesDeleted ?? []).length}; espaço liberado: ${r.SpaceReclaimed ?? 0} bytes.`);
      return r;
    });
    return { jobId: job.id };
  }

  /** "Limpar cache Docker" (doc 06 §B.6): containers parados não protegidos, imagens e redes não usadas. */
  dockerPrune(opts: { images?: 'dangling' | 'unused'; containers?: boolean; networks?: boolean }, a: Actor) {
    if (this.jobs.running('docker.prune')) throw E.conflict('JOB_RUNNING', 'Já existe uma limpeza em andamento.');
    const job = this.jobs.start('docker.prune', 'docker', a, async ({ log }) => {
      let space = 0;
      if (opts.containers !== false) {
        const r = await this.docker.json('POST', '/containers/prune', { query: { filters: JSON.stringify({ 'label!': ['orvya.protected=true'] }) }, timeoutMs: 5 * 60_000 });
        log(`Containers parados removidos: ${(r.ContainersDeleted ?? []).length}`);
        space += r.SpaceReclaimed ?? 0;
      }
      if (opts.images) {
        const r = await this.pruneImageSet(opts.images);
        log(`Imagens removidas: ${(r.ImagesDeleted ?? []).length}`);
        space += r.SpaceReclaimed ?? 0;
      }
      if (opts.networks !== false) {
        const r = await this.docker.json('POST', '/networks/prune', { timeoutMs: 60_000 });
        log(`Redes removidas: ${(r.NetworksDeleted ?? []).length}`);
      }
      log(`Espaço liberado: ${(space / 1024 / 1024).toFixed(1)} MB (build cache não é limpo).`);
      return { spaceReclaimed: space };
    });
    return { jobId: job.id };
  }

  // ---------------------------------------------------------------- volumes
  private async df(): Promise<any | null> {
    try {
      return await this.docker.json('GET', '/system/df', { timeoutMs: 15_000 });
    } catch {
      return null; // SYSTEM bloqueado no proxy
    }
  }

  async listVolumes() {
    const [vols, containers, df] = await Promise.all([this.docker.json('GET', '/volumes'), this.docker.json<any[]>('GET', '/containers/json', { query: { all: 1 } }), this.df()]);
    const sizes = new Map<string, number>((df?.Volumes ?? []).map((v: any) => [v.Name, v.UsageData?.Size ?? -1]));
    return (vols.Volumes ?? []).map((v: any) => ({
      name: v.Name,
      driver: v.Driver,
      project: v.Labels?.['com.docker.compose.project'] ?? null,
      labels: v.Labels ?? {},
      created: v.CreatedAt ?? null,
      size: sizes.has(v.Name) && sizes.get(v.Name)! >= 0 ? sizes.get(v.Name) : null,
      usedBy: containers.filter((c) => (c.Mounts ?? []).some((m: any) => m.Type === 'volume' && m.Name === v.Name)).map(cname),
      protected: this.protectedVolume(v),
    }));
  }

  async createVolume(body: any) {
    const name = String(body?.name ?? '');
    if (!NAME_RE.test(name)) throw E.spec([{ path: 'name', rule: 'NAME_INVALID', message: 'Nome de volume inválido.' }]);
    const labels = body?.labels ?? {};
    if (Object.keys(labels).some((k) => /^(orvya\.|com\.docker\.compose\.)/.test(k))) throw E.spec([{ path: 'labels', rule: 'LABEL_RESERVED', message: 'Labels reservadas.' }]);
    if (isProtectedVolume(name, this.cfg.protectedVolumes)) throw E.protected('Nome reservado para volumes da plataforma.', 'VOLUME_PROTECTED');
    return this.docker.json('POST', '/volumes/create', { body: { Name: name, Driver: 'local', Labels: { ...labels, 'orvya.managed': 'true' } } });
  }

  async removeVolume(name: string) {
    if (!NAME_RE.test(name) && !/^[a-f0-9]{64}$/.test(name)) throw E.notFound('Volume não encontrado.');
    const v = await this.docker.json('GET', `/volumes/${encodeURIComponent(name)}`);
    if (this.protectedVolume(v)) throw E.protected('Volumes da plataforma não podem ser removidos.', 'VOLUME_PROTECTED');
    const containers = await this.docker.json<any[]>('GET', '/containers/json', { query: { all: 1 } });
    const users = containers.filter((c) => (c.Mounts ?? []).some((m: any) => m.Type === 'volume' && m.Name === v.Name));
    if (users.length) throw E.conflict('VOLUME_IN_USE', 'O volume está em uso.', { usedBy: users.map(cname) });
    await this.docker.json('DELETE', `/volumes/${encodeURIComponent(v.Name)}`);
    return { ok: true, name: v.Name };
  }

  // ---------------------------------------------------------------- redes
  async listNetworks() {
    const nets = await this.docker.json<any[]>('GET', '/networks');
    const containers = await this.docker.json<any[]>('GET', '/containers/json', { query: { all: 1 } });
    return nets.map((n) => ({
      id: n.Id,
      name: n.Name,
      driver: n.Driver,
      scope: n.Scope,
      internal: !!n.Internal,
      attachable: !!n.Attachable,
      subnet: n.IPAM?.Config?.[0]?.Subnet ?? null,
      project: n.Labels?.['com.docker.compose.project'] ?? null,
      containers: containers.filter((c) => Object.keys(c.NetworkSettings?.Networks ?? {}).includes(n.Name)).map(cname),
      protected: this.protectedNetwork(n),
      created: n.Created ?? null,
    }));
  }

  async createNetwork(body: any) {
    const name = String(body?.name ?? '');
    const viol: { path: string; rule: string; message: string }[] = [];
    if (!NAME_RE.test(name)) viol.push({ path: 'name', rule: 'NAME_INVALID', message: 'Nome de rede inválido.' });
    if (body?.driver && body.driver !== 'bridge') viol.push({ path: 'driver', rule: 'NETWORK_DRIVER_FORBIDDEN', message: 'Somente redes bridge.' });
    if (body?.subnet && !/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(body.subnet)) viol.push({ path: 'subnet', rule: 'SUBNET_INVALID', message: 'Subnet inválida (CIDR).' });
    if (viol.length) throw E.spec(viol);
    if (isProtectedNetwork(name, this.cfg.protectedNetworks)) throw E.protected('Nome reservado para redes da plataforma.');
    return this.docker.json('POST', '/networks/create', {
      body: { Name: name, Driver: 'bridge', Internal: !!body?.internal, Attachable: !!body?.attachable, Labels: { 'orvya.managed': 'true' }, IPAM: body?.subnet ? { Config: [{ Subnet: body.subnet }] } : undefined },
    });
  }

  async removeNetwork(id: string) {
    if (!NAME_RE.test(id) && !/^[a-f0-9]{12,64}$/.test(id)) throw E.notFound('Rede não encontrada.');
    const n = await this.docker.json('GET', `/networks/${encodeURIComponent(id)}`);
    if (this.protectedNetwork(n)) throw E.protected('Redes da plataforma não podem ser removidas.');
    if (Object.keys(n.Containers ?? {}).length) throw E.conflict('NETWORK_IN_USE', 'A rede possui containers conectados.');
    await this.docker.json('DELETE', `/networks/${encodeURIComponent(n.Id)}`);
    return { ok: true, id: n.Id, name: n.Name };
  }

  // ---------------------------------------------------------------- stacks
  stackFile(project: string) {
    return join(this.stacksDir, project, 'compose.json');
  }

  async listStacks() {
    const containers = await this.docker.json<any[]>('GET', '/containers/json', { query: { all: 1 } });
    const map = new Map<string, { project: string; containers: number; running: number; services: Set<string> }>();
    for (const c of containers) {
      const p = c.Labels?.['com.docker.compose.project'];
      if (!p) continue;
      const e = map.get(p) ?? { project: p, containers: 0, running: 0, services: new Set<string>() };
      e.containers++;
      if (c.State === 'running') e.running++;
      if (c.Labels?.['com.docker.compose.service']) e.services.add(c.Labels['com.docker.compose.service']);
      map.set(p, e);
    }
    try {
      for (const d of readdirSync(this.stacksDir)) if (PROJECT_RE.test(d) && !map.has(d) && existsSync(this.stackFile(d))) map.set(d, { project: d, containers: 0, running: 0, services: new Set() });
    } catch {
      /* sem diretório */
    }
    return [...map.values()].map((s) => ({
      project: s.project,
      containers: s.containers,
      running: s.running,
      services: [...s.services],
      managed: existsSync(this.stackFile(s.project)),
      protected: this.protectedProject(s.project),
    }));
  }

  async getStack(project: string) {
    if (!PROJECT_RE.test(project)) throw E.notFound('Stack não encontrada.');
    const all = await this.listContainers(true);
    const containers = all.filter((c) => c.project === project);
    const file = this.stackFile(project);
    const managed = existsSync(file);
    if (!containers.length && !managed) throw E.notFound('Stack não encontrada.');
    return {
      project,
      managed,
      protected: this.protectedProject(project),
      compose: managed ? JSON.parse(readFileSync(file, 'utf8')) : null,
      deployedAt: managed ? statSync(file).mtime.toISOString() : null,
      containers,
    };
  }

  validateStack(project: string, compose: unknown) {
    const r = validateCompose(project, compose, this.specContext(this.protectedProject(project)));
    if (Buffer.byteLength(JSON.stringify(compose ?? {})) > 256 * 1024) r.violations.push({ path: '', rule: 'TOO_LARGE', message: 'Arquivo maior que 256 KB.' });
    return r;
  }

  private composeEnv() {
    return {
      PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
      DOCKER_HOST: this.cfg.dockerProxyUrl.replace(/^http:/, 'tcp:'),
      HOME: this.cfg.stateDir,
      DOCKER_CONFIG: join(this.cfg.stateDir, '.docker'),
      COMPOSE_PROJECT_NAME: '',
    };
  }

  async deployStack(project: string, compose: unknown, a: Actor) {
    if (!PROJECT_RE.test(project)) throw E.spec([{ path: 'project', rule: 'PROJECT_INVALID', message: 'Nome de projeto inválido.' }]);
    if (this.protectedProject(project)) throw E.protected('O projeto da plataforma é atualizado apenas pelo script de deploy.');
    const r = this.validateStack(project, compose);
    if (r.violations.length) throw E.spec(r.violations);
    const refs = (kind: 'networks' | 'volumes') => Object.entries<any>(r.normalized?.[kind] ?? {}).map(([name, def]) => [`${kind}.${name}`, composeResourceName(project, name, def)] as [string, string]);
    await this.assertResources(refs('networks'), refs('volumes'));
    if (this.jobs.running('stack.deploy', project) || this.jobs.running('stack.down', project)) throw E.conflict('JOB_RUNNING', 'Já existe uma operação em andamento para esta stack.');
    const dir = join(this.stacksDir, project);
    const job = this.jobs.start('stack.deploy', project, a, async ({ log, job }) => {
      mkdirSync(dir, { recursive: true, mode: 0o750 });
      const file = this.stackFile(project);
      if (existsSync(file)) renameSync(file, join(dir, 'compose.prev.json'));
      writeFileSync(file, JSON.stringify(r.normalized, null, 2), { mode: 0o640 });
      log(`Arquivo gravado em ${file}`);
      const res = await run(this.cfg.bins.docker, ['compose', '-p', project, '-f', file, 'up', '-d', '--remove-orphans', '--pull', 'missing', '--quiet-pull'], { env: this.composeEnv(), cwd: dir, timeoutMs: 10 * 60_000, onLine: log });
      job.exitCode = res.code;
      if (res.code !== 0) throw E.conflict('DEPLOY_FAILED', `docker compose terminou com código ${res.code}.`);
      log('Stack implantada.');
      return { project };
    });
    return { jobId: job.id, warnings: r.warnings };
  }

  downStack(project: string, a: Actor) {
    if (!PROJECT_RE.test(project)) throw E.notFound('Stack não encontrada.');
    if (this.protectedProject(project)) throw E.protected('O projeto da plataforma não pode ser derrubado pelo painel.');
    const file = this.stackFile(project);
    if (!existsSync(file)) throw E.notAllowed('Stacks externas são somente leitura; somente stacks gerenciadas pelo painel podem ser derrubadas.');
    const job = this.jobs.start('stack.down', project, a, async ({ log, job }) => {
      // nunca -v: volumes são preservados
      const res = await run(this.cfg.bins.docker, ['compose', '-p', project, '-f', file, 'down', '--remove-orphans'], { env: this.composeEnv(), cwd: join(this.stacksDir, project), timeoutMs: 5 * 60_000, onLine: log });
      job.exitCode = res.code;
      if (res.code !== 0) throw E.conflict('DOWN_FAILED', `docker compose terminou com código ${res.code}.`);
      log('Stack derrubada (volumes preservados).');
      return { project };
    });
    return { jobId: job.id };
  }

  async info() {
    const [info, version, df] = await Promise.all([this.docker.json('GET', '/info'), this.docker.json('GET', '/version'), this.df()]);
    return {
      version: version.Version,
      apiVersion: version.ApiVersion,
      containers: info.Containers,
      containersRunning: info.ContainersRunning,
      containersStopped: info.ContainersStopped,
      images: info.Images,
      storageDriver: info.Driver,
      dockerRootDir: info.DockerRootDir,
      memTotal: info.MemTotal,
      ncpu: info.NCPU,
      df: df ? { imagesSize: (df.Images ?? []).reduce((a: number, i: any) => a + (i.Size ?? 0), 0), volumesSize: (df.Volumes ?? []).reduce((a: number, v: any) => a + Math.max(0, v.UsageData?.Size ?? 0), 0), buildCacheSize: (df.BuildCache ?? []).reduce((a: number, b: any) => a + (b.Size ?? 0), 0) } : null,
    };
  }
}

/** Configuração que o ContainerSpec não representa e que se perde ao recriar. */
export function unsupportedConfig(c: any): string[] {
  const hc = c.HostConfig ?? {};
  const shortId = String(c.Id ?? '').slice(0, 12);
  const aliases = Object.values<any>(c.NetworkSettings?.Networks ?? {}).some((n) => (n?.Aliases ?? []).some((a: string) => a !== shortId));
  return [
    aliases && 'aliases de rede',
    hc.ExtraHosts?.length && 'ExtraHosts',
    hc.CapDrop?.length && 'CapDrop',
    hc.CapAdd?.length && 'CapAdd',
    hc.ReadonlyRootfs && 'ReadonlyRootfs',
    hc.SecurityOpt?.length && 'SecurityOpt',
    Object.keys(hc.Tmpfs ?? {}).length && 'Tmpfs',
    hc.Init && 'Init',
    hc.ShmSize && hc.ShmSize !== 64 * 1024 * 1024 && 'ShmSize',
  ].filter(Boolean) as string[];
}

/** Reconstrói um ContainerSpec equivalente a partir do inspect (atualizar imagem com spec idêntico). */
export function specFromInspect(c: any): ContainerSpec {
  const hc = c.HostConfig ?? {};
  const cfg = c.Config ?? {};
  const ports: ContainerSpec['ports'] = [];
  for (const [key, binds] of Object.entries<any[]>(hc.PortBindings ?? {})) {
    const [cp, proto] = key.split('/');
    for (const b of binds ?? []) ports.push({ containerPort: Number(cp), protocol: proto as 'tcp' | 'udp', hostIp: b.HostIp || '0.0.0.0', hostPort: b.HostPort ? Number(b.HostPort) : undefined, public: !b.HostIp || b.HostIp === '0.0.0.0' });
  }
  const nets = Object.keys(c.NetworkSettings?.Networks ?? {});
  return {
    name: String(c.Name).replace(/^\//, ''),
    image: cfg.Image,
    command: cfg.Cmd ?? undefined,
    entrypoint: cfg.Entrypoint ?? undefined,
    user: cfg.User || undefined,
    workingDir: cfg.WorkingDir || undefined,
    env: (cfg.Env ?? []).map((e: string) => ({ key: e.split('=')[0], keep: true })),
    ports,
    mounts: (c.Mounts ?? []).map((m: any) => ({ type: m.Type, source: m.Type === 'volume' ? m.Name : m.Source, target: m.Destination, readOnly: !m.RW })),
    networks: nets.length ? nets : undefined,
    labels: Object.fromEntries(Object.entries<string>(cfg.Labels ?? {}).filter(([k]) => !/^(orvya\.|com\.docker\.compose\.)/.test(k))),
    restartPolicy: hc.RestartPolicy?.Name ? { name: hc.RestartPolicy.Name, maximumRetryCount: hc.RestartPolicy.MaximumRetryCount } : undefined,
    resources: { memoryMb: hc.Memory ? Math.round(hc.Memory / 1024 / 1024) : undefined, cpus: hc.NanoCpus ? hc.NanoCpus / 1e9 : undefined, pidsLimit: hc.PidsLimit || undefined },
    healthcheck: cfg.Healthcheck?.Test ? { test: cfg.Healthcheck.Test, intervalSeconds: cfg.Healthcheck.Interval ? cfg.Healthcheck.Interval / 1e9 : undefined, timeoutSeconds: cfg.Healthcheck.Timeout ? cfg.Healthcheck.Timeout / 1e9 : undefined, retries: cfg.Healthcheck.Retries } : undefined,
  };
}
