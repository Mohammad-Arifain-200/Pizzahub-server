import type { NextFunction, Request, Response } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { getDb } from '../config/db.js';
import { getBetterAuth } from '../config/auth.js';
import { env } from '../config/env.js';
import { isAllowedFrontendOrigin } from './cors.js';
import { verifyJwtToken } from '../utils/crypto.js';
import type { UserDoc, UserRole } from '../types/domain.js';

declare global {
  namespace Express {
    interface Request {
      user?: UserDoc;
      authMethod?: 'bearer' | 'cookie';
    }
  }
}

export const AUTH_COOKIE_NAME = 'pizzahub_token';

export function parseCookieHeader(cookieHeader: string | undefined, name: string): string {
  if (!cookieHeader) return '';
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(pair.slice(idx + 1).trim());
    }
  }
  return '';
}

function isHttpsRequest(req?: Request): boolean {
  if (process.env.VERCEL) return true;
  if (!req) return env.NODE_ENV === 'production';
  const proto = req.header('x-forwarded-proto');
  if (proto) return proto.split(',')[0].trim() === 'https';
  return req.secure;
}

export function setAuthCookie(res: Response, token: string): void {
  const https = isHttpsRequest(res.req);
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: https,
    sameSite: https ? 'none' : 'lax',
    ...(https ? { partitioned: true } : {}),
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

export function clearAuthCookie(res: Response): void {
  const https = isHttpsRequest(res.req);
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: true,
    secure: https,
    sameSite: https ? 'none' : 'lax',
    ...(https ? { partitioned: true } : {}),
    path: '/',
  });
}

function isSameOriginRequest(req: Request): boolean {
  const customHeader = req.header('x-requested-with');
  if (customHeader === 'PizzaHub' || customHeader === 'XMLHttpRequest') {
    return true;
  }
  const origin = req.header('origin');
  if (!origin) return false;
  return isAllowedFrontendOrigin(origin, req);
}

async function resolveUserFromRequest(req: Request): Promise<{ user: UserDoc; method: 'bearer' | 'cookie' } | null> {
  const db = getDb();
  const authHeader = req.header('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const payload = verifyJwtToken(token);
    if (payload) {
      const user = await db.users.findOne({ id: payload.sub });
      if (user) return { user, method: 'bearer' };
    }
  }

  const cookieToken = parseCookieHeader(req.header('cookie'), AUTH_COOKIE_NAME);
  if (cookieToken) {
    const payload = verifyJwtToken(cookieToken);
    if (payload) {
      const user = await db.users.findOne({ id: payload.sub });
      if (user) return { user, method: 'cookie' };
    }
  }

  const betterAuth = getBetterAuth();
  if (betterAuth) {
    try {
      const session = await betterAuth.api.getSession({
        headers: fromNodeHeaders(req.headers),
      });
      if (session?.user?.email) {
        const email = session.user.email.toLowerCase();
        let user = await db.users.findOne({ email });
        if (!user) {
          const requestedRole =
            (session.user as { role?: string }).role === 'vendor' ? 'vendor' : 'customer';
          const displayName = session.user.name?.trim() || email.split('@')[0];
          user = {
            id: `user-ba-${Date.now()}`,
            name: displayName,
            email,
            passwordHash: null,
            image: session.user.image || '',
            role: requestedRole,
            isBlocked: false,
            businessName:
              requestedRole === 'vendor'
                ? (session.user as { businessName?: string }).businessName ||
                  `${displayName} Kitchen`
                : undefined,
            subscriptionPlan: 'free',
            subscriptionExpiresAt: null,
            createdAt: new Date().toISOString(),
          };
          await db.users.insertOne(user);
        }
        return { user, method: 'cookie' };
      }
    } catch {
      // Ignore Better Auth session lookup errors
    }
  }

  return null;
}

export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const resolved = await resolveUserFromRequest(req);
    if (resolved && !resolved.user.isBlocked) {
      req.user = resolved.user;
      req.authMethod = resolved.method;
    }
  } catch {
    // Non-blocking for public endpoints
  }
  return next();
}

export async function verifyJwt(req: Request, res: Response, next: NextFunction) {
  try {
    const resolved = await resolveUserFromRequest(req);
    if (!resolved) {
      return res.status(401).json({ error: 'Authentication required. Please sign in.' });
    }
    if (resolved.user.isBlocked) {
      return res.status(403).json({
        error: 'Your account has been suspended by an administrator.',
      });
    }
    // CSRF guard for cookie-authenticated state-changing calls
    const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
    if (resolved.method === 'cookie' && isMutation && !isSameOriginRequest(req)) {
      return res.status(403).json({ error: 'Request origin check failed.' });
    }
    req.user = resolved.user;
    req.authMethod = resolved.method;
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired authentication session.' });
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Forbidden: requires ${roles.join(' or ')} role.`,
      });
    }
    return next();
  };
}

export function requireNotBlocked(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  if (req.user.isBlocked) {
    return res.status(403).json({
      error: 'Account suspended: blocked accounts cannot perform this action.',
    });
  }
  return next();
}
