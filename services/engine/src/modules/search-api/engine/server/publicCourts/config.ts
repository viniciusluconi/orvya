import type { PublicCourt } from '@prisma/client';
import { isValidCnjNumber } from '../../lib/cnj';
import { getIntegration, type IntegrationState } from '../integrationConfig';
import { ACCOUNT_PROFILES, accountKeyFor, isAccountCourt } from './courtAccount';
import { isLaborCourt, PUBLIC_COURT_DEFS, type PublicGrade } from './courts';
import { SEARCH_POLICY } from '../searchPolicy';

/**
 * Configuração de cada conector (`IntegrationConfig` `PUBLIC_<TRIBUNAL>`), editada no painel:
 * - `enabled`: o conector consulta (sem a linha gravada, desativado);
 * - `captchaAuto`: resolver o CAPTCHA do portal pelo 2Captcha. Desligado por padrão: o
 *   administrador liga só quando as condições de acesso do tribunal permitem;
 * - `dailyLimit`: teto de consultas por dia (horário de Brasília), sem contar os testes; 0 = sem
 *   teto;
 * - avançadas: `intervalSeconds` (espaço mínimo entre o início de duas consultas ao tribunal, em
 *   todo o Orvya), `concurrency` (consultas ao mesmo tempo no tribunal, `courtConcurrency`),
 *   `maxMovementPages` (e-SAJ: páginas de 5 andamentos lidas por consulta; o que faltar vem nas
 *   consultas seguintes, a partir da página em que a anterior parou) e
 *   `testNumber` (processo de referência do "Testar conexão"; vazio = número sintético, cuja
 *   resposta "não encontrado" também comprova o fluxo);
 * - `useAccount` (Projudi do TJPR e eproc do TJPR, TJSC, TJRS, TJRJ, TJMS, JFPR, JFSC e JFRS): consultas com a
 *   conta da plataforma no sistema do tribunal (`courtAccount.ts`), com o usuário (CPF/CNPJ no
 *   Projudi) no `config` e senha e chave TOTP nos segredos cifrados;
 * - `captchaTokenReuse` e `captchaTokenMaxUses` (PJe-JT dos TRTs): reaproveitar o token devolvido
 *   depois de um CAPTCHA aceito em até N consultas do regional (`captchaTokens.ts`, decisão D2 do
 *   plano dos TRTs). Ligado por padrão nos TRTs; o administrador desliga sem desligar o conector;
 * - `appellate` (conectores com perfil de 2º grau ou de turma recursal, `courts.ts`): ler também o
 *   recurso e as ações originárias do tribunal (origem "0000"). Ligado por padrão; desligado, só o
 *   1º grau (o JUS.BR atende o resto). Vale a mesma conta, o mesmo CAPTCHA e o mesmo teto diário.
 */

export type PublicCourtConfig = {
  court: PublicCourt;
  enabled: boolean;
  captchaAuto: boolean;
  dailyLimit: number;
  intervalSeconds: number;
  /** Consultas ao mesmo tempo no tribunal (o intervalo continua valendo entre os inícios). */
  concurrency: number;
  maxMovementPages: number;
  testNumber: string | null;
  /** Projudi do TJPR e eproc do TJPR/TJSC/TJRS/TJRJ/TJMS/JFPR/JFSC/JFRS: consultar com a conta (usuário, senha e TOTP). */
  useAccount: boolean;
  /** PJe-JT: reaproveitar o `captchaToken` da API (sempre `false` nos demais sistemas). */
  captchaTokenReuse: boolean;
  captchaTokenMaxUses: number;
  /** Ler o 2º grau e a turma recursal (perfis `appellate`). */
  appellate: boolean;
  /**
   * Tribunal ligado só pelo JUS.BR (03/12/2026: TRT1, 3, 12 e 23, que recusam o IP da produção e as
   * VMs de saída; TJES e TJPI, cujo portal manda a consulta para o JUS.BR): nenhuma consulta ao
   * sistema do tribunal (sem login e sem CAPTCHA); a busca e o monitoramento vão direto ao
   * JUS.BR/DJEN. Fica ligado no painel para controle. Vale para qualquer tribunal.
   */
  jusbrOnly: boolean;
};

export const PUBLIC_COURT_LIMITS = {
  dailyLimit: { min: 0, max: 100_000 },
  intervalSeconds: { min: 2, max: 600 },
  concurrency: { min: 1, max: 4 },
  maxMovementPages: { min: 1, max: 200 },
  captchaTokenMaxUses: { min: 1, max: 200 },
} as const;

const DEFAULTS = {
  dailyLimit: 2_000,
  intervalSeconds: SEARCH_POLICY.intervalMs / 1000,
  concurrency: SEARCH_POLICY.concurrency,
  maxMovementPages: 60,
  captchaTokenMaxUses: 20,
} as const;

function integer(value: unknown, fallback: number, limits: { min: number; max: number }): number {
  const number =
    typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  if (!Number.isInteger(number)) return fallback;
  return Math.min(limits.max, Math.max(limits.min, number));
}

