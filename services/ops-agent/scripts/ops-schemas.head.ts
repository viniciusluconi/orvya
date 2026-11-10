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
