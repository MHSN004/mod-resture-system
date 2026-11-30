import { z } from 'zod';
import { PkPhone } from '../auth/dto';
import { RupeesToPaisa } from '../common/money-input';

export const OrderLine = z.object({
  menuItemId: z.string().uuid(),
  quantity: z.number().int().min(1).max(99),
  note: z.string().trim().max(200).optional(),
  modifierOptionIds: z.array(z.string().uuid()).max(30).default([]),
});
export type OrderLine = z.infer<typeof OrderLine>;

const Lines = z.array(OrderLine).min(1, 'Add at least one item').max(100);

export const CreateOrderDto = z
  .object({
    type: z.enum(['DINE_IN', 'TAKEAWAY', 'DELIVERY']),
    source: z.enum(['POS', 'WAITER']).default('POS'),
    tableId: z.string().uuid().optional(),
    customerName: z.string().trim().max(100).optional(),
    customerPhone: PkPhone,
    guests: z.number().int().min(1).max(100).optional(),
    note: z.string().trim().max(300).optional(),
    deliveryAddress: z.string().trim().min(5).max(300).optional(),
    deliveryFee: RupeesToPaisa.default(0),
    items: Lines,
  })
  .superRefine((d, ctx) => {
    if (d.type === 'DINE_IN' && !d.tableId) ctx.addIssue({ code: 'custom', path: ['tableId'], message: 'Pick a table for dine-in' });
    if (d.type !== 'DINE_IN' && d.tableId) ctx.addIssue({ code: 'custom', path: ['tableId'], message: 'Only dine-in orders use a table' });
    if (d.type === 'DELIVERY') {
      if (!d.customerPhone) ctx.addIssue({ code: 'custom', path: ['customerPhone'], message: 'Phone is required for delivery' });
      if (!d.deliveryAddress) ctx.addIssue({ code: 'custom', path: ['deliveryAddress'], message: 'Address is required for delivery' });
    } else if (d.deliveryFee > 0) {
      ctx.addIssue({ code: 'custom', path: ['deliveryFee'], message: 'Delivery fee only applies to delivery orders' });
    }
  });
export type CreateOrderDto = z.infer<typeof CreateOrderDto>;

export const AddItemsDto = z.object({ items: Lines });
export type AddItemsDto = z.infer<typeof AddItemsDto>;

export const UpdateOrderDto = z.object({
  customerName: z.string().trim().max(100).optional(),
  customerPhone: PkPhone,
  guests: z.number().int().min(1).max(100).optional(),
  note: z.string().trim().max(300).optional(),
  tableId: z.string().uuid().optional(), // move a dine-in order to another table
});
export type UpdateOrderDto = z.infer<typeof UpdateOrderDto>;

export const KitchenStatusDto = z.object({ status: z.enum(['PENDING', 'PREPARING', 'READY', 'SERVED']) });
export type KitchenStatusDto = z.infer<typeof KitchenStatusDto>;

export const ReasonDto = z.object({ reason: z.string().trim().min(2).max(200) });
export type ReasonDto = z.infer<typeof ReasonDto>;

export const OrderListQuery = z.object({
  status: z.enum(['active', 'OPEN', 'IN_KITCHEN', 'READY', 'SERVED', 'PAID', 'CANCELLED']).optional(),
  type: z.enum(['DINE_IN', 'TAKEAWAY', 'DELIVERY']).optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(), // business day, default: all recent
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type OrderListQuery = z.infer<typeof OrderListQuery>;

export const PublicOrderDto = z.object({
  customerName: z.string().trim().max(100).optional(),
  note: z.string().trim().max(300).optional(),
  items: z.array(OrderLine).min(1).max(30),
});
export type PublicOrderDto = z.infer<typeof PublicOrderDto>;
