import type { PublicCourt, ServiceHeartbeat } from '@prisma/client';
import { COURT_ACCOUNT_ANCHOR, courtHref, SEARCH_API_ROUTES } from '../../features/admin/search-api/routes';
import { db } from '../db';
import { getIntegration, type IntegrationState } from '../integrationConfig';
import { readJusbrConfig, storedCertificateInfo } from '../jusbr/config';
import { jusbrSessionStatus } from '../jusbr/session';
import { captchaStatus } from '../publicCourts/admin';
import {
  ACCOUNT_CREDENTIAL_COURTS,
  ACCOUNT_PROFILES,
  accountCredentialView,
  type AccountCredentialView,
  type AccountKey,
} from '../publicCourts/courtAccount';
import {
  courtGrade,
  courtHasGrade,
  GRADE_LABELS,
  PUBLIC_COURT_DEFS,
  type PublicGrade,
} from '../publicCourts/courts';
import { integrationStatus, mask } from './integrations';

/**
 * API Buscas › Credenciais (`GET /api/platform/credentials`): as credenciais da plataforma usadas
 * pelas buscas — a conta do JUS.BR, as contas dos tribunais (Projudi do TJPR, eproc do TJPR, TJSC,
 * TJRS, TJRJ, TJMS e das seções do TRF4), a chave do 2Captcha e a do DataJud —, cada uma com a situação,
 * a identificação mascarada, quem usa, o último teste, o último uso, a data da troca
 * (`credentialsChangedAt`, gravada só quando usuário, senha, TOTP, certificado ou chave mudam) e o
 * link para editar. As credenciais são só da plataforma (nenhuma por escritório). Só leitura do
 * banco: nada consulta o tribunal nem o provedor, e nenhum segredo, chave privada, documento
 * completo ou token sai daqui (o navegador recebe só máscaras e datas).
 */

export type CredentialStatus = 'WORKING' | 'PROBLEM' | 'REFUSED' | 'UNVERIFIED' | 'OFF' | 'NOT_CONFIGURED';

export type PlatformCredential = {
  /** "JUSBR", "PUBLIC_TJPR", "TWOCAPTCHA", "DATAJUD". */
  key: string;
  label: string;
  /** Tipo da credencial ("Usuário, senha e TOTP", "Chave da API"). */
  kind: string;
  status: CredentialStatus;
  /** Detalhe da situação (recusa, desligada), sem dados da conta. */
  detail: string | null;
  /** Usuário, documento ou final da chave, com o meio oculto. */
  identity: string | null;
  /** Chave TOTP cadastrada (`null` quando a credencial não tem segundo fator). */
  secondFactor: boolean | null;
  /** Validade do certificado digital, quando houver. */
  expiresAt: string | null;
  usedBy: string[];
  lastTest: { at: string; ok: boolean; message: string } | null;
  lastUsedAt: string | null;
  changedAt: string | null;
  editHref: string;
};

/** CPF (11 dígitos) ou CNPJ (14) com o meio oculto, como o usuário das contas de tribunal. */
export function maskDocument(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length === 11) return `${digits.slice(0, 3)}.•••.•••-${digits.slice(9)}`;
  if (digits.length === 14) return `${digits.slice(0, 2)}.•••.•••/••••-${digits.slice(12)}`;
  return '•••';
}

/**
 * Mensagens de teste e de recusa vêm do código do Orvya, sem dados da conta; ainda assim, qualquer
 * sequência com cara de CPF ou CNPJ sai mascarada.
 */
export function scrubDocuments(text: string): string {
  return text.replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b|\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, (match) =>
    maskDocument(match),
  );
}

function lastTestOf(state: IntegrationState): PlatformCredential['lastTest'] {
  return state.lastTestAt
    ? {
        at: state.lastTestAt.toISOString(),
        ok: state.lastTestOk === true,
        message: scrubDocuments(state.lastTestMessage ?? ''),
      }
    : null;
}

