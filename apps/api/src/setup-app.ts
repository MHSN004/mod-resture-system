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
}
