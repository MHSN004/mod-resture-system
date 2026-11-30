import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { TenantTx } from '../prisma/prisma.service';

const round3 = (n: number) => Math.round(n * 1000) / 1000;

@Injectable()
export class InventoryService {
  /**
   * Deducts recipe ingredients for a paid order (one SALE movement per ingredient).
   * Never blocks a sale: stock may go negative, which shows up as a low-stock alert.
   */
  async deductForOrder(tx: TenantTx, order: { id: string; organizationId: string; branchId: string }, userId: string | null): Promise<number> {
    const items = await tx.orderItem.findMany({
      where: { orderId: order.id, kitchenStatus: { not: 'VOID' }, needsApproval: false, menuItemId: { not: null } },
      select: { menuItemId: true, quantity: true },
    });
    if (!items.length) return 0;
    const recipes = await tx.recipeLine.findMany({ where: { menuItemId: { in: items.map((i) => i.menuItemId!) } } });
    if (!recipes.length) return 0;

    const need = new Map<string, number>();
    for (const item of items) {
      for (const line of recipes.filter((r) => r.menuItemId === item.menuItemId)) {
        need.set(line.ingredientId, round3((need.get(line.ingredientId) ?? 0) + Number(line.quantity) * item.quantity));
      }
    }

    for (const [ingredientId, qty] of need) {
      if (qty <= 0) continue;
      await this.applyMovement(tx, {
        organizationId: order.organizationId,
        branchId: order.branchId,
        ingredientId,
        type: 'SALE',
        quantity: -qty,
        orderId: order.id,
        createdById: userId,
      });
    }
    return need.size;
  }

  /** Writes a ledger row and moves the branch balance by the same signed amount. */
  async applyMovement(
    tx: TenantTx,
    m: {
      organizationId: string;
      branchId: string;
      ingredientId: string;
      type: 'PURCHASE' | 'ADJUSTMENT' | 'WASTE' | 'SALE';
      quantity: number; // signed
      unitCost?: number | null;
      totalCost?: number | null;
      orderId?: string | null;
      note?: string | null;
      createdById?: string | null;
    },
  ) {
    const quantity = new Prisma.Decimal(round3(m.quantity));
    const movement = await tx.stockMovement.create({
      data: {
        organizationId: m.organizationId,
        branchId: m.branchId,
        ingredientId: m.ingredientId,
        type: m.type,
        quantity,
        unitCost: m.unitCost ?? null,
        totalCost: m.totalCost ?? null,
        orderId: m.orderId ?? null,
        note: m.note ?? null,
        createdById: m.createdById ?? null,
      },
    });
    await tx.branchStock.upsert({
      where: { branchId_ingredientId: { branchId: m.branchId, ingredientId: m.ingredientId } },
      create: { organizationId: m.organizationId, branchId: m.branchId, ingredientId: m.ingredientId, quantity },
      update: { quantity: { increment: quantity } },
    });
    return movement;
  }
}
