import { Router } from 'express';
import {
  createCheckoutSession,
  getCheckoutSession,
  verifyCheckoutSession,
} from '../controllers/payment.controller.js';
import { requireNotBlocked, requireRole, verifyJwt } from '../middleware/auth.js';

export const paymentRouter = Router();

paymentRouter.use(verifyJwt, requireRole('vendor'), requireNotBlocked);

paymentRouter.post('/create-checkout-session', createCheckoutSession);
paymentRouter.get('/checkout-session/:sessionId', getCheckoutSession);
paymentRouter.post('/verify-session', verifyCheckoutSession);
