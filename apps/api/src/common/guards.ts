import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { can, isBranchScoped, type Permission } from '@mrs/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { isSubscriptionActive } from './access';
import type { AuthedRequest, JwtPayload } from './auth-user';
import { ACTIVE_SUBSCRIPTION_KEY, ALLOW_QUERY_TOKEN, IS_PUBLIC, PERMISSIONS_KEY } from './decorators';

/**
 * Verifies the bearer token, then reloads the user so that disabling a user, suspending a
 * restaurant or removing a branch assignment takes effect immediately (not when the JWT expires).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization ?? '';
    let [scheme, token] = header.split(' ');
    const allowQuery = this.reflector.getAllAndOverride<boolean>(ALLOW_QUERY_TOKEN, [ctx.getHandler(), ctx.getClass()]);
    const queryToken = req.query?.access_token;
    if (!token && allowQuery && typeof queryToken === 'string') {
      scheme = 'Bearer';
      token = queryToken;
    }
    if (scheme !== 'Bearer' || !token) throw new UnauthorizedException('Missing access token');

    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: {
        organization: { include: { subscription: true } },
        branches: { select: { branchId: true } },
      },
    });
    if (!user || user.status !== 'ACTIVE') throw new UnauthorizedException('Account disabled');
    if (user.organization && user.organization.status !== 'ACTIVE') {
      throw new ForbiddenException('This restaurant account is suspended');
    }

    req.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      organizationId: user.organizationId,
      branchIds: isBranchScoped(user.role) ? user.branches.map((b) => b.branchId) : [],
      subscriptionActive: user.role === 'SUPER_ADMIN' || isSubscriptionActive(user.organization?.subscription),
    };
    return true;
  }
}

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Permission[] | undefined>(PERMISSIONS_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!required?.length) return true;
    const user = ctx.switchToHttp().getRequest<AuthedRequest>().user;
    if (!user) return true; // public route
    if (!required.every((p) => can(user.role, p))) {
      throw new ForbiddenException('You do not have permission for this action');
    }
    return true;
  }
}

@Injectable()
export class SubscriptionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const needsActive = this.reflector.getAllAndOverride<boolean>(ACTIVE_SUBSCRIPTION_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!needsActive) return true;
    const user = ctx.switchToHttp().getRequest<AuthedRequest>().user;
    if (user && !user.subscriptionActive) {
      throw new HttpException(
        {
          statusCode: HttpStatus.PAYMENT_REQUIRED,
          code: 'SUBSCRIPTION_INACTIVE',
          message: 'Your subscription has expired. Renew it to add new records.',
        },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    return true;
  }
}
