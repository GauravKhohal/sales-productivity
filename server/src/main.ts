import 'reflect-metadata';
import { Module, OnApplicationBootstrap } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { Db } from './db.js';
import { AuthGuard } from './common/security.js';
import { AlertService, AuditService, ScopeService } from './common/services.js';
import { AuthController } from './auth/auth.controller.js';
import { AiService, SettingsService } from './ai/ai.service.js';
import { AnomalyService } from './anomalies/anomaly.service.js';
import { LeadsController } from './leads/leads.controller.js';
import { ActivitiesController } from './activities/activities.controller.js';
import { ConversationsController } from './conversations/conversations.controller.js';
import { ReviewsController } from './reviews/reviews.controller.js';
import { DashboardController } from './dashboard/dashboard.controller.js';
import { AdminController } from './admin/admin.controller.js';
import { ComplianceService } from './admin/compliance.service.js';
import { IntegrationsController } from './integrations/integrations.controller.js';
import { HealthController } from './health.controller.js';

@Module({
  controllers: [HealthController, AuthController, LeadsController, ActivitiesController, ConversationsController, ReviewsController, DashboardController, AdminController, IntegrationsController],
  providers: [Db, ScopeService, AuditService, AlertService, SettingsService, AiService, AnomalyService, ComplianceService, { provide: APP_GUARD, useClass: AuthGuard }],
})
class AppModule implements OnApplicationBootstrap {
  constructor(private db: Db, private anomalies: AnomalyService, private compliance: ComplianceService) {}

  async onApplicationBootstrap() {
    await this.db.init();
    // Background jobs (replace with a scheduler/queue worker when running multiple instances)
    const SIX_HOURS = 6 * 3600e3;
    setInterval(async () => {
      try {
        for (const o of await this.db.query<{ id: number }>('SELECT id FROM organizations')) await this.anomalies.runAll(o.id);
        await this.compliance.purgeExpiredRecordings();
      } catch (e) { console.error('[jobs]', e); }
    }, SIX_HOURS).unref();
  }
}

const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true, logger: ['error', 'warn', 'log'] });
app.setGlobalPrefix('api');
app.use(cookieParser());
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((_req: express.Request, res: express.Response, next: express.NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
  if (config.secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'");
  next();
});

// Serve the built web app (single deployable). In development Vite serves it on :5173.
if (fs.existsSync(path.join(config.webDist, 'index.html'))) {
  const expressApp = app.getHttpAdapter().getInstance() as express.Express;
  expressApp.use(express.static(config.webDist, { index: false, maxAge: '1h' }));
  expressApp.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
    res.sendFile(path.join(config.webDist, 'index.html'));
  });
}

await app.listen(config.port);
console.log(`SalesRecon API listening on http://localhost:${config.port} (db: ${app.get(Db).driver}, ai: ${config.anthropicEnabled ? 'claude+rules' : 'rules'})`);
