import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import { env } from './config/env.js';
import { connectDatabase, getDb, getLastDbError } from './config/db.js';
import { mountBetterAuth } from './config/auth.js';
import { ensureSeedData } from './scripts/seed.js';
import { corsMiddleware } from './middleware/cors.js';
import { verifyJwt } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { authRouter } from './routes/auth.routes.js';
import { menuRouter } from './routes/menu.routes.js';
import { orderRouter } from './routes/order.routes.js';
import { vendorRouter } from './routes/vendor.routes.js';
import { adminRouter } from './routes/admin.routes.js';
import { paymentRouter } from './routes/payment.routes.js';
import { uploadRouter } from './routes/upload.routes.js';
import {
  handleStripeWebhook,
  listTransactions,
} from './controllers/payment.controller.js';
import { updateProfile } from './controllers/auth.controller.js';

let cachedApp: Express | null = null;
let isReady = false;
let readyPromise: Promise<void> | null = null;

async function ensureReady(): Promise<void> {
  if (isReady) return;
  if (!readyPromise) {
    readyPromise = (async () => {
      await connectDatabase();
      // Production-e bar bar seed check korar dorkar nai;
      // proyojon hole local-e `npm run seed` ekbar chalaben
      if (process.env.AUTO_SEED === 'true') {
        await ensureSeedData();
      }
      isReady = true;
    })().finally(() => {
      readyPromise = null;
    });
  }
  await readyPromise;
}

function buildExpressAppSync(): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(corsMiddleware);

  // Ensure DB connection (with memory-mode retry cooldown) & optional seeding before any route
  app.use(async (_req: Request, _res: Response, next: NextFunction) => {
    try {
      await ensureReady();
      next();
    } catch (err) {
      next(err);
    }
  });

  // Raw body webhook route must be mounted before express.json()
  app.post(
    '/api/payments/webhook',
    express.raw({ type: 'application/json' }),
    handleStripeWebhook
  );

  // Mount Better Auth routes before express.json()
  mountBetterAuth(app);

  // JSON body parser
  app.use(express.json({ limit: '8mb' }));

  app.get('/', (_req: Request, res: Response) => {
    const db = getDb();
    const dbError = getLastDbError();
    res.json({
      ok: true,
      service: 'PizzaHub Backend API',
      dbMode: db.mode,
      mongodbConfigured: Boolean(env.MONGODB_URI),
      jwtConfigured: env.JWT_SECRET_CONFIGURED,
      betterAuthSecretConfigured: env.BETTER_AUTH_SECRET_CONFIGURED,
      googleConfigured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
      ...(dbError ? { dbError } : {}),
      health: '/api/health',
    });
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    const db = getDb();
    const dbError = getLastDbError();
    res.json({
      ok: true,
      dbMode: db.mode,
      mongodbConfigured: Boolean(env.MONGODB_URI),
      jwtConfigured: env.JWT_SECRET_CONFIGURED,
      betterAuthSecretConfigured: env.BETTER_AUTH_SECRET_CONFIGURED,
      googleConfigured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
      ...(dbError ? { dbError } : {}),
    });
  });

  app.use('/api/auth', authRouter);
  app.patch('/api/profile', verifyJwt, updateProfile);
  app.use('/api/menu', menuRouter);
  app.use('/api/orders', orderRouter);
  app.use('/api/vendor', vendorRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/payments', paymentRouter);
  app.use('/api/upload', uploadRouter);
  app.get('/api/transactions', verifyJwt, listTransactions);

  app.use('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use(errorHandler);
  cachedApp = app;
  return app;
}

export async function getExpressApp(): Promise<Express> {
  if (!cachedApp) {
    buildExpressAppSync();
  }
  await ensureReady();
  return cachedApp!;
}

const app = buildExpressAppSync();
export default app;

const isVercel = Boolean(
  process.env.VERCEL || process.env.VERCEL_ENV || process.env.VERCEL_URL || process.env.NOW_REGION
);
if (!isVercel) {
  getExpressApp()
    .then((readyApp) => {
      readyApp.listen(env.PORT, '0.0.0.0', () => {
        console.log(`PizzaHub backend API running on http://localhost:${env.PORT}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start PizzaHub backend server:', err);
      process.exit(1);
    });
}