function changedAtOf(state: IntegrationState): string | null {
  const value = state.config.credentialsChangedAt;
  return typeof value === 'string' ? value : null;
}

/** Último uso bem-sucedido pelo sinal do serviço (o worker o renova a cada consulta que dá certo). */
function lastOk(heartbeat: ServiceHeartbeat | undefined): string | null {
  return heartbeat?.ok ? heartbeat.lastSeenAt.toISOString() : null;
}

async function jusbrCredential(heartbeat: ServiceHeartbeat | undefined): Promise<PlatformCredential> {
  const state = await getIntegration('JUSBR');
  const config = readJusbrConfig(state);
  const certificate = config.authMethod === 'CERTIFICATE' ? storedCertificateInfo(state) : null;
  const cpf = typeof state.config.cpf === 'string' ? state.config.cpf : '';
  const session = config.account ? await jusbrSessionStatus() : null;
  const status = integrationStatus('JUSBR', state, heartbeat);
  return {
    key: 'JUSBR',
    label: 'JUS.BR (PDPJ)',
    kind: config.authMethod === 'CERTIFICATE' ? 'Certificado digital A1' : 'CPF, senha e TOTP do SSO',
    status: session?.refused ? 'REFUSED' : status,
    detail: session?.refused
      ? 'O JUS.BR recusou a conta: o uso automático está suspenso até salvar de novo ou testar.'
      : null,
    identity:
      config.authMethod === 'CERTIFICATE'
        ? certificate
          ? `Certificado A1${certificate.document ? ` · ${maskDocument(certificate.document)}` : ''}`
          : null
        : cpf
          ? maskDocument(cpf)
          : null,
    secondFactor: Boolean(state.secrets.totpSecret),
    expiresAt: certificate?.validTo ?? null,
    usedBy: ['Consulta processual', 'Monitoramento', 'Alternativa nacional dos tribunais'],
    lastTest: lastTestOf(state),
    lastUsedAt: lastOk(heartbeat),
    changedAt: changedAtOf(state),
    editHref: SEARCH_API_ROUTES.jusbr,
  };
}

/** "TJPR — eproc (2º grau)": o conector e as instâncias que o perfil lê com a conta. */
function profileLabel(key: AccountKey): string {
  const profile = ACCOUNT_PROFILES[key];
  const appeal = key.endsWith('_G2');
  const court = (appeal ? key.slice(0, -3) : key) as PublicCourt;
  // Sem perfil próprio de 2º grau nem conector do recurso, a mesma conta lê as duas instâncias no
  // próprio sistema (o Projudi do TJPR).
  const bothGrades =
    !appeal &&
    !(`${key}_G2` in ACCOUNT_PROFILES) &&
    !PUBLIC_COURT_DEFS[court].appealCourt &&
    courtGrade(court) === 'G1' &&
    courtHasGrade(court, 'G2');
  const grades: PublicGrade[] = appeal ? ['G2'] : bothGrades ? ['G1', 'G2'] : [courtGrade(court)];
  const instances = grades.length > 1 ? '1º e 2º grau' : GRADE_LABELS[grades[0]];
  return `${PUBLIC_COURT_DEFS[court].acronym} — ${profile.system} (${instances})`;
}

function accountStatus(view: AccountCredentialView): { status: CredentialStatus; detail: string | null } {
  if (!view.configured) return { status: 'NOT_CONFIGURED', detail: null };
  if (view.refused) return { status: 'REFUSED', detail: scrubDocuments(view.refused) };
  if (!view.useAccount) return { status: 'OFF', detail: 'Desligada: o conector usa a consulta pública.' };
  const failedAt = view.lastTest && !view.lastTest.ok ? Date.parse(view.lastTest.at) : 0;
  const okAt = Math.max(
    view.loggedAt ? Date.parse(view.loggedAt) : 0,
    view.lastTest?.ok ? Date.parse(view.lastTest.at) : 0,
  );
  if (failedAt > okAt) return { status: 'PROBLEM', detail: null };
  return { status: okAt > 0 ? 'WORKING' : 'UNVERIFIED', detail: null };
}

