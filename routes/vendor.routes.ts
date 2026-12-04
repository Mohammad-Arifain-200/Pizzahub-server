import { Router } from 'express';
import {
  createVendorMenuItem,
  deleteVendorMenuItem,
  getVendorMenu,
  getVendorOrders,
  getVendorStats,
  respondToVendorOrder,
  toggleVendorItemAvailability,
  updateVendorMenuItem,
} from '../controllers/vendor.controller.js';
import { requireNotBlocked, requireRole, verifyJwt } from '../middleware/auth.js';

export const vendorRouter = Router();

vendorRouter.use(verifyJwt, requireRole('vendor'), requireNotBlocked);

vendorRouter.get('/stats', getVendorStats);
vendorRouter.get('/menu', getVendorMenu);
vendorRouter.post('/menu', createVendorMenuItem);
vendorRouter.patch('/menu/:id', updateVendorMenuItem);
vendorRouter.patch('/menu/:id/availability', toggleVendorItemAvailability);
vendorRouter.delete('/menu/:id', deleteVendorMenuItem);
vendorRouter.get('/orders', getVendorOrders);
vendorRouter.patch('/orders/:id/respond', respondToVendorOrder);
