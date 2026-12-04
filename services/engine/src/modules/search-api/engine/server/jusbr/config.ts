import { createHash } from 'node:crypto';
import type { JusbrAuthMethod } from '../../lib/jusbr';
import { getIntegration, type IntegrationState } from '../integrationConfig';
import type { CertificateInfo } from './certificate';
import { JusbrError } from './errors';
import { JUSBR_TIMING } from './timing';

/**
 * Configuração da integração JUS.BR (Painel › API Buscas › JUS.BR): a conta única da plataforma, as cotas
 * diárias, o ritmo (adaptativo ou fixo), as sessões simultâneas da conta e o interruptor. Nada disso vai para o `.env`. A conta entra no SSO de um destes modos
 * (`config.authMethod`):
 * - `CERTIFICATE`: certificado digital A1 (.pfx enviado no painel). Segredos `certificateKey` (chave
 *   privada em PEM) e `certificateChain` (cadeia em `PkiPath`); dados públicos em
 *   `config.certificate`. A chave TOTP é opcional: vale quando o SSO pede o segundo fator depois
 *   do certificado.
 * - `PASSWORD` (padrão das contas salvas antes do certificado): CPF no `config`; senha e chave
 *   TOTP nos segredos, ambas obrigatórias.
 * Segredos cifrados com AES-256-GCM (`integrationConfig`).
 */

/** Cotas padrão quando o painel deixa o campo vazio. */
export const DEFAULT_DAILY_QUOTA_OFFICE = 200;
export const DEFAULT_DAILY_QUOTA_GLOBAL = 1_000;

type AccountBase = {
  /** Chave TOTP em base32 (`null` só no modo certificado, sem segundo fator cadastrado). */
  totpSecret: string | null;
  /** Identifica a conta (hash das credenciais): outra conta invalida a sessão guardada. */
  fingerprint: string;
};

export type JusbrAccount =
  | (AccountBase & {
      method: 'PASSWORD';
      cpf: string;
      password: string;
      totpSecret: string;
    })
  | (AccountBase & {
      method: 'CERTIFICATE';
      privateKey: string;
      certChain: string;
      certificate: CertificateInfo;
    });

export type JusbrConfig = {
  enabled: boolean;
  authMethod: JusbrAuthMethod;
  /** Conexão 1 (a principal: também abre a sessão do SSO usada pelos TRTs). */
  account: JusbrAccount | null;
  /**
   * Conexões em ordem (`[conexão 1, conexão 2]`), `null` onde não há conta completa. Com as duas, as
   * consultas se revezam entre elas (`jusbrLaneIds`), cada uma com a própria sessão no SSO.
   */
  accounts: (JusbrAccount | null)[];
  /** Modo de entrada da conexão 2 (`null` sem conexão 2 salva). */
  authMethod2: JusbrAuthMethod | null;
  dailyQuotaOffice: number;
  dailyQuotaGlobal: number;
  /** Releitura semanal das coletas por OAB (item 3.5 do plano de buscas). */
  weeklyOabRerun: boolean;
  /** Ritmo global da conta: conservador (padrão) ou adaptativo, sem multiplicação por sessões. */
  pace: JusbrPaceMode;
  /** Sessões simultâneas da mesma conta no SSO (1 a 4; padrão 4), cada uma com o próprio token. */
  sessionLanes: number;
};

export type JusbrPaceMode = 'ADAPTIVE' | 'FIXED';

function fingerprint(...parts: string[]): string {
  return createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 32);
}

/** Modo de entrada salvo; contas anteriores ao certificado entram com CPF e senha. */
export function jusbrAuthMethod(state: IntegrationState): JusbrAuthMethod {
  return state.config.authMethod === 'CERTIFICATE' ? 'CERTIFICATE' : 'PASSWORD';
}

/** Conexões possíveis da integração (a 1 e a 2). */
export const JUSBR_CONNECTIONS = JUSBR_TIMING.maxConnections;

/**
 * Onde cada conexão guarda os dados: a 1 nos campos de sempre (`config.cpf`, `config.certificate`,
 * segredos `password`, `totpSecret`, `certificateKey`, `certificateChain`); a 2 em `config.account2`
 * (`authMethod`, `cpf`, `certificate`) e nos mesmos segredos com o sufixo `2`.
 */
export function connectionSecretKey(
  name: 'password' | 'totpSecret' | 'certificateKey' | 'certificateChain',
  index: number,
): string {
  return index === 0 ? name : `${name}${index + 1}`;
}

