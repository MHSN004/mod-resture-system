import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { hashPassword } from './password';

/** Creates the first platform super admin from env if none exists yet. */
@Injectable()
export class SuperAdminBootstrap implements OnApplicationBootstrap {
  private readonly logger = new Logger('SuperAdmin');

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap(): Promise<void> {
    const { SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD } = env();
    if (!SUPER_ADMIN_EMAIL || !SUPER_ADMIN_PASSWORD) return;
    const existing = await this.prisma.user.findFirst({ where: { role: 'SUPER_ADMIN' }, select: { id: true } });
    if (existing) return;
    await this.prisma.user.create({
      data: {
        name: 'Platform Admin',
        email: SUPER_ADMIN_EMAIL.toLowerCase(),
        passwordHash: await hashPassword(SUPER_ADMIN_PASSWORD),
        role: 'SUPER_ADMIN',
      },
    });
    this.logger.log(`Created super admin ${SUPER_ADMIN_EMAIL}`);
  }
}
