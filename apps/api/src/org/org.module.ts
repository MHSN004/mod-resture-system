import { Module } from '@nestjs/common';
import { OrgController, PlansController } from './org.controller';

@Module({ controllers: [OrgController, PlansController] })
export class OrgModule {}
