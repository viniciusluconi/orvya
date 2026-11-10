import { z } from 'zod';

export const DATABASE_ENGINE_LABEL = {
  RDS_POSTGRES: 'Amazon RDS para PostgreSQL',
  AURORA_POSTGRES: 'Amazon Aurora PostgreSQL',
  POSTGRES: 'Outro PostgreSQL compatível',
} as const;
export type DatabaseEngine = keyof typeof DATABASE_ENGINE_LABEL;

const host = z.string().trim().min(1).max(253).toLowerCase()
  .refine(v => /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(v), 'Informe apenas o endereço do servidor, sem https:// ou portas.');
const login = z.string().trim().min(1).max(63).regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/, 'Use letras, números e sublinhado.');
const secret = z.string().max(1024).optional();
export const databaseConnectionSchema = z.object({
  name: z.string().trim().min(2).max(80),
  engine: z.enum(['RDS_POSTGRES', 'AURORA_POSTGRES', 'POSTGRES']),
  host,
  port: z.coerce.number().int().min(1).max(65535).default(5432),
  database: z.string().trim().min(1).max(63).regex(/^[a-zA-Z_][a-zA-Z0-9_-]*$/, 'Nome de banco inválido.'),
  sslMode: z.enum(['verify-full', 'require', 'disable']).default('verify-full'),
  caCertificate: z.string().max(300_000).optional(),
  appUser: login.default('orvya_app'),
  appPassword: secret,
  adminUser: login.default('orvya_admin'),
  adminPassword: secret,
  ownerUser: login.optional().or(z.literal('')),
  ownerPassword: secret,
}).strict().superRefine((v, ctx) => {
  if (v.engine !== 'POSTGRES' && !/\.rds\.amazonaws\.com(?:\.cn)?$/.test(v.host))
    ctx.addIssue({ code: 'custom', path: ['host'], message: 'Informe o endpoint do Amazon RDS ou Aurora.' });
  if (v.engine !== 'POSTGRES' && v.sslMode === 'disable')
    ctx.addIssue({ code: 'custom', path: ['sslMode'], message: 'Conexões Amazon RDS e Aurora exigem TLS.' });
  if (v.appUser === v.adminUser)
    ctx.addIssue({ code: 'custom', path: ['adminUser'], message: 'Use usuários diferentes para a aplicação e a administração.' });
  if (v.caCertificate && !/^(?:\s*-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----\s*)+$/.test(v.caCertificate))
    ctx.addIssue({ code: 'custom', path: ['caCertificate'], message: 'Informe os certificados de autoridade no formato PEM.' });
});
export type DatabaseConnectionInput = z.infer<typeof databaseConnectionSchema>;
export const databaseCredentialRemovalSchema = z.object({
  credentials: z.array(z.enum(['app', 'admin', 'owner'])).min(1),
}).strict();
export const databaseTransferSchema = z.object({
  mode: z.enum(['COPY_AND_SWITCH', 'SWITCH']),
  confirmName: z.string().min(1).max(80),
  backupConfirmed: z.literal(true),
}).strict();
export type DatabaseTransferInput = z.infer<typeof databaseTransferSchema>;
export interface DatabaseCheck { key: string; label: string; ok: boolean; message: string }
export interface DatabaseTestResult {
  testedAt: string;
  connected: boolean;
  ready: boolean;
  empty: boolean;
  version: string | null;
  checks: DatabaseCheck[];
}
export interface DatabaseConnectionView extends Omit<DatabaseConnectionInput, 'appPassword' | 'adminPassword' | 'ownerPassword' | 'caCertificate'> {
  id: string;
  hasAppPassword: boolean;
  hasAdminPassword: boolean;
  hasOwnerPassword: boolean;
  hasCaCertificate: boolean;
  active: boolean;
  updatedAt: string;
  lastTest: DatabaseTestResult | null;
}
export interface DatabaseOperation {
  id: string;
  targetId: string;
  targetName: string;
  mode: DatabaseTransferInput['mode'];
  status: 'QUEUED' | 'DRAINING' | 'COPYING' | 'VALIDATING' | 'SWITCHING' | 'DONE' | 'FAILED';
  message: string;
  startedAt: string;
  finishedAt?: string;
}
export interface DatabaseOverview {
  current: { name: string; host: string; port: number; database: string; engine: DatabaseEngine; sslMode: string; connectionId: string | null };
  connections: DatabaseConnectionView[];
  operation: DatabaseOperation | null;
  capabilities: { persistentControl: boolean; canTransfer: boolean; canCopy: boolean; reason: string | null };
}
