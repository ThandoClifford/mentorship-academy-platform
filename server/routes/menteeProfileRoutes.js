import { Router } from 'express';
import {
  readMenteeProfile,
  readMenteeProfileCompletion,
  uploadMenteeProfilePhoto,
  writeMenteeProfile,
} from '../controllers/profileController.js';
import requireAuth from '../middleware/requireAuth.js';
import requireRole from '../middleware/requireRole.js';
import profilePhotoUpload from '../middleware/profilePhotoUpload.js';
import asyncHandler from '../utils/asyncHandler.js';

const router = Router();

router.use(requireAuth, requireRole('MENTEE'));
router.get('/profile/completion', asyncHandler(readMenteeProfileCompletion));
router.get('/profile', asyncHandler(readMenteeProfile));
router.put('/profile', asyncHandler(writeMenteeProfile));
router.post('/profile/photo', profilePhotoUpload, asyncHandler(uploadMenteeProfilePhoto));

export default router;
