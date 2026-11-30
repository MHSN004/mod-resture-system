import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ACTIVE_ORDER_STATUSES, type OrderStatus } from '@mrs/shared-types';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { assertBranchAccess, orgOf } from '../common/access';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser, RequirePermissions } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService, type TenantTx } from '../prisma/prisma.service';

export const newQrToken = () => randomBytes(18).toString('base64url');

const AreaDto = z.object({ name: z.string().trim().min(1).max(60), sortOrder: z.number().int().min(0).max(1000).default(0) });
const UpdateAreaDto = AreaDto.partial();

const TableDto = z.object({
  label: z.string().trim().min(1).max(20),
  seats: z.number().int().min(1).max(50).default(4),
  diningAreaId: z.string().uuid().nullable().optional(),
});
const UpdateTableDto = TableDto.partial().extend({
  status: z.enum(['FREE', 'OCCUPIED', 'RESERVED', 'OUT_OF_SERVICE']).optional(),
  isActive: z.boolean().optional(),
});

const BulkTablesDto = z.object({
  prefix: z.string().trim().min(1).max(5).default('T'),
  from: z.number().int().min(1).max(999),
  to: z.number().int().min(1).max(999),
  seats: z.number().int().min(1).max(50).default(4),
  diningAreaId: z.string().uuid().optional(),
}).refine((d) => d.to >= d.from && d.to - d.from < 100, 'Up to 100 tables at a time, and "to" must be ≥ "from"');

