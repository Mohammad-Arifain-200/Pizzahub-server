import { Router } from 'express';
import { cancelMyOrder, getMyOrders, placeOrder } from '../controllers/order.controller.js';
import { requireNotBlocked, requireRole, verifyJwt } from '../middleware/auth.js';

export const orderRouter = Router();

orderRouter.use(verifyJwt, requireRole('customer'), requireNotBlocked);

orderRouter.post('/', placeOrder);
orderRouter.get('/my', getMyOrders);
orderRouter.patch('/:id/cancel', cancelMyOrder);
