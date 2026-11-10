import Module from 'node:module';
import { resolve } from 'node:path';

// core/tokens.ts usa `require`, que não passa pelos aliases do Vitest.
const flatJson = resolve(__dirname, '../../../frontend/packages/tokens/dist/flat.json');
const moduleInternals = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string };
const resolveFilename = moduleInternals._resolveFilename;
moduleInternals._resolveFilename = function (this: unknown, request: string, ...rest: unknown[]) {
  return request === '@orvya/tokens/flat.json' ? flatJson : resolveFilename.call(this, request, ...rest);
};

// Valores sintéticos: nenhum teste desta suíte acessa banco, Redis ou serviço externo.
process.env.NODE_ENV = 'test';
process.env.ENCRYPTION_KEY ||= 'orvya-synthetic-encryption-key-for-tests-only';
process.env.DATABASE_ADMIN_URL ||= 'postgresql://orvya_admin:synthetic@127.0.0.1:1/orvya_test';
process.env.REDIS_URL ||= 'redis://127.0.0.1:1/15';
process.env.ENGINE_TOKEN ||= 'orvya-synthetic-engine-token';
