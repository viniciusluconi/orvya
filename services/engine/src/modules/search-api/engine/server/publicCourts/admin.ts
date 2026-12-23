import {
  searchApiCourtUpdateSchema as publicCourtSettingsSchema,
  searchApiCaptchaUpdateSchema as captchaSettingsSchema,
  searchApiTrtUpdateSchema,
} from '@orvya/shared';
export {
  searchApiCourtUpdateSchema as publicCourtSettingsSchema,
  searchApiCaptchaUpdateSchema as captchaSettingsSchema,
} from '@orvya/shared';
import type { PublicCourt } from '@prisma/client';
import { formatCnjNumber, isValidCnjNumber } from '../../lib/cnj';
import { db } from '../db';
import { badRequest } from '../errors';
import { reportService } from '../heartbeat';
import { getIntegration, recordIntegrationTest, saveIntegration } from '../integrationConfig';
import type { PageQuery } from '../../lib/schemas/pagination';
import { toPage } from '../../lib/schemas/pagination';
import {
  captchaBalance,
  CaptchaError,
  captchaMessage,
  getCaptchaConfig,
  recordCaptchaBalance,
} from './captcha';
import { budgetView } from './captchaBudget';
import { getPublicCourtConfig, PJE_JT_GROUP_KEYS, readPublicCourtConfig } from './config';
import { forgetPjeJtSessions, testPjeJtLogin } from './pjeJtAccount';
import { readJusbrConfig } from '../jusbr/config';
import { jusbrSessionStatus } from '../jusbr/session';
import {
  chosenCourtRoute,
  courtGrade,
  courtHasGrade,
  GRADE_LABELS,
  gradeProfiles,
  isLaborCourt,
  PUBLIC_COURT_DEFS,
  PUBLIC_COURTS,
  PUBLIC_GRADES,
  publicSystemLabel,
  type PublicCourtDef,
  type PublicGrade,
  type PublicSystem,
} from './courts';
import {
  courtStats,
  courtStatusFrom,
  emptyStats,
  lastEvents,
  periodStart,
  recentStatusEvents,
  todayCount,
  type PublicCourtStatus,
  type StatsPeriod,
} from './events';
import { eprocFormUrl, eprocLoginRequired, trf4SearchUrl } from './connectors';
import { courtLimiterState } from './limiter';
import { parseCaptcha, parseEprocForm, parseProjudiAccountForm, parseProjudiForm } from './parsers';
import { pjeJtInstance } from './pjeJt';
import { queryPublicCourt } from './service';
import { PROJUDI_ACCOUNT_SEARCH_URL, testProjudiLogin, withProjudiAccount } from './projudiAccount';
import { accountKeyFor, courtAccountView, isAccountCourt, testCourtLogin } from './courtAccount';
import { browserHostsOfProfiles, createBrowserFetch } from './browserFetch';
import { CourtSession, type FetchLike } from './session';
import { courtFetch } from './egress';
import { logServerFailure } from '../securityLog';
import { PUBLIC_ERROR_MESSAGES, PublicCourtError, SYSTEM_DOWN_CODES, type PublicCourtErrorCode } from './types';

/**
 * Painel › API Buscas (`/admin/api-buscas`; até 18/10/2026 em Integrações › Consultas públicas):
 * visão geral, página de cada tribunal (`tribunais/<slug>`: estado, estatísticas, histórico e
 * configurações) e o 2Captcha. Tudo calculado dos registros (`PublicLookupEvent`, `CaptchaSolve`,
 * `ApiRateState`, `IntegrationConfig`), nunca de contadores em memória.
 */

// ---------- Visão geral ----------

/**
 * Tribunal ligado só pelo JUS.BR (`jusbrOnly`): a situação é a da rota do JUS.BR (conta configurada,
 * integração ligada e login sem suspensão), sem consulta ao PJe do regional nem login novo no SSO.
 */
async function jusbrRoute(): Promise<{ ok: boolean; message: string }> {
  const [jusbr, session] = await Promise.all([getIntegration('JUSBR'), jusbrSessionStatus()]);
  if (!jusbr.enabled || !readJusbrConfig(jusbr).account)
    return { ok: false, message: 'Consultado só pelo JUS.BR, mas o JUS.BR está desligado ou sem conta.' };
  if (session.refused)
    return { ok: false, message: 'Consultado só pelo JUS.BR, mas o login do JUS.BR está suspenso.' };
  return { ok: true, message: 'Consultado só pelo JUS.BR (sem o sistema do tribunal, sem login e sem CAPTCHA).' };
}

async function courtState(court: PublicCourt) {
  const [config, events, limiter] = await Promise.all([
    getPublicCourtConfig(court),
    recentStatusEvents(court),
    courtLimiterState(court),
  ]);
  if (config.enabled && config.jusbrOnly) {
    const route = await jusbrRoute();
    return {
      config,
      limiter,
      status: (route.ok ? 'WORKING' : 'ERROR') as PublicCourtStatus,
      message: route.message,
    };
  }
  return { config, limiter, ...courtStatusFrom(config.enabled, events, limiter) };
}

