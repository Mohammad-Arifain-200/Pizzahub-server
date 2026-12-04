import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type Stripe from 'stripe';
import { getDb } from '../config/db.js';
import {
  env,
  PREMIUM_PLAN_AMOUNT_BDT,
  PREMIUM_PLAN_CURRENCY,
} from '../config/env.js';
import { stripeClient } from '../config/stripe.js';
import { sanitizeUser } from '../utils/crypto.js';
import { asSafeString } from '../validators/schemas.js';
import type { CheckoutSessionDoc, TransactionDoc } from '../types/domain.js';

function resolveAppOrigin(req: Request): string {
  const nonLocalClientUrl =
    env.CLIENT_URL && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(env.CLIENT_URL)
      ? env.CLIENT_URL
      : '';
  const candidates = [
    req.get('origin') || '',
    nonLocalClientUrl,
    env.APP_URL,
    (() => {
      const host = req.get('x-forwarded-host') || req.get('host');
      if (!host) return '';
      const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
      return `${proto}://${host}`;
    })(),
  ];

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // Try next origin candidate
    }
  }
  return `http://localhost:${env.PORT}`;
}

async function resolveSubscriptionExpiry(subscriptionId: string | null): Promise<string> {
  const fallbackMs = Date.now() + 30 * 24 * 60 * 60 * 1000;
  if (!subscriptionId || !stripeClient) {
    return new Date(fallbackMs).toISOString();
  }
  try {
    const subscription = await stripeClient.subscriptions.retrieve(subscriptionId);
    const periodEndSec = subscription.items?.data?.[0]?.current_period_end;
    if (typeof periodEndSec === 'number' && periodEndSec > 0) {
      return new Date(periodEndSec * 1000).toISOString();
    }
  } catch {
    // Fall back to standard 30-day cycle if retrieval fails
  }
  return new Date(fallbackMs).toISOString();
}

async function recordWebhookProcessed(eventId: string): Promise<void> {
  const db = getDb();
  const key = `stripe_evt_${eventId}`;
  const existing = await db.systemMeta.findOne({ key });
  if (!existing) {
    await db.systemMeta.insertOne({
      key,
      adminClaimed: true,
      updatedAt: new Date().toISOString(),
    });
  }
}

