import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { config } from './config';
import { Ctx } from './context';

export type TxClient = Prisma.TransactionClient;

/**
 * Shim de core/prisma.service.ts. O serviço só conhece o papel administrativo (BYPASSRLS, `DATABASE_ADMIN_URL`): o
 * esquema pertence ao Laravel e não há conexão do papel de escritório. O código copiado usa `prisma.admin` e, nas
 * duas rotinas com escrita por escritório, `prisma.tx`, sempre com `tenantId` explícito no filtro e nos dados.
 */
@Injectable()
export class PrismaService {
  readonly admin = new PrismaClient({ datasourceUrl: config().DATABASE_ADMIN_URL });

  async tx<T>(fn: (tx: TxClient) => Promise<T>, opts?: { timeout?: number }): Promise<T> {
    const tenantId = Ctx.tenantId();
    return this.admin.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, TRUE)`;
        return fn(tx);
      },
      { timeout: opts?.timeout ?? 20000, maxWait: 10000 },
    );
  }

  async ping() {
    await this.admin.$queryRaw`SELECT 1`;
    return true;
  }

  async onApplicationShutdown() {
    await this.admin.$disconnect();
  }
}
