import type { PublicCourt } from '@prisma/client';
import { APP_TIMEZONE, addDaysToKey, keyToDbDate, todayKey } from '../../lib/dates';
import { db } from '../db';
import { getIntegration } from '../integrationConfig';
import { getJusbrConfig } from '../jusbr/config';
import { budgetView, PAUSE_MIN_TASKS, PAUSE_RATIO, PAUSE_WINDOW } from '../publicCourts/captchaBudget';
import {
  courtHasGrade,
  GRADE_LABELS,
  PUBLIC_COURT_DEFS,
  PUBLIC_COURTS,
  PUBLIC_GRADES,
  publicSystemLabel,
} from '../publicCourts/courts';
import { getPublicCourtConfig } from '../publicCourts/config';
import { SYSTEM_CAPABILITIES } from '../publicCourts/capabilities';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

/**
 * Painel de cobertura, lido de `QualityMetricDaily` e das
 * tabelas operacionais, só com números agregados:
 * - indicadores do último dia gravado e a série de 30 dias dos principais;
 * - matriz de capacidades por tribunal e sistema (item 6.3, boa prática 2): o que cada conector
 *   lê, se pede CAPTCHA, a aprovação, a validação com processo real e a última verificação agendada;
 * - avisos: queda de mais de 5 pontos na completude, p95 da idade acima de 48 h, rejeição de
 *   CAPTCHA acima de 30%, orçamento em 80%, cota em 90%, lista diária ausente e picos de resposta
 *   inválida;
 * - custo contra ganho dos últimos 30 dias por tribunal (revisão mensal).
 */

/** Validados com processo real em 13/10/2026. */
const VALIDATED: PublicCourt[] = [];

export type CoverageWarning = { code: string; message: string };

async function metricRows(day: Date) {
  return db.qualityMetricDaily.findMany({
    where: { day },
    select: { scope: true, scopeKey: true, metric: true, value: true, sample: true },
  });
}

