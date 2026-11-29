import { can, computeBill, formatPKR, ORDER_TRANSITIONS, ROLE_PERMISSIONS } from '@mrs/shared-types';
import { parseEnv } from '../src/config/env';

describe('env validation', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    JWT_ACCESS_SECRET: 'x'.repeat(32),
  };

  it('accepts a minimal valid config and applies defaults', () => {
    const cfg = parseEnv(base);
    expect(cfg.PORT).toBe(3001);
    expect(cfg.REFRESH_TOKEN_TTL_DAYS).toBe(7);
    expect(cfg.CORS_ORIGIN).toEqual(['http://localhost:3000']);
  });

  it('splits CORS_ORIGIN', () => {
    const cfg = parseEnv({ ...base, CORS_ORIGIN: 'https://a.pk, https://b.pk' });
    expect(cfg.CORS_ORIGIN).toEqual(['https://a.pk', 'https://b.pk']);
  });

  it('rejects a short JWT secret', () => {
    expect(() => parseEnv({ ...base, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/);
  });
});

describe('money', () => {
  it('computes bill: discount, then service charge, then tax', () => {
    // Rs 1,000 subtotal, Rs 100 discount, 5% service, 16% tax
    const bill = computeBill(100_000, 10_000, 500, 1600);
    expect(bill.serviceCharge).toBe(4_500); // 5% of 90,000
    expect(bill.tax).toBe(15_120); // 16% of 94,500
    expect(bill.total).toBe(90_000 + 4_500 + 15_120);
  });

  it('caps discount at subtotal', () => {
    expect(computeBill(5_000, 9_000, 0, 0).total).toBe(0);
  });

  it('rejects non-integer paisa', () => {
    expect(() => computeBill(10.5, 0, 0, 0)).toThrow(RangeError);
  });

  it('formats PKR', () => {
    expect(formatPKR(125_000)).toBe('Rs 1,250');
    expect(formatPKR(125_050)).toBe('Rs 1,250.50');
  });
});

describe('roles and order flow', () => {
  it('only super admin manages the platform', () => {
    expect(can('SUPER_ADMIN', 'platform.manage')).toBe(true);
    expect(can('OWNER', 'platform.manage')).toBe(false);
  });

  it('profit reports are owner-only', () => {
    const withProfit = Object.entries(ROLE_PERMISSIONS)
      .filter(([, perms]) => perms.includes('reports.profit'))
      .map(([role]) => role);
    expect(withProfit).toEqual(['OWNER']);
  });

  it('paid and cancelled orders are terminal', () => {
    expect(ORDER_TRANSITIONS.PAID).toEqual([]);
    expect(ORDER_TRANSITIONS.CANCELLED).toEqual([]);
  });
});