export async function publicCourtsOverview(period: StatsPeriod) {
  const [stats, last, states, captcha] = await Promise.all([
    courtStats(period),
    lastEvents(),
    Promise.all(PUBLIC_COURTS.map((court) => courtState(court))),
    captchaSummary(),
  ]);
  const courts = PUBLIC_COURTS.map((court, index) => {
    const def = PUBLIC_COURT_DEFS[court];
    const state = states[index];
    const courtStats = stats.get(court) ?? emptyStats();
    return {
      court,
      acronym: def.acronym,
      slug: def.slug,
      label: def.label,
      systemLabel: def.systemLabel,
      jusbrOnly: state.config.jusbrOnly,
      status: state.status,
      message: state.message,
      success: courtStats.success,
      notFound: courtStats.notFound,
      errors: courtStats.errors,
      total: courtStats.total,
      officesServed: courtStats.officesServed,
      duplicatesAvoided: courtStats.duplicatesAvoided,
      captchaAvoided: courtStats.captchaAvoided,
      costUsd: courtStats.costUsd,
      lastQueryAt: last.get(court)?.at ?? null,
    };
  });
  const count = (statuses: PublicCourtStatus[]) =>
    courts.filter((item) => statuses.includes(item.status)).length;
  return {
    period,
    summary: {
      working: count(['WORKING']),
      problem: count(['UNSTABLE', 'ERROR']),
      disabled: count(['DISABLED']),
      unverified: count(['UNVERIFIED']),
    },
    courts,
    captcha,
  };
}

// ---------- TRTs (PJe-JT) ----------

const LABOR_COURTS = PUBLIC_COURTS.filter((court) => isLaborCourt(court));

/**
 * Aba "TRTs (PJe-JT)": a configuração única dos 24 regionais (integração `PJE_JT`, `config.ts`), a
 * conta do JUS.BR que abre a sessão do PDPJ e a tabela compacta de cada TRT (interruptor próprio,
 * situação, resultados no período e último teste).
 */
export async function trtOverview(period: StatsPeriod) {
  const [group, stats, last, rows, jusbr, session, captcha] = await Promise.all([
    getIntegration('PJE_JT'),
    courtStats(period),
    lastEvents(),
    Promise.all(
      LABOR_COURTS.map(async (court) => {
        const [own, state] = await Promise.all([
          getIntegration(PUBLIC_COURT_DEFS[court].integration),
          courtState(court),
        ]);
        return { own, state };
      }),
    ),
    getIntegration('JUSBR'),
    jusbrSessionStatus(),
    getCaptchaConfig(),
  ]);
  // Antes da primeira gravação, os valores do TRT1 (iguais nos regionais) e o login desligado.
  const base = group.exists ? group : { ...rows[0].own, enabled: true };
  const settings = readPublicCourtConfig('TRT1', {
    ...base,
    config: { ...base.config, useAccount: group.exists && group.config.useAccount === true },
  });
  const courts = LABOR_COURTS.map((court, index) => {
    const def = PUBLIC_COURT_DEFS[court];
    const { own, state } = rows[index];
    const courtStats = stats.get(court) ?? emptyStats();
    return {
      court,
      slug: def.slug,
      acronym: def.acronym,
      name: def.name,
      enabled: own.enabled,
      jusbrOnly: state.config.jusbrOnly,
      status: state.status,
      message: state.message,
      success: courtStats.success,
      notFound: courtStats.notFound,
      errors: courtStats.errors,
      total: courtStats.total,
      lastQueryAt: last.get(court)?.at ?? null,
      lastTest: own.lastTestAt
        ? { at: own.lastTestAt, ok: own.lastTestOk, message: own.lastTestMessage }
        : null,
    };
  });
  const count = (statuses: PublicCourtStatus[]) =>
    courts.filter((item) => statuses.includes(item.status)).length;
  return {
    period,
    configured: group.exists,
    settings: {
      enabled: settings.enabled,
      useAccount: settings.useAccount,
      captchaAuto: settings.captchaAuto,
      captchaTokenReuse: settings.captchaTokenReuse,
      captchaTokenMaxUses: settings.captchaTokenMaxUses,
      dailyLimit: settings.dailyLimit,
      intervalSeconds: settings.intervalSeconds,
      concurrency: settings.concurrency,
      appellate: settings.appellate,
    },
    captchaApproved: rows.every(
      ({ own }) => typeof own.config.captchaApprovedAt === 'string' && own.config.pjeApproved === true,
    ),
    captchaReady: captcha.enabled && !!captcha.apiKey,
    account: {
      configured: !!readJusbrConfig(jusbr).account,
      enabled: jusbr.enabled,
      loggedIn: session.loggedIn,
      refused: session.refused,
      ssoSince: session.ssoSince,
    },
    summary: {
      working: count(['WORKING']),
      problem: count(['UNSTABLE', 'ERROR']),
      disabled: count(['DISABLED']),
      unverified: count(['UNVERIFIED']),
    },
    courts,
  };
}

/**
 * Grava a configuração única dos TRTs. O CAPTCHA como reserva exige a aprovação dos termos do
 * PJe-JT (Res. CNJ 185/2013), registrada em cada regional que ainda não a tinha (a reserva do
 * 2Captcha confere por tribunal, `captchaBudget.ts`).
 */
