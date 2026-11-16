import { useTestAction } from '../../ui';

// Tipos e partes comuns às abas de Integrações.

/** Contas de cobrança dos escritórios num provedor (A2). */
export interface TenantProviderStats {
  accounts: number;
  withError: number;
  lastEventAt: string | null;
  /** Certificados da API Pix (Efí): enviados e vencidos/vencendo em até 30 dias. */
  certificates?: number;
  certificatesExpiring?: number;
}
export interface Integrations {
  asaas: { mode: 'SIMULATED' | 'SANDBOX' | 'PRODUCTION' | 'DISCONNECTED'; status?: 'CONNECTED' | 'INCOMPLETE' | 'DISCONNECTED' | 'SIMULATED' | 'FAILED'; webhookError?: string | null; source: 'env' | 'db' | null; keyMasked: string | null; baseUrl: string | null; webhookUrl: string; webhookId: string | null; lastEventAt: string | null; failed24h: number; tokenConfigured: boolean };
  asaasTenants: TenantProviderStats;
  efiTenants?: TenantProviderStats;
  smtp: { configured: boolean; source: 'env' | 'db' | null; host: string | null; port: number | null; security: string | null; user: string | null; fromName: string | null; fromEmail: string | null; passwordSet: boolean };
  storage: StorageView;
  google: { source: 'env' | 'db' | null; enabled: boolean; active: boolean; clientId: string | null; secretMasked: string | null; redirectUri: string; javascriptOrigin: string; scopes: string[]; lastTest: { ok: boolean; at: string; error?: string } | null };
  odsign: {
    source: 'env' | 'db' | null; enabled: boolean; active: boolean; clientId: string | null; secretMasked: string | null; eventsSecretMasked: string | null;
    redirectUri: string; eventsUrl: string; odsignUrl: string; scopes: string[]; lastTest: { ok: boolean; at: string; error?: string } | null;
    events: { lastReceivedAt: string | null; failed24h: number }; connections: { active: number; reconnect: number };
  };
  /** SMS+: códigos por SMS do cadastro, do acesso e da recuperação de senha. */
  sms: {
    configured: boolean;
    enabled: boolean;
    active: boolean;
    environment: 'SANDBOX' | 'PRODUCTION' | null;
    tokenMasked: string | null;
    webhookTokenMasked: string | null;
    webhookUrl: string;
    updatedAt: string | null;
    lastTest: { ok: boolean; at: string; error?: string; balance?: number | null; smsAvailable?: number | null } | null;
    lastWebhookAt: string | null;
  };
}
/** Destino dos arquivos: MinIO da instalação (.env) ou a conexão Amazon S3 salva no Super Admin. */
export interface StorageView {
  source: 'env' | 'db';
  provider: 'MINIO' | 'S3';
  endpoint: string | null;
  region: string;
  bucket: string;
  accessKeyId: string | null;
  secretMasked: string | null;
  forcePathStyle: boolean;
  updatedAt: string | null;
  usedBytes: number | string;
  copy: { status: 'QUEUED' | 'RUNNING' | 'DONE' | 'DONE_WITH_ERRORS' | 'FAILED'; bucket: string; queuedAt: string; startedAt?: string; finishedAt?: string; copied: number; skipped: number; failed: number; errors?: string[] } | null;
}
export const COPY_STATUS_LABEL: Record<NonNullable<StorageView['copy']>['status'], string> = {
  QUEUED: 'Na fila',
  RUNNING: 'Copiando',
  DONE: 'Concluída',
  DONE_WITH_ERRORS: 'Concluída com falhas',
  FAILED: 'Falhou',
};
export const copyActive = (c: StorageView['copy']) => c?.status === 'QUEUED' || c?.status === 'RUNNING';
export type TestResult = { ok: boolean; error?: string; code?: string; walletId?: string; info?: unknown };

/** Teste de integração: andamento e desfecho no mesmo aviso; o cabeçalho da página mostra o último resultado gravado. */
export function useIntegrationTest(path: string, loading?: string) {
  return useTestAction<TestResult, unknown>(path, {
    loading,
    outcome: (r) => (r.ok ? { tone: 'success', message: 'Teste concluído com sucesso.', description: r.walletId ? `Carteira ${r.walletId}` : undefined } : { tone: 'error', message: r.error ?? 'O teste não passou.' }),
  });
}
export type IntegrationTest = ReturnType<typeof useIntegrationTest>;
