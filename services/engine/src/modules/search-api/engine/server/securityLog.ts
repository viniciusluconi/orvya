import { Logger } from '@nestjs/common';
const log = new Logger('SearchAPI');
export function logServerFailure(area: string, error?: unknown, ..._context: unknown[]) {
  log.warn({ area, error: error instanceof Error ? error.name : 'UnknownError' });
}
export function isDatabaseUnavailable(error: unknown) {
  return (
    !!error &&
    typeof error === 'object' &&
    'code' in error &&
    ['P1001', 'P1002', 'P1017'].includes(String(error.code))
  );
}