function accountCredential(view: AccountCredentialView): PlatformCredential {
  const def = PUBLIC_COURT_DEFS[view.court];
  const byDocument = ACCOUNT_PROFILES[view.court].username === 'document';
  return {
    key: view.integration,
    label: `${def.acronym} — ${view.system}`,
    kind: `${byDocument ? 'CPF/CNPJ' : 'Usuário'}, senha e TOTP`,
    ...accountStatus(view),
    identity: view.username,
    secondFactor: view.hasTotp,
    expiresAt: null,
    usedBy: view.usedBy.map(profileLabel),
    lastTest: view.lastTest ? { ...view.lastTest, message: scrubDocuments(view.lastTest.message) } : null,
    lastUsedAt: view.lastUsedAt,
    changedAt: view.changedAt,
    editHref: `${courtHref(def.slug)}#${COURT_ACCOUNT_ANCHOR}`,
  };
}

async function captchaCredential(): Promise<PlatformCredential> {
  const [state, status, last] = await Promise.all([
    getIntegration('TWOCAPTCHA'),
    captchaStatus(),
    db.captchaSolve.findFirst({ orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
  ]);
  const mapped: CredentialStatus = !status.configured
    ? 'NOT_CONFIGURED'
    : status.status === 'WORKING'
      ? 'WORKING'
      : status.status === 'DISABLED'
        ? 'OFF'
        : status.status === 'UNVERIFIED'
          ? 'UNVERIFIED'
          : 'PROBLEM';
  return {
    key: 'TWOCAPTCHA',
    label: '2Captcha',
    kind: 'Chave da API',
    status: mapped,
    detail: null,
    identity: mask('apiKey', state.secrets.apiKey),
    secondFactor: null,
    expiresAt: null,
    usedBy: ['Consultas públicas com CAPTCHA'],
    lastTest: lastTestOf(state),
    lastUsedAt: last?.createdAt.toISOString() ?? null,
    changedAt: changedAtOf(state),
    editHref: SEARCH_API_ROUTES.captcha,
  };
}

async function datajudCredential(heartbeat: ServiceHeartbeat | undefined): Promise<PlatformCredential> {
  const state = await getIntegration('DATAJUD');
  return {
    key: 'DATAJUD',
    label: 'DataJud',
    kind: 'Chave pública',
    status: integrationStatus('DATAJUD', state, heartbeat),
    detail: null,
    identity: mask('apiKey', state.secrets.apiKey),
    secondFactor: null,
    expiresAt: null,
    usedBy: ['Capa e andamentos dos processos cadastrados'],
    lastTest: lastTestOf(state),
    lastUsedAt: lastOk(heartbeat),
    changedAt: changedAtOf(state),
    editHref: SEARCH_API_ROUTES.datajud,
  };
}

/** JUS.BR, as contas dos tribunais, o 2Captcha e o DataJud, nesta ordem. */
export async function listPlatformCredentials(): Promise<{ items: PlatformCredential[] }> {
  const heartbeats = new Map(
    (await db.serviceHeartbeat.findMany({ where: { service: { in: ['JUSBR', 'DATAJUD'] } } })).map((row) => [
      row.service as string,
      row,
    ]),
  );
  const [jusbr, accounts, captcha, datajud] = await Promise.all([
    jusbrCredential(heartbeats.get('JUSBR')),
    Promise.all(ACCOUNT_CREDENTIAL_COURTS.map((court) => accountCredentialView(court))),
    captchaCredential(),
    datajudCredential(heartbeats.get('DATAJUD')),
  ]);
  return { items: [jusbr, ...accounts.map(accountCredential), captcha, datajud] };
}