export async function saveTrtSettings(body: unknown, approver?: { email: string }) {
  const input = searchApiTrtUpdateSchema.parse(body);
  const config: Record<string, unknown> = {};
  for (const key of PJE_JT_GROUP_KEYS) if (input[key] !== undefined) config[key] = input[key];
  if (input.captchaAuto) {
    const owns = await Promise.all(
      LABOR_COURTS.map((court) => getIntegration(PUBLIC_COURT_DEFS[court].integration)),
    );
    const missing = LABOR_COURTS.filter(
      (_, index) => !owns[index].config.captchaApprovedAt || owns[index].config.pjeApproved !== true,
    );
    if (missing.length) {
      if (!input.captchaTermsAccepted) {
        const message =
          'Confirme a aprovação dos termos do portal e da Res. CNJ 185/2013 (art. 29, §3º) para usar o CAPTCHA automático no PJe-JT. A consulta é só pelo número (Res. CNJ 121/2010, art. 4º, §1º).';
        throw badRequest(message, { captchaTermsAccepted: message });
      }
      const approval = {
        captchaApprovedAt: new Date().toISOString(),
        captchaApprovedBy: approver?.email ?? 'painel',
        pjeApproved: true,
      };
      for (const court of missing)
        await saveIntegration(PUBLIC_COURT_DEFS[court].integration, { config: approval });
    }
  }
  const group = await getIntegration('PJE_JT');
  await saveIntegration('PJE_JT', {
    enabled: input.enabled ?? (group.exists ? group.enabled : true),
    config,
  });
  if (input.useAccount === false) forgetPjeJtSessions();
  return trtOverview('7d');
}

// ---------- Tribunal ----------

export async function publicCourtDetail(court: PublicCourt, period: StatsPeriod) {
  const def = PUBLIC_COURT_DEFS[court];
  const [state, stats, last, integration, today, captcha] = await Promise.all([
    courtState(court),
    courtStats(period),
    db.publicLookupEvent.findFirst({
      where: { court },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    }),
    getIntegration(def.integration),
    todayCount(court),
    getCaptchaConfig(),
  ]);
  const config = state.config;
  return {
    court,
    slug: def.slug,
    label: def.label,
    name: def.name,
    systemLabel: def.systemLabel,
    portalUrl: def.portalUrl,
    status: state.status,
    message: state.message,
    enabled: config.enabled,
    lastCheckAt: last?.createdAt.toISOString() ?? null,
    lastTest: integration.lastTestAt
      ? {
          at: integration.lastTestAt.toISOString(),
          ok: integration.lastTestOk === true,
          message: integration.lastTestMessage ?? '',
        }
      : null,
    /** CAPTCHA visto no último teste do portal ("IMAGE", "TURNSTILE"…; `null` = nenhum). */
    captchaKind: typeof integration.config.captchaKind === 'string' ? integration.config.captchaKind : null,
    captchaProviderReady: captcha.enabled,
    config: {
      captchaAuto: config.captchaAuto,
      /** Registro da aprovação dos termos (item 2.3): quem e quando; vazio sem aprovação. */
      captchaApproval:
        typeof integration.config.captchaApprovedAt === 'string'
          ? {
              at: integration.config.captchaApprovedAt,
              by:
                typeof integration.config.captchaApprovedBy === 'string'
                  ? integration.config.captchaApprovedBy
                  : '',
            }
          : null,
      captchaPausedUntil:
        typeof integration.config.captchaPausedUntil === 'string' &&
        Date.parse(integration.config.captchaPausedUntil) > Date.now()
          ? integration.config.captchaPausedUntil
          : null,
      captchaDailyBudgetUsd:
        typeof integration.config.captchaDailyBudgetUsd === 'number'
          ? integration.config.captchaDailyBudgetUsd
          : null,
      dailyLimit: config.dailyLimit,
      intervalSeconds: config.intervalSeconds,
      /** Consultas ao mesmo tempo configuradas; com a conta da plataforma, o limitador usa uma. */
      concurrency: config.concurrency,
      maxMovementPages: config.maxMovementPages,
      testNumber: config.testNumber ? formatCnjNumber(config.testNumber) : '',
      captchaTokenReuse: config.captchaTokenReuse,
      captchaTokenMaxUses: config.captchaTokenMaxUses,
      /** Ler o 2º grau e a turma recursal (perfis `appellate`). */
      appellate: config.appellate,
    },
    /**
     * Instâncias lidas pelo conector, com os sistemas de cada uma: o 1º grau (ou, no TRF2, no TRF4 e
     * no TRF6, só o 2º grau) e os perfis de 2º grau e de turma recursal.
     */
    grades: PUBLIC_GRADES.flatMap((grade) => {
      const profiles = gradeProfiles(court, grade);
      if (!profiles.length || (grade === 'TR' && !def.appellate?.some((profile) => profile.grade === 'TR')))
        return [];
      return [
        {
          grade,
          label: (grade === courtGrade(court) && def.gradeLabel) || GRADE_LABELS[grade],
          primary: grade === courtGrade(court),
          systems: profiles.map((profile) => ({
            label: profile.systemLabel,
            portalUrl: profile.portalUrl,
            browser: Boolean(profile.browser),
          })),
        },
      ];
    }),
    /** Conector do recurso, quando é outro (o TRF da seção). */
    appealCourt: def.appealCourt
      ? {
          court: def.appealCourt,
          label: PUBLIC_COURT_DEFS[def.appealCourt].label,
          slug: PUBLIC_COURT_DEFS[def.appealCourt].slug,
        }
      : null,
    /** PJe-JT: o token do CAPTCHA aceito pode ser reaproveitado (decisão D2 do plano dos TRTs). */
    usesCaptchaToken: def.adapter === 'PJE_JT',
    usesMovementPages: def.system === 'ESAJ',
    /** Acesso com a conta da plataforma (Projudi do TJPR e eproc do TJPR, TJSC, TJRS, TJRJ, TJMS e seções do TRF4). */
    account: isAccountCourt(court) ? await courtAccountView(court) : null,
    today,
    limiter: state.limiter,
    stats: stats.get(court) ?? emptyStats(),
    period,
  };
}

