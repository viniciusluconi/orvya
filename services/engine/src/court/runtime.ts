import { AuditService } from '../core/audit.service';
import { CryptoService } from '../core/crypto.service';
import { JobsService } from '../core/jobs.service';
import { PrismaService } from '../core/prisma.service';
import { RateLimitService } from '../core/rate-limit.service';
import { RedisService } from '../core/redis.service';
import { AlertsService } from '../modules/alerts/alerts.service';
import { RealCourtDataProvider } from '../modules/search-api/court-data.provider';
import { DjenPublicationProvider } from '../modules/search-api/djen.provider';
import { PublicationCaptureService } from '../modules/search-api/publication-capture.service';
import { SearchApiService } from '../modules/search-api/search-api.service';
import { PlanLimitsService } from '../modules/tenants/plan-limits.service';

/** Monta os serviços copiados, na ordem que o `SearchApiModule` do original fazia pela injeção de dependência. */
function compose() {
  const prisma = new PrismaService();
  const crypto = new CryptoService();
  const redis = new RedisService();
  const jobs = new JobsService();
  const audit = new AuditService(prisma);
  const rate = new RateLimitService(redis);
  const limits = new PlanLimitsService();
  const alerts = new AlertsService();
  const searchApi = new SearchApiService(prisma, crypto, audit, rate, jobs, limits);
  const provider = new RealCourtDataProvider(prisma, searchApi);
  const publications = new DjenPublicationProvider(searchApi, prisma);
  const capture = new PublicationCaptureService(prisma, publications, audit, crypto, alerts, jobs);
  return { prisma, jobs, searchApi, provider, publications, capture };
}

export type CourtRuntime = ReturnType<typeof compose>;

let current: CourtRuntime | undefined;

export function courtRuntime(): CourtRuntime {
  current ??= compose();
  return current;
}
