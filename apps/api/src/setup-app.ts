import { INestApplication } from '@nestjs/common';
import { Env } from './config/env';

/** Shared by main.ts and e2e tests so both run the same HTTP setup. */
export function setupApp(app: INestApplication, config: Env): void {
  app.enableCors({ origin: config.CORS_ORIGIN, credentials: true });
  app.enableShutdownHooks();
  const http = app.getHttpAdapter().getInstance() as {
    disable?: (setting: string) => void;
    set?: (setting: string, value: unknown) => void;
  };
  http.disable?.('x-powered-by');
  // Railway/Vercel sit behind one proxy hop; needed for correct client IPs in rate limits and audit logs.
  http.set?.('trust proxy', 1);

  // Security headers (API returns JSON only).
  app.use((_req: unknown, res: { setHeader: (k: string, v: string) => void }, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    res.setHeader('Cache-Control', 'no-store');
    if (config.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });
}