/**
 * `approver`: quem salvou no painel. Ligar o CAPTCHA automático exige aprovar os termos do portal
 * (`captchaTermsAccepted`), registrados com quem aprovou e quando (item 2.3); no PJe, a mesma
 * aprovação vale para a Res. CNJ 185/2013, art. 29, §3º (`pjeApproved`).
 */
export async function savePublicCourt(court: PublicCourt, body: unknown, approver?: { email: string }) {
  const input = publicCourtSettingsSchema.parse(body);
  const def = PUBLIC_COURT_DEFS[court];
  const current = await getIntegration(def.integration);
  // O processo de referência precisa ser deste conector (no TJPR, o primeiro dígito separa eproc e
  // Projudi; a origem "0000" é o 2º grau).
  // No tribunal superior e no conselho, um processo que ele julga (o recurso tem o número da origem).
  if (input.testNumber && chosenCourtRoute(court, input.testNumber)?.court !== court) {
    const message = def.national
      ? `Informe um processo que o ${def.acronym} julga: uma ação originária ou um recurso, com o número da origem.`
      : courtHasGrade(court, 'G2') && courtGrade(court) === 'G1'
        ? `Informe um processo do 1º grau ou uma ação originária (origem 0000) do ${def.label}.`
        : `Informe um processo do ${def.label}.`;
    throw badRequest(message, { testNumber: message });
  }
  const config: Record<string, unknown> = {};
  for (const key of [
    'captchaAuto',
    'dailyLimit',
    'intervalSeconds',
    'concurrency',
    'maxMovementPages',
    'testNumber',
    'captchaDailyBudgetUsd',
    'appellate',
  ] as const)
    if (input[key] !== undefined) config[key] = input[key];
  // Só pelo JUS.BR (qualquer tribunal): sem o sistema do tribunal, sem login e sem CAPTCHA.
  if (input.jusbrOnly !== undefined) config.jusbrOnly = input.jusbrOnly;
  // Reaproveitamento do token: só no PJe-JT dos TRTs.
  if (def.adapter === 'PJE_JT')
    for (const key of ['captchaTokenReuse', 'captchaTokenMaxUses'] as const)
      if (input[key] !== undefined) config[key] = input[key];
  if (input.captchaAuto && !current.config.captchaApprovedAt) {
    if (!input.captchaTermsAccepted) {
      const message =
        def.adapter === 'PJE_JT'
          ? 'Confirme a aprovação dos termos do portal e da Res. CNJ 185/2013 (art. 29, §3º) para ligar o CAPTCHA automático no PJe-JT. A consulta é só pelo número (Res. CNJ 121/2010, art. 4º, §1º).'
          : def.system === 'PJE'
            ? 'Confirme a aprovação dos termos do portal e da Res. CNJ 185/2013 (art. 29, §3º) para ligar o CAPTCHA automático no PJe.'
            : 'Confirme a aprovação dos termos de uso do portal para ligar o CAPTCHA automático.';
      throw badRequest(message, { captchaTermsAccepted: message });
    }
    config.captchaApprovedAt = new Date().toISOString();
    config.captchaApprovedBy = approver?.email ?? 'painel';
    if ([def, ...(def.alternatives ?? []), ...(def.appellate ?? [])].some((item) => item.system === 'PJE'))
      config.pjeApproved = true;
  }
  await saveIntegration(def.integration, { enabled: input.enabled, config });
  return publicCourtDetail(court, '7d');
}

/**
 * Número válido do conector que não corresponde a processo real (sequência 1 de 1990; no eproc do
 * TJPR, a sequência começa com 6): do 1º grau ou, no 2º grau, com a origem "0000".
 */
export function syntheticTestNumber(court: PublicCourt, grade: PublicGrade = courtGrade(court)): string {
  const origins: Partial<Record<PublicCourt, string>> = {
    TJPR: '0001',
    TJPR_PROJUDI: '0001',
    TJSC: '0023',
    TJRS: '0001',
    TJSP: '0100',
    // Seções do TRF4: Curitiba, Florianópolis e Porto Alegre (a origem escolhe o conector).
    JFPR: '7000',
    JFSC: '7200',
    JFRS: '7100',
    // Demais regiões: Brasília (TRF1), Rio de Janeiro, Vitória, São Paulo, Recife e Belo Horizonte.
    // No TRF3, o JEF de São Paulo (6301, criado em 2002): o 0000001-48.1990.4.03.6100 existe (MS
    // arquivado, cujo detalhe dá erro no PJe do tribunal).
    TRF1: '3400',
    JFRJ: '5101',
    JFES: '5001',
    TRF3: '6301',
    TRF5: '8300',
    JFMG: '3800',
  };
  const origin = grade === 'G1' ? (origins[court] ?? '0001') : '0000';
  const def = PUBLIC_COURT_DEFS[court];
  const sequence = def.firstDigit?.equals ? `${def.firstDigit.equals}000001` : '0000001';
  let remainder = 0;
  for (const digit of `${sequence}1990${def.jtr}${origin}00`)
    remainder = (remainder * 10 + Number(digit)) % 97;
  const check = 98 - remainder;
  const digits = `${sequence}${String(check).padStart(2, '0')}1990${def.jtr}${origin}`;
  if (!isValidCnjNumber(digits)) throw new Error('Número de teste inválido.');
  return digits;
}

