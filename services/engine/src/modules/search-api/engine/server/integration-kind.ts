import type { PublicCourt } from '@prisma/client';
export type IntegrationKind =
  `PUBLIC_${PublicCourt}` | 'JUSBR' | 'DJEN' | 'TWOCAPTCHA' | 'CNJ_DAILY_LIST' | 'PJE_JT';
