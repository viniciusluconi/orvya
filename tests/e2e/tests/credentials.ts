import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

/** A auditoria local usa as mesmas credenciais configuradas no seed de desenvolvimento. */
export function developmentPassword() {
  const local = resolve(__dirname, '../../.env.development');
  return (
    process.env.DEMO_PASSWORD ||
    (existsSync(local) ? parseEnv(readFileSync(local, 'utf8')).DEMO_PASSWORD : undefined) ||
    'Orvya-Dev-2026!'
  );
}

export const demoPassword =
  process.env.E2E_USER_PASSWORD ??
  (process.env.ORVYA_DEV_E2E === '1' ? developmentPassword() : 'Orvya-Demo-2026!');
