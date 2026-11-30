import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser, RequirePermissions } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { AdminService } from './admin.service';
import { CreatePlanDto, OrgStatusDto, PaymentListQuery, ReviewPaymentDto, UpdatePlanDto } from './dto';

@Controller('admin')
@RequirePermissions('platform.manage')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('plans')
  plans() {
    return this.admin.listPlans();
  }

  @Post('plans')
  createPlan(@CurrentUser() user: AuthUser, @Body(new ZodPipe(CreatePlanDto)) dto: CreatePlanDto) {
    return this.admin.createPlan(user, dto);
  }

  @Patch('plans/:id')
  updatePlan(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(UpdatePlanDto)) dto: UpdatePlanDto,
  ) {
    return this.admin.updatePlan(user, id, dto);
  }

  @Get('organizations')
  organizations() {
    return this.admin.listOrganizations();
  }

  @Patch('organizations/:id/status')
  setOrgStatus(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(OrgStatusDto)) dto: OrgStatusDto,
  ) {
    return this.admin.setOrganizationStatus(user, id, dto);
  }

  @Get('subscription-payments')
  payments(@Query(new ZodPipe(PaymentListQuery)) q: PaymentListQuery) {
    return this.admin.listPayments(q);
  }

  @Post('subscription-payments/:id/approve')
  @HttpCode(200)
  approve(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(ReviewPaymentDto)) dto: ReviewPaymentDto,
  ) {
    return this.admin.approvePayment(user, id, dto.note);
  }

  @Post('subscription-payments/:id/reject')
  @HttpCode(200)
  reject(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(ReviewPaymentDto)) dto: ReviewPaymentDto,
  ) {
    return this.admin.rejectPayment(user, id, dto.note);
  }
}
