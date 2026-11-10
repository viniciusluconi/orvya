import { logServerFailure } from '../securityLog';
import { Prisma } from '@prisma/client';
import { db, type Tx } from '../db';
import type { CnjService } from './http';

type Metric = {
  requests?: number;
  responses?: number;
  status?: number;
  failures?: number;
  retries?: number;
  timeouts?: number;
  circuitOpened?: number;
  circuitClosed?: number;
  cacheHits?: number;
  cacheMisses?: number;
  coalesced?: number;
  durationMs?: number;
};

/** Contadores globais e incrementos atômicos; só enum, números e status HTTP. */
export async function recordCnjMetric(service: CnjService, event: Metric, tx?: Tx): Promise<void> {
  const status = event.status ? String(event.status) : null;
  const counts = status ? { [status]: 1 } : {};
  const increment = status
    ? Prisma.sql`jsonb_set("ApiRateMetric"."statusCounts", ARRAY[${status}], to_jsonb(COALESCE(("ApiRateMetric"."statusCounts" ->> ${status})::integer, 0) + 1))`
    : Prisma.sql`"ApiRateMetric"."statusCounts"`;
  const execute = async () => {
    await (tx ?? db).$executeRaw`
      INSERT INTO "ApiRateMetric" ("service", "minute", "requests", "responses", "statusCounts",
        "rateLimited", "failures", "totalMs", "retries", "timeouts", "circuitOpened", "circuitClosed", "cacheHits", "cacheMisses", "coalesced")
      VALUES (${service}::"ServiceName", date_trunc('minute', clock_timestamp()), ${event.requests ?? 0}, ${event.responses ?? 0},
        ${JSON.stringify(counts)}::jsonb, ${event.status === 429 ? 1 : 0}, ${event.failures ?? 0},
        ${Math.max(0, Math.min(600_000, Math.round(event.durationMs ?? 0)))}, ${event.retries ?? 0}, ${event.timeouts ?? 0},
        ${event.circuitOpened ?? 0}, ${event.circuitClosed ?? 0}, ${event.cacheHits ?? 0}, ${event.cacheMisses ?? 0}, ${event.coalesced ?? 0})
      ON CONFLICT ("service", "minute") DO UPDATE SET
        "requests" = "ApiRateMetric"."requests" + EXCLUDED."requests",
        "responses" = "ApiRateMetric"."responses" + EXCLUDED."responses",
        "statusCounts" = ${increment},
        "rateLimited" = "ApiRateMetric"."rateLimited" + EXCLUDED."rateLimited",
        "failures" = "ApiRateMetric"."failures" + EXCLUDED."failures",
        "totalMs" = "ApiRateMetric"."totalMs" + EXCLUDED."totalMs",
        "retries" = "ApiRateMetric"."retries" + EXCLUDED."retries",
        "timeouts" = "ApiRateMetric"."timeouts" + EXCLUDED."timeouts",
        "circuitOpened" = "ApiRateMetric"."circuitOpened" + EXCLUDED."circuitOpened",
        "circuitClosed" = "ApiRateMetric"."circuitClosed" + EXCLUDED."circuitClosed",
        "cacheHits" = "ApiRateMetric"."cacheHits" + EXCLUDED."cacheHits",
        "cacheMisses" = "ApiRateMetric"."cacheMisses" + EXCLUDED."cacheMisses",
        "coalesced" = "ApiRateMetric"."coalesced" + EXCLUDED."coalesced"`;
  };
  if (tx) return execute();
  await execute().catch(() => {
    logServerFailure('cnj/metrics');
  });
}
