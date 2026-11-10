// Shim de core/config.ts: só as variáveis usadas pelos arquivos copiados. Validado na primeira leitura, para que
// as rotas que não acessam banco, Redis ou segredos funcionem sem elas.
export interface AppConfig {
  NODE_ENV: string;
  APP_URL: string;
  DATABASE_ADMIN_URL: string;
  REDIS_URL: string;
  REDIS_KEY_PREFIX: string;
  ENCRYPTION_KEY: string;
  ENCRYPTION_KEY_PREVIOUS?: string;
  RATE_LIMIT_EXEMPT_IPS: string;
  /** Vazio desativa o terminal do Super Admin. */
  CLI_SSH_CONFIG: string;
  CLI_MAX_CONNECTIONS: number;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Variável de ambiente ausente: ${name}`);
  return value;
}

let cached: AppConfig | null = null;

export function config(): AppConfig {
  if (!cached) {
    cached = {
      NODE_ENV: process.env.NODE_ENV || 'development',
      APP_URL: process.env.APP_URL || 'http://localhost:8088',
      DATABASE_ADMIN_URL: required('DATABASE_ADMIN_URL'),
      REDIS_URL: required('REDIS_URL'),
      REDIS_KEY_PREFIX: process.env.REDIS_KEY_PREFIX ?? '',
      ENCRYPTION_KEY: required('ENCRYPTION_KEY'),
      ENCRYPTION_KEY_PREVIOUS: process.env.ENCRYPTION_KEY_PREVIOUS || undefined,
      RATE_LIMIT_EXEMPT_IPS: process.env.RATE_LIMIT_EXEMPT_IPS || '127.0.0.1,::1',
      CLI_SSH_CONFIG: process.env.CLI_SSH_CONFIG ?? '',
      CLI_MAX_CONNECTIONS: Math.min(64, Math.max(1, Number(process.env.CLI_MAX_CONNECTIONS) || 16)),
    };
  }
  return cached;
}
