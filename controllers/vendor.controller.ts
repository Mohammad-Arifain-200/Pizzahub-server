import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { getDb } from '../config/db.js';
import { FREE_PLAN_ITEM_LIMIT } from '../config/env.js';
import {
  asSafeString,
  isValidCategory,
  sanitizeHostedImageList,
} from '../validators/schemas.js';
import type { MenuItemDoc, MenuItemStatus } from '../types/domain.js';

export async function getVendorStats(req: Request, res: Response) {
  const db = getDb();
  const vendor = req.user!;
  const items = await db.menuItems.findAll({ vendorId: vendor.id });
  const orders = await db.orders.findAll({ vendorId: vendor.id });

  const totalRevenue = orders
    .filter((o) => o.status === 'accepted')
    .reduce((sum, o) => sum + o.itemPrice, 0);

  return res.json({
    stats: {
      totalItems: items.length,
      activeItems: items.filter((m) => m.status === 'approved').length,
      pendingItems: items.filter((m) => m.status === 'pending').length,
      inactiveItems: items.filter((m) => m.status === 'inactive').length,
      rejectedItems: items.filter((m) => m.status === 'rejected').length,
      pendingOrders: orders.filter((o) => o.status === 'pending').length,
      acceptedOrders: orders.filter((o) => o.status === 'accepted').length,
      totalRevenue,
      subscriptionPlan: vendor.subscriptionPlan,
      subscriptionExpiresAt: vendor.subscriptionExpiresAt ?? null,
    },
  });
}

export async function getVendorMenu(req: Request, res: Response) {
  const db = getDb();
  const items = await db.menuItems.findAll({ vendorId: req.user!.id }, { createdAt: -1 });
  return res.json({ items });
}

