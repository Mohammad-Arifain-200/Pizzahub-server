import { MongoClient } from 'mongodb';
import type { Collection, Db, Document, Filter, Sort } from 'mongodb';
import { env } from './env.js';
import type {
  CheckoutSessionDoc,
  FavoriteDoc,
  MenuItemDoc,
  OrderDoc,
  ReviewDoc,
  SystemMetaDoc,
  TransactionDoc,
  UserDoc,
} from '../types/domain.js';

export interface SimpleCollection<T extends Document> {
  findAll(filter?: Record<string, unknown>, sort?: Record<string, 1 | -1>): Promise<T[]>;
  findOne(filter: Record<string, unknown>): Promise<T | null>;
  insertOne(doc: T): Promise<void>;
  insertMany(docs: T[]): Promise<void>;
  updateOne(filter: Record<string, unknown>, update: Partial<T>): Promise<boolean>;
  updateMany(filter: Record<string, unknown>, update: Partial<T>): Promise<number>;
  deleteOne(filter: Record<string, unknown>): Promise<boolean>;
  countDocuments(filter?: Record<string, unknown>): Promise<number>;
}

function matchesFilter<T extends Record<string, unknown>>(
  doc: T,
  filter: Record<string, unknown> = {}
): boolean {
  for (const [key, cond] of Object.entries(filter)) {
    if (key === '$or' && Array.isArray(cond)) {
      const anyMatch = cond.some((sub) =>
        typeof sub === 'object' && sub !== null
          ? matchesFilter(doc, sub as Record<string, unknown>)
          : false
      );
      if (!anyMatch) return false;
      continue;
    }
    const val = doc[key];
    if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof RegExp)) {
      const op = cond as Record<string, unknown>;
      if ('$in' in op && Array.isArray(op.$in)) {
        if (!op.$in.includes(val)) return false;
      }
      if ('$regex' in op) {
        const pattern =
          op.$regex instanceof RegExp ? op.$regex : new RegExp(String(op.$regex), String(op.$options || 'i'));
        if (typeof val !== 'string' || !pattern.test(val)) return false;
      }
      if ('$ne' in op) {
        if (val === op.$ne) return false;
      }
      continue;
    }
    if (cond instanceof RegExp) {
      if (typeof val !== 'string' || !cond.test(val)) return false;
      continue;
    }
    if (val !== cond) return false;
  }
  return true;
}

class MemoryCollection<T extends Document> implements SimpleCollection<T> {
  private items: T[] = [];

  async findAll(filter: Record<string, unknown> = {}, sort?: Record<string, 1 | -1>): Promise<T[]> {
    let result = this.items.filter((d) => matchesFilter(d, filter)).map((d) => ({ ...d }));
    if (sort) {
      const entries = Object.entries(sort);
      result = result.sort((a, b) => {
        for (const [field, dir] of entries) {
          const av = a[field];
          const bv = b[field];
          if (av === bv) continue;
          if (av === undefined || av === null) return 1;
          if (bv === undefined || bv === null) return -1;
          if (av < bv) return -1 * dir;
          if (av > bv) return 1 * dir;
        }
        return 0;
      });
    }
    return result;
  }

  async findOne(filter: Record<string, unknown>): Promise<T | null> {
    const found = this.items.find((d) => matchesFilter(d, filter));
    return found ? { ...found } : null;
  }

  async insertOne(doc: T): Promise<void> {
    this.items.push({ ...doc });
  }

  async insertMany(docs: T[]): Promise<void> {
    for (const d of docs) {
      this.items.push({ ...d });
    }
  }

  async updateOne(filter: Record<string, unknown>, update: Partial<T>): Promise<boolean> {
    const idx = this.items.findIndex((d) => matchesFilter(d, filter));
    if (idx === -1) return false;
    this.items[idx] = { ...this.items[idx], ...update };
    return true;
  }

  async updateMany(filter: Record<string, unknown>, update: Partial<T>): Promise<number> {
    let count = 0;
    this.items = this.items.map((d) => {
      if (matchesFilter(d, filter)) {
        count += 1;
        return { ...d, ...update };
      }
      return d;
    });
    return count;
  }

  async deleteOne(filter: Record<string, unknown>): Promise<boolean> {
    const idx = this.items.findIndex((d) => matchesFilter(d, filter));
    if (idx === -1) return false;
    this.items.splice(idx, 1);
    return true;
  }

