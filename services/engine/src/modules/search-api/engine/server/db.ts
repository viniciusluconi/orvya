import type { Prisma, PrismaClient } from '@prisma/client';
import { searchRuntime } from './runtime';
// Reuses the application's pool. Only global connector data is accessed through this adapter.
export const db = new Proxy({} as PrismaClient, {
  get(_target, key) {
    const client = searchRuntime().prisma.admin;
    const value = Reflect.get(client, key);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});
export type Tx = Prisma.TransactionClient;