export async function createVendorMenuItem(req: Request, res: Response) {
  const db = getDb();
  const vendor = req.user!;
  const body = req.body as Record<string, unknown>;

  const usedSlots = await db.menuItems.countDocuments({
    vendorId: vendor.id,
    status: { $in: ['approved', 'pending'] },
  });
  if (vendor.subscriptionPlan === 'free' && usedSlots >= FREE_PLAN_ITEM_LIMIT) {
    return res.status(403).json({
      error: `Free plan limit reached (max ${FREE_PLAN_ITEM_LIMIT} active/pending items). Upgrade to Premium for unlimited listings.`,
      requiresUpgrade: true,
    });
  }

  const itemName = asSafeString(body?.itemName, 120);
  const category = body?.category;
  const description = asSafeString(body?.description, 1200);
  const price = Number(body?.price);
  const location = asSafeString(body?.location, 120);
  const images = sanitizeHostedImageList(body?.images);
  const prepTime = asSafeString(body?.prepTime, 40) || '20 mins';
  const calories = asSafeString(body?.calories, 40) || '820 kcal';

  if (!itemName || !description || !location) {
    return res.status(400).json({ error: 'Item name, description, and location are required.' });
  }
  if (!isValidCategory(category)) {
    return res.status(400).json({ error: 'Please select a valid menu category.' });
  }
  if (!Number.isFinite(price) || price <= 0 || price > 100000) {
    return res.status(400).json({ error: 'Price must be greater than ৳0.' });
  }
  if (images.length === 0) {
    return res.status(400).json({
      error: 'At least one hosted image URL (uploaded via ImgBB) is required.',
    });
  }

  const newItem: MenuItemDoc = {
    id: `item-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    vendorId: vendor.id,
    vendorName: vendor.businessName || vendor.name,
    vendorPlan: vendor.subscriptionPlan,
    itemName,
    category,
    description,
    price: Math.round(price),
    location,
    images,
    status: 'pending',
    prepTime,
    calories,
    createdAt: new Date().toISOString(),
  };

  await db.menuItems.insertOne(newItem);
  return res.status(201).json({ item: newItem });
}

export async function updateVendorMenuItem(req: Request, res: Response) {
  const db = getDb();
  const vendor = req.user!;
  const itemId = asSafeString(req.params.id, 100);
  const body = req.body as Record<string, unknown>;

  const existing = await db.menuItems.findOne({ id: itemId });
  if (!existing) {
    return res.status(404).json({ error: 'Menu item not found.' });
  }
  if (existing.vendorId !== vendor.id) {
    return res.status(403).json({ error: 'Forbidden: you can only edit your own menu items.' });
  }

  const updates: Partial<MenuItemDoc> = {};
  if (body.itemName !== undefined) {
    const val = asSafeString(body.itemName, 120);
    if (!val) return res.status(400).json({ error: 'Item name cannot be empty.' });
    updates.itemName = val;
  }
  if (body.category !== undefined) {
    if (!isValidCategory(body.category)) {
      return res.status(400).json({ error: 'Invalid category.' });
    }
    updates.category = body.category;
  }
  if (body.description !== undefined) {
    const val = asSafeString(body.description, 1200);
    if (!val) return res.status(400).json({ error: 'Description cannot be empty.' });
    updates.description = val;
  }
  if (body.location !== undefined) {
    const val = asSafeString(body.location, 120);
    if (!val) return res.status(400).json({ error: 'Location cannot be empty.' });
    updates.location = val;
  }
  if (body.price !== undefined) {
    const p = Number(body.price);
    if (!Number.isFinite(p) || p <= 0 || p > 100000) {
      return res.status(400).json({ error: 'Invalid price.' });
    }
    updates.price = Math.round(p);
  }
  if (body.images !== undefined) {
    const imgs = sanitizeHostedImageList(body.images);
    if (imgs.length === 0) {
      return res.status(400).json({
        error: 'At least one hosted image URL (uploaded via ImgBB) is required.',
      });
    }
    updates.images = imgs;
  }

  await db.menuItems.updateOne({ id: itemId }, updates);
  const updated = await db.menuItems.findOne({ id: itemId });
  return res.json({ item: updated });
}

export async function toggleVendorItemAvailability(req: Request, res: Response) {
  const db = getDb();
  const vendor = req.user!;
  const itemId = asSafeString(req.params.id, 100);

  const existing = await db.menuItems.findOne({ id: itemId });
  if (!existing) {
    return res.status(404).json({ error: 'Menu item not found.' });
  }
  if (existing.vendorId !== vendor.id) {
    return res.status(403).json({ error: 'Forbidden: you do not own this menu item.' });
  }
  if (existing.status === 'pending' || existing.status === 'rejected') {
    return res.status(400).json({
      error: `Cannot toggle availability while item is ${existing.status}.`,
    });
  }

  const nextStatus: MenuItemStatus = existing.status === 'approved' ? 'inactive' : 'approved';
  if (nextStatus === 'approved' && vendor.subscriptionPlan === 'free') {
    const usedSlots = await db.menuItems.countDocuments({
      vendorId: vendor.id,
      status: { $in: ['approved', 'pending'] },
    });
    if (usedSlots >= FREE_PLAN_ITEM_LIMIT) {
      return res.status(403).json({
        error: `Free plan limit reached (max ${FREE_PLAN_ITEM_LIMIT} active/pending items). Upgrade to Premium to activate more items.`,
        requiresUpgrade: true,
      });
    }
  }
  await db.menuItems.updateOne({ id: itemId }, { status: nextStatus });
  return res.json({ item: { ...existing, status: nextStatus } });
}

export async function deleteVendorMenuItem(req: Request, res: Response) {
  const db = getDb();
  const vendor = req.user!;
  const itemId = asSafeString(req.params.id, 100);

  const existing = await db.menuItems.findOne({ id: itemId });
  if (!existing) {
    return res.status(404).json({ error: 'Menu item not found.' });
  }
  if (existing.vendorId !== vendor.id) {
    return res.status(403).json({ error: 'Forbidden: you do not own this menu item.' });
  }

  await db.menuItems.deleteOne({ id: itemId });
  return res.json({ ok: true, id: itemId });
}

export async function getVendorOrders(req: Request, res: Response) {
  const db = getDb();
  const orders = await db.orders.findAll({ vendorId: req.user!.id }, { createdAt: -1 });
  return res.json({ orders });
}

export async function respondToVendorOrder(req: Request, res: Response) {
  const db = getDb();
  const vendor = req.user!;
  const orderId = asSafeString(req.params.id, 100);
  const body = req.body as Record<string, unknown>;
  const decision = body?.decision;

  if (decision !== 'accepted' && decision !== 'rejected') {
    return res.status(400).json({ error: 'Decision must be either accepted or rejected.' });
  }

  const existing = await db.orders.findOne({ id: orderId });
  if (!existing) {
    return res.status(404).json({ error: 'Order not found.' });
  }
  if (existing.vendorId !== vendor.id) {
    return res.status(403).json({
      error: 'Forbidden: you cannot modify another vendor’s order.',
    });
  }
  if (existing.status !== 'pending') {
    return res.status(400).json({ error: 'Only pending orders can be accepted or rejected.' });
  }

  await db.orders.updateOne({ id: orderId }, { status: decision });
  return res.json({ order: { ...existing, status: decision } });
}
