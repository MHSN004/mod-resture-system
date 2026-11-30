import type { KitchenStatus, OrderStatus, OrderType, PaymentMethod, Role } from '@mrs/shared-types';

export interface Profile {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: Role;
  organizationId: string | null;
  organization: {
    id: string;
    name: string;
    slug: string;
    status: string;
    subscription: { status: string; currentPeriodEnd: string; plan: { id: string; code: string; name: string } } | null;
  } | null;
  branches: { id: string; name: string; code: string }[];
}

export interface Branch {
  id: string;
  name: string;
  code: string;
  city: string;
  address: string | null;
  phone: string | null;
  taxBps: number;
  serviceChargeBps: number;
  isActive: boolean;
}

export interface Plan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthlyPrice: number;
  maxBranches: number;
  maxStaff: number;
  trialDays: number;
  isActive?: boolean;
  sortOrder?: number;
}

export interface MenuOption {
  id: string;
  name: string;
  priceDelta: number;
}
export interface MenuGroup {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  options: MenuOption[];
}
export interface MenuItem {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  basePrice: number;
  price: number;
  priceOverridden: boolean;
  available: boolean;
  modifierGroups: MenuGroup[];
}
export interface MenuCategory {
  id: string;
  name: string;
  items: MenuItem[];
}

export interface OrderItem {
  id: string;
  menuItemId: string | null;
  name: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  note: string | null;
  kitchenStatus: KitchenStatus;
  needsApproval: boolean;
  voidReason: string | null;
  modifiers: { groupName: string; optionName: string; priceDelta: number }[];
}

export interface Payment {
  id: string;
  method: PaymentMethod;
  amount: number;
  tendered: number | null;
  reference: string | null;
  isRefund: boolean;
  refundOfId: string | null;
  reason: string | null;
  createdAt: string;
}

export interface Order {
  id: string;
  branchId: string;
  orderNumber: number;
  type: OrderType;
  source: 'POS' | 'WAITER' | 'QR';
  status: OrderStatus;
  tableId: string | null;
  table: { id: string; label: string } | null;
  customerName: string | null;
  customerPhone: string | null;
  guests: number | null;
  note: string | null;
  subtotal: number;
  discount: number;
  serviceCharge: number;
  tax: number;
  deliveryFee: number;
  total: number;
  taxBps: number;
  serviceChargeBps: number;
  deliveryAddress: string | null;
  deliveryStatus: 'PENDING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | null;
  riderName: string | null;
  cancelReason: string | null;
  createdAt: string;
  paidAt: string | null;
  items: OrderItem[];
  payments: Payment[];
  createdBy: { id: string; name: string } | null;
}

export interface OrderListRow {
  id: string;
  orderNumber: number;
  type: OrderType;
  source: 'POS' | 'WAITER' | 'QR';
  status: OrderStatus;
  total: number;
  customerName: string | null;
  createdAt: string;
  table: { id: string; label: string } | null;
  itemCount: number;
  pendingApproval: number;
  deliveryStatus: string | null;
}

export interface Table {
  id: string;
  label: string;
  seats: number;
  status: 'FREE' | 'OCCUPIED' | 'RESERVED' | 'OUT_OF_SERVICE';
  qrToken: string;
  diningAreaId: string | null;
  isActive: boolean;
  activeOrder: { id: string; orderNumber: number; status: OrderStatus; total: number; createdAt: string } | null;
}

export interface Area {
  id: string;
  name: string;
  sortOrder: number;
}

export interface Staff {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: Role;
  status: 'ACTIVE' | 'DISABLED';
  lastLoginAt: string | null;
  branches: { id: string; name: string; code: string }[];
}