@Controller('branches/:branchId')
export class FloorController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Floor plan with each table's current open order (if any). */
  @Get('floor')
  floor(@CurrentUser() user: AuthUser, @Param('branchId', ParseUUIDPipe) branchId: string) {
    assertBranchAccess(user, branchId);
    return this.prisma.withTenant(orgOf(user), async (tx) => {
      await branchExists(tx, branchId);
      const [areas, tables] = await Promise.all([
        tx.diningArea.findMany({ where: { branchId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
        tx.diningTable.findMany({
          where: { branchId },
          orderBy: { label: 'asc' },
          include: {
            orders: {
              where: { status: { in: [...ACTIVE_ORDER_STATUSES] as OrderStatus[] } },
              select: { id: true, orderNumber: true, status: true, total: true, createdAt: true },
            },
          },
        }),
      ]);
      return { areas, tables: tables.map(({ orders, ...t }) => ({ ...t, activeOrder: orders[0] ?? null })) };
    });
  }

  @Post('areas')
  @RequirePermissions('tables.manage')
  createArea(
    @CurrentUser() user: AuthUser,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Body(new ZodPipe(AreaDto)) dto: z.infer<typeof AreaDto>,
  ) {
    assertBranchAccess(user, branchId);
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      await branchExists(tx, branchId);
      return tx.diningArea.create({ data: { ...dto, branchId, organizationId: orgId } });
    });
  }

  @Patch('areas/:id')
  @RequirePermissions('tables.manage')
  updateArea(
    @CurrentUser() user: AuthUser,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(UpdateAreaDto)) dto: z.infer<typeof UpdateAreaDto>,
  ) {
    assertBranchAccess(user, branchId);
    return this.prisma.withTenant(orgOf(user), async (tx) => {
      await areaInBranch(tx, branchId, id);
      return tx.diningArea.update({ where: { id }, data: dto });
    });
  }

  @Delete('areas/:id')
  @RequirePermissions('tables.manage')
  @HttpCode(204)
  async deleteArea(
    @CurrentUser() user: AuthUser,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    assertBranchAccess(user, branchId);
    await this.prisma.withTenant(orgOf(user), async (tx) => {
      await areaInBranch(tx, branchId, id);
      await tx.diningArea.delete({ where: { id } }); // tables keep existing, area set to null
    });
  }

  @Post('tables')
  @RequirePermissions('tables.manage')
  createTable(
    @CurrentUser() user: AuthUser,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Body(new ZodPipe(TableDto)) dto: z.infer<typeof TableDto>,
  ) {
    assertBranchAccess(user, branchId);
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      await branchExists(tx, branchId);
      if (dto.diningAreaId) await areaInBranch(tx, branchId, dto.diningAreaId);
      const table = await tx.diningTable.create({ data: { ...dto, branchId, organizationId: orgId, qrToken: newQrToken() } });
      await this.audit.log(tx, user, { action: 'table.create', entity: 'dining_table', entityId: table.id, branchId });
      return table;
    });
  }

  /** Quickly create T1..T20. Existing labels are skipped. */
  @Post('tables/bulk')
  @RequirePermissions('tables.manage')
  bulk(
    @CurrentUser() user: AuthUser,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Body(new ZodPipe(BulkTablesDto)) dto: z.infer<typeof BulkTablesDto>,
  ) {
    assertBranchAccess(user, branchId);
    const orgId = orgOf(user);
    return this.prisma.withTenant(orgId, async (tx) => {
      await branchExists(tx, branchId);
      if (dto.diningAreaId) await areaInBranch(tx, branchId, dto.diningAreaId);
      const rows = [];
      for (let n = dto.from; n <= dto.to; n++) {
        rows.push({
          organizationId: orgId,
          branchId,
          label: `${dto.prefix}${n}`,
          seats: dto.seats,
          diningAreaId: dto.diningAreaId ?? null,
          qrToken: newQrToken(),
        });
      }
      const result = await tx.diningTable.createMany({ data: rows, skipDuplicates: true });
      await this.audit.log(tx, user, { action: 'table.bulk_create', entity: 'dining_table', branchId, data: { count: result.count } });
      return { created: result.count };
    });
  }

  @Patch('tables/:id')
  @RequirePermissions('tables.manage')
  updateTable(
    @CurrentUser() user: AuthUser,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(UpdateTableDto)) dto: z.infer<typeof UpdateTableDto>,
  ) {
    assertBranchAccess(user, branchId);
    return this.prisma.withTenant(orgOf(user), async (tx) => {
      await tableInBranch(tx, branchId, id);
      if (dto.diningAreaId) await areaInBranch(tx, branchId, dto.diningAreaId);
      return tx.diningTable.update({ where: { id }, data: dto });
    });
  }

  @Delete('tables/:id')
  @RequirePermissions('tables.manage')
  @HttpCode(204)
  async deleteTable(
    @CurrentUser() user: AuthUser,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    assertBranchAccess(user, branchId);
    await this.prisma.withTenant(orgOf(user), async (tx) => {
      await tableInBranch(tx, branchId, id);
      const active = await tx.order.count({ where: { tableId: id, status: { in: [...ACTIVE_ORDER_STATUSES] as OrderStatus[] } } });
      if (active) throw new BadRequestException('This table has an open order');
      await tx.diningTable.delete({ where: { id } });
      await this.audit.log(tx, user, { action: 'table.delete', entity: 'dining_table', entityId: id, branchId });
    });
  }

  /** Invalidates the printed QR (e.g. a photo of it was shared). Print the new one. */
  @Post('tables/:id/rotate-qr')
  @RequirePermissions('tables.manage')
  rotate(
    @CurrentUser() user: AuthUser,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    assertBranchAccess(user, branchId);
    return this.prisma.withTenant(orgOf(user), async (tx) => {
      await tableInBranch(tx, branchId, id);
      const table = await tx.diningTable.update({ where: { id }, data: { qrToken: newQrToken() } });
      await this.audit.log(tx, user, { action: 'table.rotate_qr', entity: 'dining_table', entityId: id, branchId });
      return table;
    });
  }
}

async function branchExists(tx: TenantTx, branchId: string): Promise<void> {
  if (!(await tx.branch.findUnique({ where: { id: branchId }, select: { id: true } }))) throw new NotFoundException('Branch not found');
}
async function areaInBranch(tx: TenantTx, branchId: string, id: string): Promise<void> {
  if (!(await tx.diningArea.findFirst({ where: { id, branchId }, select: { id: true } }))) throw new NotFoundException('Area not found');
}
async function tableInBranch(tx: TenantTx, branchId: string, id: string): Promise<void> {
  if (!(await tx.diningTable.findFirst({ where: { id, branchId }, select: { id: true } }))) throw new NotFoundException('Table not found');
}
