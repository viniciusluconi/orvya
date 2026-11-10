import type { PublicCourt } from '@prisma/client';
export type IntegrationKind =
  `PUBLIC_${PublicCourt}` | 'JUSBR' | 'DATAJUD' | 'DJEN' | 'TWOCAPTCHA' | 'CNJ_DAILY_LIST';