  async countDocuments(filter: Record<string, unknown> = {}): Promise<number> {
    return this.items.filter((d) => matchesFilter(d, filter)).length;
  }
}

class MongoCollectionAdapter<T extends Document> implements SimpleCollection<T> {
  private col: Collection<T>;

  constructor(col: Collection<T>) {
    this.col = col;
  }

  async findAll(filter: Record<string, unknown> = {}, sort?: Record<string, 1 | -1>): Promise<T[]> {
    const cursor = this.col.find(filter as Filter<T>, { projection: { _id: 0 } });
    if (sort) {
      cursor.sort(sort as Sort);
    }
    return (await cursor.toArray()) as T[];
  }

  async findOne(filter: Record<string, unknown>): Promise<T | null> {
    const doc = await this.col.findOne(filter as Filter<T>, { projection: { _id: 0 } });
    return (doc as T | null) ?? null;
  }

  async insertOne(doc: T): Promise<void> {
    await this.col.insertOne({ ...doc } as never);
  }

  async insertMany(docs: T[]): Promise<void> {
    if (docs.length === 0) return;
    await this.col.insertMany(docs.map((d) => ({ ...d })) as never[]);
  }

  async updateOne(filter: Record<string, unknown>, update: Partial<T>): Promise<boolean> {
    const res = await this.col.updateOne(filter as Filter<T>, { $set: update });
    return res.matchedCount > 0;
  }

  async updateMany(filter: Record<string, unknown>, update: Partial<T>): Promise<number> {
    const res = await this.col.updateMany(filter as Filter<T>, { $set: update });
    return res.modifiedCount;
  }

  async deleteOne(filter: Record<string, unknown>): Promise<boolean> {
    const res = await this.col.deleteOne(filter as Filter<T>);
    return res.deletedCount > 0;
  }

  async countDocuments(filter: Record<string, unknown> = {}): Promise<number> {
    return this.col.countDocuments(filter as Filter<T>);
  }
}

export interface DatabaseCollections {
  mode: 'mongodb' | 'memory';
  mongoDb: Db | null;
  users: SimpleCollection<UserDoc>;
  menuItems: SimpleCollection<MenuItemDoc>;
  orders: SimpleCollection<OrderDoc>;
  transactions: SimpleCollection<TransactionDoc>;
  reviews: SimpleCollection<ReviewDoc>;
  favorites: SimpleCollection<FavoriteDoc>;
  checkoutSessions: SimpleCollection<CheckoutSessionDoc>;
  systemMeta: SimpleCollection<SystemMetaDoc>;
}

let dbInstance: DatabaseCollections | null = null;
let mongoClient: MongoClient | null = null;
let connectPromise: Promise<DatabaseCollections> | null = null;
let lastDbError: string | null = null;
let lastAttemptAt = 0;

const RETRY_COOLDOWN_MS = 15_000;

function sanitizeDbError(raw: string): string {
  return raw
    .replace(/mongodb(?:\+srv)?:\/\/[^\s@]+@/gi, 'mongodb+srv://***:***@')
    .slice(0, 220);
}

export function getLastDbError(): string | null {
  return lastDbError;
}

function createMemoryCollections(): DatabaseCollections {
  return {
    mode: 'memory',
    mongoDb: null,
    users: new MemoryCollection<UserDoc>(),
    menuItems: new MemoryCollection<MenuItemDoc>(),
    orders: new MemoryCollection<OrderDoc>(),
    transactions: new MemoryCollection<TransactionDoc>(),
    reviews: new MemoryCollection<ReviewDoc>(),
    favorites: new MemoryCollection<FavoriteDoc>(),
    checkoutSessions: new MemoryCollection<CheckoutSessionDoc>(),
    systemMeta: new MemoryCollection<SystemMetaDoc>(),
  };
}

