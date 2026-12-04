import { betterAuth } from 'better-auth';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { toNodeHandler } from 'better-auth/node';
import type { Express, NextFunction, Request, Response } from 'express';
import { env } from './env.js';
import { getDb, type DatabaseCollections } from './db.js';

const betterAuthMemoryStore: Record<string, unknown[]> = {
  user: [],
  session: [],
  account: [],
  verification: [],
};

export function createBetterAuthInstance(db: DatabaseCollections) {
  const database = db.mongoDb
    ? mongodbAdapter(db.mongoDb, { transaction: false })
    : memoryAdapter(betterAuthMemoryStore);

  const vercelUrl =
    process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || '';
  const inferredVercelOrigin = vercelUrl
    ? vercelUrl.startsWith('http')
      ? vercelUrl
      : `https://${vercelUrl}`
    : '';

  const nonLocalAppUrl =
    env.APP_URL && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(env.APP_URL)
      ? env.APP_URL
      : '';
  const nonLocalBetterUrl =
    env.BETTER_AUTH_URL &&
    !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(env.BETTER_AUTH_URL)
      ? env.BETTER_AUTH_URL
      : '';

  const appBaseUrl = process.env.VERCEL
    ? nonLocalAppUrl || nonLocalBetterUrl || inferredVercelOrigin || `http://localhost:${env.PORT}`
    : env.APP_URL || env.BETTER_AUTH_URL || inferredVercelOrigin || `http://localhost:${env.PORT}`;

  const staticTrustedOrigins = new Set<string>([
    `http://localhost:${env.PORT}`,
    `http://127.0.0.1:${env.PORT}`,
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    appBaseUrl,
    'https://pizzahub-client.vercel.app',
    'https://pizzahub-server-drab.vercel.app',
  ]);
  if (env.APP_URL) staticTrustedOrigins.add(env.APP_URL);
  if (env.CLIENT_URL) staticTrustedOrigins.add(env.CLIENT_URL);
  if (env.BETTER_AUTH_URL) staticTrustedOrigins.add(env.BETTER_AUTH_URL);
  if (inferredVercelOrigin) staticTrustedOrigins.add(inferredVercelOrigin);
  if (appBaseUrl.includes('://ais-dev-')) {
    staticTrustedOrigins.add(appBaseUrl.replace('://ais-dev-', '://ais-pre-'));
  } else if (appBaseUrl.includes('://ais-pre-')) {
    staticTrustedOrigins.add(appBaseUrl.replace('://ais-pre-', '://ais-dev-'));
  }

  const isTrustedDynamicOrigin = (candidate: string): boolean => {
    try {
      const parsed = new URL(candidate);
      if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        return true;
      }
      if (
        parsed.protocol === 'https:' &&
        (/\.run\.app$/i.test(parsed.hostname) ||
          /^pizzahub-[a-z0-9-]+\.vercel\.app$/i.test(parsed.hostname))
      ) {
        return true;
      }
    } catch {
      return false;
    }
    return false;
  };

  const socialProviders =
    env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? {
          google: {
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET,
          },
        }
      : undefined;

  return betterAuth({
    baseURL: appBaseUrl,
    basePath: '/api/auth/better',
    secret: env.BETTER_AUTH_SECRET,
    database,
    trustedOrigins: (request) => {
      const list = new Set<string>(staticTrustedOrigins);
      if (request) {
        const originHeader = request.headers.get('origin');
        if (originHeader && isTrustedDynamicOrigin(originHeader)) {
          list.add(originHeader);
        }
        const hostHeader =
          request.headers.get('x-forwarded-host') || request.headers.get('host');
        if (hostHeader) {
          const proto = request.headers.get('x-forwarded-proto') || 'https';
          const reqOrigin = `${proto}://${hostHeader}`;
          if (isTrustedDynamicOrigin(reqOrigin)) {
            list.add(reqOrigin);
            if (reqOrigin.includes('://ais-dev-')) {
              list.add(reqOrigin.replace('://ais-dev-', '://ais-pre-'));
            } else if (reqOrigin.includes('://ais-pre-')) {
              list.add(reqOrigin.replace('://ais-pre-', '://ais-dev-'));
            }
          }
        }
      }
      return Array.from(list);
    },
    emailAndPassword: {
      enabled: true,
    },
    ...(socialProviders ? { socialProviders } : {}),
    account: {
      storeStateStrategy: 'database',
      skipStateCookieCheck: true,
    },
    advanced: {
      defaultCookieAttributes: {
        sameSite: appBaseUrl.startsWith('https://') ? 'none' : 'lax',
        secure: appBaseUrl.startsWith('https://'),
        httpOnly: true,
      },
    },
    user: {
      additionalFields: {
        role: {
          type: 'string',
          required: false,
          defaultValue: 'customer',
        },
        businessName: {
          type: 'string',
          required: false,
        },
      },
    },
  });
}

let authInstance: ReturnType<typeof createBetterAuthInstance> | null = null;
let authMode: 'mongodb' | 'memory' | null = null;
let authHandler: ReturnType<typeof toNodeHandler> | null = null;

function ensureBetterAuth(db: DatabaseCollections) {
  if (!authInstance || authMode !== db.mode || !authHandler) {
    authInstance = createBetterAuthInstance(db);
    authMode = db.mode;
    authHandler = toNodeHandler(authInstance);
  }
  return { authInstance, handler: authHandler };
}

export function mountBetterAuth(app: Express, initialDb?: DatabaseCollections) {
  if (initialDb) {
    ensureBetterAuth(initialDb);
  }
  const dynamicHandler = (req: Request, res: Response, next: NextFunction) => {
    try {
      const db = initialDb && initialDb.mode === 'mongodb' ? initialDb : getDb();
      const { handler } = ensureBetterAuth(db);
      Promise.resolve(handler(req, res)).catch(next);
    } catch (err) {
      next(err);
    }
  };
  app.all('/api/auth/better', dynamicHandler);
  app.all('/api/auth/better/*', dynamicHandler);
  return authInstance;
}

export function getBetterAuth() {
  try {
    const db = getDb();
    if (!authInstance || authMode !== db.mode) {
      ensureBetterAuth(db);
    }
  } catch {
    // Database not initialized yet
  }
  return authInstance;
}
