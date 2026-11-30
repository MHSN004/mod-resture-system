import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthUser } from '../common/auth-user';
import { PrismaService, type TenantTx } from '../prisma/prisma.service';

export interface AuditEntry {
  action: string; // "branch.create", "staff.disable", "subscription.approve"
  entity: string;
  entityId?: string;
  organizationId?: string | null;
  branchId?: string | null;
  data?: Prisma.InputJsonValue;
  ip?: string;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Pass the tenant transaction so the log is written atomically with the change. */
  async log(db: TenantTx | PrismaService, actor: AuthUser | null, entry: AuditEntry): Promise<void> {
    await db.auditLog.create({
      data: {
        organizationId: entry.organizationId ?? actor?.organizationId ?? null,
        branchId: entry.branchId ?? null,
        actorId: actor?.id ?? null,
        actorRole: actor?.role ?? null,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        data: entry.data,
        ip: entry.ip ?? null,
      },
    });
  }
}