export type CourtTestStep = { label: string; ok: boolean; message: string };
export type CourtTestResult = { ok: boolean; message: string; steps: CourtTestStep[] };

/**
 * "Testar conexão": (1) o portal abre e o formulário está no formato conhecido (com o CAPTCHA
 * pedido) e (2) uma consulta real chega a um resultado — o processo de referência encontrado ou,
 * sem ele, o número de teste "não encontrado", que também comprova o fluxo. Portal acessível sem
 * consulta concluída não é "Funcionando". Vale com o conector desativado (não muda o interruptor).
 */
export async function testPublicCourt(court: PublicCourt, requested?: PublicGrade): Promise<CourtTestResult> {
  // Instância testada: a do perfil principal ou, pedida no painel, o 2º grau (primeiro perfil dele).
  const grade = requested && gradeProfiles(court, requested).length ? requested : courtGrade(court);
  const integration = PUBLIC_COURT_DEFS[court].integration;
  const config = await getPublicCourtConfig(court, { fresh: true });
  if (config.jusbrOnly) {
    const route = await jusbrRoute();
    await recordIntegrationTest(integration, route.ok, route.message);
    return { ok: route.ok, message: route.message, steps: [{ label: 'JUS.BR', ...route }] };
  }
  const definitions = gradeProfiles(court, grade, undefined, { useAccount: config.useAccount });
  const def = definitions[0] ?? PUBLIC_COURT_DEFS[court];
  const steps: CourtTestStep[] = [];
  let captchaKind: string | null = null;
  let viaAccount = false;
  // Processo de referência da instância testada; sem ele, o número sintético dela.
  const reference =
    config.testNumber &&
    chosenCourtRoute(court, config.testNumber)?.grade === (grade === 'TR' ? 'G2' : grade)
      ? config.testNumber
      : null;
  const digits = reference ?? syntheticTestNumber(court, grade === 'TR' ? 'G2' : grade);
  // Principal fora do ar com outro sistema do tribunal respondendo.
  let fallback: { system: string; reason: string; error: PublicCourtError } | null = null;
  // Portais atrás de Akamai/F5 (TRF3, eproc do TRF6): a sondagem também sai pelo navegador.
  const browser = createBrowserFetch(browserHostsOfProfiles(definitions), courtFetch);
  const probe = { timeoutMs: browser.fetch.timeoutMs ?? 20_000, fetch: browser.fetch };
  try {
    const session = new CourtSession(def.portalUrl, probe);
    if (def.system === 'EPROC' && config.useAccount && isAccountCourt(court)) {
      // eproc com a conta: o login (sondagem explícita, que retira a suspensão) e a página inicial
      // da sessão; a consulta do número vem na etapa seguinte.
      const login = await testCourtLogin(accountKeyFor(court, grade));
      if (!login.ok) throw new PublicCourtError('ACCOUNT_REFUSED', login.message);
      viaAccount = true;
    } else if (def.trf4Section) {
      // Consulta Processual Unificada do TRF4: o formulário e o desafio da busca pelo número.
      const page = await session.get(def.portalUrl);
      if (!/frmPaginaConsultaProcessual/.test(page.text)) throw new PublicCourtError('INVALID_RESPONSE');
      const search = await session.get(trf4SearchUrl(def, syntheticTestNumber(court, grade)), {
        Referer: page.url,
      });
      captchaKind = parseCaptcha(search.text)?.kind ?? null;
    } else if (def.system === 'EPROC') {
      const page = await session.get(eprocFormUrl(def));
      if (eprocLoginRequired(page)) throw new PublicCourtError('AUTH_REQUIRED');
      captchaKind = parseEprocForm(page.text).captcha?.kind ?? null;
    } else if (court === 'TJPR_PROJUDI' && config.useAccount) {
      // Com a conta: o login (sondagem explícita, que retira a suspensão) e a busca de processos
      // da sessão autenticada, com o CAPTCHA que ela pedir.
      const login = await testProjudiLogin();
      if (!login.ok) throw new PublicCourtError('ACCOUNT_REFUSED', login.message);
      const page = await withProjudiAccount((account) => account.get(PROJUDI_ACCOUNT_SEARCH_URL), {
        diagnostic: true,
      });
      captchaKind = parseProjudiAccountForm(page.text).captcha?.kind ?? null;
      viaAccount = true;
    } else if (def.system === 'PROJUDI' && !def.adapter) {
      const page = await session.get(`${def.baseUrl}/processo/consultaPublica.do?actionType=iniciar`);
      captchaKind = parseProjudiForm(page.text).captcha?.kind ?? null;
    } else if (def.adapter === 'PJE_JT' && isLaborCourt(court) && config.useAccount) {
      // TRT com o login do PDPJ: entra no PJe do regional pela sessão do SSO da conta do JUS.BR; a
      // consulta do número vem na etapa seguinte.
      await testPjeJtLogin(court, grade === 'G2' ? 'G2' : 'G1', { fetch: probe.fetch });
      viaAccount = true;
    } else if (def.adapter === 'PJE_JT') {
      // PJe-JT: a API da consulta responde JSON aos dados básicos do número de teste (204, "não
      // encontrado"); firewall ou desafio anti-robô na frente da API é `BLOCKED` (sem contorno).
      const api = new CourtSession(def.baseUrl, probe);
      const page = await api.get(
        `${def.baseUrl}/processos/dadosbasicos/${formatCnjNumber(syntheticTestNumber(court, grade))}`,
        {
          Accept: 'application/json, text/plain, */*',
          'X-Grau-Instancia': pjeJtInstance(grade),
        },
      );
      if (page.status !== 204 && !/json/i.test(page.contentType ?? ''))
        throw new PublicCourtError('INVALID_RESPONSE');
      // O detalhe sempre pede o CAPTCHA de imagem do PJe-JT.
      captchaKind = 'IMAGE';
    } else if (def.system === 'ESAJ') {
      const page = await session.get(def.portalUrl);
      if (!/numeroDigitoAnoUnificado/.test(page.text)) throw new PublicCourtError('INVALID_RESPONSE');
      captchaKind = parseCaptcha(page.text)?.kind ?? null;
    } else {
      const page = await session.get(def.portalUrl);
      if (!/consulta|processo|fPP|root|app-root/i.test(page.text))
        throw new PublicCourtError('INVALID_RESPONSE');
      captchaKind = parseCaptcha(page.text)?.kind ?? null;
    }
    steps.push({
      label: viaAccount ? (isLaborCourt(court) ? 'Login pelo PDPJ' : 'Login e portal (com a conta)') : 'Portal do tribunal',
      ok: true,
      message: `${viaAccount ? (isLaborCourt(court) ? 'Sessão aberta no PJe com a conta do JUS.BR; consulta' : 'Login com a conta funcionando; página de consulta') : 'Página de consulta'} acessível${
        captchaKind ? `; pede CAPTCHA (${CAPTCHA_LABELS[captchaKind] ?? captchaKind}).` : '.'
      }`,
    });
  } catch (error) {
    if (!(error instanceof PublicCourtError)) logServerFailure(`publicCourts/admin:test/${court}`, error);
    const failure = error instanceof PublicCourtError ? error : new PublicCourtError('INTERNAL');
    // Portal principal recusado ou fora do ar: a consulta passa aos outros sistemas do tribunal (`service.ts`).
    const others = gradeProfiles(court, grade, digits, { useAccount: config.useAccount }).filter(
      (profile) => profile.portalUrl !== def.portalUrl,
    );
    const alternative = SYSTEM_DOWN_CODES.has(failure.code) ? await reachableAlternative(others, browser.fetch) : null;
    if (alternative)
      fallback = {
        system: publicSystemLabel(alternative),
        reason: `O ${def.systemLabel} ${DOWN_REASONS[failure.code] ?? 'está fora do ar'}`,
        error: failure,
      };
    steps.push(
      fallback
        ? { label: 'Portal do tribunal', ok: true, message: `${fallback.reason}; ${fallback.system} acessível.` }
        : { label: 'Portal do tribunal', ok: false, message: failure.message },
    );
  }
  await browser.close();
  if (grade === courtGrade(court))
    await saveIntegration(integration, { config: { captchaKind: captchaKind ?? '' } }).catch(() => undefined);

  if (steps[0].ok) {
    const result = await queryPublicCourt(digits, {
      kind: 'TEST',
      tenantId: null,
      grade: 'G1',
      court,
      ...(fallback ? { downPortal: { url: def.portalUrl, error: reference ? fallback.error : null } } : {}),
    });
    if (result.ok)
      steps.push({
        label: 'Consulta processual',
        ok: result.process.movementsComplete,
        message: result.process.movementsComplete
          ? 'Processo de referência encontrado e lido.'
          : 'Processo encontrado; coleta parcial dos andamentos.',
      });
    else if (result.error.code === 'NOT_FOUND')
      steps.push({
        label: 'Consulta processual',
        ok: !reference,
        message: reference
          ? 'O processo de referência não foi encontrado na consulta pública.'
          : 'Consulta concluída (número de teste não encontrado, como esperado).',
      });
    else steps.push({ label: 'Consulta processual', ok: false, message: result.error.message });
  } else {
    steps.push({ label: 'Consulta processual', ok: false, message: 'Não testada: o portal não abriu.' });
  }

  const ok = steps.every((step) => step.ok);
  const prefix = grade === courtGrade(court) ? '' : `${GRADE_LABELS[grade]}: `;
  const message =
    prefix +
    (ok
      ? fallback
        ? `Consulta funcionando pelo ${fallback.system}. ${fallback.reason}.`
        : 'Consulta funcionando normalmente.'
      : steps[0].ok
        ? `Portal acessível, mas a consulta falhou: ${steps[1].message}`
        : steps[0].message);
  await recordIntegrationTest(integration, ok, message);
  if (!steps[0].ok) void reportService(def.service, false, message);
  return { ok, message, steps };
}

