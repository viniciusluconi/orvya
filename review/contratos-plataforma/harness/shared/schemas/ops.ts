import { partialObject } from './common';
import { z } from 'zod';

// Schemas Zod e rótulos do módulo "ops" (doc 06 Partes B e C).
// A segunda metade deste arquivo é GERADA a partir de apps/ops-agent/src/spec.ts
// (rode `node apps/ops-agent/scripts/sync-shared.mjs`); o agente continua sendo a autoridade da validação.

const name = z.string().trim().min(2, 'Mínimo de 2 caracteres.').max(80, 'Máximo de 80 caracteres.');
const httpUrl = z
  .string()
  .trim()
  .url('Informe uma URL válida.')
  .refine((u) => /^https?:\/\//i.test(u), 'Use http:// ou https://.');

export const opsServerCreateSchema = z.object({
  name,
  hostname: z.string().trim().min(1, 'Informe o hostname.').max(253),
  agentUrl: httpUrl,
  agentKeyId: z.string().trim().regex(/^[\w.-]{1,64}$/, 'Key id inválido (letras, números, _ . -).'),
  agentSecret: z.string().min(32, 'O segredo HMAC precisa de pelo menos 32 caracteres.').max(512),
});
export type OpsServerCreateInput = z.infer<typeof opsServerCreateSchema>;
export const opsServerUpdateSchema = partialObject(opsServerCreateSchema).extend({ isActive: z.boolean().optional() });

export const OPS_RANGES = ['1h', '6h', '24h', '7d', '30d', '90d', '1y'] as const;
export const OPS_RANGE_LABEL: Record<(typeof OPS_RANGES)[number], string> = { '1h': '1h', '6h': '6h', '24h': '24h', '7d': '7d', '30d': '30d', '90d': '90d', '1y': '1 ano' };
export const opsMetricsQuerySchema = z.object({
  range: z.enum(OPS_RANGES).optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  series: z.string().max(100).optional(),
});

export const OPS_ALERT_METRICS = ['cpu', 'load1', 'mem', 'swap', 'disk', 'inodes', 'net_rx', 'net_tx', 'container_down', 'container_restarts', 'http_check', 'tls_expiry', 'agent_down'] as const;
export type OpsAlertMetric = (typeof OPS_ALERT_METRICS)[number];
export const OPS_ALERT_METRIC_INFO: Record<OpsAlertMetric, { label: string; unit: string; threshold: boolean; selector?: 'mount' | 'iface' | 'container' | 'checkId' }> = {
  cpu: { label: 'CPU', unit: '%', threshold: true },
  load1: { label: 'Load (1 min, por núcleo)', unit: '', threshold: true },
  mem: { label: 'Memória', unit: '%', threshold: true },
  swap: { label: 'Swap', unit: '%', threshold: true },
  disk: { label: 'Disco', unit: '%', threshold: true, selector: 'mount' },
  inodes: { label: 'Inodes', unit: '%', threshold: true, selector: 'mount' },
  net_rx: { label: 'Rede (recebido)', unit: 'Mbps', threshold: true, selector: 'iface' },
  net_tx: { label: 'Rede (enviado)', unit: 'Mbps', threshold: true, selector: 'iface' },
  container_down: { label: 'Container parado', unit: '', threshold: false, selector: 'container' },
  container_restarts: { label: 'Reinícios de container (10 min)', unit: '', threshold: true, selector: 'container' },
  http_check: { label: 'Checagem HTTP falhando', unit: '', threshold: false, selector: 'checkId' },
  tls_expiry: { label: 'Certificado TLS expira em', unit: 'dias', threshold: true, selector: 'checkId' },
  agent_down: { label: 'Agente sem resposta', unit: '', threshold: false },
};
export const OPS_SEVERITIES = ['INFO', 'WARNING', 'CRITICAL'] as const;
export const OPS_SEVERITY_LABEL: Record<string, string> = { INFO: 'Informativo', WARNING: 'Atenção', CRITICAL: 'Crítico' };
export const OPS_ALERT_STATE_LABEL: Record<string, string> = { OK: 'Normal', PENDING: 'Pendente', FIRING: 'Disparado', RESOLVED: 'Resolvido' };

const EMAIL_RE = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;
export const opsAlertRuleSchema = z
  .object({
    name,
    serverId: z.string().max(64).nullable().optional(),
    metric: z.enum(OPS_ALERT_METRICS, { error: 'Selecione a métrica.' }),
    selector: z
      .object({ mount: z.string().max(200).optional(), iface: z.string().max(64).optional(), container: z.string().max(128).optional(), checkId: z.string().max(64).optional() })
      .partial()
      .nullable()
      .optional(),
    operator: z.enum(['>', '<']).default('>'),
    threshold: z.coerce.number({ error: 'Informe o limiar.' }).finite().default(0),
    forSeconds: z.coerce.number().int().min(60, 'Mínimo de 60 segundos.').max(86400, 'Máximo de 86.400 segundos.').default(300),
    severity: z.enum(OPS_SEVERITIES).default('WARNING'),
    channel: z.enum(['email', 'webhook']),
    target: z.string().trim().max(2000).default(''),
    cooldownSeconds: z.coerce.number().int().min(60, 'Mínimo de 60 segundos.').max(7 * 86400).default(3600),
    isActive: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if (v.channel === 'webhook' && !/^https:\/\/[^\s]+$/i.test(v.target)) ctx.addIssue({ code: 'custom', path: ['target'], message: 'Informe uma URL https:// para o webhook.' });
    if (v.channel === 'email' && v.target) {
      const bad = v.target.split(',').map((s) => s.trim()).filter((s) => s && !EMAIL_RE.test(s));
      if (bad.length) ctx.addIssue({ code: 'custom', path: ['target'], message: `E-mail inválido: ${bad[0]}` });
    }
    const info = OPS_ALERT_METRIC_INFO[v.metric];
    if (info?.selector === 'container' && !v.selector?.container) ctx.addIssue({ code: 'custom', path: ['selector', 'container'], message: 'Informe o nome do container.' });
  });
export type OpsAlertRuleInput = z.infer<typeof opsAlertRuleSchema>;
export const opsAlertSilenceSchema = z.object({ until: z.string().datetime({ offset: true }).nullable() });
export const opsAlertEventsQuerySchema = z.object({
  ruleId: z.string().max(64).optional(),
  severity: z.enum(OPS_SEVERITIES).optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().optional(),
});

export const opsHttpCheckSchema = z.object({
  name,
  url: httpUrl,
  method: z.enum(['GET', 'HEAD']).default('GET'),
  expectedStatus: z.coerce.number().int().min(100, 'Status inválido.').max(599, 'Status inválido.').default(200),
  timeoutMs: z.coerce.number().int().min(500, 'Mínimo de 500 ms.').max(30000, 'Máximo de 30.000 ms.').default(5000),
  intervalSeconds: z.coerce.number().int().min(30, 'Mínimo de 30 segundos.').max(3600, 'Máximo de 3.600 segundos.').default(60),
  keyword: z.string().trim().max(200).nullable().optional().transform((v) => v || null),
  checkTls: z.boolean().default(true),
  isActive: z.boolean().default(true),
});
export type OpsHttpCheckInput = z.infer<typeof opsHttpCheckSchema>;
export const opsHttpCheckUpdateSchema = partialObject(opsHttpCheckSchema);

export const opsConfirmSchema = z.object({
  confirm: z.string().max(200).optional(),
  confirmName: z.string().max(200).optional(),
  acknowledgeProtected: z.boolean().optional(),
  force: z.boolean().optional(),
});
export const opsDockerPruneSchema = z.object({ images: z.enum(['dangling', 'unused']).nullable().optional(), containers: z.boolean().default(true), networks: z.boolean().default(true) });
export const opsImagePullSchema = z.object({ image: z.string().trim().min(1, 'Informe a imagem.').max(255), tag: z.string().trim().max(128).optional() });
export const opsImagePruneSchema = z.object({ mode: z.enum(['dangling', 'unused']).default('dangling') });
export const opsVolumeCreateSchema = z.object({ name: z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,62}$/, 'Nome inválido.'), labels: z.record(z.string(), z.string()).optional() });
export const opsNetworkCreateSchema = z.object({
  name: z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,62}$/, 'Nome inválido.'),
  internal: z.boolean().default(false),
  attachable: z.boolean().default(false),
  subnet: z.string().trim().regex(/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/, 'Subnet inválida (CIDR).').optional().or(z.literal('').transform(() => undefined)),
});
export const opsStackYamlSchema = z.object({ yaml: z.string().min(1, 'Informe o docker-compose.yml.').max(256 * 1024, 'Máximo de 256 KB.') });
export const opsStackValidateSchema = opsStackYamlSchema.extend({ project: z.string().trim().max(64) });
export const opsStackRollbackSchema = z.object({ version: z.coerce.number().int().min(1) });
export const opsOperationsQuerySchema = z.object({
  serverId: z.string().max(64).optional(),
  kind: z.string().max(64).optional(),
  status: z.enum(['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'REJECTED']).optional(),
  actorId: z.string().max(64).optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().optional(),
});

export const OPS_OPERATION_STATUS_LABEL: Record<string, string> = { QUEUED: 'Na fila', RUNNING: 'Em execução', SUCCEEDED: 'Concluída', FAILED: 'Falhou', REJECTED: 'Rejeitada' };
export const OPS_OPERATION_KIND_LABEL: Record<string, string> = {
  'service.restart': 'Reiniciar serviço',
  'docker.prune': 'Limpar cache Docker',
  'logs.rotate': 'Rotacionar logs',
  'backup.run': 'Executar backup',
  'docker.container.create': 'Criar container',
  'docker.container.start': 'Iniciar container',
  'docker.container.stop': 'Parar container',
  'docker.container.restart': 'Reiniciar container',
  'docker.container.remove': 'Remover container',
  'docker.container.recreate': 'Editar (recriar) container',
  'docker.container.update-image': 'Atualizar imagem do container',
  'docker.image.pull': 'Baixar imagem',
  'docker.image.remove': 'Remover imagem',
  'docker.image.prune': 'Limpar imagens',
  'docker.volume.create': 'Criar volume',
  'docker.volume.remove': 'Remover volume',
  'docker.network.create': 'Criar rede',
  'docker.network.remove': 'Remover rede',
  'docker.stack.deploy': 'Implantar stack',
  'docker.stack.down': 'Derrubar stack',
};

// ============================================================================================
// GERADO a partir de apps/ops-agent/src/spec.ts — não edite à mão.
// ============================================================================================
// ATENÇÃO: este arquivo é espelhado em packages/shared/src/schemas/ops.ts (validação imediata na api/web).
// Mantenha-o sem imports (nem node:*), para que a cópia seja idêntica; o teste de paridade na api compara os dois.

interface Violation {
  path: string;
  rule: string;
  message: string;
}

/** Normalização POSIX (equivalente a path.posix.normalize para caminhos absolutos). */
function normalizePath(p: string): string {
  const abs = p.startsWith('/');
  const out: string[] = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return (abs ? '/' : '') + out.join('/') || (abs ? '/' : '.');
}

/**
 * Validação de especificações de container e stacks Compose (doc 06 §C.2).
 * O agente é a autoridade: a api roda uma cópia equivalente só para feedback imediato.
 */
interface SpecContext {
  hostMemBytes: number;
  cpuCount: number;
  bindMountAllowlist: string[];
  protectedVolumes: string[];
  protectedNetworks: string[];
  allowedRegistries: string[];
  allowedImagePatterns: string[];
  allowedCapAdd: string[];
  /** Projeto protegido (plataforma) pode usar volumes/redes protegidos. */
  protectedProject?: boolean;
  /** Resolve symlinks do host (agente); identidade nos testes. */
  realpath?: (p: string) => string;
}

const NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,62}$/;
const PROJECT_RE = /^[a-z0-9][a-z0-9_-]{1,40}$/;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const IMAGE_RE = /^(?:[a-z0-9.-]+(?::\d+)?\/)?[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*(?::[\w][\w.-]{0,127})?(?:@sha256:[a-f0-9]{64})?$/;

const FORBIDDEN_BIND = ['/', '/etc', '/proc', '/sys', '/dev', '/root', '/home', '/boot', '/usr', '/bin', '/sbin', '/lib', '/lib64', '/var/lib/docker', '/var/run/docker.sock', '/run/docker.sock', '/run', '/var/run', '/var/lib/orvya-ops'];
const RESERVED_LABEL = /^(orvya\.|com\.docker\.compose\.)/;

/**
 * Fonte única dos recursos da plataforma: agente, api e web usam estas regras, inclusive com um `agent.json` antigo.
 * O Compose gera `<projeto>_<recurso>` (orvya_ops, orvya_internal, orvya_pgdata-local, orvya_pades-certificate...),
 * então o prefixo cobre recursos novos sem lista por nome. A rede orvya_apps é a de aplicações do doc 06 §C.
 */
const PROTECTED_PROJECTS = ['orvya'];
const PROTECTED_NETWORKS = ['dockerproxy', 'bridge', 'host', 'none'];
const APPS_NETWORK = 'orvya_apps';
const platformName = (name: string) => PROTECTED_PROJECTS.some((p) => name.startsWith(`${p}_`));
const isProtectedVolume = (name: string, extra: string[] = []) => platformName(name) || extra.includes(name);
const isProtectedNetwork = (name: string, extra: string[] = []) => name !== APPS_NETWORK && (platformName(name) || PROTECTED_NETWORKS.includes(name) || extra.includes(name));
/** Recurso resolvido pelo Engine: vale a label, mesmo com nome fora do padrão do projeto. */
const hasPlatformLabels = (labels: Record<string, string> | null | undefined, projects: string[] = []) =>
  labels?.['orvya.protected'] === 'true' || [...PROTECTED_PROJECTS, ...projects].includes(labels?.['com.docker.compose.project'] ?? '');
const FORBIDDEN_SECOPT = /unconfined|no-new-privileges[=:]false|label[=:]disable/i;

const v = (path: string, rule: string, message: string): Violation => ({ path, rule, message });

/** Divide a referência de imagem em registry/repositório/tag. Sem registry → docker.io. */
function parseImage(ref: string): { registry: string; repo: string; tag: string } | null {
  if (!ref || ref.length > 255 || !IMAGE_RE.test(ref)) return null;
  let rest = ref.split('@')[0];
  let registry = 'docker.io';
  const first = rest.split('/')[0];
  if (rest.includes('/') && (first.includes('.') || first.includes(':') || first === 'localhost')) {
    registry = first;
    rest = rest.slice(first.length + 1);
  }
  const ci = rest.lastIndexOf(':');
  const repo = ci > 0 ? rest.slice(0, ci) : rest;
  const tag = ci > 0 ? rest.slice(ci + 1) : 'latest';
  return { registry, repo: registry === 'docker.io' && !repo.includes('/') ? `library/${repo}` : repo, tag };
}

const glob = (pattern: string, s: string) =>
  new RegExp(`^${pattern.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(s);

function checkImage(path: string, image: unknown, ctx: SpecContext, out: Violation[]) {
  if (typeof image !== 'string' || !image.trim()) return out.push(v(path, 'IMAGE_REQUIRED', 'Informe a imagem.'));
  const p = parseImage(image.trim());
  if (!p) return out.push(v(path, 'IMAGE_INVALID', 'Referência de imagem inválida.'));
  if (!ctx.allowedRegistries.includes(p.registry))
    return out.push(v(path, 'REGISTRY_NOT_ALLOWED', `O registry ${p.registry} não está na lista permitida (${ctx.allowedRegistries.join(', ')}).`));
  if (ctx.allowedImagePatterns.length && !ctx.allowedImagePatterns.some((g) => glob(g, `${p.registry}/${p.repo}`)))
    out.push(v(path, 'IMAGE_NOT_ALLOWED', 'A imagem não corresponde a nenhum padrão permitido.'));
}

/** Normaliza e valida a origem de um bind mount. */
function checkBind(path: string, source: unknown, ctx: SpecContext, out: Violation[]) {
  if (typeof source !== 'string' || !source) return out.push(v(path, 'BIND_SOURCE_REQUIRED', 'Informe a origem do bind mount.'));
  if (!source.startsWith('/')) return out.push(v(path, 'BIND_RELATIVE', 'A origem do bind mount precisa ser um caminho absoluto.'));
  if (source.split('/').includes('..')) return out.push(v(path, 'BIND_TRAVERSAL', 'Caminhos com ".." não são permitidos.'));
  let norm = normalizePath(source);
  if (ctx.realpath) {
    try {
      norm = ctx.realpath(norm);
    } catch {
      /* ainda não existe: valida o caminho normalizado */
    }
  }
  const trimmed = norm.length > 1 ? norm.replace(/\/+$/, '') : norm;
  if (FORBIDDEN_BIND.some((f) => trimmed === f || (f !== '/' && f.endsWith('.sock') && trimmed.startsWith(f))) || /docker\.sock$/.test(trimmed))
    return out.push(v(path, 'BIND_FORBIDDEN', `O caminho ${trimmed} nunca pode ser montado.`));
  const withSlash = `${trimmed}/`;
  if (!ctx.bindMountAllowlist.some((pre) => withSlash.startsWith(pre.endsWith('/') ? pre : `${pre}/`)))
    out.push(v(path, 'BIND_OUTSIDE_ALLOWLIST', `Bind mount fora de ${ctx.bindMountAllowlist.join(', ')} não é permitido.`));
}

function checkLabels(path: string, labels: unknown, out: Violation[]) {
  if (labels === undefined || labels === null) return;
  const entries: [string, unknown][] = Array.isArray(labels)
    ? labels.map((l) => [String(l).split('=')[0], String(l).split('=').slice(1).join('=')])
    : typeof labels === 'object'
      ? Object.entries(labels as Record<string, unknown>)
      : [];
  if (!Array.isArray(labels) && typeof labels !== 'object') out.push(v(path, 'LABELS_INVALID', 'Labels inválidas.'));
  for (const [k, val] of entries) {
    if (RESERVED_LABEL.test(k)) out.push(v(`${path}.${k}`, 'LABEL_RESERVED', 'Labels com prefixo orvya. ou com.docker.compose. são reservadas.'));
    if (typeof val !== 'string' && typeof val !== 'number' && typeof val !== 'boolean') out.push(v(`${path}.${k}`, 'LABEL_INVALID', 'O valor da label precisa ser texto.'));
  }
}

function checkCaps(path: string, caps: unknown, ctx: SpecContext, out: Violation[]) {
  if (caps === undefined) return;
  if (!Array.isArray(caps)) return out.push(v(path, 'CAP_INVALID', 'Lista de capabilities inválida.'));
  caps.forEach((c, i) => {
    const name = String(c).toUpperCase().replace(/^CAP_/, '');
    if (!ctx.allowedCapAdd.includes(name)) out.push(v(`${path}[${i}]`, 'CAP_FORBIDDEN', `A capability ${name} não é permitida.`));
  });
}

function checkNetworkName(path: string, name: string, ctx: SpecContext, out: Violation[]) {
  if (name === 'host' || name.startsWith('container:') || name.startsWith('service:')) return out.push(v(path, 'NETWORK_MODE_FORBIDDEN', `O modo de rede ${name} não é permitido.`));
  if (name === 'none') return;
  if (!ctx.protectedProject && isProtectedNetwork(name, ctx.protectedNetworks) && name !== 'bridge')
    out.push(v(path, 'NETWORK_PROTECTED', `A rede ${name} é exclusiva da plataforma.`));
}

function checkVolumeName(path: string, name: string, ctx: SpecContext, out: Violation[]) {
  if (!ctx.protectedProject && isProtectedVolume(name, ctx.protectedVolumes)) out.push(v(path, 'VOLUME_PROTECTED', `O volume ${name} é exclusivo da plataforma.`));
}

function checkPort(path: string, hostIp: string | undefined, hostPort: unknown, containerPort: unknown, isPublic: boolean, out: Violation[], warnings: Violation[]) {
  const cp = Number(containerPort);
  if (!Number.isInteger(cp) || cp < 1 || cp > 65535) out.push(v(`${path}.containerPort`, 'PORT_INVALID', 'Porta do container inválida (1–65535).'));
  if (hostPort !== undefined && hostPort !== null && hostPort !== '') {
    const hp = Number(hostPort);
    if (!Number.isInteger(hp) || hp < 1024 || hp > 65535) out.push(v(`${path}.hostPort`, 'HOST_PORT_RANGE', 'A porta do host deve estar entre 1024 e 65535 (80/443 pertencem ao proxy).'));
  }
  const ip = hostIp ?? '127.0.0.1';
  if (ip === '0.0.0.0' || ip === '::') {
    if (!isPublic) out.push(v(`${path}.hostIp`, 'PUBLIC_PORT_NOT_CONFIRMED', 'Para expor em 0.0.0.0 marque "Expor publicamente".'));
    else warnings.push(v(`${path}.hostIp`, 'PUBLIC_PORT', 'A porta ficará acessível publicamente.'));
  } else if (!/^(127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|192\.168\.\d+\.\d+)$/.test(ip))
    out.push(v(`${path}.hostIp`, 'HOST_IP_INVALID', 'IP do host inválido.'));
}

function checkResources(path: string, r: { memoryBytes?: number; cpus?: number; pids?: number }, ctx: SpecContext, out: Violation[]) {
  if (r.memoryBytes !== undefined) {
    if (!Number.isFinite(r.memoryBytes) || r.memoryBytes < 6 * 1024 * 1024) out.push(v(`${path}.memory`, 'MEMORY_INVALID', 'Limite de memória inválido (mínimo 6 MB).'));
    else if (r.memoryBytes > ctx.hostMemBytes * 0.8) out.push(v(`${path}.memory`, 'MEMORY_TOO_HIGH', 'O limite de memória não pode passar de 80% da RAM do host.'));
  }
  if (r.cpus !== undefined && (!Number.isFinite(r.cpus) || r.cpus <= 0 || r.cpus > ctx.cpuCount))
    out.push(v(`${path}.cpus`, 'CPUS_INVALID', `CPUs deve ser maior que 0 e no máximo ${ctx.cpuCount}.`));
  if (r.pids !== undefined && (!Number.isInteger(r.pids) || r.pids < 1 || r.pids > 4096)) out.push(v(`${path}.pidsLimit`, 'PIDS_INVALID', 'Limite de PIDs entre 1 e 4096.'));
}

/** "512m", "1g", 1048576 → bytes */
function parseBytes(x: unknown): number | undefined {
  if (x === undefined || x === null || x === '') return undefined;
  if (typeof x === 'number') return x;
  const m = /^(\d+(?:\.\d+)?)\s*([bkmg]?)i?b?$/i.exec(String(x).trim());
  if (!m) return NaN;
  const mult = { '': 1, b: 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3 }[m[2].toLowerCase() as '' | 'b' | 'k' | 'm' | 'g'];
  return Math.round(Number(m[1]) * mult);
}

// ----------------------------------------------------------------------------------------------
// ContainerSpec (formulário do painel)
// ----------------------------------------------------------------------------------------------
interface ContainerSpec {
  name: string;
  image: string;
  pull?: boolean;
  command?: string[];
  entrypoint?: string[];
  user?: string;
  workingDir?: string;
  env?: { key: string; value?: string; keep?: boolean }[];
  ports?: { hostIp?: string; hostPort?: number; containerPort: number; protocol?: 'tcp' | 'udp'; public?: boolean }[];
  mounts?: { type: 'volume' | 'bind' | 'tmpfs'; source?: string; target: string; readOnly?: boolean }[];
  networks?: string[];
  labels?: Record<string, string>;
  restartPolicy?: { name: 'no' | 'on-failure' | 'unless-stopped' | 'always'; maximumRetryCount?: number };
  resources?: { memoryMb?: number; cpus?: number; pidsLimit?: number };
  healthcheck?: { test: string[]; intervalSeconds?: number; timeoutSeconds?: number; retries?: number; startPeriodSeconds?: number };
  logging?: { driver: 'json-file' | 'local'; maxSize?: string; maxFile?: number };
}

const SPEC_KEYS = new Set(['name', 'image', 'pull', 'command', 'entrypoint', 'user', 'workingDir', 'env', 'ports', 'mounts', 'networks', 'labels', 'restartPolicy', 'resources', 'healthcheck', 'logging']);
/** Chaves "perigosas" com mensagens específicas (inclusive em formato Docker Engine). */
const FORBIDDEN_KEYS: Record<string, [string, string]> = {
  privileged: ['PRIVILEGED_FORBIDDEN', 'Containers privilegiados não são permitidos.'],
  Privileged: ['PRIVILEGED_FORBIDDEN', 'Containers privilegiados não são permitidos.'],
  capAdd: ['CAP_FORBIDDEN', 'Capabilities adicionais não são permitidas neste formulário.'],
  CapAdd: ['CAP_FORBIDDEN', 'Capabilities adicionais não são permitidas neste formulário.'],
  networkMode: ['NETWORK_MODE_FORBIDDEN', 'Use a lista de redes; network_mode não é permitido.'],
  NetworkMode: ['NETWORK_MODE_FORBIDDEN', 'Use a lista de redes; network_mode não é permitido.'],
  pid: ['PID_HOST_FORBIDDEN', 'Namespace de PID do host não é permitido.'],
  PidMode: ['PID_HOST_FORBIDDEN', 'Namespace de PID do host não é permitido.'],
  ipc: ['IPC_HOST_FORBIDDEN', 'Namespace IPC do host não é permitido.'],
  IpcMode: ['IPC_HOST_FORBIDDEN', 'Namespace IPC do host não é permitido.'],
  uts: ['UTS_HOST_FORBIDDEN', 'Namespace UTS do host não é permitido.'],
  usernsMode: ['USERNS_HOST_FORBIDDEN', 'userns_mode não é permitido.'],
  devices: ['DEVICES_FORBIDDEN', 'Acesso a dispositivos do host não é permitido.'],
  Devices: ['DEVICES_FORBIDDEN', 'Acesso a dispositivos do host não é permitido.'],
  deviceCgroupRules: ['DEVICES_FORBIDDEN', 'Regras de cgroup de dispositivo não são permitidas.'],
  deviceRequests: ['DEVICES_FORBIDDEN', 'DeviceRequests não são permitidos.'],
  securityOpt: ['SECURITY_OPT_FORBIDDEN', 'security_opt não é permitido.'],
  sysctls: ['SYSCTLS_FORBIDDEN', 'sysctls não são permitidos.'],
  cgroupParent: ['CGROUP_PARENT_FORBIDDEN', 'cgroup_parent não é permitido.'],
  runtime: ['RUNTIME_FORBIDDEN', 'Somente o runtime padrão (runc) é permitido.'],
  volumesFrom: ['VOLUMES_FROM_FORBIDDEN', 'volumes_from não é permitido.'],
  binds: ['BIND_OUTSIDE_ALLOWLIST', 'Use "mounts"; Binds não são aceitos.'],
  Binds: ['BIND_OUTSIDE_ALLOWLIST', 'Use "mounts"; Binds não são aceitos.'],
  HostConfig: ['UNKNOWN_FIELD', 'HostConfig não é aceito; use os campos do formulário.'],
  build: ['BUILD_FORBIDDEN', 'Build de imagens não é permitido no servidor.'],
};

function validateContainerSpec(spec: unknown, ctx: SpecContext): { violations: Violation[]; warnings: Violation[] } {
  const out: Violation[] = [];
  const warnings: Violation[] = [];
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return { violations: [v('', 'SPEC_INVALID', 'Especificação inválida.')], warnings };
  const s = spec as Record<string, any>;
  for (const k of Object.keys(s)) {
    if (FORBIDDEN_KEYS[k]) {
      if (k === 'privileged' && s[k] === false) continue;
      out.push(v(k, FORBIDDEN_KEYS[k][0], FORBIDDEN_KEYS[k][1]));
    } else if (!SPEC_KEYS.has(k)) out.push(v(k, 'UNKNOWN_FIELD', `Campo não suportado: ${k}.`));
  }
  if (typeof s.name !== 'string' || !NAME_RE.test(s.name)) out.push(v('name', 'NAME_INVALID', 'Nome inválido (letras, números, _ . -; 2–63 caracteres).'));
  checkImage('image', s.image, ctx, out);
  for (const k of ['command', 'entrypoint'] as const)
    if (s[k] !== undefined && (!Array.isArray(s[k]) || s[k].some((x: unknown) => typeof x !== 'string') || s[k].length > 100))
      out.push(v(k, 'COMMAND_INVALID', 'Informe o comando como lista de argumentos.'));
  if (s.user !== undefined && (typeof s.user !== 'string' || !/^[\w.-]{0,32}(:[\w.-]{0,32})?$/.test(s.user))) out.push(v('user', 'USER_INVALID', 'Usuário inválido.'));
  if (s.workingDir !== undefined && (typeof s.workingDir !== 'string' || (s.workingDir && !s.workingDir.startsWith('/')))) out.push(v('workingDir', 'WORKDIR_INVALID', 'Diretório de trabalho deve ser absoluto.'));
  if (s.env !== undefined) {
    if (!Array.isArray(s.env)) out.push(v('env', 'ENV_INVALID', 'Variáveis inválidas.'));
    else {
      const seen = new Set<string>();
      s.env.forEach((e: any, i: number) => {
        if (!e || typeof e.key !== 'string' || !ENV_KEY_RE.test(e.key)) out.push(v(`env[${i}].key`, 'ENV_KEY_INVALID', 'Chave inválida (letras, números e _; não inicia com número).'));
        else if (seen.has(e.key)) out.push(v(`env[${i}].key`, 'ENV_KEY_DUPLICATE', 'Chave repetida.'));
        else seen.add(e.key);
        if (!e?.keep && e?.value !== undefined && typeof e.value !== 'string') out.push(v(`env[${i}].value`, 'ENV_VALUE_INVALID', 'O valor precisa ser texto.'));
      });
    }
  }
  if (s.ports !== undefined) {
    if (!Array.isArray(s.ports)) out.push(v('ports', 'PORTS_INVALID', 'Portas inválidas.'));
    else
      s.ports.forEach((p: any, i: number) => {
        checkPort(`ports[${i}]`, p?.hostIp, p?.hostPort, p?.containerPort, !!p?.public, out, warnings);
        if (p?.protocol !== undefined && !['tcp', 'udp'].includes(p.protocol)) out.push(v(`ports[${i}].protocol`, 'PROTOCOL_INVALID', 'Protocolo deve ser tcp ou udp.'));
      });
  }
  if (s.mounts !== undefined) {
    if (!Array.isArray(s.mounts)) out.push(v('mounts', 'MOUNTS_INVALID', 'Montagens inválidas.'));
    else
      s.mounts.forEach((m: any, i: number) => {
        const p = `mounts[${i}]`;
        if (typeof m?.target !== 'string' || !m.target.startsWith('/')) out.push(v(`${p}.target`, 'MOUNT_TARGET_INVALID', 'Destino deve ser um caminho absoluto.'));
        if (m?.type === 'bind') checkBind(`${p}.source`, m.source, ctx, out);
        else if (m?.type === 'volume') {
          if (typeof m.source !== 'string' || !NAME_RE.test(m.source)) out.push(v(`${p}.source`, 'VOLUME_NAME_INVALID', 'Nome de volume inválido.'));
          else checkVolumeName(`${p}.source`, m.source, ctx, out);
        } else if (m?.type !== 'tmpfs') out.push(v(`${p}.type`, 'MOUNT_TYPE_INVALID', 'Tipo deve ser volume, bind ou tmpfs.'));
      });
  }
  if (s.networks !== undefined) {
    if (!Array.isArray(s.networks)) out.push(v('networks', 'NETWORKS_INVALID', 'Redes inválidas.'));
    else s.networks.forEach((n: unknown, i: number) => (typeof n !== 'string' || !n ? out.push(v(`networks[${i}]`, 'NETWORK_INVALID', 'Rede inválida.')) : checkNetworkName(`networks[${i}]`, n, ctx, out)));
  }
  checkLabels('labels', s.labels, out);
  if (s.restartPolicy !== undefined && !['no', 'on-failure', 'unless-stopped', 'always'].includes(s.restartPolicy?.name))
    out.push(v('restartPolicy.name', 'RESTART_POLICY_INVALID', 'Política de reinício inválida.'));
  if (s.resources !== undefined) {
    const r = s.resources ?? {};
    checkResources('resources', { memoryBytes: r.memoryMb !== undefined ? Number(r.memoryMb) * 1024 * 1024 : undefined, cpus: r.cpus !== undefined ? Number(r.cpus) : undefined, pids: r.pidsLimit !== undefined ? Number(r.pidsLimit) : undefined }, ctx, out);
  }
  if (s.healthcheck !== undefined && s.healthcheck !== null) {
    const t = s.healthcheck.test;
    if (!Array.isArray(t) || !['CMD', 'CMD-SHELL', 'NONE'].includes(t[0])) out.push(v('healthcheck.test', 'HEALTHCHECK_INVALID', 'O teste deve iniciar com CMD, CMD-SHELL ou NONE.'));
  }
  if (s.logging !== undefined && !['json-file', 'local'].includes(s.logging?.driver)) out.push(v('logging.driver', 'LOG_DRIVER_FORBIDDEN', 'Driver de log deve ser json-file ou local.'));
  return { violations: out, warnings };
}

/** Converte o ContainerSpec validado no corpo de `POST /containers/create` do Engine. */
function toEngineCreate(spec: ContainerSpec, extraLabels: Record<string, string>, currentEnv: Record<string, string> = {}) {
  const env = (spec.env ?? []).map((e) => `${e.key}=${e.keep ? (currentEnv[e.key] ?? '') : (e.value ?? '')}`);
  const exposed: Record<string, object> = {};
  const bindings: Record<string, { HostIp: string; HostPort: string }[]> = {};
  for (const p of spec.ports ?? []) {
    const key = `${p.containerPort}/${p.protocol ?? 'tcp'}`;
    exposed[key] = {};
    if (p.hostPort) (bindings[key] ??= []).push({ HostIp: p.hostIp ?? '127.0.0.1', HostPort: String(p.hostPort) });
  }
  const nets = spec.networks ?? [];
  const r = spec.resources ?? {};
  const hc = spec.healthcheck;
  const ns = (s?: number) => (s ? Math.round(s * 1e9) : undefined);
  return {
    Image: spec.image,
    Cmd: spec.command?.length ? spec.command : undefined,
    Entrypoint: spec.entrypoint?.length ? spec.entrypoint : undefined,
    User: spec.user || undefined,
    WorkingDir: spec.workingDir || undefined,
    Env: env,
    Labels: { ...(spec.labels ?? {}), ...extraLabels },
    ExposedPorts: exposed,
    Healthcheck: hc ? { Test: hc.test, Interval: ns(hc.intervalSeconds), Timeout: ns(hc.timeoutSeconds), Retries: hc.retries, StartPeriod: ns(hc.startPeriodSeconds) } : undefined,
    HostConfig: {
      PortBindings: bindings,
      Mounts: (spec.mounts ?? []).map((m) =>
        m.type === 'tmpfs' ? { Type: 'tmpfs', Target: m.target } : { Type: m.type, Source: m.type === 'bind' ? normalizePath(m.source!) : m.source, Target: m.target, ReadOnly: !!m.readOnly },
      ),
      RestartPolicy: spec.restartPolicy ? { Name: spec.restartPolicy.name, MaximumRetryCount: spec.restartPolicy.name === 'on-failure' ? (spec.restartPolicy.maximumRetryCount ?? 0) : 0 } : { Name: 'unless-stopped' },
      Memory: r.memoryMb ? Math.round(r.memoryMb * 1024 * 1024) : 1024 * 1024 * 1024,
      NanoCpus: r.cpus ? Math.round(r.cpus * 1e9) : undefined,
      PidsLimit: r.pidsLimit ?? 512,
      Privileged: false,
      NetworkMode: nets[0] ?? 'bridge',
      LogConfig: { Type: spec.logging?.driver ?? 'json-file', Config: { 'max-size': spec.logging?.maxSize ?? '10m', 'max-file': String(spec.logging?.maxFile ?? 3) } },
    },
    NetworkingConfig: nets[0] ? { EndpointsConfig: { [nets[0]]: {} } } : undefined,
  };
}

/**
 * Resposta do detalhe do container por allowlist: um campo novo do Engine não chega ao painel por padrão.
 * `maskAll` (leitura, sem escrita) omite comando, entrypoint e healthcheck, que podem carregar segredos em argumentos
 * (`--requirepass`), e as labels que não são da plataforma. O formulário de edição só existe para quem tem escrita.
 */
function containerView(c: any, maskAll: boolean) {
  const cfg = c?.Config ?? {};
  const hc = c?.HostConfig ?? {};
  const st = c?.State ?? {};
  const labels = Object.entries<string>(cfg.Labels ?? {}).filter(([k]) => !maskAll || RESERVED_LABEL.test(k));
  return {
    Id: c?.Id,
    Name: c?.Name,
    Created: c?.Created,
    Image: c?.Image,
    RestartCount: c?.RestartCount,
    State: { Status: st.Status, Running: st.Running, StartedAt: st.StartedAt, FinishedAt: st.FinishedAt, ExitCode: st.ExitCode, ...(st.Health ? { Health: { Status: st.Health.Status } } : {}) },
    Config: {
      Image: cfg.Image,
      User: cfg.User,
      WorkingDir: cfg.WorkingDir,
      Tty: cfg.Tty,
      Env: cfg.Env,
      Labels: Object.fromEntries(labels),
      ...(maskAll ? {} : { Cmd: cfg.Cmd, Entrypoint: cfg.Entrypoint, Healthcheck: cfg.Healthcheck }),
    },
    HostConfig: { PortBindings: hc.PortBindings, RestartPolicy: hc.RestartPolicy, Memory: hc.Memory, NanoCpus: hc.NanoCpus, PidsLimit: hc.PidsLimit },
    Mounts: (c?.Mounts ?? []).map((m: any) => ({ Type: m.Type, Name: m.Name, Source: m.Source, Destination: m.Destination, RW: m.RW })),
    NetworkSettings: { Networks: Object.fromEntries(Object.keys(c?.NetworkSettings?.Networks ?? {}).map((n) => [n, {}])) },
    name: c?.name,
    protected: c?.protected,
    project: c?.project,
    role: c?.role,
    managed: c?.managed,
  };
}

// ----------------------------------------------------------------------------------------------
// Compose (stacks)
// ----------------------------------------------------------------------------------------------
const TOP_KEYS = new Set(['version', 'name', 'services', 'volumes', 'networks']);
const SERVICE_KEYS = new Set([
  'image', 'command', 'entrypoint', 'environment', 'ports', 'expose', 'volumes', 'networks', 'labels', 'restart', 'deploy', 'healthcheck',
  'depends_on', 'user', 'working_dir', 'logging', 'mem_limit', 'memswap_limit', 'cpus', 'pids_limit', 'container_name', 'hostname', 'stop_grace_period',
  'stop_signal', 'init', 'read_only', 'tmpfs', 'cap_drop', 'cap_add', 'security_opt', 'ulimits', 'extra_hosts', 'tty', 'stdin_open', 'pull_policy', 'shm_size', 'privileged',
]);
const SERVICE_FORBIDDEN: Record<string, [string, string]> = {
  build: ['BUILD_FORBIDDEN', 'build: não é permitido (imagens não são construídas no servidor).'],
  env_file: ['ENV_FILE_FORBIDDEN', 'env_file lê arquivos do host; use environment.'],
  secrets: ['SECRETS_FORBIDDEN', 'secrets com arquivo do host não são permitidos; use environment.'],
  configs: ['CONFIGS_FORBIDDEN', 'configs com arquivo do host não são permitidos.'],
  devices: ['DEVICES_FORBIDDEN', 'Acesso a dispositivos do host não é permitido.'],
  device_cgroup_rules: ['DEVICES_FORBIDDEN', 'Regras de cgroup de dispositivo não são permitidas.'],
  sysctls: ['SYSCTLS_FORBIDDEN', 'sysctls não são permitidos.'],
  cgroup_parent: ['CGROUP_PARENT_FORBIDDEN', 'cgroup_parent não é permitido.'],
  volumes_from: ['VOLUMES_FROM_FORBIDDEN', 'volumes_from não é permitido.'],
  extends: ['EXTENDS_FORBIDDEN', 'extends lê arquivos do host e não é permitido.'],
  gpus: ['DEVICES_FORBIDDEN', 'GPUs não são permitidas.'],
  network_mode: ['NETWORK_MODE_FORBIDDEN', 'network_mode não é permitido; use networks.'],
  pid: ['PID_HOST_FORBIDDEN', 'pid não é permitido.'],
  ipc: ['IPC_HOST_FORBIDDEN', 'ipc não é permitido.'],
  uts: ['UTS_HOST_FORBIDDEN', 'uts não é permitido.'],
  userns_mode: ['USERNS_HOST_FORBIDDEN', 'userns_mode não é permitido.'],
  runtime: ['RUNTIME_FORBIDDEN', 'Somente o runtime padrão (runc) é permitido.'],
  cgroup: ['CGROUP_PARENT_FORBIDDEN', 'cgroup não é permitido.'],
};

interface ComposeResult {
  violations: Violation[];
  warnings: Violation[];
  /** Compose normalizado para gravar (portas com host_ip explícito, labels do agente). */
  normalized?: Record<string, any>;
}

function parsePortShort(s: string): { hostIp?: string; hostPort?: string; containerPort: string; protocol: string } | null {
  const [main, proto = 'tcp'] = s.split('/');
  const parts = main.split(':');
  if (parts.length === 1) return { containerPort: parts[0], protocol: proto };
  if (parts.length === 2) return { hostPort: parts[0], containerPort: parts[1], protocol: proto };
  if (parts.length === 3) return { hostIp: parts[0], hostPort: parts[1], containerPort: parts[2], protocol: proto };
  return null;
}

/** Nome real de volume/rede de nível superior, inclusive `external: { name }` (sintaxe antiga aceita pelo Compose). */
const composeResourceName = (project: string, name: string, def: any) => String(def?.name ?? def?.external?.name ?? (def?.external ? name : `${project}_${name}`));

/**
 * O validador compara o texto do arquivo e o Compose interpola depois (`privileged: "${A:-true}"`, `${X}/../etc`).
 * Por isso `$` só é aceito em `environment`, onde o valor não muda a configuração do container.
 */
function checkInterpolation(path: string, value: unknown, out: Violation[]) {
  if (typeof value === 'string') {
    if (value.includes('$')) out.push(v(path, 'INTERPOLATION_FORBIDDEN', 'Interpolação com $ só é permitida em environment.'));
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [k, item] of Object.entries(value as Record<string, unknown>)) {
    const p = `${path}.${k}`;
    if (k.includes('$')) out.push(v(p, 'INTERPOLATION_FORBIDDEN', 'Interpolação com $ só é permitida em environment.'));
    checkInterpolation(p, item, out);
  }
}

function validateCompose(project: string, doc: unknown, ctx: SpecContext): ComposeResult {
  const out: Violation[] = [];
  const warnings: Violation[] = [];
  if (!PROJECT_RE.test(project)) out.push(v('project', 'PROJECT_INVALID', 'Nome de projeto inválido (minúsculas, números, _ e -; 2–41 caracteres).'));
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { violations: [...out, v('', 'COMPOSE_INVALID', 'O arquivo precisa ser um objeto YAML com "services".')], warnings };
  const d = JSON.parse(JSON.stringify(doc)) as Record<string, any>;
  for (const k of Object.keys(d)) {
    if (k.startsWith('x-')) continue;
    if (k !== 'services') checkInterpolation(k, d[k], out);
    if (k === 'secrets' || k === 'configs') out.push(v(k, `${k.toUpperCase()}_FORBIDDEN`, `${k} de nível superior lê arquivos do host e não é permitido.`));
    else if (k === 'include') out.push(v(k, 'INCLUDE_FORBIDDEN', 'include lê arquivos do host e não é permitido.'));
    else if (!TOP_KEYS.has(k)) out.push(v(k, 'UNKNOWN_FIELD', `Chave não suportada: ${k}.`));
  }
  if (d.name !== undefined && d.name !== project) out.push(v('name', 'PROJECT_MISMATCH', 'O campo name deve ser igual ao projeto.'));
  const services = d.services;
  if (!services || typeof services !== 'object' || Array.isArray(services) || !Object.keys(services).length) {
    out.push(v('services', 'SERVICES_REQUIRED', 'Defina ao menos um serviço.'));
    return { violations: out, warnings };
  }
  if (Object.keys(services).length > 30) out.push(v('services', 'TOO_MANY_SERVICES', 'Máximo de 30 serviços por stack.'));

  // volumes / redes de nível superior
  const topVolumes = d.volumes && typeof d.volumes === 'object' ? (d.volumes as Record<string, any>) : {};
  for (const [name, def] of Object.entries(topVolumes)) {
    const p = `volumes.${name}`;
    checkVolumeName(p, composeResourceName(project, name, def), ctx, out);
    if (def?.driver_opts) out.push(v(`${p}.driver_opts`, 'VOLUME_DRIVER_OPTS_FORBIDDEN', 'driver_opts não é permitido (pode montar caminhos do host).'));
    if (def?.driver && def.driver !== 'local') out.push(v(`${p}.driver`, 'VOLUME_DRIVER_FORBIDDEN', 'Somente o driver local é permitido.'));
    checkLabels(`${p}.labels`, def?.labels, out);
  }
  const topNetworks = d.networks && typeof d.networks === 'object' ? (d.networks as Record<string, any>) : {};
  for (const [name, def] of Object.entries(topNetworks)) {
    const p = `networks.${name}`;
    checkNetworkName(p, composeResourceName(project, name, def), ctx, out);
    if (def?.driver && !['bridge', 'overlay'].includes(def.driver)) out.push(v(`${p}.driver`, 'NETWORK_DRIVER_FORBIDDEN', 'Somente redes bridge são permitidas.'));
    if (def?.driver_opts) out.push(v(`${p}.driver_opts`, 'NETWORK_DRIVER_OPTS_FORBIDDEN', 'driver_opts não é permitido.'));
    checkLabels(`${p}.labels`, def?.labels, out);
  }

  for (const [svcName, svc] of Object.entries(services as Record<string, any>)) {
    const base = `services.${svcName}`;
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(svcName)) out.push(v(base, 'SERVICE_NAME_INVALID', 'Nome de serviço inválido.'));
    if (!svc || typeof svc !== 'object' || Array.isArray(svc)) {
      out.push(v(base, 'SERVICE_INVALID', 'Serviço inválido.'));
      continue;
    }
    for (const k of Object.keys(svc)) {
      if (k.startsWith('x-')) continue;
      if (k !== 'environment') checkInterpolation(`${base}.${k}`, svc[k], out);
      if (SERVICE_FORBIDDEN[k]) out.push(v(`${base}.${k}`, SERVICE_FORBIDDEN[k][0], SERVICE_FORBIDDEN[k][1]));
      else if (!SERVICE_KEYS.has(k)) out.push(v(`${base}.${k}`, 'UNKNOWN_FIELD', `Chave não suportada: ${k}.`));
    }
    // Só ausente ou false: o Compose converte "yes", "on", "TRUE" e afins em true (REV-OPS-01).
    if (svc.privileged !== undefined && svc.privileged !== false) out.push(v(`${base}.privileged`, 'PRIVILEGED_FORBIDDEN', 'Containers privilegiados não são permitidos.'));
    checkImage(`${base}.image`, svc.image, ctx, out);
    checkCaps(`${base}.cap_add`, svc.cap_add, ctx, out);
    if (svc.security_opt !== undefined) {
      if (!Array.isArray(svc.security_opt)) out.push(v(`${base}.security_opt`, 'SECURITY_OPT_FORBIDDEN', 'security_opt inválido.'));
      else svc.security_opt.forEach((o: unknown, i: number) => FORBIDDEN_SECOPT.test(String(o)) && out.push(v(`${base}.security_opt[${i}]`, 'SECURITY_OPT_FORBIDDEN', `A opção ${String(o)} não é permitida.`)));
    }
    if (svc.environment !== undefined && typeof svc.environment !== 'object') out.push(v(`${base}.environment`, 'ENV_INVALID', 'environment inválido.'));
    if (svc.logging?.driver !== undefined && !['json-file', 'local'].includes(svc.logging.driver)) out.push(v(`${base}.logging.driver`, 'LOG_DRIVER_FORBIDDEN', 'Driver de log deve ser json-file ou local.'));
    if (svc.logging?.driver === undefined) svc.logging = { driver: 'json-file', options: { 'max-size': '10m', 'max-file': '3', ...(svc.logging?.options ?? {}) } };
    checkLabels(`${base}.labels`, svc.labels, out);
    checkLabels(`${base}.deploy.labels`, svc.deploy?.labels, out);
    if (svc.deploy) {
      for (const k of Object.keys(svc.deploy)) if (!['resources', 'labels', 'restart_policy', 'replicas'].includes(k)) out.push(v(`${base}.deploy.${k}`, 'UNKNOWN_FIELD', `Chave não suportada: deploy.${k}.`));
      if (svc.deploy.resources?.reservations?.devices) out.push(v(`${base}.deploy.resources.reservations.devices`, 'DEVICES_FORBIDDEN', 'Dispositivos não são permitidos.'));
    }
    const lim = svc.deploy?.resources?.limits ?? {};
    checkResources(base, { memoryBytes: parseBytes(svc.mem_limit ?? lim.memory), cpus: (svc.cpus ?? lim.cpus) !== undefined ? Number(svc.cpus ?? lim.cpus) : undefined, pids: svc.pids_limit ?? lim.pids }, ctx, out);
    if (svc.pids_limit === undefined && lim.pids === undefined) svc.pids_limit = 512;

    // portas → sintaxe longa com host_ip explícito
    if (svc.ports !== undefined) {
      if (!Array.isArray(svc.ports)) out.push(v(`${base}.ports`, 'PORTS_INVALID', 'ports deve ser uma lista.'));
      else
        svc.ports = svc.ports.map((p: any, i: number) => {
          const pp = `${base}.ports[${i}]`;
          let hostIp: string | undefined, published: string | undefined, target: string, protocol = 'tcp';
          if (typeof p === 'string' || typeof p === 'number') {
            const r = parsePortShort(String(p));
            if (!r) {
              out.push(v(pp, 'PORT_INVALID', 'Porta inválida.'));
              return p;
            }
            ({ hostIp, hostPort: published, containerPort: target, protocol } = r);
          } else if (p && typeof p === 'object') {
            hostIp = p.host_ip;
            published = p.published !== undefined ? String(p.published) : undefined;
            target = String(p.target);
            protocol = p.protocol ?? 'tcp';
          } else {
            out.push(v(pp, 'PORT_INVALID', 'Porta inválida.'));
            return p;
          }
          if (published?.includes('-') || target.includes('-')) {
            out.push(v(pp, 'PORT_RANGE_FORBIDDEN', 'Faixas de portas não são permitidas.'));
            return p;
          }
          checkPort(pp, hostIp, published, target, hostIp === '0.0.0.0', out, warnings);
          return { target: Number(target), ...(published ? { published: String(published) } : {}), host_ip: hostIp ?? '127.0.0.1', protocol, mode: 'host' };
        });
    }
    // volumes
    if (svc.volumes !== undefined) {
      if (!Array.isArray(svc.volumes)) out.push(v(`${base}.volumes`, 'MOUNTS_INVALID', 'volumes deve ser uma lista.'));
      else
        svc.volumes.forEach((m: any, i: number) => {
          const mp = `${base}.volumes[${i}]`;
          let type: string, source: string | undefined;
          if (typeof m === 'string') {
            const parts = m.split(':');
            source = parts.length > 1 ? parts[0] : undefined;
            type = !source ? 'volume' : /^[/.~$]/.test(source) ? 'bind' : 'volume';
          } else if (m && typeof m === 'object') {
            type = m.type ?? 'volume';
            source = m.source;
            if (m.bind?.propagation && /shared/.test(m.bind.propagation)) out.push(v(`${mp}.bind.propagation`, 'BIND_PROPAGATION_FORBIDDEN', 'Propagação compartilhada não é permitida.'));
          } else {
            out.push(v(mp, 'MOUNT_INVALID', 'Montagem inválida.'));
            return;
          }
          if (type === 'bind') checkBind(`${mp}.source`, source, ctx, out);
          else if (type === 'volume') {
            if (source) {
              const def = topVolumes[source];
              if (!def && source !== undefined && !(source in topVolumes)) out.push(v(`${mp}.source`, 'VOLUME_UNDECLARED', `Declare o volume ${source} em volumes:.`));
              checkVolumeName(`${mp}.source`, composeResourceName(project, source, def), ctx, out);
            }
          } else if (type !== 'tmpfs') out.push(v(`${mp}.type`, 'MOUNT_TYPE_INVALID', 'Tipo de montagem não permitido (npipe/cluster).'));
        });
    }
    if (svc.networks !== undefined) {
      const names = Array.isArray(svc.networks) ? svc.networks : typeof svc.networks === 'object' ? Object.keys(svc.networks) : [];
      names.forEach((n: unknown) => {
        const def = topNetworks[String(n)];
        if (String(n) !== 'default' && !(String(n) in topNetworks)) out.push(v(`${base}.networks.${String(n)}`, 'NETWORK_UNDECLARED', `Declare a rede ${String(n)} em networks:.`));
        checkNetworkName(`${base}.networks.${String(n)}`, composeResourceName(project, String(n), def), ctx, out);
      });
    }
    // labels do agente
    const labels = Array.isArray(svc.labels)
      ? Object.fromEntries(svc.labels.map((l: string) => [String(l).split('=')[0], String(l).split('=').slice(1).join('=')]))
      : { ...(svc.labels ?? {}) };
    svc.labels = { ...labels, 'orvya.managed': 'true', 'orvya.stack': project };
  }
  d.name = project;
  return { violations: out, warnings, normalized: d };
}

/** Validador de specs Docker (espelho do agente — doc 06 §C.2). */
export const DockerSpec = { validateContainerSpec, validateCompose, parseImage, parseBytes, normalizePath, toEngineCreate, containerView, isProtectedVolume, isProtectedNetwork, hasPlatformLabels, NAME_RE, PROJECT_RE, ENV_KEY_RE, FORBIDDEN_BIND, PROTECTED_PROJECTS, PROTECTED_NETWORKS };
export type DockerViolation = Violation;
export type DockerContainerSpec = ContainerSpec;
export type DockerSpecContext = SpecContext;
export type DockerComposeResult = ComposeResult;
