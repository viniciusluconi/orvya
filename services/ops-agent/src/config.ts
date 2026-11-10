import { readFileSync } from 'node:fs';
import { PROTECTED_NETWORKS, PROTECTED_PROJECTS } from './spec';

export interface ServiceDef {
  unit: string;
  label: string;
  restart: boolean;
  reinforced?: boolean;
}

/**
 * Configuração do agente. Formato: **JSON** (`/etc/orvya-ops/agent.json`), escolhido em vez de YAML para não exigir
 * dependências — JSON é um subconjunto de YAML 1.2, então o arquivo também pode se chamar `agent.yaml` se contiver JSON.
 * O segredo HMAC vem SEMPRE do ambiente (`OPS_AGENT_HMAC_SECRET`, via `/etc/orvya-ops/agent.env`).
 */
export interface AgentConfig {
  /** Endereços `host:porta` em que o agente escuta. */
  listen: string[];
  /** CIDRs aceitos (demais conexões são encerradas antes de qualquer leitura). */
  allowedClients: string[];
  /** `readKeyId` identifica a chave só de leitura (`OPS_AGENT_HMAC_READ_SECRET`), opcional. */
  auth: { keyId: string; readKeyId: string; clockSkewSeconds: number; nonceTtlSeconds: number };
  dockerProxyUrl: string;
  bins: { systemctl: string; journalctl: string; docker: string; tail: string };
  sampleIntervalSeconds: number;
  services: ServiceDef[];
  oneshotJobs: { backup?: string; logrotate?: string };
  logSources: { journald: string[]; files: { id: string; path: string }[] };
  backupsDir: string;
  stateDir: string;
  bindMountAllowlist: string[];
  /** Acréscimos: as regras da plataforma vêm de spec.ts e valem mesmo que estas listas estejam vazias ou antigas. */
  protectedVolumes: string[];
  protectedNetworks: string[];
  protectedProjects: string[];
  allowedRegistries: string[];
  /** Padrões glob opcionais (`docker.io/library/*`) — se não vazio, a imagem precisa casar com um deles. */
  allowedImagePatterns: string[];
  allowedCapAdd: string[];
  limits: {
    maxLogBytesPerRequest: number;
    maxStreamsPerActor: number;
    maxStreamMinutes: number;
    maxRequestsPerSecond: number;
    maxBodyBytes: number;
    requestTimeoutMs: number;
  };
}

export const DEFAULT_CONFIG: AgentConfig = {
  listen: ['127.0.0.1:7070'],
  allowedClients: ['127.0.0.0/8', '::1/128', '172.16.0.0/12'],
  auth: { keyId: 'primary', readKeyId: 'primary-read', clockSkewSeconds: 60, nonceTtlSeconds: 120 },
  dockerProxyUrl: 'http://127.0.0.1:2375',
  bins: { systemctl: '/usr/bin/systemctl', journalctl: '/usr/bin/journalctl', docker: '/usr/bin/docker', tail: '/usr/bin/tail' },
  sampleIntervalSeconds: 10,
  services: [
    { unit: 'docker.service', label: 'Docker Engine', restart: true, reinforced: true },
    { unit: 'nginx.service', label: 'Nginx (proxy reverso)', restart: true },
    { unit: 'cron.service', label: 'Agendador (cron)', restart: true },
    { unit: 'ssh.service', label: 'SSH', restart: false },
    { unit: 'orvya-ops-agent.service', label: 'ops-agent', restart: false },
  ],
  oneshotJobs: { backup: 'orvya-backup.service', logrotate: 'orvya-logrotate.service' },
  logSources: {
    journald: ['docker.service', 'nginx.service', 'ssh.service', 'cron.service', 'orvya-ops-agent.service', 'orvya-backup.service'],
    files: [
      { id: 'syslog', path: '/var/log/syslog' },
      { id: 'auth', path: '/var/log/auth.log' },
      { id: 'nginx-access', path: '/var/log/nginx/access.log' },
      { id: 'nginx-error', path: '/var/log/nginx/error.log' },
    ],
  },
  backupsDir: '/var/backups/orvya',
  stateDir: '/var/lib/orvya-ops',
  bindMountAllowlist: ['/srv/orvya/apps/'],
  protectedVolumes: [],
  protectedNetworks: [...PROTECTED_NETWORKS],
  protectedProjects: [...PROTECTED_PROJECTS],
  allowedRegistries: ['docker.io', 'ghcr.io', 'quay.io'],
  allowedImagePatterns: [],
  allowedCapAdd: ['NET_BIND_SERVICE', 'CHOWN', 'SETUID', 'SETGID', 'FOWNER', 'DAC_OVERRIDE', 'KILL'],
  limits: {
    maxLogBytesPerRequest: 10 * 1024 * 1024,
    maxStreamsPerActor: 5,
    maxStreamMinutes: 30,
    maxRequestsPerSecond: 30,
    maxBodyBytes: 512 * 1024,
    requestTimeoutMs: 30_000,
  },
};

function merge<T>(base: T, over: any): T {
  if (over === undefined || over === null) return base;
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return over as T;
  const out: any = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = k in out ? merge(out[k], v) : v;
  return out;
}

export function loadConfig(path?: string): AgentConfig {
  let file: any = {};
  if (path) {
    const raw = readFileSync(path, 'utf8');
    file = JSON.parse(raw);
  }
  const cfg = merge(DEFAULT_CONFIG, file);
  if (typeof cfg.listen === 'string') cfg.listen = [cfg.listen as unknown as string];
  return cfg;
}

/** Chave de leitura opcional: quem só a possui não executa operações no host. */
export function loadReadSecret(): string | undefined {
  const s = process.env.OPS_AGENT_HMAC_READ_SECRET ?? '';
  if (!s) return undefined;
  if (s.length < 32) throw new Error('OPS_AGENT_HMAC_READ_SECRET curto (mínimo 32 caracteres).');
  return s;
}

export function loadSecret(): string {
  const s = process.env.OPS_AGENT_HMAC_SECRET ?? '';
  if (s.length < 32) throw new Error('OPS_AGENT_HMAC_SECRET ausente ou curto (mínimo 32 caracteres).');
  return s;
}
