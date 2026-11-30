/**
 * All money is stored and moved as integer paisa (1 PKR = 100 paisa).
 * Rates (tax, service charge, discounts) are basis points (1% = 100 bps).
 */
export type Paisa = number;
export type BasisPoints = number;

export function assertPaisa(value: number): asserts value is Paisa {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`Invalid paisa amount: ${value}`);
  }
}

export function rupeesToPaisa(rupees: number): Paisa {
  return Math.round(rupees * 100);
}

/** Percentage of an amount, rounded half-up to the nearest paisa. */
export function applyBps(amount: Paisa, bps: BasisPoints): Paisa {
  return Math.round((amount * bps) / 10_000);
}

/** "Rs 1,250" or "Rs 1,250.50" */
export function formatPKR(amount: Paisa): string {
  const rupees = amount / 100;
  const hasPaisa = amount % 100 !== 0;
  return `Rs ${rupees.toLocaleString('en-PK', {
    minimumFractionDigits: hasPaisa ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

export interface BillTotals {
  subtotal: Paisa;
  discount: Paisa;
  serviceCharge: Paisa;
  tax: Paisa;
  deliveryFee: Paisa;
  total: Paisa;
}

/**
 * Order of operations (locked in docs/architecture.md):
 * subtotal - discount = net; service charge on net; tax on (net + service charge);
 * delivery fee added last (not taxed).
 */
export function computeBill(
  subtotal: Paisa,
  discount: Paisa,
  serviceChargeBps: BasisPoints,
  taxBps: BasisPoints,
  deliveryFee: Paisa = 0,
): BillTotals {
  assertPaisa(subtotal);
  assertPaisa(discount);
  assertPaisa(deliveryFee);
  const safeDiscount = Math.min(discount, subtotal);
  const net = subtotal - safeDiscount;
  const serviceCharge = applyBps(net, serviceChargeBps);
  const tax = applyBps(net + serviceCharge, taxBps);
  return {
    subtotal,
    discount: safeDiscount,
    serviceCharge,
    tax,
    deliveryFee,
    total: net + serviceCharge + tax + deliveryFee,
  };
}
