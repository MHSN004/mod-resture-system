import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller';
import { PrismaModule } from './prisma/prisma.module';

// Phase 2 adds: AuthModule, guards (JWT → role → tenant/branch), staff, branches, subscriptions, audit.
@Module({
  imports: [PrismaModule],
  controllers: [HealthController],
})
export class AppModule {}
