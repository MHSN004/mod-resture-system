import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser, RequirePermissions } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';

const AuditQuery = z.object({
  entity: z.string().max(50).optional(),
  branchId: z.string().uuid().optional(),
  before: z.coerce.date().optional(), // cursor: createdAt of the last row already seen
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/** Owners see their own restaurant's log (via RLS); the super admin sees everything. */
@Controller('audit')
@RequirePermissions('audit.read')
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser, @Query(new ZodPipe(AuditQuery)) q: z.infer<typeof AuditQuery>) {
    const args = {
      where: {
        ...(q.entity ? { entity: q.entity } : {}),
        ...(q.branchId ? { branchId: q.branchId } : {}),
        ...(q.before ? { createdAt: { lt: q.before } } : {}),
      },
      orderBy: { createdAt: 'desc' as const },
      take: q.limit,
    };
    if (user.organizationId) {
      return this.prisma.withTenant(user.organizationId, (tx) => tx.auditLog.findMany(args));
    }
    return this.prisma.auditLog.findMany(args);
  }
}