const DOWN_REASONS: Partial<Record<PublicCourtErrorCode, string>> = {
  BLOCKED: 'recusou o acesso',
  TIMEOUT: 'demorou demais para responder',
};

/** Primeiro dos outros sistemas da instância cuja página de consulta abre (`null`: nenhum). */
async function reachableAlternative(profiles: PublicCourtDef[], probeFetch: FetchLike): Promise<PublicSystem | null> {
  for (const profile of profiles) {
    try {
      const page = await new CourtSession(profile.portalUrl, {
        timeoutMs: probeFetch.timeoutMs ?? 20_000,
        fetch: probeFetch,
      }).get(profile.portalUrl);
      if (/consulta|processo|fPP|numeroDigitoAnoUnificado/i.test(page.text)) return profile.system;
    } catch {
      // Próximo perfil.
    }
  }
  return null;
}

const CAPTCHA_LABELS: Record<string, string> = {
  TENCENT: 'Tencent',
  IMAGE: 'imagem',
  TURNSTILE: 'Cloudflare Turnstile',
  RECAPTCHA_V2: 'reCAPTCHA',
  RECAPTCHA_V3: 'reCAPTCHA v3',
};

export async function publicCourtEvents(court: PublicCourt, query: PageQuery) {
  const where = { court };
  const [items, total] = await Promise.all([
    db.publicLookupEvent.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: query.cursor,
      take: query.limit,
      select: {
        id: true,
        createdAt: true,
        kind: true,
        outcome: true,
        errorCode: true,
        message: true,
        durationMs: true,
        captcha: true,
        fallback: true,
        fallbackMs: true,
        movements: true,
        numberDigits: true,
        grade: true,
      },
    }),
    db.publicLookupEvent.count({ where }),
  ]);
  return toPage(
    items.map((item) => ({
      ...item,
      createdAt: item.createdAt.toISOString(),
      number:
        item.numberDigits && /^\d{20}$/.test(item.numberDigits) ? formatCnjNumber(item.numberDigits) : null,
      numberDigits: undefined,
      // Instância consultada (registros anteriores ao 2º grau: o 1º grau).
      grade: (PUBLIC_GRADES as readonly string[]).includes(item.grade ?? '')
        ? (item.grade as PublicGrade)
        : ('G1' as PublicGrade),
      message:
        item.message ??
        (item.errorCode
          ? (PUBLIC_ERROR_MESSAGES[item.errorCode as keyof typeof PUBLIC_ERROR_MESSAGES] ?? null)
          : null),
    })),
    total,
    query,
  );
}

