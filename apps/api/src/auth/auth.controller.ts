import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser, Public } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { env } from '../config/env';
import { AuthService, type ClientMeta } from './auth.service';
import { ChangePasswordDto, LoginDto, RefreshDto, SignupDto } from './dto';

const strict = { default: { limit: () => env().LOGIN_RATE_LIMIT, ttl: 60_000 } };

function meta(req: Request): ClientMeta {
  return { ip: req.ip, userAgent: req.headers['user-agent'] };
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle(strict)
  @Post('login')
  @HttpCode(200)
  login(@Body(new ZodPipe(LoginDto)) dto: LoginDto, @Req() req: Request) {
    return this.auth.login(dto, meta(req));
  }

  @Public()
  @Throttle(strict)
  @Post('signup')
  signup(@Body(new ZodPipe(SignupDto)) dto: SignupDto, @Req() req: Request) {
    return this.auth.signup(dto, meta(req));
  }

  @Public()
  @Throttle(strict)
  @Post('refresh')
  @HttpCode(200)
  refresh(@Body(new ZodPipe(RefreshDto)) dto: RefreshDto, @Req() req: Request) {
    return this.auth.refresh(dto.refreshToken, meta(req));
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Body(new ZodPipe(RefreshDto)) dto: RefreshDto): Promise<void> {
    await this.auth.logout(dto.refreshToken);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.profile(user.id);
  }

  @Post('change-password')
  @HttpCode(204)
  async changePassword(@CurrentUser() user: AuthUser, @Body(new ZodPipe(ChangePasswordDto)) dto: ChangePasswordDto): Promise<void> {
    await this.auth.changePassword(user, dto);
  }
}