export async function coverageOverview(now = new Date()) {
  const lastRecorded = await db.qualityMetricDaily.findFirst({
    where: { metric: 'metrics_recorded' },
    orderBy: { day: 'desc' },
    select: { day: true },
  });
  const latest = lastRecorded ? await metricRows(lastRecorded.day) : [];
  const value = (metric: string, scope = 'PLATFORM', scopeKey = '') =>
    latest.find((row) => row.metric === metric && row.scope === scope && row.scopeKey === scopeKey) ?? null;
  const since = lastRecorded ? new Date(lastRecorded.day.getTime() - 30 * 86_400_000) : new Date(0);
  const series = await db.qualityMetricDaily.findMany({
    where: {
      day: { gte: since },
      scope: 'PLATFORM',
      metric: {
        in: [
          'completeness_index',
          'monitoring_age_p95_hours',
          'oab_recall_chapman',
          'portfolio_recall',
          'unlinked_publication_numbers',
          'daily_list_run_ok',
        ],
      },
    },
    orderBy: { day: 'asc' },
    select: { day: true, metric: true, value: true, sample: true },
  });

  // Matriz de capacidades e última verificação agendada por tribunal.
  const probes = await db.qualityMetricDaily.findMany({
    where: {
      scope: 'COURT',
      metric: { in: ['probe_ok', 'probe_fields'] },
      day: { gte: keyToDbDate(addDaysToKey(todayKey(APP_TIMEZONE), -14)) },
    },
    orderBy: { day: 'desc' },
  });
  const courts = await Promise.all(
    PUBLIC_COURTS.map(async (court) => {
      const def = PUBLIC_COURT_DEFS[court];
      const [config, integration] = await Promise.all([
        getPublicCourtConfig(court),
        getIntegration(def.integration),
      ]);
      const probe = probes.find((row) => row.scopeKey === court && row.metric === 'probe_ok');
      const fields = probes.find((row) => row.scopeKey === court && row.metric === 'probe_fields');
      return {
        court,
        label: def.label,
        system: publicSystemLabel(def.system),
        enabled: config.enabled,
        reader: def.noReader
          ? 'sem leitor (vai ao JUS.BR)'
          : `número CNJ, ${PUBLIC_GRADES.filter((grade) => courtHasGrade(court, grade))
              .map((grade) => GRADE_LABELS[grade])
              .join(', ')}`,
        capabilities: def.noReader ? null : SYSTEM_CAPABILITIES[def.system],
        captcha:
          typeof integration.config.captchaKind === 'string' && integration.config.captchaKind
            ? integration.config.captchaKind
            : null,
        captchaAuto: config.captchaAuto,
        captchaApproved: typeof integration.config.captchaApprovedAt === 'string',
        validated: VALIDATED.includes(court),
        probe: probe
          ? {
              day: probe.day.toISOString().slice(0, 10),
              ok: probe.value === 1,
              fields: fields?.value ?? null,
            }
          : null,
      };
    }),
  );

  // Custo contra ganho, 30 dias por tribunal (revisão mensal).
  const monthly = await db.$queryRaw<
    { court: string; events: number; success: number; http: number; captcha: number }[]
  >`
    SELECT "scopeKey" AS "court",
           coalesce(sum("value") FILTER (WHERE "metric" = 'public_lookup_events'), 0)::float8 AS "events",
           coalesce(sum("value" * "sample") FILTER (WHERE "metric" = 'public_lookup_success_ratio'), 0)::float8 AS "success",
           coalesce(sum("value") FILTER (WHERE "metric" = 'public_lookup_http_requests'), 0)::float8 AS "http",
           coalesce(sum("value") FILTER (WHERE "metric" = 'captcha_cost_usd'), 0)::float8 AS "captcha"
    FROM "QualityMetricDaily" WHERE "scope" = 'COURT' AND "day" >= ${keyToDbDate(addDaysToKey(todayKey(APP_TIMEZONE), -30))}
    GROUP BY "scopeKey" ORDER BY "scopeKey"`;

  return {
    day: lastRecorded?.day.toISOString().slice(0, 10) ?? null,
    indicators: {
      completeness: value('completeness_index'),
      unlinked: value('unlinked_publication_numbers'),
      monitoringP50: value('monitoring_age_p50_hours'),
      monitoringP95: value('monitoring_age_p95_hours'),
      fresh24h: value('monitoring_fresh_24h_ratio'),
      oabRecall: value('oab_recall_chapman'),
      portfolioRecall: value('portfolio_recall'),
      publicationDelayP50: value('publication_delay_p50_hours'),
      unknownSecrecy: value('oab_unknown_secrecy_ratio'),
      dailyListOk: value('daily_list_run_ok'),
    },
    series: series.map((row) => ({
      day: row.day.toISOString().slice(0, 10),
      metric: row.metric,
      value: row.value,
      sample: row.sample,
    })),
    courts,
    monthly: monthly.map((row) => ({ ...row, successRatio: row.events ? row.success / row.events : null })),
    warnings: await coverageWarnings(now),
  };
}

