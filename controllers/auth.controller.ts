import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { getBetterAuth } from '../config/auth.js';
import { getDb } from '../config/db.js';
import { env } from '../config/env.js';
import { clearAuthCookie, setAuthCookie } from '../middleware/auth.js';
import { hashPassword, sanitizeUser, signJwt, verifyPassword } from '../utils/crypto.js';
import { asSafeEmail, asSafeString, isSafeImageUrl, isValidPassword } from '../validators/schemas.js';
import type { UserDoc } from '../types/domain.js';

function safeTimingEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function resolvePublicRequestOrigin(req: Request): string {
  const fwdHost = req.get('x-forwarded-host') || req.get('host');
  if (fwdHost) {
    const rawProto = req.get('x-forwarded-proto') || req.protocol || 'https';
    const proto = fwdHost.startsWith('localhost') || fwdHost.startsWith('127.0.0.1') ? 'http' : rawProto.split(',')[0].trim();
    return `${proto}://${fwdHost.split(',')[0].trim()}`;
  }
  return env.BETTER_AUTH_URL || env.APP_URL || `http://localhost:${env.PORT}`;
}

function resolveClientRedirectOrigin(req: Request): string {
  const reqOrigin = resolvePublicRequestOrigin(req);
  if (
    env.CLIENT_URL &&
    !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(env.CLIENT_URL) &&
    env.CLIENT_URL !== reqOrigin
  ) {
    return env.CLIENT_URL;
  }
  return '';
}

export async function getBootstrapStatus(req: Request, res: Response) {
  const db = getDb();
  const adminUsers = await db.users.findAll({ role: 'admin' });
  const primaryAdmin = adminUsers.find((u) => Boolean(u.passwordHash)) || adminUsers[0];
  const meta = await db.systemMeta.findOne({ key: 'adminBootstrap' });
  const adminClaimed = Boolean(
    env.ADMIN_PASSWORD || adminUsers.some((u) => Boolean(u.passwordHash)) || meta?.adminClaimed
  );
  const publicOrigin = resolvePublicRequestOrigin(req);
  return res.json({
    adminClaimed,
    adminEnvConfigured: Boolean(env.ADMIN_PASSWORD),
    demoPasswordConfigured: Boolean(env.SEED_DEMO_PASSWORD),
    adminEmail: primaryAdmin?.email || env.ADMIN_EMAIL,
    googleConfigured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    googleCallbackUrl: `${publicOrigin}/api/auth/better/callback/google`,
    dbMode: db.mode,
  });
}

export async function claimAdmin(req: Request, res: Response) {
  const db = getDb();
  if (env.ADMIN_PASSWORD) {
    return res.status(409).json({
      error: 'Admin password is already managed by server environment configuration.',
    });
  }
  const adminUsers = await db.users.findAll({ role: 'admin' });
  const meta = await db.systemMeta.findOne({ key: 'adminBootstrap' });
  if (adminUsers.some((u) => Boolean(u.passwordHash)) || meta?.adminClaimed) {
    return res.status(409).json({ error: 'Admin account has already been claimed.' });
  }

  const body = req.body as Record<string, unknown>;
  const password = typeof body?.password === 'string' ? body.password : '';
  const pwErr = isValidPassword(password);
  if (pwErr) {
    return res.status(400).json({ error: pwErr });
  }
  const requestedEmail = asSafeEmail(body?.email);
  const passwordHash = hashPassword(password);

  let targetAdmin =
    (requestedEmail ? adminUsers.find((u) => u.email === requestedEmail) : undefined) ||
    adminUsers[0];
  if (targetAdmin) {
    const nextEmail = requestedEmail || targetAdmin.email;
    await db.users.updateOne(
      { id: targetAdmin.id },
      { email: nextEmail, passwordHash }
    );
    targetAdmin = { ...targetAdmin, email: nextEmail, passwordHash };
  } else {
    targetAdmin = {
      id: `user-admin-${Date.now()}`,
      name: 'Platform Admin',
      email: requestedEmail || env.ADMIN_EMAIL,
      passwordHash,
      image: '',
      role: 'admin',
      isBlocked: false,
      subscriptionPlan: 'premium',
      subscriptionExpiresAt: null,
      createdAt: new Date().toISOString(),
    };
    await db.users.insertOne(targetAdmin);
  }

  const existingMeta = await db.systemMeta.findOne({ key: 'adminBootstrap' });
  if (existingMeta) {
    await db.systemMeta.updateOne(
      { key: 'adminBootstrap' },
      { adminClaimed: true, updatedAt: new Date().toISOString() }
    );
  } else {
    await db.systemMeta.insertOne({
      key: 'adminBootstrap',
      adminClaimed: true,
      updatedAt: new Date().toISOString(),
    });
  }

  const token = signJwt(targetAdmin);
  setAuthCookie(res, token);
  return res.json({
    user: sanitizeUser(targetAdmin),
    token,
    favorites: [],
  });
}

