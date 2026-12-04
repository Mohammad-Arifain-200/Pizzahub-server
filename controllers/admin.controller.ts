import type { Request, Response } from 'express';
import { getDb } from '../config/db.js';
import { sanitizeUser } from '../utils/crypto.js';
import { asSafeString, escapeRegex, isValidMenuStatus } from '../validators/schemas.js';

export async function getAdminStats(_req: Request, res: Response) {
  const db = getDb();
  const [users, menuItems, transactions, orders] = await Promise.all([
    db.users.findAll(),
    db.menuItems.findAll(),
    db.transactions.findAll({}, { createdAt: -1 }),
    db.orders.findAll(),
  ]);

  const totalRevenue = transactions
    .filter((t) => t.status === 'succeeded')
    .reduce((sum, t) => sum + t.amount, 0);

  return res.json({
    stats: {
      totalUsers: users.length,
      totalVendors: users.filter((u) => u.role === 'vendor').length,
      totalCustomers: users.filter((u) => u.role === 'customer').length,
      totalMenuItems: menuItems.length,
      pendingReview: menuItems.filter((m) => m.status === 'pending').length,
      approvedItems: menuItems.filter((m) => m.status === 'approved').length,
      rejectedItems: menuItems.filter((m) => m.status === 'rejected').length,
      totalTransactions: transactions.length,
      totalOrders: orders.length,
      totalRevenue,
    },
  });
}

export async function listAdminUsers(req: Request, res: Response) {
  const db = getDb();
  const search = asSafeString(req.query.search, 120);
  const role = asSafeString(req.query.role, 30);

  const filter: Record<string, unknown> = {};
  if (role && role !== 'all' && (role === 'customer' || role === 'vendor' || role === 'admin')) {
    filter.role = role;
  }
  if (search) {
    const safe = escapeRegex(search);
    filter.$or = [
      { name: { $regex: safe, $options: 'i' } },
      { email: { $regex: safe, $options: 'i' } },
    ];
  }

  const users = await db.users.findAll(filter, { createdAt: -1 });
  return res.json({ users: users.map(sanitizeUser) });
}

export async function toggleBlockUser(req: Request, res: Response) {
  const db = getDb();
  const targetId = asSafeString(req.params.id, 100);
  const target = await db.users.findOne({ id: targetId });

  if (!target) {
    return res.status(404).json({ error: 'User not found.' });
  }
  if (target.role === 'admin') {
    return res.status(403).json({ error: 'Admin accounts cannot be blocked.' });
  }

  const nextBlocked = !target.isBlocked;
  await db.users.updateOne({ id: targetId }, { isBlocked: nextBlocked });

  return res.json({
    user: sanitizeUser({ ...target, isBlocked: nextBlocked }),
  });
}

export async function listAdminMenu(req: Request, res: Response) {
  const db = getDb();
  const search = asSafeString(req.query.search, 120);
  const status = asSafeString(req.query.status, 30);

  const filter: Record<string, unknown> = {};
  if (status && status !== 'all' && isValidMenuStatus(status)) {
    filter.status = status;
  }
  if (search) {
    const safe = escapeRegex(search);
    filter.$or = [
      { itemName: { $regex: safe, $options: 'i' } },
      { vendorName: { $regex: safe, $options: 'i' } },
    ];
  }

  const items = await db.menuItems.findAll(filter, { createdAt: -1 });
  return res.json({ items });
}

export async function updateMenuItemStatus(req: Request, res: Response) {
  const db = getDb();
  const itemId = asSafeString(req.params.id, 100);
  const body = req.body as Record<string, unknown>;
  const status = body?.status;

  if (!isValidMenuStatus(status)) {
    return res.status(400).json({ error: 'Invalid menu status.' });
  }

  const existing = await db.menuItems.findOne({ id: itemId });
  if (!existing) {
    return res.status(404).json({ error: 'Menu item not found.' });
  }

  await db.menuItems.updateOne({ id: itemId }, { status });
  return res.json({ item: { ...existing, status } });
}

export async function deleteAdminMenuItem(req: Request, res: Response) {
  const db = getDb();
  const itemId = asSafeString(req.params.id, 100);
  const deleted = await db.menuItems.deleteOne({ id: itemId });
  if (!deleted) {
    return res.status(404).json({ error: 'Menu item not found.' });
  }
  return res.json({ ok: true, id: itemId });
}

export async function listAdminTransactions(_req: Request, res: Response) {
  const db = getDb();
  const transactions = await db.transactions.findAll({}, { createdAt: -1 });
  return res.json({ transactions });
}