function connectionConfig(state: IntegrationState, index: number): Record<string, unknown> | null {
  if (index === 0) return state.config;
  const value = state.config[`account${index + 1}`];
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Modo de entrada da conexão `index` (`null` na 2 sem dados salvos). */
export function connectionAuthMethod(state: IntegrationState, index: number): JusbrAuthMethod | null {
  if (index === 0) return jusbrAuthMethod(state);
  const config = connectionConfig(state, index);
  if (!config) return null;
  return config.authMethod === 'CERTIFICATE' ? 'CERTIFICATE' : 'PASSWORD';
}

/** CPF salvo da conexão `index` (só no modo senha). */
export function connectionCpf(state: IntegrationState, index: number): string {
  const value = connectionConfig(state, index)?.cpf;
  return typeof value === 'string' ? value.replace(/\D/g, '') : '';
}

/** Dados públicos do certificado gravados no `config` ao salvar (conexão `index`, padrão a 1). */
export function storedCertificateInfo(state: IntegrationState, index = 0): CertificateInfo | null {
  const value = connectionConfig(state, index)?.certificate;
  if (typeof value !== 'object' || value === null) return null;
  const info = value as Record<string, unknown>;
  if (
    typeof info.holder !== 'string' ||
    typeof info.issuer !== 'string' ||
    typeof info.validFrom !== 'string' ||
    typeof info.validTo !== 'string' ||
    typeof info.fingerprint !== 'string'
  )
    return null;
  // Salvos antes do e-CNPJ: campo `cpf`, e o CNPJ ainda junto do nome ("NOME:CNPJ").
  const stored = info.document ?? info.cpf;
  const split = info.holder.match(/^(.*?):(\d{11}|\d{14})$/);
  return {
    holder: split ? split[1].trim() : info.holder,
    document: typeof stored === 'string' ? stored : split ? split[2] : null,
    issuer: info.issuer,
    validFrom: info.validFrom,
    validTo: info.validTo,
    fingerprint: info.fingerprint,
  };
}

function readAccount(state: IntegrationState, index = 0): JusbrAccount | null {
  const method = connectionAuthMethod(state, index);
  if (!method) return null;
  const secret = (name: Parameters<typeof connectionSecretKey>[0]) =>
    state.secrets[connectionSecretKey(name, index)] ?? '';
  const totpSecret = secret('totpSecret');
  if (method === 'CERTIFICATE') {
    const privateKey = secret('certificateKey');
    const certChain = secret('certificateChain');
    const certificate = storedCertificateInfo(state, index);
    if (!privateKey || !certChain || !certificate) return null;
    return {
      method: 'CERTIFICATE',
      privateKey,
      certChain,
      certificate,
      totpSecret: totpSecret || null,
      fingerprint: fingerprint('CERTIFICATE', privateKey, certChain, totpSecret),
    };
  }
  const cpf = connectionCpf(state, index);
  const password = secret('password');
  if (cpf.length !== 11 || !password || !totpSecret) return null;
  return {
    method: 'PASSWORD',
    cpf,
    password,
    totpSecret,
    // Mesma composição de antes do certificado: a sessão já guardada continua valendo.
    fingerprint: fingerprint(cpf, password, totpSecret),
  };
}

function quota(value: unknown, fallback: number): number {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isInteger(number) && number >= 0 ? number : fallback;
}

/** Titular da conta (CPF ou documento do certificado): duas conexões da mesma pessoa não valem. */
export function accountHolder(account: JusbrAccount): string | null {
  return account.method === 'PASSWORD' ? account.cpf : (account.certificate.document ?? null);
}

export function readJusbrConfig(state: IntegrationState): JusbrConfig {
  const accounts = Array.from({ length: JUSBR_CONNECTIONS }, (_, index) => readAccount(state, index));
  return {
    enabled: state.enabled,
    authMethod: jusbrAuthMethod(state),
    account: accounts[0],
    accounts,
    authMethod2: connectionAuthMethod(state, 1),
    dailyQuotaOffice: quota(state.config.dailyQuotaOffice, DEFAULT_DAILY_QUOTA_OFFICE),
    dailyQuotaGlobal: quota(state.config.dailyQuotaGlobal, DEFAULT_DAILY_QUOTA_GLOBAL),
    weeklyOabRerun: state.config.weeklyOabRerun === 'ON',
    pace: state.config.pace === 'ADAPTIVE' ? 'ADAPTIVE' : 'FIXED',
    sessionLanes: sessionLanes(state.config.sessionLanes),
  };
}

function sessionLanes(value: unknown): number {
  const number = value === null || value === '' ? NaN : Number(value);
  return Number.isInteger(number)
    ? Math.max(1, Math.min(JUSBR_TIMING.maxSessionLanes, number))
    : JUSBR_TIMING.maxSessionLanes;
}

export async function getJusbrConfig(options: { fresh?: boolean } = {}): Promise<JusbrConfig> {
  return readJusbrConfig(await getIntegration('JUSBR', options));
}

/** Configuração pronta para consultar: conta preenchida e integração ligada. */
export async function requireJusbrAccount(
  options: { allowDisabled?: boolean } = {},
): Promise<JusbrConfig & { account: JusbrAccount }> {
  const config = await getJusbrConfig();
  if (!config.account) throw new JusbrError('NOT_CONFIGURED');
  if (!config.enabled && !options.allowDisabled) throw new JusbrError('DISABLED');
  return { ...config, account: config.account };
}
