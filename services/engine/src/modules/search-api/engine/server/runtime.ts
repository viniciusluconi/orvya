import type { PrismaService } from '../../../../core/prisma.service';
import type { CryptoService } from '../../../../core/crypto.service';
export type SearchRuntime = { prisma: PrismaService; crypto: CryptoService };
let current: SearchRuntime;
export function bindSearchRuntime(runtime: SearchRuntime) {
  current = runtime;
}
export function searchRuntime(): SearchRuntime {
  if (!current) throw new Error('Search API runtime unavailable');
  return current;
}
