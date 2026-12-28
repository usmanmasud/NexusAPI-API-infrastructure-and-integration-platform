import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import helmet from 'helmet';
import { config } from './config.ts';
import { errorHandler, notFound } from './lib/errors.ts';
import { newId } from './lib/ids.ts';
import { authenticate } from './middleware/auth.ts';
import { router as auth } from './routes/auth.ts';
import { router as orgs } from './routes/orgs.ts';
import { router as apiKeys } from './routes/apiKeys.ts';
import { router as services } from './routes/services.ts';
import { router as flows } from './routes/flows.ts';
import { router as gateway } from './routes/gateway.ts';
import { router as webhooks } from './routes/webhooks.ts';
import { router as sources, ingest } from './routes/sources.ts';
import { router as monitors } from './routes/monitors.ts';
import { router as analytics } from './routes/analytics.ts';
import { router as portal, publicRouter } from './routes/portal.ts';
import { router as billing, stripeWebhook } from './routes/billing.ts';
import { router as mock } from './mock.ts';
import { db } from './db.ts';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use((req: Request, res: Response, next: NextFunction) => {
    req.requestId = newId('req');
    next();
  });

  app.get('/healthz', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok', version: '1.0.0', uptime: Math.round(process.uptime()) });
  });

  // Data plane: gateway proxy & inbound webhooks (raw bodies, no cookies, no CSP needed)
  app.use('/gw', gateway);
  app.use('/in', ingest);
  if (config.enableMocks) app.use('/mock', mock);

  // Control plane
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          fontSrc: ["'self'", 'data:'],
        },
      },
    }),
  );
  app.use('/api/stripe/webhook', stripeWebhook);
  app.use('/api', express.json({ limit: '1mb' }));
  app.use('/api/public', publicRouter);

  const v1 = express.Router();
  v1.use(authenticate);
  v1.use('/auth', auth);
  v1.use('/', orgs);
  v1.use('/api-keys', apiKeys);
  v1.use('/services', services);
  v1.use('/flows', flows);
  v1.use('/webhooks', webhooks);
  v1.use('/sources', sources);
  v1.use('/monitors', monitors);
  v1.use('/portal', portal);
  v1.use('/billing', billing);
  v1.use('/', analytics);
  app.use('/api/v1', v1);
  app.use('/api', (_req, _res, next) => next(notFound('Endpoint')));

  // Unknown data-plane paths must never fall through to the SPA.
  app.use(['/gw', '/in', '/mock'], (_req, _res, next) => next(notFound('Endpoint')));

  // Dashboard SPA (production build)
  const dist = path.join(config.root, 'web', 'dist');
  if (fs.existsSync(dist)) {
    app.use('/assets', express.static(path.join(dist, 'assets'), { immutable: true, maxAge: '1y' }));
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.get('/{*splat}', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  app.use(errorHandler);
  return app;
}
