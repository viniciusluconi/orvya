import { Logger } from '@nestjs/common';
const log = new Logger('SearchAPI');
export function logServerFailure(area: string, error?: unknown, ..._context: unknown[]) {
  // Nome, código e lugar do erro; a mensagem pode trazer dado do processo e fica de fora.
  const { code } = (error ?? {}) as { code?: unknown };
  log.warn({
    area,
    error: error instanceof Error ? error.name : 'UnknownError',
    ...(typeof code === 'string' ? { code } : {}),
    ...(error instanceof Error ? { at: error.stack?.match(/^\s*at .+$/m)?.[0].trim().slice(0, 200) } : {}),
  });
}
export function isDatabaseUnavailable(error: unknown) {
  return (
    !!error &&
    typeof error === 'object' &&
    'code' in error &&
    ['P1001', 'P1002', 'P1017'].includes(String(error.code))
  );
}