export async function register(req: Request, res: Response) {
  const db = getDb();
  const body = req.body as Record<string, unknown>;
  const name = asSafeString(body?.name, 100);
  const email = asSafeEmail(body?.email);
  const password = typeof body?.password === 'string' ? body.password : '';
  const role = body?.role;
  const businessName = asSafeString(body?.businessName, 120);
  const rawImage = typeof body?.image === 'string' ? body.image.trim() : '';

  if (!name) {
    return res.status(400).json({ error: 'Full name is required.' });
  }
  if (!email) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  const pwErr = isValidPassword(password);
  if (pwErr) {
    return res.status(400).json({ error: pwErr });
  }
  if (role !== 'customer' && role !== 'vendor') {
    return res.status(403).json({
      error: 'Public registration only permits Customer or Vendor accounts.',
    });
  }
  if (role === 'vendor' && !businessName) {
    return res.status(400).json({
      error: 'Restaurant / business name is required for Vendor accounts.',
    });
  }
  if (rawImage && !isSafeImageUrl(rawImage)) {
    return res.status(400).json({ error: 'Invalid profile image URL.' });
  }

  const existing = await db.users.findOne({ email });
  if (existing) {
    return res.status(409).json({ error: 'An account with this email already exists.' });
  }

  const newUser: UserDoc = {
    id: `user-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    name,
    email,
    passwordHash: hashPassword(password),
    image: rawImage || '',
    role,
    isBlocked: false,
    businessName: role === 'vendor' ? businessName : undefined,
    subscriptionPlan: 'free',
    subscriptionExpiresAt: null,
    createdAt: new Date().toISOString(),
  };

  await db.users.insertOne(newUser);

  const betterAuth = getBetterAuth();
  if (betterAuth) {
    try {
      await betterAuth.api.signUpEmail({
        body: {
          name,
          email,
          password,
          role,
          ...(role === 'vendor' ? { businessName } : {}),
        },
      });
    } catch {
      // Better Auth record sync is best-effort alongside primary Mongo/memory store
    }
  }

  const token = signJwt(newUser);
  setAuthCookie(res, token);

  return res.status(201).json({
    user: sanitizeUser(newUser),
    token,
    favorites: [],
  });
}

export async function login(req: Request, res: Response) {
  const db = getDb();
  const body = req.body as Record<string, unknown>;
  const email = asSafeEmail(body?.email);
  const password = typeof body?.password === 'string' ? body.password : '';

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  const user = await db.users.findOne({ email });
  if (!user) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  let valid = false;
  if (user.role === 'admin') {
    if (
      user.email === 'admin@pizzahub.com' &&
      env.SEED_DEMO_PASSWORD &&
      safeTimingEqualStrings(password, env.SEED_DEMO_PASSWORD)
    ) {
      valid = true;
    } else if (env.ADMIN_PASSWORD && safeTimingEqualStrings(password, env.ADMIN_PASSWORD)) {
      valid = true;
    } else if (!env.ADMIN_PASSWORD && user.passwordHash) {
      valid = verifyPassword(password, user.passwordHash);
    } else if (user.email === 'admin@pizzahub.com' && user.passwordHash) {
      valid = verifyPassword(password, user.passwordHash);
    }
  } else if (user.passwordHash) {
    valid = verifyPassword(password, user.passwordHash);
  }

  if (!valid) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  if (user.isBlocked) {
    return res.status(403).json({
      error: 'This account has been suspended by an administrator and cannot sign in.',
    });
  }

  const betterAuth = getBetterAuth();
  if (betterAuth) {
    try {
      await betterAuth.api.signInEmail({
        body: { email, password },
      });
    } catch {
      // Seeded users or legacy hashes still authenticate via verified passwordHash + JWT
    }
  }

  const favDoc = await db.favorites.findOne({ userId: user.id });
  const token = signJwt(user);
  setAuthCookie(res, token);

  return res.json({
    user: sanitizeUser(user),
    token,
    favorites: favDoc?.itemIds ?? [],
  });
}

export async function googleSignIn(req: Request, res: Response) {
  const db = getDb();
  const body = req.body as Record<string, unknown>;
  const requestedRole = body?.role === 'vendor' ? 'vendor' : 'customer';
  const idToken = typeof body?.idToken === 'string' ? body.idToken.trim() : '';

  if (!env.GOOGLE_CLIENT_ID) {
    return res.status(503).json({
      error:
        'Google OAuth is not configured on this server. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or sign in with email and password.',
    });
  }

  if (!idToken) {
    return res.status(400).json({ error: 'A verified Google ID token is required.' });
  }

  let targetEmail = '';
  let profileName = '';
  let profileImage = '';

  try {
    const verifyUrl = new URL('https://oauth2.googleapis.com/tokeninfo');
    verifyUrl.searchParams.set('id_token', idToken);
    const resp = await fetch(verifyUrl.toString());
    if (!resp.ok) {
      return res.status(401).json({ error: 'Google token verification failed.' });
    }
    const info = (await resp.json()) as {
      aud?: string;
      email?: string;
      email_verified?: string;
      name?: string;
      picture?: string;
    };
    if (info.aud !== env.GOOGLE_CLIENT_ID || info.email_verified !== 'true' || !info.email) {
      return res.status(401).json({ error: 'Invalid Google account assertion.' });
    }
    targetEmail = info.email.toLowerCase();
    profileName = asSafeString(info.name || targetEmail.split('@')[0], 100);
    profileImage = info.picture && isSafeImageUrl(info.picture) ? info.picture : '';
  } catch {
    return res.status(401).json({ error: 'Unable to verify Google Sign-In.' });
  }

  let user = await db.users.findOne({ email: targetEmail });
  if (!user) {
    user = {
      id: `user-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      name: profileName || 'Google User',
      email: targetEmail,
      passwordHash: null,
      image: profileImage,
      role: requestedRole,
      isBlocked: false,
      businessName: requestedRole === 'vendor' ? `${profileName || 'Artisan'} Kitchen` : undefined,
      subscriptionPlan: 'free',
      subscriptionExpiresAt: null,
      createdAt: new Date().toISOString(),
    };
    await db.users.insertOne(user);
  }

  if (user.isBlocked) {
    return res.status(403).json({
      error: 'This account has been suspended by an administrator.',
    });
  }

  const favDoc = await db.favorites.findOne({ userId: user.id });
  const token = signJwt(user);
  setAuthCookie(res, token);

  return res.json({
    user: sanitizeUser(user),
    token,
    favorites: favDoc?.itemIds ?? [],
  });
}

