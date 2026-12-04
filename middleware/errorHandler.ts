import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';

export class ApiError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ApiError) {
    return res.status(err.statusCode).json({ error: err.message });
  }
  const message =
    env.NODE_ENV === 'production'
      ? 'Internal server error.'
      : err instanceof Error
      ? err.message
      : 'Unexpected server error.';
  return res.status(500).json({ error: message });
}
