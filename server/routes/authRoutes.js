import { Router } from 'express';
import {
  getCurrentUser,
  login,
  registerAdmin,
  registerAdditionalAdmin,
  register,
} from '../controllers/authController.js';
import requireAuth from '../middleware/requireAuth.js';
import asyncHandler from '../utils/asyncHandler.js';

const router = Router();

router.post('/register', asyncHandler(register));
router.post('/admin-signup', asyncHandler(registerAdmin));
router.post('/admin-signup/additional', asyncHandler(registerAdditionalAdmin));
router.post('/login', asyncHandler(login));
router.get('/me', requireAuth, asyncHandler(getCurrentUser));

export default router;
