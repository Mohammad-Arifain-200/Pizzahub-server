import { Router } from 'express';
import {
  createReview,
  getMenuItemDetails,
  listAllReviews,
  listPublicMenu,
  toggleFavorite,
} from '../controllers/menu.controller.js';
import { optionalAuth, requireNotBlocked, requireRole, verifyJwt } from '../middleware/auth.js';

export const menuRouter = Router();

menuRouter.get('/', listPublicMenu);
menuRouter.get('/reviews', listAllReviews);
menuRouter.get('/:id', optionalAuth, getMenuItemDetails);
menuRouter.post('/:id/reviews', verifyJwt, requireRole('customer'), requireNotBlocked, createReview);
menuRouter.post('/:id/favorite', verifyJwt, requireNotBlocked, toggleFavorite);
