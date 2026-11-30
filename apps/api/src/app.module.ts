import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AdminModule } from './admin/admin.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { BranchesModule } from './branches/branches.module';
import { AuthGuard, PermissionGuard, SubscriptionGuard } from './common/guards';
import { AllExceptionsFilter } from './common/prisma-exception.filter';
import { env } from './config/env';
import { DeliveryModule } from './delivery/delivery.module';
import { EventsModule } from './events/events.module';
import { ExpensesModule } from './expenses/expenses.module';
import { FloorModule } from './floor/floor.module';
import { HealthController } from './health/health.controller';
import { InventoryModule } from './inventory/inventory.module';
import { MenuModule } from './menu/menu.module';
import { OrdersModule } from './orders/orders.module';
import { OrgModule } from './org/org.module';
import { PaymentsModule } from './payments/payments.module';
import { PrismaModule } from './prisma/prisma.module';
import { PublicModule } from './public/public.module';
import { ReportsModule } from './reports/reports.module';
import { StaffModule } from './staff/staff.module';

@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      useFactory: () => [{ name: 'default', ttl: 60_000, limit: env().API_RATE_LIMIT }],
    }),
    PrismaModule,
    AuditModule,
    AuthModule,
    AdminModule,
    OrgModule,
    BranchesModule,
    StaffModule,
    EventsModule,
    MenuModule,
    FloorModule,
    OrdersModule,
    PublicModule,
    PaymentsModule,
    ExpensesModule,
    ReportsModule,
    InventoryModule,
    DeliveryModule,
  ],
  controllers: [HealthController],
  providers: [
    // Guards run in this order: rate limit → JWT + live account status → permission → subscription.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
    { provide: APP_GUARD, useClass: SubscriptionGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
