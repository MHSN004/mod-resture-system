import { z } from 'zod';

const Rupees = z.number().int().min(0).max(10_000_000);

/** Prices are entered in whole rupees by the super admin and stored as paisa. */
export const CreatePlanDto = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_]{2,20}$/, 'Use 2-20 letters, digits or underscores'),
  name: z.string().trim().min(2).max(50),
  description: z.string().trim().max(500).optional(),
  monthlyPriceRupees: Rupees,
  maxBranches: z.number().int().min(1).max(1000),
  maxStaff: z.number().int().min(0).max(10_000),
  trialDays: z.number().int().min(0).max(90).default(14),
  sortOrder: z.number().int().min(0).max(1000).default(0),
  isActive: z.boolean().default(true),
});
export type CreatePlanDto = z.infer<typeof CreatePlanDto>;

export const UpdatePlanDto = CreatePlanDto.omit({ code: true }).partial();
export type UpdatePlanDto = z.infer<typeof UpdatePlanDto>;

export const OrgStatusDto = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']), reason: z.string().max(300).optional() });
export type OrgStatusDto = z.infer<typeof OrgStatusDto>;

export const ReviewPaymentDto = z.object({ note: z.string().trim().max(300).optional() });
export type ReviewPaymentDto = z.infer<typeof ReviewPaymentDto>;

export const PaymentListQuery = z.object({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
  organizationId: z.string().uuid().optional(),
});
export type PaymentListQuery = z.infer<typeof PaymentListQuery>;
