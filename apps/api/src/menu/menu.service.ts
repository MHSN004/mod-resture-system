import { Injectable } from '@nestjs/common';
import type { TenantTx } from '../prisma/prisma.service';

export interface BranchMenuOption {
  id: string;
  name: string;
  priceDelta: number;
}
export interface BranchMenuGroup {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  options: BranchMenuOption[];
}
export interface BranchMenuItem {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  basePrice: number;
  price: number; // effective price in this branch (paisa)
  priceOverridden: boolean;
  available: boolean;
  modifierGroups: BranchMenuGroup[];
}
export interface BranchMenuCategory {
  id: string;
  name: string;
  items: BranchMenuItem[];
}

@Injectable()
export class MenuService {
  /**
   * The menu as one branch sells it: active categories and items, with that branch's
   * price override and availability applied. `onlyAvailable` hides sold-out items (customer QR menu).
   */
  async branchMenu(tx: TenantTx, branchId: string, opts: { onlyAvailable?: boolean } = {}): Promise<BranchMenuCategory[]> {
    const categories = await tx.menuCategory.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        items: {
          where: { isActive: true },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          include: {
            branchSettings: { where: { branchId } },
            modifierGroups: {
              orderBy: { sortOrder: 'asc' },
              include: {
                group: {
                  include: { options: { where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
                },
              },
            },
          },
        },
      },
    });

    return categories
      .map((c) => ({
        id: c.id,
        name: c.name,
        items: c.items
          .map((i): BranchMenuItem => {
            const setting = i.branchSettings[0];
            const override = setting?.priceOverride ?? null;
            return {
              id: i.id,
              categoryId: c.id,
              name: i.name,
              description: i.description,
              imageUrl: i.imageUrl,
              basePrice: i.basePrice,
              price: override ?? i.basePrice,
              priceOverridden: override !== null,
              available: setting?.isAvailable ?? true,
              modifierGroups: i.modifierGroups.map((mg) => ({
                id: mg.group.id,
                name: mg.group.name,
                minSelect: mg.group.minSelect,
                maxSelect: mg.group.maxSelect,
                options: mg.group.options.map((o) => ({ id: o.id, name: o.name, priceDelta: o.priceDelta })),
              })),
            };
          })
          .filter((i) => !opts.onlyAvailable || i.available),
      }))
      .filter((c) => c.items.length > 0 || !opts.onlyAvailable);
  }
}
