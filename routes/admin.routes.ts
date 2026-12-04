import { Router } from 'express';
import {
  deleteAdminMenuItem,
  getAdminStats,
  listAdminMenu,
  listAdminTransactions,
  listAdminUsers,
  toggleBlockUser,
  updateMenuItemStatus,
} from '../controllers/admin.controller.js';
import { requireRole, verifyJwt } from '../middleware/auth.js';

export const adminRouter = Router();

adminRouter.use(verifyJwt, requireRole('admin'));

adminRouter.get('/stats', getAdminStats);
adminRouter.get('/users', listAdminUsers);
adminRouter.patch('/users/:id/block', toggleBlockUser);
adminRouter.get('/menu', listAdminMenu);
adminRouter.patch('/menu/:id/status', updateMenuItemStatus);
adminRouter.delete('/menu/:id', deleteAdminMenuItem);
adminRouter.get('/transactions', listAdminTransactions);
