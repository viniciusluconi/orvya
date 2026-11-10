import { db } from '../db';
import { APP_TIMEZONE, todayKey } from '../../lib/dates';
import { fromZonedTime } from 'date-fns-tz';
export async function quotaUsage() {
  const since = fromZonedTime(todayKey(APP_TIMEZONE) + 'T00:00:00', APP_TIMEZONE);
  const rows = await db.publicCollectionUse.findMany({
    where: { source: 'JUSBR', reused: false, createdAt: { gte: since } },
    select: { tenantId: true },
  });
  return { today: rows.length, offices: new Set(rows.map((row) => row.tenantId).filter(Boolean)).size };
}