async function doConnectDatabase(): Promise<DatabaseCollections> {
  lastAttemptAt = Date.now();

  if (env.MONGODB_URI) {
    const client = new MongoClient(env.MONGODB_URI, {
      serverSelectionTimeoutMS: 8000,
      connectTimeoutMS: 8000,
      socketTimeoutMS: 12000,
      maxPoolSize: 10,
    });
    try {
      await client.connect();
      const mongoDb = client.db(env.MONGODB_DB_NAME);
      await mongoDb.command({ ping: 1 });

      // Ensure MongoDB indexes without failing startup if an index already exists
      await Promise.allSettled([
        mongoDb.collection('users').createIndex({ id: 1 }, { unique: true }),
        mongoDb.collection('users').createIndex({ email: 1 }, { unique: true }),
        mongoDb.collection('menuItems').createIndex({ id: 1 }, { unique: true }),
        mongoDb.collection('menuItems').createIndex({ status: 1, category: 1, location: 1 }),
        mongoDb.collection('menuItems').createIndex({ vendorId: 1 }),
        mongoDb.collection('menuItems').createIndex({ price: 1 }),
        mongoDb.collection('menuItems').createIndex({ createdAt: -1 }),
        mongoDb.collection('orders').createIndex({ id: 1 }, { unique: true }),
        mongoDb.collection('orders').createIndex({ customerId: 1, createdAt: -1 }),
        mongoDb.collection('orders').createIndex({ vendorId: 1, createdAt: -1 }),
        mongoDb.collection('transactions').createIndex({ stripeSessionId: 1 }, { unique: true }),
        mongoDb.collection('transactions').createIndex({ vendorId: 1, createdAt: -1 }),
        mongoDb.collection('reviews').createIndex({ itemId: 1, createdAt: -1 }),
        mongoDb.collection('favorites').createIndex({ userId: 1 }, { unique: true }),
        mongoDb.collection('checkoutSessions').createIndex({ id: 1 }, { unique: true }),
        mongoDb.collection('systemMeta').createIndex({ key: 1 }, { unique: true }),
      ]);

      if (mongoClient && mongoClient !== client) {
        await mongoClient.close().catch(() => {});
      }
      mongoClient = client;
      lastDbError = null;
      dbInstance = {
        mode: 'mongodb',
        mongoDb,
        users: new MongoCollectionAdapter<UserDoc>(mongoDb.collection<UserDoc>('users')),
        menuItems: new MongoCollectionAdapter<MenuItemDoc>(mongoDb.collection<MenuItemDoc>('menuItems')),
        orders: new MongoCollectionAdapter<OrderDoc>(mongoDb.collection<OrderDoc>('orders')),
        transactions: new MongoCollectionAdapter<TransactionDoc>(
          mongoDb.collection<TransactionDoc>('transactions')
        ),
        reviews: new MongoCollectionAdapter<ReviewDoc>(mongoDb.collection<ReviewDoc>('reviews')),
        favorites: new MongoCollectionAdapter<FavoriteDoc>(mongoDb.collection<FavoriteDoc>('favorites')),
        checkoutSessions: new MongoCollectionAdapter<CheckoutSessionDoc>(
          mongoDb.collection<CheckoutSessionDoc>('checkoutSessions')
        ),
        systemMeta: new MongoCollectionAdapter<SystemMetaDoc>(
          mongoDb.collection<SystemMetaDoc>('systemMeta')
        ),
      };
      console.log(`Connected to MongoDB database "${env.MONGODB_DB_NAME}" with indexes verified.`);
      return dbInstance;
    } catch (err) {
      await client.close().catch(() => {});
      const rawMsg = err instanceof Error ? err.message : 'Unknown MongoDB connection error';
      lastDbError = sanitizeDbError(rawMsg);
      console.warn(
        `MongoDB connection failed (${lastDbError}). Falling back to preview in-memory store until MONGODB_URI is reachable.`
      );
    }
  } else {
    lastDbError = env.MONGODB_URI_ERROR || 'MONGODB_URI not configured.';
    console.warn(`${lastDbError} Running with preview in-memory document store.`);
  }

  if (!dbInstance) {
    dbInstance = createMemoryCollections();
  }
  return dbInstance;
}

export async function connectDatabase(): Promise<DatabaseCollections> {
  if (dbInstance?.mode === 'mongodb') {
    return dbInstance;
  }
  if (
    dbInstance?.mode === 'memory' &&
    (!env.MONGODB_URI || Date.now() - lastAttemptAt < RETRY_COOLDOWN_MS)
  ) {
    return dbInstance;
  }
  if (!connectPromise) {
    connectPromise = doConnectDatabase().finally(() => {
      connectPromise = null;
    });
  }
  return connectPromise;
}

export function getDb(): DatabaseCollections {
  if (!dbInstance) {
    throw new Error('Database not initialized. Call connectDatabase() first.');
  }
  return dbInstance;
}

export async function closeDatabase(): Promise<void> {
  if (mongoClient) {
    await mongoClient.close();
    mongoClient = null;
  }
  dbInstance = null;
  lastDbError = null;
}
