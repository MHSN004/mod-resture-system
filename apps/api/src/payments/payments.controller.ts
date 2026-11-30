import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { PAYMENT_METHODS } from '@mrs/shared-types';
import { z } from 'zod';
import { orgOf } from '../common/access';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser, RequirePermissions } from '../common/decorators';
import { PositiveRupeesToPaisa } from '../common/money-input';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from './payments.service';

const DiscountDto = z.discriminatedUnion('type', [
  z.object({ type: z.literal('AMOUNT'), value: PositiveRupeesToPaisa, reason: z.string().trim().min(2).max(200) }),
  z.object({
    type: z.literal('PERCENT'),
    value: z.number().gt(0).max(100).transform((p) => Math.round(p * 100)), // % → bps
    reason: z.string().trim().min(2).max(200),
  }),
]);
type DiscountDto = z.infer<typeof DiscountDto>;

const PayDto = z.object({
  method: z.enum(PAYMENT_METHODS),
  amount: PositiveRupeesToPaisa.optional(), // default: whole remaining balance
  tendered: PositiveRupeesToPaisa.optional(), // cash handed over
  reference: z.string().trim().min(3).max(60).optional(),
});
type PayDto = z.infer<typeof PayDto>;

const RefundDto = z.object({ amount: PositiveRupeesToPaisa, reason: z.string().trim().min(2).max(200) });
type RefundDto = z.infer<typeof RefundDto>;

/** Settling bills is allowed even when the SaaS subscription has expired (soft restriction). */
@Controller()
export class PaymentsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
  ) {}

  @Post('orders/:id/discount')
  @RequirePermissions('orders.discount')
  @HttpCode(200)
  discount(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(DiscountDto)) dto: DiscountDto) {
    return this.prisma.withTenant(orgOf(user), (tx) => this.payments.discount(tx, user, id, dto));
  }

  @Post('orders/:id/payments')
  @RequirePermissions('payments.collect')
  pay(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(PayDto)) dto: PayDto) {
    return this.prisma.withTenant(orgOf(user), (tx) => this.payments.pay(tx, user, id, dto));
  }

  @Post('payments/:id/refund')
  @RequirePermissions('payments.refund')
  refund(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(RefundDto)) dto: RefundDto) {
    return this.prisma.withTenant(orgOf(user), (tx) => this.payments.refund(tx, user, id, dto.amount, dto.reason));
  }

  @Get('orders/:id/receipt')
  receipt(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.withTenant(orgOf(user), (tx) => this.payments.receipt(tx, user, id));
  }
}
