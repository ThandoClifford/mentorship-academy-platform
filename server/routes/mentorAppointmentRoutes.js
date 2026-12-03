import { Router } from 'express';
import {
  cancelMentorAppointment,
  completeMentorAppointment,
  confirmMentorAppointment,
  getMentorAppointment,
  getMentorAvailability,
  listMentorAppointments,
  rescheduleMentorAppointment,
} from '../controllers/appointmentController.js';
import requireAuth from '../middleware/requireAuth.js';
import requireRole from '../middleware/requireRole.js';
import asyncHandler from '../utils/asyncHandler.js';

const router = Router({ mergeParams: true });

router.use(requireAuth, requireRole('MENTOR'));
router.get('/', asyncHandler(listMentorAppointments));
router.get('/availability', asyncHandler(getMentorAvailability));
router.get('/:appointmentId', asyncHandler(getMentorAppointment));
router.patch('/:appointmentId/confirm', asyncHandler(confirmMentorAppointment));
router.patch('/:appointmentId/cancel', asyncHandler(cancelMentorAppointment));
router.patch('/:appointmentId/complete', asyncHandler(completeMentorAppointment));
router.patch('/:appointmentId/reschedule', asyncHandler(rescheduleMentorAppointment));

export default router;