export async function logout(req: Request, res: Response) {
  const betterAuth = getBetterAuth();
  if (betterAuth) {
    try {
      await betterAuth.api.signOut({
        headers: fromNodeHeaders(req.headers),
      });
    } catch {
      // Ignore if no Better Auth session cookie was present
    }
  }
  clearAuthCookie(res);
  return res.json({ ok: true });
}

interface PendingOAuthEntry {
  code?: string;
  userId: string;
  expiresAt: number;
}

interface PendingOAuthFlowEntry {
  flowId?: string;
  status: 'success' | 'error';
  code?: string;
  error?: string;
  expiresAt: number;
}

const pendingOAuthCodes = new Map<string, PendingOAuthEntry>();
const pendingOAuthFlows = new Map<string, PendingOAuthFlowEntry>();

function normalizeFlowId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  return /^[a-zA-Z0-9_-]{12,80}$/.test(trimmed) ? trimmed : '';
}

function prunePendingOAuthCodes() {
  const now = Date.now();
  for (const [key, entry] of pendingOAuthCodes.entries()) {
    if (entry.expiresAt <= now) {
      pendingOAuthCodes.delete(key);
    }
  }
  if (pendingOAuthCodes.size > 500) {
    const oldestKey = pendingOAuthCodes.keys().next().value;
    if (oldestKey) pendingOAuthCodes.delete(oldestKey);
  }
}

