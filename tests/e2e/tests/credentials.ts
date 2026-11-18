import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

/**
 * Senha das contas fictícias: a DEMO_PASSWORD do ambiente, do .env.development ou do .env da raiz (gerada pelo
 * scripts/orvya.sh em cada instalação). Não há senha padrão no repositório.
 */
export function developmentPassword(): string {
  const fromFile = (file: string) => (existsSync(file) ? parseEnv(readFileSync(file, 'utf8')).DEMO_PASSWORD : undefined);
  const password = process.env.DEMO_PASSWORD || fromFile(resolve(__dirname, '../../.env.development')) || fromFile(resolve(__dirname, '../../../.env'));
  if (!password) throw new Error('Defina DEMO_PASSWORD (ou E2E_USER_PASSWORD) com a senha das contas fictícias do ambiente testado.');
  return password;
}

export const demoPassword = process.env.E2E_USER_PASSWORD ?? developmentPassword();
