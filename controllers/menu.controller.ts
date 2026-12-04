import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { getDb } from '../config/db.js';
import { ALLOWED_CATEGORIES, asSafeString, escapeRegex } from '../validators/schemas.js';

export async function listPublicMenu(req: Request, res: Response) {
  const db = getDb();
  const search = asSafeString(req.query.search, 120);
  const category = asSafeString(req.query.category, 80);
  const location = asSafeString(req.query.location, 80);
  const sort = asSafeString(req.query.sort, 30) || 'featured';
  const pageRaw = Number(req.query.page);
  const limitRaw = Number(req.query.limit);
  const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;
  const limit = Number.isFinite(limitRaw) && limitRaw >= 1 && limitRaw <= 100 ? Math.floor(limitRaw) : 50;

  // All approved items for category counts & location list
  const allApproved = await db.menuItems.findAll({ status: 'approved' });
  const allReviews = await db.reviews.findAll();

  const ratingSum = new Map<string, { sum: number; count: number }>();
  for (const rev of allReviews) {
    const entry = ratingSum.get(rev.itemId) || { sum: 0, count: 0 };
    entry.sum += rev.rating;
    entry.count += 1;
    ratingSum.set(rev.itemId, entry);
  }

  const getAvgRating = (itemId: string) => {
    const entry = ratingSum.get(itemId);
    return entry && entry.count > 0 ? Number((entry.sum / entry.count).toFixed(1)) : 4.8;
  };

  const categoryCounts: Record<string, number> = { All: allApproved.length };
  for (const cat of ALLOWED_CATEGORIES) {
    categoryCounts[cat] = allApproved.filter((m) => m.category === cat).length;
  }

  const locations = Array.from(new Set(allApproved.map((m) => m.location)));

  const filter: Record<string, unknown> = { status: 'approved' };
  if (category && category !== 'All') {
    filter.category = category;
  }
  if (location && location !== 'All') {
    filter.location = { $regex: `^${escapeRegex(location)}$`, $options: 'i' };
  }
  if (search) {
    const safePattern = escapeRegex(search);
    filter.$or = [
      { itemName: { $regex: safePattern, $options: 'i' } },
      { vendorName: { $regex: safePattern, $options: 'i' } },
      { description: { $regex: safePattern, $options: 'i' } },
      { category: { $regex: safePattern, $options: 'i' } },
      { location: { $regex: safePattern, $options: 'i' } },
    ];
  }

  let matched = await db.menuItems.findAll(filter);

  if (sort === 'price_asc' || sort === 'price-asc') {
    matched.sort((a, b) => a.price - b.price);
  } else if (sort === 'price_desc' || sort === 'price-desc') {
    matched.sort((a, b) => b.price - a.price);
  } else if (sort === 'rating_desc' || sort === 'rating-desc') {
    matched.sort((a, b) => getAvgRating(b.id) - getAvgRating(a.id));
  } else {
    matched.sort((a, b) => {
      if (a.vendorPlan === 'premium' && b.vendorPlan !== 'premium') return -1;
      if (a.vendorPlan !== 'premium' && b.vendorPlan === 'premium') return 1;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }

  const total = matched.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * limit;
  const items = matched.slice(start, start + limit).map((item) => ({
    ...item,
    avgRating: getAvgRating(item.id),
    reviewCount: ratingSum.get(item.id)?.count ?? 0,
  }));

  return res.json({
    items,
    total,
    page: safePage,
    limit,
    totalPages,
    categoryCounts,
    locations,
  });
}

export async function getMenuItemDetails(req: Request, res: Response) {
  const db = getDb();
  const id = asSafeString(req.params.id, 100);
  if (!id) {
    return res.status(400).json({ error: 'Invalid menu item ID.' });
  }

  const item = await db.menuItems.findOne({ id });
  if (!item) {
    return res.status(404).json({ error: 'Menu item not found.' });
  }

  const user = req.user;
  const canViewNonApproved =
    user && (user.role === 'admin' || (user.role === 'vendor' && user.id === item.vendorId));

  if (item.status !== 'approved' && !canViewNonApproved) {
    return res.status(404).json({ error: 'Menu item is not currently available.' });
  }

  const reviews = await db.reviews.findAll({ itemId: item.id }, { createdAt: -1 });
  return res.json({ item, reviews });
}

export async function listAllReviews(_req: Request, res: Response) {
  const db = getDb();
  const reviews = await db.reviews.findAll({}, { createdAt: -1 });
  return res.json({ reviews });
}

export async function createReview(req: Request, res: Response) {
  const db = getDb();
  const user = req.user!;
  const itemId = asSafeString(req.params.id, 100);
  const body = req.body as Record<string, unknown>;
  const rating = Number(body?.rating);
  const comment = asSafeString(body?.comment, 800);

  if (!itemId) {
    return res.status(400).json({ error: 'Invalid item ID.' });
  }
  const item = await db.menuItems.findOne({ id: itemId, status: 'approved' });
  if (!item) {
    return res.status(404).json({ error: 'Approved menu item not found.' });
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ error: 'Rating must be between 1 and 5.' });
  }
  if (!comment) {
    return res.status(400).json({ error: 'Please write a short review comment.' });
  }

  const review = {
    id: `rev-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    itemId,
    userId: user.id,
    userName: user.name,
    rating,
    comment,
    createdAt: new Date().toISOString(),
  };

  await db.reviews.insertOne(review);
  return res.status(201).json({ review });
}

export async function toggleFavorite(req: Request, res: Response) {
  const db = getDb();
  const user = req.user!;
  const itemId = asSafeString(req.params.id, 100);
  if (!itemId) {
    return res.status(400).json({ error: 'Invalid item ID.' });
  }
  const item = await db.menuItems.findOne({ id: itemId });
  if (!item) {
    return res.status(404).json({ error: 'Menu item not found.' });
  }

  const existing = await db.favorites.findOne({ userId: user.id });
  const currentIds = existing?.itemIds ?? [];
  const exists = currentIds.includes(itemId);
  const updatedIds = exists ? currentIds.filter((id) => id !== itemId) : [...currentIds, itemId];

  if (existing) {
    await db.favorites.updateOne({ userId: user.id }, { itemIds: updatedIds });
  } else {
    await db.favorites.insertOne({ userId: user.id, itemIds: updatedIds });
  }

  return res.json({ favorites: updatedIds, isFavorite: !exists });
}