function prunePendingOAuthFlows() {
  const now = Date.now();
  for (const [key, entry] of pendingOAuthFlows.entries()) {
    if (entry.expiresAt <= now) {
      pendingOAuthFlows.delete(key);
    }
  }
  if (pendingOAuthFlows.size > 500) {
    const oldestKey = pendingOAuthFlows.keys().next().value;
    if (oldestKey) pendingOAuthFlows.delete(oldestKey);
  }
}

async function storeOAuthCode(code: string, userId: string): Promise<void> {
  const db = getDb();
  const expiresAt = Date.now() + 120_000;
  if (db.mongoDb) {
    const col = db.mongoDb.collection<PendingOAuthEntry>('oauthCodes');
    await col.deleteMany({ expiresAt: { $lte: Date.now() } }).catch(() => {});
    await col.insertOne({ code, userId, expiresAt });
    return;
  }
  prunePendingOAuthCodes();
  pendingOAuthCodes.set(code, { userId, expiresAt });
}

async function storeOAuthFlow(
  flowId: string,
  entry: Omit<PendingOAuthFlowEntry, 'flowId' | 'expiresAt'>
): Promise<void> {
  if (!flowId) return;
  const db = getDb();
  const expiresAt = Date.now() + 120_000;
  const doc: PendingOAuthFlowEntry = {
    flowId,
    status: entry.status,
    ...(entry.code ? { code: entry.code } : {}),
    ...(entry.error ? { error: entry.error } : {}),
    expiresAt,
  };
  if (db.mongoDb) {
    const col = db.mongoDb.collection<PendingOAuthFlowEntry>('oauthFlows');
    await col.deleteMany({ expiresAt: { $lte: Date.now() } }).catch(() => {});
    await col.updateOne({ flowId }, { $set: doc }, { upsert: true });
    return;
  }
  prunePendingOAuthFlows();
  pendingOAuthFlows.set(flowId, doc);
}

async function consumeOAuthCode(code: string): Promise<PendingOAuthEntry | null> {
  const db = getDb();
  if (db.mongoDb) {
    const col = db.mongoDb.collection<PendingOAuthEntry>('oauthCodes');
    const doc = await col.findOne({ code });
    if (doc) {
      await col.deleteOne({ code }).catch(() => {});
    }
    return doc ?? null;
  }
  prunePendingOAuthCodes();
  const entry = pendingOAuthCodes.get(code) ?? null;
  pendingOAuthCodes.delete(code);
  return entry;
}

