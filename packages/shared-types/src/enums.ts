/** Keep in sync with enums in apps/api/prisma/schema.prisma. */

export const ORDER_TYPES = ['DINE_IN', 'TAKEAWAY', 'DELIVERY'] as const;
export type OrderType = (typeof ORDER_TYPES)[number];

export const ORDER_SOURCES = ['POS', 'WAITER', 'QR'] as const;
export type OrderSource = (typeof ORDER_SOURCES)[number];

/** Order lifecycle. Allowed transitions in ORDER_TRANSITIONS. */
export const ORDER_STATUSES = ['OPEN', 'IN_KITCHEN', 'READY', 'SERVED', 'PAID', 'CANCELLED'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  OPEN: ['IN_KITCHEN', 'CANCELLED'],
  IN_KITCHEN: ['READY', 'CANCELLED'],
  READY: ['SERVED', 'PAID'],
  SERVED: ['PAID'],
  PAID: [],
  CANCELLED: [],
};

/** Per-item kitchen status (kitchen display screen). */
export const KITCHEN_STATUSES = ['PENDING', 'PREPARING', 'READY', 'SERVED', 'VOID'] as const;
export type KitchenStatus = (typeof KITCHEN_STATUSES)[number];

export const PAYMENT_METHODS = ['CASH', 'CARD', 'JAZZCASH', 'EASYPAISA', 'BANK_TRANSFER'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const SUBSCRIPTION_STATUSES = ['TRIAL', 'ACTIVE', 'PAST_DUE', 'EXPIRED', 'CANCELLED'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const TABLE_STATUSES = ['FREE', 'OCCUPIED', 'RESERVED', 'OUT_OF_SERVICE'] as const;
export type TableStatus = (typeof TABLE_STATUSES)[number];
