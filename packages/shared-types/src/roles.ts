/**
 * Roles. Keep in sync with the `Role` enum in apps/api/prisma/schema.prisma.
 *
 * Scope:
 *  - SUPER_ADMIN  platform owner, no organization
 *  - OWNER        whole organization (all branches)
 *  - MANAGER, CASHIER, WAITER, KITCHEN  only the branches they are assigned to
 */
export const ROLES = ['SUPER_ADMIN', 'OWNER', 'MANAGER', 'CASHIER', 'WAITER', 'KITCHEN'] as const;
export type Role = (typeof ROLES)[number];

export const BRANCH_SCOPED_ROLES: readonly Role[] = ['MANAGER', 'CASHIER', 'WAITER', 'KITCHEN'];

export function isBranchScoped(role: Role): boolean {
  return BRANCH_SCOPED_ROLES.includes(role);
}

/** Fine-grained permissions checked by API guards and used to hide web UI. */
export const PERMISSIONS = [
  'platform.manage', // plans, organizations, subscription approvals
  'org.settings', // organization profile, subscription, billing
  'branch.manage', // create/edit branches
  'staff.manage', // invite/deactivate staff, assign branches
  'menu.manage', // categories, items, modifiers, branch prices
  'tables.manage', // dining areas, tables, QR codes
  'orders.create', // take orders (POS / waiter)
  'orders.kitchen', // move order items through the kitchen
  'orders.cancel', // void orders or items
  'orders.discount',
  'payments.collect', // settle bills
  'payments.refund',
  'reports.sales',
  'reports.profit', // owner-only financials
  'expenses.manage',
  'inventory.manage',
  'audit.read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  SUPER_ADMIN: ['platform.manage', 'audit.read'],
  OWNER: PERMISSIONS.filter((p) => p !== 'platform.manage'),
  MANAGER: [
    'staff.manage',
    'menu.manage',
    'tables.manage',
    'orders.create',
    'orders.kitchen',
    'orders.cancel',
    'orders.discount',
    'payments.collect',
    'reports.sales',
    'expenses.manage',
    'inventory.manage',
  ],
  CASHIER: ['orders.create', 'payments.collect'],
  WAITER: ['orders.create'],
  KITCHEN: ['orders.kitchen'],
};

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}
