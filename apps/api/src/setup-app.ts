import { INestApplication } from '@nestjs/common';
import { Env } from './config/env';

/** Shared by main.ts and e2e tests so both run the same HTTP setup. */
export function setupApp(app: INestApplication, config: Env): void {
  app.enableCors({ origin: config.CORS_ORIGIN, credentials: true });
  app.enableShutdownHooks();
  const http = app.getHttpAdapter().getInstance() as { disable?: (setting: string) => void };
  http.disable?.('x-powered-by');
}
