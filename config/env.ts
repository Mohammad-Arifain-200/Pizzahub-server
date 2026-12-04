import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = (() => {
  try {
    if (typeof import.meta !== 'undefined' && import.meta.url) {
      return path.dirname(fileURLToPath(import.meta.url));
    }
  } catch {
    // Fallback when bundled to CommonJS
  }
  return process.cwd();
})();

function shouldOverrideEnv(key: string, currentVal: string | undefined): boolean {
  if (!currentVal || !currentVal.trim()) return true;
  if (/[^\x20-\x7E]/.test(currentVal) || /^(your_|replace_|paste_|enter_)/i.test(currentVal.trim())) {
    return true;
  }
  if (key === 'MONGODB_URI' && /<[^>]+>/.test(currentVal)) {
    return true;
  }
  return false;
}

// Load .env from server/.env and root .env, filling missing or placeholder env vars
for (const envCandidate of [
  path.resolve(__dirname, '../.env'),
  path.resolve(__dirname, '../../.env'),
]) {
  if (fs.existsSync(envCandidate)) {
    const parsed = dotenv.parse(fs.readFileSync(envCandidate));
    for (const [key, val] of Object.entries(parsed)) {
      if (val && shouldOverrideEnv(key, process.env[key])) {
        process.env[key] = val;
      }
    }
  }
}

const EPHEMERAL_BETTER_AUTH_SECRET = crypto.randomBytes(32).toString('hex');
const EPHEMERAL_JWT_SECRET = crypto.randomBytes(32).toString('hex');

function stripWrappingQuotes(raw: string | undefined): string {
  let val = (raw || '').trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

function isPlaceholder(val: string): boolean {
  return (
    !val ||
    /[^\x20-\x7E]/.test(val) ||
    val.includes('MY_APP_URL') ||
    /^(your_|replace_|paste_|enter_)/i.test(val)
  );
}

function cleanSecret(raw: string | undefined, requiredPrefix?: string): string {
  const val = stripWrappingQuotes(raw);
  if (isPlaceholder(val)) return '';
  if (requiredPrefix && !val.startsWith(requiredPrefix)) return '';
  return val;
}

function safeDecode(input: string): string {
  try {
    return decodeURIComponent(input);
  } catch {
    return input;
  }
}

function cleanMongoUri(raw: string | undefined): { uri: string; error: string | null } {
  let val = stripWrappingQuotes(raw);
  if (/^MONGODB_URI\s*=/i.test(val)) {
    val = stripWrappingQuotes(val.slice(val.indexOf('=') + 1));
  }
  if (!val) {
    return { uri: '', error: null };
  }
  if (/<[^>]+>/.test(val)) {
    return {
      uri: '',
      error: 'MONGODB_URI still contains a <...> placeholder. Replace <db_password> with your actual MongoDB Atlas password.',
    };
  }
  if (isPlaceholder(val)) {
    return { uri: '', error: 'MONGODB_URI appears to be a placeholder value.' };
  }
  const schemeMatch = /^(mongodb(?:\+srv)?:\/\/)(.+)$/i.exec(val);
  if (!schemeMatch) {
    return {
      uri: '',
      error: 'MONGODB_URI must start with mongodb:// or mongodb+srv://.',
    };
  }

  const scheme = schemeMatch[1];
  const rest = schemeMatch[2];
  const slashIdx = rest.search(/[/?]/);
  const authority = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
  const suffix = slashIdx === -1 ? '' : rest.slice(slashIdx);

  // Split userinfo and host using the LAST '@' so unencoded '@' in passwords (e.g. pass@word) works cleanly
  const lastAtIdx = authority.lastIndexOf('@');
  let normalized = val;
  if (lastAtIdx !== -1) {
    const userinfo = authority.slice(0, lastAtIdx);
    const host = authority.slice(lastAtIdx + 1);
    if (!host) {
      return { uri: '', error: 'MONGODB_URI is missing the cluster hostname.' };
    }
    const colonIdx = userinfo.indexOf(':');
    if (colonIdx !== -1) {
      const user = encodeURIComponent(safeDecode(userinfo.slice(0, colonIdx)));
      const pass = encodeURIComponent(safeDecode(userinfo.slice(colonIdx + 1)));
      normalized = `${scheme}${user}:${pass}@${host}${suffix}`;
    } else {
      const user = encodeURIComponent(safeDecode(userinfo));
      normalized = `${scheme}${user}@${host}${suffix}`;
    }
  }

  try {
    new URL(normalized);
    return { uri: normalized, error: null };
  } catch {
    return { uri: '', error: 'MONGODB_URI could not be parsed as a valid connection string.' };
  }
}

function cleanUrl(raw: string | undefined): string {
  const val = stripWrappingQuotes(raw);
  if (isPlaceholder(val)) return '';
  if (!/^https?:\/\//i.test(val)) return '';
  return val.replace(/\/+$/, '');
}

const parsedMongo = cleanMongoUri(process.env.MONGODB_URI);
const configuredBetterAuthSecret = cleanSecret(process.env.BETTER_AUTH_SECRET);
const configuredJwtSecret = cleanSecret(process.env.JWT_SECRET);

export const env = {
  PORT: Number(process.env.PORT) || 3000,
  NODE_ENV: process.env.NODE_ENV === 'production' ? 'production' : 'development',
  APP_URL: cleanUrl(process.env.APP_URL),
  CLIENT_URL: cleanUrl(process.env.CLIENT_URL),
  BETTER_AUTH_URL: cleanUrl(process.env.BETTER_AUTH_URL),
  MONGODB_URI: parsedMongo.uri,
  MONGODB_URI_ERROR: parsedMongo.error,
  MONGODB_DB_NAME: stripWrappingQuotes(process.env.MONGODB_DB_NAME) || 'pizzahub',
  BETTER_AUTH_SECRET: configuredBetterAuthSecret || EPHEMERAL_BETTER_AUTH_SECRET,
  BETTER_AUTH_SECRET_CONFIGURED: Boolean(configuredBetterAuthSecret),
  JWT_SECRET: configuredJwtSecret || EPHEMERAL_JWT_SECRET,
  JWT_SECRET_CONFIGURED: Boolean(configuredJwtSecret),
  GOOGLE_CLIENT_ID: cleanSecret(process.env.GOOGLE_CLIENT_ID),
  GOOGLE_CLIENT_SECRET: cleanSecret(process.env.GOOGLE_CLIENT_SECRET),
  STRIPE_SECRET_KEY: cleanSecret(process.env.STRIPE_SECRET_KEY, 'sk_'),
  STRIPE_PRICE_ID: cleanSecret(process.env.STRIPE_PRICE_ID, 'price_'),
  STRIPE_WEBHOOK_SECRET: cleanSecret(process.env.STRIPE_WEBHOOK_SECRET, 'whsec_'),
  IMGBB_API_KEY: cleanSecret(process.env.IMGBB_API_KEY),
  ADMIN_EMAIL: (stripWrappingQuotes(process.env.ADMIN_EMAIL) || 'admin@pizzahub.com').toLowerCase(),
  ADMIN_PASSWORD: cleanSecret(process.env.ADMIN_PASSWORD),
  SEED_DEMO_PASSWORD: cleanSecret(process.env.SEED_DEMO_PASSWORD),
} as const;

export const PREMIUM_PLAN_AMOUNT_BDT = 1499;
export const PREMIUM_PLAN_CURRENCY = 'BDT';
export const FREE_PLAN_ITEM_LIMIT = 3;