async function activateVendorPremiumFromWebhook(params: {
  vendorId: string;
  vendorName: string;
  sessionId: string;
  subscriptionId: string;
  customerId?: string | null;
  amount: number;
  currency: string;
  expiresAt: string;
}): Promise<TransactionDoc> {
  const db = getDb();
  const existing = await db.transactions.findOne({ stripeSessionId: params.sessionId });
  if (existing) {
    return existing;
  }

  const txn: TransactionDoc = {
    id: `txn-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    vendorId: params.vendorId,
    vendorName: params.vendorName,
    plan: 'premium',
    amount: params.amount,
    currency: params.currency,
    paymentMethod: 'stripe',
    stripeSessionId: params.sessionId,
    stripeSubscriptionId: params.subscriptionId,
    status: 'succeeded',
    createdAt: new Date().toISOString(),
  };

  await db.transactions.insertOne(txn);

  await db.users.updateOne(
    { id: params.vendorId },
    {
      subscriptionPlan: 'premium',
      subscriptionExpiresAt: params.expiresAt,
      stripeSubscriptionId: params.subscriptionId,
      ...(params.customerId ? { stripeCustomerId: params.customerId } : {}),
    }
  );
  await db.menuItems.updateMany(
    { vendorId: params.vendorId },
    { vendorPlan: 'premium' }
  );
  await db.checkoutSessions.updateOne(
    { id: params.sessionId },
    { status: 'complete', paymentStatus: 'paid' }
  );

  return txn;
}

export async function createCheckoutSession(req: Request, res: Response) {
  try {
    const db = getDb();
    const vendor = req.user!;

    if (
      vendor.subscriptionPlan === 'premium' &&
      (!vendor.subscriptionExpiresAt || new Date(vendor.subscriptionExpiresAt) > new Date())
    ) {
      return res.status(400).json({
        error: 'Your vendor account already has an active Premium subscription.',
      });
    }

    if (!stripeClient) {
      return res.status(503).json({
        error:
          'Stripe Checkout is not configured on this server. Set STRIPE_SECRET_KEY in your environment variables.',
      });
    }

    const vendorName = vendor.businessName || vendor.name;
    const origin = resolveAppOrigin(req);

    let mode: Stripe.Checkout.SessionCreateParams.Mode = 'subscription';
    let lineItems: Stripe.Checkout.SessionCreateParams.LineItem[];

    if (env.STRIPE_PRICE_ID) {
      const priceObj = await stripeClient.prices.retrieve(env.STRIPE_PRICE_ID);
      mode = priceObj.type === 'recurring' ? 'subscription' : 'payment';
      lineItems = [{ price: env.STRIPE_PRICE_ID, quantity: 1 }];
    } else {
      lineItems = [
        {
          price_data: {
            currency: PREMIUM_PLAN_CURRENCY.toLowerCase(),
            unit_amount: PREMIUM_PLAN_AMOUNT_BDT * 100,
            recurring: { interval: 'month' },
            product_data: {
              name: 'PizzaHub Vendor Premium (The Full Oven)',
              description:
                'Unlimited active pizza menu items, official Premium badge, and priority featured homepage placement.',
            },
          },
          quantity: 1,
        },
      ];
    }

    const session = await stripeClient.checkout.sessions.create({
      mode,
      line_items: lineItems,
      client_reference_id: vendor.id,
      customer_email: vendor.email,
      metadata: {
        vendorId: vendor.id,
        vendorName,
        plan: 'premium',
      },
      success_url: `${origin}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/payment/cancel`,
    });

    if (!session.url) {
      return res.status(502).json({ error: 'Stripe did not return a Checkout URL.' });
    }

    const now = new Date();
    const storedSession: CheckoutSessionDoc = {
      id: session.id,
      vendorId: vendor.id,
      vendorName,
      vendorEmail: vendor.email,
      plan: 'premium',
      amount:
        typeof session.amount_total === 'number'
          ? Math.round(session.amount_total / 100)
          : PREMIUM_PLAN_AMOUNT_BDT,
      currency: (session.currency || PREMIUM_PLAN_CURRENCY).toUpperCase(),
      paymentMethod: 'stripe',
      status: 'open',
      paymentStatus: 'unpaid',
      subscriptionId:
        typeof session.subscription === 'string'
          ? session.subscription
          : `pending_sub_${session.id}`,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 30 * 60 * 1000).toISOString(),
    };
    await db.checkoutSessions.insertOne(storedSession);

    return res.json({
      sessionId: session.id,
      url: session.url,
      mode: 'stripe',
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Could not create Stripe Checkout session.';
    return res.status(500).json({ error: message });
  }
}

export async function getCheckoutSession(req: Request, res: Response) {
  const db = getDb();
  const vendor = req.user!;
  const sessionId = asSafeString(req.params.sessionId, 200);
  const session = await db.checkoutSessions.findOne({ id: sessionId });

  if (!session) {
    return res.status(404).json({ error: 'Checkout session not found or expired.' });
  }
  if (session.vendorId !== vendor.id) {
    return res.status(403).json({
      error: 'Forbidden: checkout session belongs to another vendor.',
    });
  }

  return res.json({
    session: {
      id: session.id,
      vendorId: session.vendorId,
      vendorName: session.vendorName,
      vendorEmail: session.vendorEmail,
      plan: session.plan,
      amount: session.amount,
      currency: session.currency,
      paymentMethod: session.paymentMethod,
      status: session.status,
      paymentStatus: session.paymentStatus,
    },
  });
}

/**
 * Verified Stripe Webhook Handler.
 * Subscription upgrades (`subscriptionPlan: 'premium'` + `subscriptionExpiresAt`)
 * happen ONLY here after Stripe signature verification on the raw request body.
 */
export async function handleStripeWebhook(req: Request, res: Response) {
  if (!stripeClient || !env.STRIPE_WEBHOOK_SECRET) {
    return res.status(503).json({
      error: 'Stripe webhook endpoint is not configured (STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET missing).',
    });
  }

  const signature = req.headers['stripe-signature'];
  if (!signature || typeof signature !== 'string') {
    return res.status(400).json({ error: 'Missing Stripe-Signature header.' });
  }
  if (!Buffer.isBuffer(req.body)) {
    return res.status(400).json({ error: 'Raw webhook body Buffer is required.' });
  }

  let event: Stripe.Event;
  try {
    event = stripeClient.webhooks.constructEvent(
      req.body,
      signature,
      env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Webhook signature verification failed.';
    return res.status(400).json({ error: message });
  }

  const db = getDb();
  const alreadyProcessed = await db.systemMeta.findOne({
    key: `stripe_evt_${event.id}`,
  });
  if (alreadyProcessed) {
    return res.status(200).json({ received: true, duplicate: true });
  }

  try {
    if (
      event.type === 'checkout.session.completed' ||
      event.type === 'checkout.session.async_payment_succeeded'
    ) {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.payment_status === 'paid') {
        const vendorId =
          asSafeString(session.metadata?.vendorId, 120) ||
          asSafeString(session.client_reference_id, 120);

        if (vendorId) {
          const vendor = await db.users.findOne({ id: vendorId });
          if (vendor && vendor.role === 'vendor') {
            const subscriptionId =
              typeof session.subscription === 'string'
                ? session.subscription
                : `sub_one_time_${session.id}`;
            const customerId =
              typeof session.customer === 'string' ? session.customer : null;
            const expiresAt = await resolveSubscriptionExpiry(
              typeof session.subscription === 'string' ? session.subscription : null
            );
            const amount =
              typeof session.amount_total === 'number'
                ? Math.round(session.amount_total / 100)
                : PREMIUM_PLAN_AMOUNT_BDT;
            const currency = (session.currency || PREMIUM_PLAN_CURRENCY).toUpperCase();

            await activateVendorPremiumFromWebhook({
              vendorId: vendor.id,
              vendorName: vendor.businessName || vendor.name,
              sessionId: session.id,
              subscriptionId,
              customerId,
              amount,
              currency,
              expiresAt,
            });
          }
        }
      }
      await recordWebhookProcessed(event.id);
    } else if (event.type === 'customer.subscription.deleted') {
      const subscription = event.data.object as Stripe.Subscription;
      const vendor = await db.users.findOne({
        stripeSubscriptionId: subscription.id,
        role: 'vendor',
      });
      if (vendor) {
        await db.users.updateOne(
          { id: vendor.id },
          {
            subscriptionPlan: 'free',
            subscriptionExpiresAt: null,
          }
        );
        await db.menuItems.updateMany(
          { vendorId: vendor.id },
          { vendorPlan: 'free' }
        );
      }
      await recordWebhookProcessed(event.id);
    } else {
      await recordWebhookProcessed(event.id);
    }

    return res.status(200).json({ received: true });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to process Stripe webhook event.';
    return res.status(500).json({ error: message });
  }
}

/**
 * Read-only verification endpoint called by `/payment/success`.
 * Never activates Premium from a client redirect alone; checks only whether
 * the verified Stripe webhook has already recorded the transaction.
 */
export async function verifyCheckoutSession(req: Request, res: Response) {
  try {
    const db = getDb();
    const vendor = req.user!;
    const body = req.body as Record<string, unknown>;
    const sessionId = asSafeString(body?.sessionId, 200);

    if (!sessionId) {
      return res.status(400).json({ verified: false, error: 'Missing checkout session ID.' });
    }

    const stored = await db.checkoutSessions.findOne({ id: sessionId });
    if (stored && stored.vendorId !== vendor.id) {
      return res.status(403).json({
        verified: false,
        error: 'Checkout session does not belong to the signed-in vendor.',
      });
    }

    const existingTxn = await db.transactions.findOne({
      stripeSessionId: sessionId,
    });
    if (existingTxn) {
      if (existingTxn.vendorId !== vendor.id) {
        return res.status(403).json({
          verified: false,
          error: 'Transaction does not belong to the signed-in vendor.',
        });
      }
      const updatedVendor = await db.users.findOne({ id: vendor.id });
      return res.json({
        verified: true,
        transaction: existingTxn,
        user: updatedVendor ? sanitizeUser(updatedVendor) : sanitizeUser(vendor),
      });
    }

    if (!stored && stripeClient) {
      try {
        const remote = await stripeClient.checkout.sessions.retrieve(sessionId);
        const ownerId =
          asSafeString(remote.metadata?.vendorId, 120) ||
          asSafeString(remote.client_reference_id, 120);
        if (ownerId && ownerId !== vendor.id) {
          return res.status(403).json({
            verified: false,
            error: 'Checkout session does not belong to the signed-in vendor.',
          });
        }
      } catch {
        return res.status(404).json({
          verified: false,
          error: 'Checkout session could not be found.',
        });
      }
    } else if (!stored) {
      return res.status(404).json({
        verified: false,
        error: 'Checkout session could not be found.',
      });
    }

    return res.status(202).json({
      verified: false,
      pendingWebhook: true,
      message:
        'Waiting for Stripe webhook confirmation. Your Premium subscription activates automatically once Stripe delivers the verified webhook.',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to verify payment session.';
    return res.status(500).json({ verified: false, error: message });
  }
}

export async function listTransactions(req: Request, res: Response) {
  const db = getDb();
  const user = req.user!;
  if (user.role === 'admin') {
    const transactions = await db.transactions.findAll({}, { createdAt: -1 });
    return res.json({ transactions });
  }
  if (user.role === 'vendor') {
    const transactions = await db.transactions.findAll(
      { vendorId: user.id },
      { createdAt: -1 }
    );
    return res.json({ transactions });
  }
  return res.status(403).json({ error: 'Forbidden.' });
}
