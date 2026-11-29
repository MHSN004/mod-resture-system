import {
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { User } from '@prisma/client';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { addDays } from '../common/access';
import type { AuthUser, JwtPayload } from '../common/auth-user';
import { env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import type { ChangePasswordDto, LoginDto, SignupDto } from './dto';
import { burnPasswordCheck, hashPassword, verifyPassword } from './password';

export interface ClientMeta {
  ip?: string;
  userAgent?: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number; // seconds until the access token expires
}

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

export const PUBLIC_USER_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  status: true,
  organizationId: true,
  lastLoginAt: true,
  createdAt: true,
} as const;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  async login(dto: LoginDto, meta: ClientMeta): Promise<TokenPair & { user: unknown }> {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email }, include: { organization: true } });
    if (!user) {
      await burnPasswordCheck(dto.password);
      throw new UnauthorizedException('Invalid email or password');
    }
    if (!(await verifyPassword(user.passwordHash, dto.password))) {
      throw new UnauthorizedException('Invalid email or password');
    }
    if (user.status !== 'ACTIVE') throw new UnauthorizedException('Account disabled');
    if (user.organization && user.organization.status !== 'ACTIVE') {
      throw new ForbiddenException('This restaurant account is suspended');
    }

    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const tokens = await this.issueTokens(user, randomUUID(), meta);
    return { ...tokens, user: await this.profile(user.id) };
  }

  /**
   * Rotation with reuse detection: each refresh token works once. Presenting an already-rotated
   * or revoked token means it was stolen (or replayed), so the whole session family is revoked.
   */
  async refresh(refreshToken: string, meta: ClientMeta): Promise<TokenPair> {
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(refreshToken) },
      include: { user: { include: { organization: true } } },
    });
    if (!row) throw new UnauthorizedException('Invalid refresh token');

    if (row.rotatedAt || row.revokedAt) {
      await this.revokeFamily(row.familyId);
      throw new UnauthorizedException('Refresh token reuse detected; please sign in again');
    }
    if (row.expiresAt.getTime() <= Date.now()) throw new UnauthorizedException('Session expired');
    const user = row.user;
    if (user.status !== 'ACTIVE' || (user.organization && user.organization.status !== 'ACTIVE')) {
      await this.revokeFamily(row.familyId);
      throw new UnauthorizedException('Account disabled');
    }

    // Claim the token atomically: two concurrent refreshes with the same token cannot both win.
    const claimed = await this.prisma.refreshToken.updateMany({
      where: { id: row.id, rotatedAt: null, revokedAt: null },
      data: { rotatedAt: new Date() },
    });
    if (claimed.count !== 1) {
      await this.revokeFamily(row.familyId);
      throw new UnauthorizedException('Refresh token reuse detected; please sign in again');
    }
    return this.issueTokens(user, row.familyId, meta);
  }

  async logout(refreshToken: string): Promise<void> {
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(refreshToken) } });
    if (row) await this.revokeFamily(row.familyId);
  }

  /** Revokes every session of a user (password change, account disabled). */
  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Self-service restaurant signup: organization + owner + trial subscription. */
  async signup(dto: SignupDto, meta: ClientMeta): Promise<TokenPair & { user: unknown }> {
    const plan = dto.planId
      ? await this.prisma.plan.findFirst({ where: { id: dto.planId, isActive: true } })
      : await this.prisma.plan.findFirst({ where: { isActive: true }, orderBy: [{ monthlyPrice: 'asc' }, { sortOrder: 'asc' }] });
    if (!plan) {
      throw new ServiceUnavailableException(dto.planId ? 'Selected plan is not available' : 'Signups are not open yet');
    }

    const exists = await this.prisma.user.findUnique({ where: { email: dto.email }, select: { id: true } });
    if (exists) throw new ConflictException('An account with this email already exists');

    const passwordHash = await hashPassword(dto.password);
    const now = new Date();
    const user = await this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: { name: dto.restaurantName, slug: await this.uniqueSlug(dto.restaurantName), phone: dto.phone },
      });
      await tx.subscription.create({
        data: {
          organizationId: org.id,
          planId: plan.id,
          status: 'TRIAL',
          currentPeriodEnd: addDays(now, plan.trialDays),
        },
      });
      const owner = await tx.user.create({
        data: {
          organizationId: org.id,
          name: dto.ownerName,
          email: dto.email,
          phone: dto.phone,
          passwordHash,
          role: 'OWNER',
          lastLoginAt: now,
        },
      });
      await tx.auditLog.create({
        data: {
          organizationId: org.id,
          actorId: owner.id,
          actorRole: 'OWNER',
          action: 'organization.signup',
          entity: 'organization',
          entityId: org.id,
          data: { planCode: plan.code, trialDays: plan.trialDays },
          ip: meta.ip ?? null,
        },
      });
      return owner;
    });

    const tokens = await this.issueTokens(user, randomUUID(), meta);
    return { ...tokens, user: await this.profile(user.id) };
  }

  async changePassword(actor: AuthUser, dto: ChangePasswordDto): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: actor.id } });
    if (!(await verifyPassword(user.passwordHash, dto.currentPassword))) {
      throw new UnauthorizedException('Current password is wrong');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(dto.newPassword) } });
    await this.revokeAllForUser(user.id);
    await this.audit.log(this.prisma, actor, { action: 'user.password_change', entity: 'user', entityId: user.id });
  }

  async profile(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        ...PUBLIC_USER_SELECT,
        organization: {
          select: {
            id: true,
            name: true,
            slug: true,
            status: true,
            subscription: {
              select: { status: true, currentPeriodEnd: true, plan: { select: { id: true, code: true, name: true } } },
            },
          },
        },
        branches: { select: { branch: { select: { id: true, name: true, code: true } } } },
      },
    });
    const { branches, ...rest } = user;
    return { ...rest, branches: branches.map((b) => b.branch) };
  }

  private async issueTokens(user: Pick<User, 'id' | 'role' | 'organizationId'>, familyId: string, meta: ClientMeta): Promise<TokenPair> {
    const cfg = env();
    const payload: JwtPayload = { sub: user.id, role: user.role, org: user.organizationId };
    const expiresIn = cfg.JWT_ACCESS_TTL_MINUTES * 60;
    const accessToken = await this.jwt.signAsync(payload, { expiresIn });
    const refreshToken = randomBytes(48).toString('base64url');
    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        familyId,
        tokenHash: sha256(refreshToken),
        expiresAt: addDays(new Date(), cfg.REFRESH_TOKEN_TTL_DAYS),
        ip: meta.ip?.slice(0, 64) ?? null,
        userAgent: meta.userAgent?.slice(0, 300) ?? null,
      },
    });
    return { accessToken, refreshToken, expiresIn };
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private async uniqueSlug(name: string): Promise<string> {
    const base =
      name
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'restaurant';
    for (let i = 0; i < 5; i++) {
      const slug = i === 0 ? base : `${base}-${randomBytes(3).toString('hex')}`;
      const taken = await this.prisma.organization.findUnique({ where: { slug }, select: { id: true } });
      if (!taken) return slug;
    }
    return `${base}-${randomUUID().slice(0, 8)}`;
  }
}
