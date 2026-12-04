import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';

export function isAllowedFrontendOrigin(origin: string, req?: Request): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    const configuredOrigins = [
      env.APP_URL,
      env.CLIENT_URL,
      ...(process.env.CORS_ORIGIN || '').split(','),
    ]
      .map((item) => item.trim())
      .filter((item) => item && /^https?:\/\//i.test(item) && !item.includes('MY_APP_URL'));

    for (const candidate of configuredOrigins) {
      if (parsed.origin === new URL(candidate).origin) return true;
    }

    if (req) {
      const host = req.header('x-forwarded-host') || req.header('host') || '';
      if (host && parsed.host === host) return true;
    }

    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      return true;
    }

    // Allow Vercel production, branch, and deployment preview domains for PizzaHub client
    if (
      parsed.protocol === 'https:' &&
      /^pizzahub-client(?:-[a-z0-9-]+)?\.vercel\.app$/i.test(parsed.hostname)
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function corsMiddleware(req: Request, res: Response, next: NextFunction) {
  const origin = req.header('origin');
  if (origin && isAllowedFrontendOrigin(origin, req)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
  }
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  return next();
}