// ---------- 2Captcha ----------

type CaptchaStatus = PublicCourtStatus;

function maskKey(value: string | undefined): string | null {
  return value ? `••••••••${value.slice(-4)}` : null;
}

/** Saldo da conta lido no máximo a cada minuto (o painel recarrega a página com frequência). */
let balanceCache: { key: string; at: number; value: number | null; error: string | null } | null = null;

async function cachedBalance(
  apiKey: string,
  fresh = false,
): Promise<{ value: number | null; error: string | null }> {
  if (
    !fresh &&
    balanceCache &&
    balanceCache.key === apiKey.slice(-8) &&
    Date.now() - balanceCache.at < 60_000
  )
    return { value: balanceCache.value, error: balanceCache.error };
  try {
    const value = await captchaBalance(apiKey);
    balanceCache = { key: apiKey.slice(-8), at: Date.now(), value, error: null };
    return { value, error: null };
  } catch (error) {
    const message = error instanceof CaptchaError ? error.message : captchaMessage('NETWORK');
    balanceCache = { key: apiKey.slice(-8), at: Date.now(), value: null, error: message };
    return { value: null, error: message };
  }
}

/** Situação do 2Captcha pelos registros (sem consultar o saldo); também em API Buscas › Credenciais. */
export async function captchaStatus(): Promise<{
  status: CaptchaStatus;
  message: string;
  enabled: boolean;
  configured: boolean;
}> {
  const state = await getIntegration('TWOCAPTCHA');
  const configured = Boolean(state.secrets.apiKey);
  if (!configured)
    return {
      status: 'UNVERIFIED',
      message: 'Informe e salve a chave da API.',
      enabled: state.enabled,
      configured,
    };
  if (!state.enabled)
    return { status: 'DISABLED', message: 'Integração desativada.', enabled: false, configured };
  const [recent, heartbeat] = await Promise.all([
    db.captchaSolve.findMany({
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { status: true, errorCode: true, createdAt: true },
    }),
    db.serviceHeartbeat.findUnique({ where: { service: 'TWOCAPTCHA' } }),
  ]);
  const lastTest = state.lastTestAt
    ? { at: state.lastTestAt.getTime(), ok: state.lastTestOk === true }
    : null;
  const lastFailureBeat = heartbeat && !heartbeat.ok ? heartbeat.lastSeenAt.getTime() : 0;
  const lastOkAt = Math.max(
    lastTest?.ok ? lastTest.at : 0,
    heartbeat?.ok ? heartbeat.lastSeenAt.getTime() : 0,
    recent.find((item) => item.status === 'SOLVED')?.createdAt.getTime() ?? 0,
  );
  const lastFailAt = Math.max(lastTest && !lastTest.ok ? lastTest.at : 0, lastFailureBeat);
  if (lastFailAt > lastOkAt)
    return {
      status: 'ERROR',
      message: heartbeat?.message ?? state.lastTestMessage ?? 'A última verificação falhou.',
      enabled: true,
      configured,
    };
  if (lastOkAt === 0)
    return {
      status: 'UNVERIFIED',
      message: 'Chave salva, ainda sem verificação. Use “Testar conexão”.',
      enabled: true,
      configured,
    };
  const failures = recent.filter((item) => item.status !== 'SOLVED').length;
  if (recent.length >= 3 && failures >= Math.ceil(recent.length / 2))
    return {
      status: 'UNSTABLE',
      message: 'Muitas resoluções recentes falharam ou foram recusadas.',
      enabled: true,
      configured,
    };
  return {
    status: 'WORKING',
    message: 'Resolução de CAPTCHA funcionando normalmente.',
    enabled: true,
    configured,
  };
}