function renderPopupHtml(
  payload: { type: 'PIZZAHUB_OAUTH_SUCCESS'; code: string } | { type: 'PIZZAHUB_OAUTH_ERROR'; error: string },
  clientBaseUrl = '',
  flowId = ''
) {
  const pathSuffix =
    payload.type === 'PIZZAHUB_OAUTH_SUCCESS'
      ? `/signin?oauth_code=${encodeURIComponent(payload.code)}`
      : `/signin?oauth_error=${encodeURIComponent(payload.error)}`;
  const fallbackUrl = clientBaseUrl ? `${clientBaseUrl}${pathSuffix}` : pathSuffix;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>PizzaHub — Google Sign-In</title>
  </head>
  <body style="font-family:system-ui,-apple-system,sans-serif;background:#120F0D;color:#F5F3EE;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center;">
    <div>
      <p style="font-size:15px;margin:0 0 8px;">${
        payload.type === 'PIZZAHUB_OAUTH_SUCCESS'
          ? 'Google Sign-In verified. Returning to PizzaHub...'
          : 'Google Sign-In could not be completed.'
      }</p>
      <p style="font-size:12px;color:#A8A29E;margin:0;">You may close this window if it does not close automatically.</p>
    </div>
    <script>
      (function () {
        var msg = ${JSON.stringify(payload)};
        var flowId = ${JSON.stringify(flowId)};
        try {
          if (typeof BroadcastChannel !== 'undefined') {
            var ch = new BroadcastChannel('pizzahub_oauth');
            ch.postMessage({
              type: msg.type,
              code: msg.code,
              error: msg.error,
              flowId: flowId
            });
            ch.close();
          }
        } catch (e) {}
        if (window.opener && !window.opener.closed) {
          try {
            window.opener.postMessage(msg, '*');
          } catch (e) {}
          setTimeout(function () { window.close(); }, 180);
        } else if (flowId) {
          setTimeout(function () { window.close(); }, 350);
        } else {
          window.location.replace(${JSON.stringify(fallbackUrl)});
        }
      })();
    </script>
  </body>
</html>`;
}

export async function googlePopupComplete(req: Request, res: Response) {
  const db = getDb();
  const clientBaseUrl = resolveClientRedirectOrigin(req);
  const flowId = normalizeFlowId(req.query.flow);
  const betterAuth = getBetterAuth();
  if (!betterAuth) {
    const err = 'Authentication service unavailable.';
    await storeOAuthFlow(flowId, { status: 'error', error: err });
    return res
      .status(503)
      .type('html')
      .send(
        renderPopupHtml(
          { type: 'PIZZAHUB_OAUTH_ERROR', error: err },
          clientBaseUrl,
          flowId
        )
      );
  }

  try {
    const session = await betterAuth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });

    if (!session?.user?.email) {
      const err = 'Google session was not found. Please try again.';
      await storeOAuthFlow(flowId, { status: 'error', error: err });
      return res
        .status(401)
        .type('html')
        .send(
          renderPopupHtml(
            { type: 'PIZZAHUB_OAUTH_ERROR', error: err },
            clientBaseUrl,
            flowId
          )
        );
    }

    const email = session.user.email.toLowerCase();
    const requestedRole = req.query.role === 'vendor' ? 'vendor' : 'customer';
    const displayName = asSafeString(session.user.name || email.split('@')[0], 100) || 'Google User';
    const rawPicture = typeof session.user.image === 'string' ? session.user.image.trim() : '';
    const safePicture = rawPicture && isSafeImageUrl(rawPicture) ? rawPicture : '';

    let user = await db.users.findOne({ email });
    if (!user) {
      user = {
        id: `user-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        name: displayName,
        email,
        passwordHash: null,
        image: safePicture,
        role: requestedRole,
        isBlocked: false,
        businessName: requestedRole === 'vendor' ? `${displayName} Kitchen` : undefined,
        subscriptionPlan: 'free',
        subscriptionExpiresAt: null,
        createdAt: new Date().toISOString(),
      };
      await db.users.insertOne(user);
    } else if (user.role === 'admin') {
      const err = 'Admin accounts must sign in at /admin/login.';
      await storeOAuthFlow(flowId, { status: 'error', error: err });
      return res
        .status(403)
        .type('html')
        .send(
          renderPopupHtml(
            { type: 'PIZZAHUB_OAUTH_ERROR', error: err },
            clientBaseUrl,
            flowId
          )
        );
    } else if (user.isBlocked) {
      const err = 'This account has been suspended by an administrator.';
      await storeOAuthFlow(flowId, { status: 'error', error: err });
      return res
        .status(403)
        .type('html')
        .send(
          renderPopupHtml(
            { type: 'PIZZAHUB_OAUTH_ERROR', error: err },
            clientBaseUrl,
            flowId
          )
        );
    } else if (!user.image && safePicture) {
      await db.users.updateOne({ id: user.id }, { image: safePicture });
      user = { ...user, image: safePicture };
    }

    const token = signJwt(user);
    setAuthCookie(res, token);

    const code = crypto.randomBytes(24).toString('hex');
    await storeOAuthCode(code, user.id);
    await storeOAuthFlow(flowId, { status: 'success', code });

    return res
      .status(200)
      .type('html')
      .send(renderPopupHtml({ type: 'PIZZAHUB_OAUTH_SUCCESS', code }, clientBaseUrl, flowId));
  } catch {
    const err = 'Unable to complete Google Sign-In.';
    await storeOAuthFlow(flowId, { status: 'error', error: err });
    return res
      .status(500)
      .type('html')
      .send(
        renderPopupHtml(
          { type: 'PIZZAHUB_OAUTH_ERROR', error: err },
          clientBaseUrl,
          flowId
        )
      );
  }
}

