import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { env } from './config/env';
import { setupApp } from './setup-app';

async function bootstrap(): Promise<void> {
  const config = env(); // fail fast on bad config
  const app = await NestFactory.create(AppModule);
  setupApp(app, config);
  await app.listen(config.PORT, '0.0.0.0');
  Logger.log(`API listening on :${config.PORT} (${config.NODE_ENV})`, 'Bootstrap');
}

void bootstrap();
