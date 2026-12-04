import { Router } from 'express';
import {
  claimAdmin,
  exchangeGoogleOAuthCode,
  getBootstrapStatus,
  getGoogleOAuthFlowStatus,
  getMe,
  googlePopupComplete,
  googleSignIn,
  login,
  logout,
  register,
  updateProfile,
} from '../controllers/auth.controller.js';
import { verifyJwt } from '../middleware/auth.js';

export const authRouter = Router();

authRouter.get('/bootstrap-status', getBootstrapStatus);
authRouter.post('/claim-admin', claimAdmin);
authRouter.post('/register', register);
authRouter.post('/login', login);
authRouter.post('/google', googleSignIn);
authRouter.get(['/google/popup-complete', '/google/popup-complete/'], googlePopupComplete);
authRouter.get('/google/status', getGoogleOAuthFlowStatus);
authRouter.post('/google/exchange', exchangeGoogleOAuthCode);
authRouter.post('/logout', logout);
authRouter.get('/me', verifyJwt, getMe);
authRouter.patch('/profile', verifyJwt, updateProfile);
