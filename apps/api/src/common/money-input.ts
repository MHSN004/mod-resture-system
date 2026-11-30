import { z } from 'zod';

/** Money is typed in rupees (up to 2 decimals) by people and stored as integer paisa. */
export const RupeesToPaisa = z
  .number()
  .min(0)
  .max(10_000_000)
  .refine((v) => Math.abs(Math.round(v * 100) - v * 100) < 1e-6, 'At most 2 decimal places')
  .transform((v) => Math.round(v * 100));

export const PositiveRupeesToPaisa = z
  .number()
  .positive()
  .max(10_000_000)
  .refine((v) => Math.abs(Math.round(v * 100) - v * 100) < 1e-6, 'At most 2 decimal places')
  .transform((v) => Math.round(v * 100));
