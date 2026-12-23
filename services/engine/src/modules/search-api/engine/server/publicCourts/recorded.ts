import type { PublicCourt } from '@prisma/client';
import { formatCnjNumber } from '../../lib/cnj';
import { APP_TIMEZONE } from '../../lib/dates';
import { db } from '../db';
import { logServerFailure } from '../securityLog';
import { gradeMovementKey, type PublicGrade, type PublicSystem } from './courts';

/**
 * Dia ("aaaa-mm-dd") do andamento mais recente que o Orvya já gravou do número naquele sistema do tribunal e naquela
 * instância, pela chave (`TJMG:EPROC:…`); `null` sem nenhum. Vale o de qualquer escritório, como em `appealHint`: só
 * decide se a leitura de outro sistema é aceita, e nenhum dado de outro escritório entra na coleta.
 */
export async function recordedUntil(
  digits: string,
  court: PublicCourt,
  system: PublicSystem,
  grade: PublicGrade,
): Promise<string | null> {
  const numbers = [digits, formatCnjNumber(digits)];
  const prefix = `${court}:${system}:`;
  // As chaves do 1º grau não trazem o grau: as das outras instâncias ficam de fora.
  const others = grade === 'G1' ? [gradeMovementKey(prefix, 'G2'), gradeMovementKey(prefix, 'TR')] : [];
  try {
    const [row] = await db.$queryRaw<{ day: string | null }[]>`
      SELECT to_char(max(mv."occurredAt") AT TIME ZONE 'UTC' AT TIME ZONE ${APP_TIMEZONE}, 'YYYY-MM-DD') AS day
      FROM (
        SELECT "tenantId", "id", NULL AS "instanceId" FROM "Matter"
          WHERE "cnjNumber" = ANY(${numbers}) AND "deletedAt" IS NULL
        UNION ALL
        SELECT "tenantId", "matterId", "id" FROM "MatterInstance" WHERE "cnjNumber" = ANY(${numbers})
      ) known
      JOIN "Movement" mv ON mv."tenantId" = known."tenantId" AND mv."matterId" = known."id"
        AND mv."instanceId" IS NOT DISTINCT FROM known."instanceId"
      WHERE mv."source" = 'AUTOMATIC' AND starts_with(mv."sourceKey", ${gradeMovementKey(prefix, grade)})
        AND NOT EXISTS (SELECT 1 FROM unnest(${others}::text[]) AS other WHERE starts_with(mv."sourceKey", other))`;
    return row?.day ?? null;
  } catch (error) {
    logServerFailure('publicCourts/recorded', error);
    return null;
  }
}