async function captchaSummary() {
  const status = await captchaStatus();
  return {
    status: status.status,
    message: status.message,
    enabled: status.enabled,
    configured: status.configured,
  };
}

export async function captchaDetail(period: StatsPeriod, options: { freshBalance?: boolean } = {}) {
  const state = await getIntegration('TWOCAPTCHA');
  const since = periodStart(period);
  const where = since ? { createdAt: { gte: since } } : {};
  const [status, solved, failed, rejected, cost, last] = await Promise.all([
    captchaStatus(),
    db.captchaSolve.count({ where: { ...where, status: 'SOLVED' } }),
    db.captchaSolve.count({ where: { ...where, status: 'FAILED' } }),
    db.captchaSolve.count({ where: { ...where, status: 'REJECTED' } }),
    db.captchaSolve.aggregate({ where, _sum: { costUsd: true } }),
    db.captchaSolve.findFirst({ orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
  ]);
  const apiKey = state.secrets.apiKey;
  const balance =
    apiKey && state.enabled
      ? await cachedBalance(apiKey, options.freshBalance)
      : { value: null, error: null };
  return {
    status: status.status,
    message: status.message,
    enabled: state.enabled,
    configured: Boolean(apiKey),
    maskedKey: maskKey(apiKey),
    balance: balance.value,
    balanceError: balance.error,
    lastTest: state.lastTestAt
      ? {
          at: state.lastTestAt.toISOString(),
          ok: state.lastTestOk === true,
          message: state.lastTestMessage ?? '',
        }
      : null,
    lastUsedAt: last?.createdAt.toISOString() ?? null,
    /** Orçamento e gasto de hoje e do mês (item 2.3). */
    budget: await budgetView(),
    stats: {
      solved,
      /** Falhas do provedor e códigos recusados pelo tribunal. */
      failed: failed + rejected,
      rejected,
      costUsd: Number(cost._sum.costUsd ?? 0),
    },
    period,
  };
}

export async function saveCaptcha(body: unknown) {
  const input = captchaSettingsSchema.parse(body);
  const current = await getIntegration('TWOCAPTCHA');
  if (input.enabled && !current.secrets.apiKey && !input.apiKey)
    throw badRequest('Informe a chave da API antes de ativar.', { apiKey: 'Informe a chave da API.' });
  const budget: Record<string, unknown> = {};
  for (const key of ['dailyBudgetUsd', 'monthlyBudgetUsd', 'enrichmentShare', 'lowBalanceUsd'] as const)
    if (input[key] !== undefined) budget[key] = input[key];
  await saveIntegration('TWOCAPTCHA', {
    enabled: input.enabled,
    config: budget,
    secrets: { apiKey: input.apiKey },
    credentialKeys: ['apiKey'],
  });
  balanceCache = null;
  return captchaDetail('7d');
}

/** "Testar conexão" do 2Captcha: a chave responde e o saldo é lido (sem resolver desafio). */
export async function testCaptcha(): Promise<{ ok: boolean; message: string }> {
  const state = await getIntegration('TWOCAPTCHA', { fresh: true });
  const apiKey = state.secrets.apiKey;
  let result: { ok: boolean; message: string };
  if (!apiKey) result = { ok: false, message: captchaMessage('NOT_CONFIGURED') };
  else {
    const balance = await cachedBalance(apiKey, true);
    // Saldo lido: positivo retira a recusa por saldo esgotado (`NO_BALANCE`).
    if (balance.value !== null) await recordCaptchaBalance(balance.value);
    result =
      balance.value !== null
        ? {
            ok: true,
            message: `Chave válida. Saldo disponível: US$ ${balance.value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}.`,
          }
        : { ok: false, message: balance.error ?? captchaMessage('NETWORK') };
  }
  await recordIntegrationTest('TWOCAPTCHA', result.ok, result.message);
  await reportService('TWOCAPTCHA', result.ok, result.ok ? null : result.message, { force: true });
  return result;
}

export async function captchaSolves(query: PageQuery) {
  const [items, total] = await Promise.all([
    db.captchaSolve.findMany({
      orderBy: { createdAt: 'desc' },
      skip: query.cursor,
      take: query.limit,
      select: {
        id: true,
        createdAt: true,
        court: true,
        kind: true,
        status: true,
        errorCode: true,
        costUsd: true,
        durationMs: true,
      },
    }),
    db.captchaSolve.count(),
  ]);
  return toPage(
    items.map((item) => ({
      ...item,
      createdAt: item.createdAt.toISOString(),
      court: item.court ? PUBLIC_COURT_DEFS[item.court].label : null,
      costUsd: item.costUsd === null ? null : Number(item.costUsd),
      message: item.errorCode
        ? captchaMessage(item.errorCode)
        : item.status === 'REJECTED'
          ? 'O tribunal recusou o código.'
          : null,
    })),
    total,
    query,
  );
}
