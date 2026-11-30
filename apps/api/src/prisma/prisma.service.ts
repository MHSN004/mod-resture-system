import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TenantTx = Prisma.TransactionClient;

/**
 * Two ways to reach the database:
 *  - `this` (owner connection): platform work only, e.g. login, super admin, health.
 *  - `withTenant(orgId, fn)`: every tenant request. Runs inside a transaction as the
 *    restricted `app_rls` role with `app.org_id` set, so Postgres RLS enforces isolation
 *    even if a query forgets its organization filter.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  async withTenant<T>(
    organizationId: string,
    fn: (tx: TenantTx) => Promise<T>,
    options?: { timeoutMs?: number; isolationLevel?: Prisma.TransactionIsolationLevel },
  ): Promise<T> {
    if (!UUID_RE.test(organizationId)) {
      throw new Error('withTenant: organizationId must be a UUID');
    }
    return this.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe('SET LOCAL ROLE app_rls');
        await tx.$queryRaw`SELECT set_config('app.org_id', ${organizationId}, true)`;
        return fn(tx);
      },
      {
        timeout: options?.timeoutMs ?? 10_000,
        isolationLevel: options?.isolationLevel,
      },
    );
  }

  async ping(): Promise<boolean> {
    await this.$queryRaw`SELECT 1`;
    return true;
  }
}
