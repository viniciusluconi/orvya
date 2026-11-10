import { AsyncLocalStorage } from 'node:async_hooks';
import type { MemberCtx, PlatformArea } from '@orvya/shared';

// Contexto da requisição/job (AsyncLocalStorage): usuário, escritório ativo, vínculo e dados para auditoria.
export interface RequestCtx {
  requestId: string;
  ip?: string;
  userAgent?: string;
  userId?: string;
  userName?: string;
  platformRole?: 'NONE' | 'SUPPORT' | 'SUPER_ADMIN';
  platformAreas?: PlatformArea[];
  isPrimarySuperAdmin?: boolean;
  sessionId?: string;
  tenantId?: string;
  member?: MemberCtx;
  impersonatedBy?: string;
  impersonationMode?: string;
  portalContactId?: string;
  /** Permissão interna do executor de migração para consultar a origem em manutenção. */
  databaseMaintenanceRead?: boolean;
}

const als = new AsyncLocalStorage<RequestCtx>();

export const Ctx = {
  run<T>(ctx: RequestCtx, fn: () => T): T {
    return als.run(ctx, fn);
  },
  get(): RequestCtx {
    return als.getStore() ?? { requestId: 'none' };
  },
  /** Executa `fn` no contexto de um escritório (jobs/worker/seeds). */
  runAsTenant<T>(tenantId: string, fn: () => T, extra: Partial<RequestCtx> = {}): T {
    const parent = als.getStore();
    return als.run({ requestId: parent?.requestId ?? `job_${Date.now()}`, ...parent, ...extra, tenantId }, fn);
  },
  /**
   * Executa `fn` como sistema (sem usuário, vínculo ou impersonação), sem alterar o contexto de quem chamou:
   * handlers chamados dentro de uma requisição não podem apagar o autor das auditorias seguintes dela.
   */
  asSystem<T>(fn: () => T): T {
    const parent = als.getStore();
    return als.run({
      ...(parent ?? { requestId: `job_${Date.now()}` }),
      userId: undefined, userName: undefined, platformRole: undefined, platformAreas: undefined, isPrimarySuperAdmin: undefined,
      sessionId: undefined, member: undefined, impersonatedBy: undefined, impersonationMode: undefined, portalContactId: undefined,
    }, fn);
  },
  tenantId(): string {
    const t = als.getStore()?.tenantId;
    if (!t) throw new Error('Contexto sem escritório (tenantId)');
    return t;
  },
  userId(): string {
    const u = als.getStore()?.userId;
    if (!u) throw new Error('Contexto sem usuário');
    return u;
  },
  member(): MemberCtx {
    const m = als.getStore()?.member;
    if (!m) throw new Error('Contexto sem vínculo de escritório');
    return m;
  },
};
