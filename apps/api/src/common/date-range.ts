import { BadRequestException } from '@nestjs/common';
import { businessDay, businessDayStart } from '@mrs/shared-types';
import { z } from 'zod';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export const RangeQuery = z.object({
  from: Day.optional(),
  to: Day.optional(),
  branchId: z.string().uuid().optional(),
});
export type RangeQuery = z.infer<typeof RangeQuery>;

export interface ResolvedRange {
  from: string; // inclusive business day
  to: string; // inclusive business day
  fromDate: Date; // business_date column value for `from`
  toDate: Date;
  start: Date; // instant: start of `from` in PKT
  end: Date; // instant: start of the day after `to` in PKT (exclusive)
}

/** Defaults to today (PKT). Max 366 days. */
export function resolveRange(q: { from?: string; to?: string }): ResolvedRange {
  const today = businessDay();
  const from = q.from ?? q.to ?? today;
  const to = q.to ?? q.from ?? today;
  if (from > to) throw new BadRequestException('"from" must be on or before "to"');
  const start = businessDayStart(from);
  const end = new Date(businessDayStart(to).getTime() + 86_400_000);
  if (end.getTime() - start.getTime() > 366 * 86_400_000) throw new BadRequestException('Range can be at most one year');
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw new BadRequestException('Invalid date');
  return { from, to, fromDate: new Date(`${from}T00:00:00Z`), toDate: new Date(`${to}T00:00:00Z`), start, end };
}
