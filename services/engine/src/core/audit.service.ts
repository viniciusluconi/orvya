import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Ctx } from './context';
import { PrismaService } from './prisma.service';

const SECRET_KEYS = /pass(word)?|secret|token|apiKey|key(Enc)?$|hash/i;

/** Remove segredos de snapshots antes de gravar (doc 05 §6.3). */
export function redact(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(redact);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'object') {
    if ((value as any).constructor?.name === 'Decimal') return String(value);
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, SECRET_KEYS.test(k) ? '[REDACTED]' : redact(v)]),
    );
  }
  return value;
}

export interface AuditInput {
  action: string;
  entity?: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
  tenantId?: string | null;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(input: AuditInput, client: Prisma.TransactionClient | PrismaService['admin'] = this.prisma.admin) {
    const c = Ctx.get();
    return client.auditLog.create({
      data: {
        tenantId: input.tenantId === undefined ? c.tenantId ?? null : input.tenantId,
        actorId: c.userId ?? null,
        actorRole: c.platformRole && c.platformRole !== 'NONE' ? c.platformRole : c.member?.profile ?? null,
        impersonatorId: c.impersonatedBy ?? null,
        action: input.action,
        entity: input.entity ?? null,
        entityId: input.entityId ?? null,
        before: (redact(input.before) ?? undefined) as Prisma.InputJsonValue | undefined,
        after: (redact(input.after) ?? undefined) as Prisma.InputJsonValue | undefined,
        reason: input.reason ?? null,
        requestId: c.requestId,
        ip: c.ip ?? null,
        userAgent: c.userAgent?.slice(0, 300) ?? null,
      },
    });
  }
}
