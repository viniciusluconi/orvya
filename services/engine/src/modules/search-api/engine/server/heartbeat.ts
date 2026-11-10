import type { ServiceName } from '@prisma/client';
import { db } from './db';
export async function reportService(
  service: ServiceName,
  ok: boolean,
  message: string | null = null,
  _options?: { force?: boolean },
) {
  await db.serviceHeartbeat.upsert({
    where: { service },
    create: { service, ok, message, lastSeenAt: new Date() },
    update: { ok, message, lastSeenAt: new Date() },
  });
}