export async function getGoogleOAuthFlowStatus(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'no-store');
  const flowId = normalizeFlowId(req.query.flow);
  if (!flowId) {
    return res.status(400).json({ error: 'Invalid OAuth flow identifier.' });
  }

  const db = getDb();
  let entry: PendingOAuthFlowEntry | null = null;
  if (db.mongoDb) {
    const col = db.mongoDb.collection<PendingOAuthFlowEntry>('oauthFlows');
    entry = await col.findOne({ flowId });
  } else {
    prunePendingOAuthFlows();
    entry = pendingOAuthFlows.get(flowId) ?? null;
  }

  if (!entry || entry.expiresAt <= Date.now()) {
    return res.json({ status: 'pending' });
  }

  return res.json({
    status: entry.status,
    ...(entry.code ? { code: entry.code } : {}),
    ...(entry.error ? { error: entry.error } : {}),
  });
}

export async function exchangeGoogleOAuthCode(req: Request, res: Response) {
  const db = getDb();
  const body = req.body as Record<string, unknown>;
  const code = asSafeString(body?.code, 100);
  if (!code) {
    return res.status(400).json({ error: 'OAuth exchange code is required.' });
  }

  const entry = await consumeOAuthCode(code);

  if (!entry || entry.expiresAt <= Date.now()) {
    return res.status(401).json({ error: 'Google Sign-In session expired. Please try again.' });
  }

  const user = await db.users.findOne({ id: entry.userId });
  if (!user) {
    return res.status(404).json({ error: 'Account not found.' });
  }
  if (user.isBlocked) {
    return res.status(403).json({
      error: 'This account has been suspended by an administrator.',
    });
  }

  const favDoc = await db.favorites.findOne({ userId: user.id });
  const token = signJwt(user);
  setAuthCookie(res, token);

  return res.json({
    user: sanitizeUser(user),
    token,
    favorites: favDoc?.itemIds ?? [],
  });
}

export async function getMe(req: Request, res: Response) {
  const db = getDb();
  const user = req.user!;
  const favDoc = await db.favorites.findOne({ userId: user.id });
  return res.json({
    user: sanitizeUser(user),
    favorites: favDoc?.itemIds ?? [],
  });
}

export async function updateProfile(req: Request, res: Response) {
  const db = getDb();
  const user = req.user!;
  const body = req.body as Record<string, unknown>;
  const name = asSafeString(body?.name, 100);
  const businessName = asSafeString(body?.businessName, 120);
  const rawImage = typeof body?.image === 'string' ? body.image.trim() : undefined;

  if (!name) {
    return res.status(400).json({ error: 'Name cannot be empty.' });
  }
  if (rawImage && !isSafeImageUrl(rawImage)) {
    return res.status(400).json({ error: 'Invalid profile image URL.' });
  }

  const nextBusinessName =
    user.role === 'vendor' ? businessName || user.businessName : undefined;
  const nextImage = rawImage !== undefined ? rawImage : user.image;

  await db.users.updateOne(
    { id: user.id },
    {
      name,
      image: nextImage,
      businessName: nextBusinessName,
    }
  );

  if (user.role === 'vendor' && nextBusinessName) {
    await db.menuItems.updateMany({ vendorId: user.id }, { vendorName: nextBusinessName });
  }

  const updated = await db.users.findOne({ id: user.id });
  return res.json({
    user: sanitizeUser(updated || { ...user, name, image: nextImage, businessName: nextBusinessName }),
  });
}