export function readPublicCourtConfig(court: PublicCourt, state: IntegrationState): PublicCourtConfig {
  const def = PUBLIC_COURT_DEFS[court];
  const testNumber =
    typeof state.config.testNumber === 'string' ? state.config.testNumber.replace(/\D/g, '') : '';
  return {
    court,
    enabled: state.enabled,
    captchaAuto: state.config.captchaAuto === true,
    dailyLimit: integer(state.config.dailyLimit, DEFAULTS.dailyLimit, PUBLIC_COURT_LIMITS.dailyLimit),
    intervalSeconds: integer(
      state.config.intervalSeconds,
      DEFAULTS.intervalSeconds,
      PUBLIC_COURT_LIMITS.intervalSeconds,
    ),
    concurrency: integer(
      state.config.concurrency,
      DEFAULTS.concurrency,
      PUBLIC_COURT_LIMITS.concurrency,
    ),
    maxMovementPages: integer(
      state.config.maxMovementPages,
      DEFAULTS.maxMovementPages,
      PUBLIC_COURT_LIMITS.maxMovementPages,
    ),
    testNumber: testNumber.length === 20 && isValidCnjNumber(testNumber) ? testNumber : null,
    useAccount: state.config.useAccount === true,
    captchaTokenReuse: def.adapter === 'PJE_JT' && state.config.captchaTokenReuse !== false,
    captchaTokenMaxUses: integer(
      state.config.captchaTokenMaxUses,
      DEFAULTS.captchaTokenMaxUses,
      PUBLIC_COURT_LIMITS.captchaTokenMaxUses,
    ),
    appellate: state.config.appellate !== false,
    jusbrOnly: state.config.jusbrOnly === true,
  };
}

/**
 * Configuração única dos TRTs (aba "TRTs (PJe-JT)" do painel, integração `PJE_JT`): o interruptor
 * geral, o login pelo PDPJ com a conta do JUS.BR (`useAccount`, `pjeJtAccount.ts`), o CAPTCHA como
 * reserva e o ritmo valem para os 24 regionais. Cada TRT guarda só o próprio interruptor e o
 * processo de referência (`PUBLIC_TRT<N>`). Sem a integração gravada, vale a configuração antiga de
 * cada TRT, sem login.
 */
export const PJE_JT_GROUP_KEYS = [
  'useAccount',
  'captchaAuto',
  'captchaTokenReuse',
  'captchaTokenMaxUses',
  'dailyLimit',
  'intervalSeconds',
  'concurrency',
  'appellate',
] as const;

export function withPjeJtGroup(state: IntegrationState, group: IntegrationState): IntegrationState {
  if (!group.exists) return { ...state, config: { ...state.config, useAccount: false } };
  const shared = Object.fromEntries(
    PJE_JT_GROUP_KEYS.filter((key) => group.config[key] !== undefined).map((key) => [key, group.config[key]]),
  );
  return { ...state, enabled: state.enabled && group.enabled, config: { ...state.config, ...shared } };
}

export async function getPublicCourtConfig(
  court: PublicCourt,
  options: { fresh?: boolean } = {},
): Promise<PublicCourtConfig> {
  const own = await getIntegration(PUBLIC_COURT_DEFS[court].integration, options);
  const state = isLaborCourt(court) ? withPjeJtGroup(own, await getIntegration('PJE_JT', options)) : own;
  const config = readPublicCourtConfig(court, state);
  // Conta emprestada (o TRF4 usa a conta da JFPR, no mesmo realm): sem escolha própria no cartão, o
  // "consultar com a conta" segue o da conta.
  if (
    isAccountCourt(court) &&
    ACCOUNT_PROFILES[court].integration !== PUBLIC_COURT_DEFS[court].integration &&
    typeof state.config.useAccount !== 'boolean'
  )
    config.useAccount =
      (await getIntegration(ACCOUNT_PROFILES[court].integration, options)).config.useAccount === true;
  return config;
}

/** Leitura autenticada: a conta do tribunal (`courtAccount.ts`) ou, nos TRTs, o login pelo PDPJ. */
export function readsWithAccount(court: PublicCourt, config: Pick<PublicCourtConfig, 'useAccount'>): boolean {
  return config.useAccount && (isAccountCourt(court) || isLaborCourt(court));
}

/**
 * Consultas ao mesmo tempo que o limitador permite no tribunal: a `concurrency` do conector ou, com
 * a conta da plataforma (`useAccount`), no máximo as sessões simultâneas do perfil da conta
 * (`sessionLanes` em `courtAccount.ts`). Cada vaga usa a própria sessão do sistema, porque o sistema
 * guarda nela o processo aberto (no Projudi, as abas do processo seguem o último aberto na sessão).
 */
export function courtConcurrency(config: PublicCourtConfig, grade?: PublicGrade): number {
  if (!config.useAccount || !isAccountCourt(config.court)) return config.concurrency;
  return Math.max(
    1,
    Math.min(config.concurrency, ACCOUNT_PROFILES[accountKeyFor(config.court, grade)].sessionLanes),
  );
}
