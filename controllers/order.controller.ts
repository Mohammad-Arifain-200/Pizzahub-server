import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { getDb } from '../config/db.js';
import { asSafeString } from '../validators/schemas.js';
import type { OrderDoc, OrderPaymentMethod } from '../types/domain.js';

export async function placeOrder(req: Request, res: Response) {
  const db = getDb();
  const user = req.user!;
  const body = req.body as Record<string, unknown>;
  const itemId = asSafeString(body?.itemId, 100);
  const deliveryDate = asSafeString(body?.deliveryDate, 20);
  const deliveryAddress = asSafeString(body?.deliveryAddress, 300);
  const message = asSafeString(body?.message, 500);
  const rawMethod = asSafeString(body?.paymentMethod, 20).toLowerCase();
  const validMethods: OrderPaymentMethod[] = [
    'bkash',
    'nagad',
    'rocket',
    'visa',
    'mastercard',
    'amex',
  ];
  if (!validMethods.includes(rawMethod as OrderPaymentMethod)) {
    return res.status(400).json({
      error:
        'Please select a valid demo payment method: bKash, Nagad, Rocket, Visa, Mastercard, or Amex.',
    });
  }
  const paymentMethod = rawMethod as OrderPaymentMethod;
  const isCardMethod =
    paymentMethod === 'visa' || paymentMethod === 'mastercard' || paymentMethod === 'amex';
  const rawAccountInput = asSafeString(body?.paymentAccount, 60);

  if (!itemId) {
    return res.status(400).json({ error: 'Menu item ID is required.' });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deliveryDate)) {
    return res.status(400).json({ error: 'Please select a valid delivery date (YYYY-MM-DD).' });
  }
  if (!deliveryAddress) {
    return res.status(400).json({ error: 'Delivery address is required.' });
  }

  let paymentAccount = '';
  if (isCardMethod) {
    const digitsOnly = rawAccountInput.replace(/\D+/g, '');
    const last4 =
      digitsOnly.length >= 4
        ? digitsOnly.slice(-4)
        : paymentMethod === 'visa'
        ? '4242'
        : paymentMethod === 'mastercard'
        ? '8819'
        : '4001';
    const cleanedLabel = rawAccountInput
      .replace(/[•*\s]*\d{4,}$/g, '')
      .replace(/\d{6,}/g, '')
      .replace(/[•*\s]+$/g, '')
      .trim();
    paymentAccount = cleanedLabel
      ? `${cleanedLabel.slice(0, 24)} •••• ${last4}`
      : `•••• ${last4}`;
  } else {
    const cleanPhone = rawAccountInput.replace(/\s+/g, '');
    const validPhone =
      paymentMethod === 'rocket'
        ? /^01[3-9]\d{8,9}$/.test(cleanPhone)
        : /^01[3-9]\d{8}$/.test(cleanPhone);
    if (!validPhone) {
      return res.status(400).json({
        error:
          paymentMethod === 'rocket'
            ? 'Please enter a valid 11 or 12-digit Rocket number (01XXXXXXXXX).'
            : `Please enter a valid 11-digit ${
                paymentMethod === 'bkash' ? 'bKash' : 'Nagad'
              } number (01XXXXXXXXX).`,
      });
    }
    paymentAccount = `${cleanPhone.slice(0, 3)}****${cleanPhone.slice(-4)}`;
  }

  const item = await db.menuItems.findOne({ id: itemId });
  if (!item || item.status !== 'approved') {
    return res.status(400).json({ error: 'Only approved and active menu items can be ordered.' });
  }
  if (item.vendorId === user.id) {
    return res.status(403).json({ error: 'You cannot order your own menu item.' });
  }

  const existingDuplicate = await db.orders.findOne({
    customerId: user.id,
    itemId: item.id,
    deliveryDate,
    status: { $in: ['pending', 'accepted'] },
  });
  if (existingDuplicate) {
    return res.status(409).json({
      error: 'You already have an active order for this item on that delivery date.',
    });
  }

  const newOrder: OrderDoc = {
    id: `ord-${Math.floor(1050 + Math.random() * 8900)}-${crypto.randomBytes(1).toString('hex')}`,
    itemId: item.id,
    itemName: item.itemName,
    itemImage: item.images[0] || '',
    itemPrice: item.price,
    vendorId: item.vendorId,
    vendorName: item.vendorName,
    customerId: user.id,
    customerName: user.name,
    customerEmail: user.email,
    deliveryDate,
    deliveryAddress,
    message,
    paymentMethod,
    ...(paymentAccount ? { paymentAccount } : {}),
    status: 'pending',
    createdAt: new Date().toISOString(),
  };

  await db.orders.insertOne(newOrder);
  return res.status(201).json({ order: newOrder });
}

export async function getMyOrders(req: Request, res: Response) {
  const db = getDb();
  const user = req.user!;
  const orders = await db.orders.findAll({ customerId: user.id }, { createdAt: -1 });
  const stats = {
    total: orders.length,
    pending: orders.filter((o) => o.status === 'pending').length,
    accepted: orders.filter((o) => o.status === 'accepted').length,
    rejected: orders.filter((o) => o.status === 'rejected').length,
    cancelled: orders.filter((o) => o.status === 'cancelled').length,
  };
  return res.json({ orders, stats });
}

export async function cancelMyOrder(req: Request, res: Response) {
  const db = getDb();
  const user = req.user!;
  const orderId = asSafeString(req.params.id, 100);

  if (!orderId) {
    return res.status(400).json({ error: 'Invalid order ID.' });
  }

  const existing = await db.orders.findOne({ id: orderId });
  if (!existing) {
    return res.status(404).json({ error: 'Order not found.' });
  }
  if (existing.customerId !== user.id) {
    return res.status(403).json({ error: 'Forbidden: you can only cancel your own orders.' });
  }
  if (existing.status !== 'pending') {
    return res.status(400).json({
      error: `Cannot cancel an order that is already ${existing.status}.`,
    });
  }

  await db.orders.updateOne({ id: orderId }, { status: 'cancelled' });
  return res.json({ ok: true, order: { ...existing, status: 'cancelled' } });
}