/** Avisos da Fase 4, calculados na hora (o painel e o registro noturno usam os mesmos). */
export async function coverageWarnings(now = new Date()): Promise<CoverageWarning[]> {
  const warnings: CoverageWarning[] = [];
  const completeness = await db.qualityMetricDaily.findMany({
    where: { metric: 'completeness_index', scope: 'PLATFORM' },
    orderBy: { day: 'desc' },
    take: 8,
    select: { day: true, value: true },
  });
  if (completeness.length >= 2) {
    const [current] = completeness;
    const week =
      completeness.find((row) => current.day.getTime() - row.day.getTime() >= 7 * 86_400_000) ??
      completeness.at(-1)!;
    if (current.value - week.value < -0.05)
      warnings.push({
        code: 'COMPLETENESS_DROP',
        message: `O índice de completude caiu ${Math.round((week.value - current.value) * 100)} pontos em uma semana.`,
      });
  }
  const p95 = await db.qualityMetricDaily.findFirst({
    where: { metric: 'monitoring_age_p95_hours', scope: 'PLATFORM' },
    orderBy: { day: 'desc' },
  });
  if (p95 && p95.value > 48)
    warnings.push({
      code: 'MONITORING_AGE',
      message: `O p95 da idade da última coleta completa está em ${Math.round(p95.value)} h (acima de 48 h).`,
    });
  const recentSolves = await db.$queryRaw<{ court: PublicCourt; status: string }[]>`
    SELECT court,status FROM (
      SELECT court,status,row_number() OVER (PARTITION BY court ORDER BY "createdAt" DESC) position
      FROM "CaptchaSolve" WHERE status IN ('SOLVED','FAILED','REJECTED')
    ) recent WHERE position <= ${PAUSE_WINDOW}`;
  const statuses = new Map<PublicCourt, string[]>();
  for (const solve of recentSolves) {
    const group = statuses.get(solve.court) ?? [];
    group.push(solve.status);
    statuses.set(solve.court, group);
  }
  for (const court of PUBLIC_COURTS) {
    const recent = statuses.get(court) ?? [];
    const bad = recent.filter((status) => status !== 'SOLVED').length;
    if (recent.length >= PAUSE_MIN_TASKS && bad / recent.length > PAUSE_RATIO)
      warnings.push({
        code: 'CAPTCHA_REJECTION',
        message: `${PUBLIC_COURT_DEFS[court].label}: ${Math.round((bad / recent.length) * 100)}% de rejeições e falhas nas últimas ${recent.length} tarefas de CAPTCHA.`,
      });
  }
  const budget = await budgetView();
  if (budget.dailyBudgetUsd > 0 && budget.spentTodayUsd >= budget.dailyBudgetUsd * 0.8)
    warnings.push({
      code: 'CAPTCHA_BUDGET',
      message: `O CAPTCHA usou ${Math.round((budget.spentTodayUsd / budget.dailyBudgetUsd) * 100)}% do orçamento diário.`,
    });
  else if (budget.monthlyBudgetUsd > 0 && budget.spentMonthUsd >= budget.monthlyBudgetUsd * 0.8)
    warnings.push({
      code: 'CAPTCHA_BUDGET',
      message: `O CAPTCHA usou ${Math.round((budget.spentMonthUsd / budget.monthlyBudgetUsd) * 100)}% do orçamento mensal.`,
    });
  const jusbr = await getJusbrConfig();
  const dayStart = fromZonedTime(`${todayKey(APP_TIMEZONE)}T00:00:00`, APP_TIMEZONE);
  const used = await db.publicCollectionUse.count({
    where: { source: 'JUSBR', reused: false, createdAt: { gte: dayStart } },
  });
  if (jusbr.enabled && jusbr.dailyQuotaGlobal > 0 && used >= jusbr.dailyQuotaGlobal * 0.9)
    warnings.push({
      code: 'JUSBR_QUOTA',
      message: `O JUS.BR usou ${used} de ${jusbr.dailyQuotaGlobal} consultas da plataforma hoje (90% ou mais).`,
    });
  const list = await getIntegration('CNJ_DAILY_LIST');
  if (list.enabled && Number(formatInTimeZone(now, APP_TIMEZONE, 'HH')) >= 6) {
    const run = await db.dailyListRun.findUnique({
      where: { day: keyToDbDate(addDaysToKey(todayKey(APP_TIMEZONE), -1)) },
    });
    if (run?.status !== 'DONE')
      warnings.push({
        code: 'DAILY_LIST_MISSING',
        message: run?.error
          ? `A lista diária de ontem não foi lida: ${run.error}`
          : 'A lista diária de ontem não foi lida.',
      });
  }
  const invalid = await db.publicLookupEvent.groupBy({
    by: ['court'],
    where: {
      createdAt: { gte: new Date(now.getTime() - 86_400_000) },
      errorCode: 'INVALID_RESPONSE',
      kind: { not: 'TEST' },
    },
    _count: { _all: true },
  });
  for (const row of invalid)
    if (row._count._all >= 5)
      warnings.push({
        code: 'INVALID_RESPONSES',
        message: `${PUBLIC_COURT_DEFS[row.court].label}: ${row._count._all} respostas em formato não reconhecido nas últimas 24 h.`,
      });
  return warnings;
}
