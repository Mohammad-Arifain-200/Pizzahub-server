import crypto from 'node:crypto';
import { Router } from 'express';
import type { Request, Response } from 'express';
import { getDb } from '../config/db.js';
import { env } from '../config/env.js';
import { requireNotBlocked, verifyJwt } from '../middleware/auth.js';

export const uploadRouter = Router();

interface StoredUploadDoc {
  id: string;
  mimeType: string;
  dataBase64: string;
  createdAt: string;
}

const memoryUploads = new Map<string, StoredUploadDoc>();

function resolvePublicUploadUrl(req: Request, id: string): string {
  const protoHeader = req.header('x-forwarded-proto');
  const proto = protoHeader ? protoHeader.split(',')[0].trim() : req.protocol || 'http';
  const hostHeader = req.header('x-forwarded-host') || req.header('host');
  if (hostHeader) {
    return `${proto}://${hostHeader}/api/upload/file/${id}`;
  }
  if (env.APP_URL) {
    return `${env.APP_URL}/api/upload/file/${id}`;
  }
  return `/api/upload/file/${id}`;
}

uploadRouter.get('/file/:id', async (req: Request, res: Response) => {
  try {
    const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(id)) {
      return res.status(400).json({ error: 'Invalid image ID.' });
    }

    let doc: StoredUploadDoc | null = null;
    const db = getDb();
    if (db.mongoDb) {
      doc = await db.mongoDb
        .collection<StoredUploadDoc>('uploadedImages')
        .findOne({ id }, { projection: { _id: 0 } });
    } else {
      doc = memoryUploads.get(id) ?? null;
    }

    if (!doc) {
      return res.status(404).json({ error: 'Image not found.' });
    }

    const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);
    const mimeType = allowedTypes.has(doc.mimeType.toLowerCase()) ? doc.mimeType : 'image/png';
    const buffer = Buffer.from(doc.dataBase64, 'base64');

    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return res.send(buffer);
  } catch {
    return res.status(500).json({ error: 'Failed to load image.' });
  }
});

uploadRouter.post('/', verifyJwt, requireNotBlocked, async (req: Request, res: Response) => {
  try {
    const body = req.body as Record<string, unknown>;
    const rawData = typeof body?.imageBase64 === 'string' ? body.imageBase64.trim() : '';

    if (!rawData) {
      return res.status(400).json({ error: 'Image file payload is required.' });
    }

    const match = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/i.exec(rawData);
    if (!match) {
      return res.status(400).json({
        error: 'Only PNG, JPEG, WEBP, or GIF images up to 5MB are supported.',
      });
    }

    const ext = match[1].toLowerCase();
    const mimeType = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
    const base64Payload = match[2];
    if (base64Payload.length > 7_000_000) {
      return res.status(413).json({ error: 'Image size must be under 5MB.' });
    }

    // 1. Try ImgBB proxy first whenever IMGBB_API_KEY is configured
    if (env.IMGBB_API_KEY) {
      try {
        const form = new FormData();
        form.append('key', env.IMGBB_API_KEY);
        form.append('image', base64Payload);

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        const resp = await fetch('https://api.imgbb.com/1/upload', {
          method: 'POST',
          body: form,
          signal: controller.signal,
        }).finally(() => clearTimeout(timeout));

        const json = (await resp.json().catch(() => ({}))) as {
          success?: boolean;
          data?: { display_url?: string; url?: string };
          error?: { message?: string };
        };

        if (resp.ok && json.success && (json.data?.display_url || json.data?.url)) {
          return res.json({
            url: json.data.display_url || json.data.url,
            mode: 'imgbb',
          });
        }
        console.warn(
          `ImgBB upload fallback triggered (${resp.status}): ${json.error?.message || 'Unknown error'}`
        );
      } catch (err) {
        console.warn(
          `ImgBB request failed (${err instanceof Error ? err.message : 'network error'}), using MongoDB media storage fallback.`
        );
      }
    }

    // 2. Fallback: persist validated binary image in MongoDB (or memory store) and serve hosted URL
    const id = `img_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const doc: StoredUploadDoc = {
      id,
      mimeType,
      dataBase64: base64Payload,
      createdAt: new Date().toISOString(),
    };
    const db = getDb();
    if (db.mongoDb) {
      await db.mongoDb.collection<StoredUploadDoc>('uploadedImages').insertOne({ ...doc });
    } else {
      memoryUploads.set(id, doc);
    }

    return res.json({
      url: resolvePublicUploadUrl(req, id),
      mode: db.mongoDb ? 'mongodb' : 'memory',
    });
  } catch {
    return res.status(500).json({ error: 'Unable to process image upload.' });
  }
});
